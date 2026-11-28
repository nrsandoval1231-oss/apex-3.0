// Billing server module: schedules an executed contract into milestone rows and
// moves invoice evidence in and out of the external accounting authority.
// Apex never marks a milestone paid itself; payment state only ever arrives in
// immutable accounting receipts fetched from the provider.
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import * as c from "../../../../packages/database/src/schema-contracts";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as s from "../../../../packages/database/src/schema";
import {
  applyAccountingReceipt,
  billingEligibility,
  buildBillingSchedule,
  summarizeBilling,
  BillingError,
  type AccountingInvoiceReceipt,
  type BillingAccountingState,
  type BillingFacts,
  type BillingMilestone,
  type BillingSummary,
  type BillingTrigger,
} from "../../../../packages/domain/src/billing";
import {
  AccountingError,
  buildInvoiceRequest,
} from "../../../../packages/domain/src/accounting-port";
import type { AccountingCustomerRef } from "../../../../packages/domain/src/accounting-port";
import type { Currency, Money } from "../../../../packages/domain/src/proposal";
import type { UserRole } from "../../../../packages/domain/src/lifecycle";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { readJsonBody } from "./http";
import { reportServerError } from "./observability";
import { withDatabase, type Database } from "./db";
import { getAccountingPort } from "./accounting-runtime";

/** A deliberate billing request failure that is safe to show a staff caller. */
export class BillingRequestError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "BillingRequestError";
  }
}

/**
 * Maps the web role to the domain role vocabulary. Domain rules speak in the
 * lifecycle roles, never in the web session's role names.
 */
export function domainRole(context: Context): UserRole {
  switch (context.role) {
    case "admin":
      return "owner";
    case "manager":
      return "admin";
    default:
      return "office";
  }
}

function manager(context: Context) {
  if (context.role !== "manager" && context.role !== "admin")
    throw new OperationError(403, "A manager is required for billing");
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

const CURRENCIES: readonly Currency[] = ["USD", "CAD", "EUR", "GBP"];

function currencyOf(value: string): Currency {
  const currency = CURRENCIES.find((candidate) => candidate === value);
  if (currency === undefined)
    throw new BillingRequestError(`Unsupported currency "${value}".`);
  return currency;
}

const triggerInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("contract-executed") }).strict(),
  z
    .object({
      type: z.literal("milestone-complete"),
      projectMilestoneId: z.string().min(1).max(160),
    })
    .strict(),
  z.object({ type: z.literal("substantial-completion") }).strict(),
  z
    .object({
      type: z.literal("change-order-accepted"),
      changeOrderId: z.string().min(1).max(160),
    })
    .strict(),
]);

const termInput = z
  .object({
    id: z.string().min(1).max(160),
    kind: z.enum(["deposit", "progress", "final", "change-order"]),
    label: z.string().min(1).max(200),
    basis: z.discriminatedUnion("type", [
      z.object({ type: z.literal("percent"), bps: z.number().int() }).strict(),
      z
        .object({ type: z.literal("fixed"), amountMinor: z.number().int() })
        .strict(),
    ]),
    trigger: triggerInput,
  })
  .strict();

const createScheduleInput = z
  .object({
    idempotencyKey: z.string().min(1).max(160),
    // The shared request schema carries the contract id; it must match the URL.
    contractId: z.string().optional(),
    terms: z.array(termInput).min(1).max(20),
  })
  .strict();

const milestoneActionInput = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("request-invoice"),
      idempotencyKey: z.string().min(1).max(160),
    })
    .strict(),
  z
    .object({
      action: z.literal("refresh-status"),
      idempotencyKey: z.string().min(1).max(160).optional(),
    })
    .strict(),
]);

type MilestoneRow = typeof c.billingMilestones.$inferSelect;
type ReceiptRow = typeof c.accountingReceipts.$inferSelect;

function parse<T>(
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new OperationError(422, "Provide valid billing details");
  return parsed.data;
}

function milestoneFromRow(row: MilestoneRow): BillingMilestone {
  if (
    row.kind !== "deposit" &&
    row.kind !== "progress" &&
    row.kind !== "final" &&
    row.kind !== "change-order"
  )
    throw new BillingRequestError(
      `Milestone ${row.id} has an unknown kind "${row.kind}".`,
    );
  return {
    id: row.id,
    sequence: row.sequence,
    kind: row.kind,
    label: row.label,
    amount: {
      currency: currencyOf(row.currency),
      amountMinor: row.amountMinor,
    },
    trigger: row.trigger as unknown as BillingTrigger,
  };
}

function receiptFromRow(row: ReceiptRow): AccountingInvoiceReceipt {
  const source = row.source;
  if (source !== "quickbooks" && source !== "fake")
    throw new BillingRequestError(
      `Receipt ${row.id} has an unknown source "${source}".`,
    );
  const status = row.status;
  if (status !== "open" && status !== "paid" && status !== "void")
    throw new BillingRequestError(
      `Receipt ${row.id} has an unknown status "${status}".`,
    );
  const documentType = row.documentType;
  if (
    documentType !== null &&
    documentType !== "invoice" &&
    documentType !== "credit-memo"
  )
    throw new BillingRequestError(
      `Receipt ${row.id} has an unknown document type "${documentType}".`,
    );
  return {
    source,
    externalInvoiceId: row.externalInvoiceId,
    status,
    totalMinor: row.totalMinor,
    paidMinor: row.paidMinor,
    currency: currencyOf(row.currency),
    verifiedAt: row.verifiedAt.toISOString(),
    ...(documentType === null ? {} : { documentType }),
  };
}

function nonVerifiedState(status: string): BillingAccountingState {
  if (status === "requested") return { status: "requested" };
  if (status === "unknown") return { status: "unknown" };
  return { status: "not-requested" };
}

function canonicalMilestone(milestone: BillingMilestone) {
  return JSON.stringify({
    sequence: milestone.sequence,
    kind: milestone.kind,
    label: milestone.label,
    amount: {
      currency: milestone.amount.currency,
      amountMinor: milestone.amount.amountMinor,
    },
    trigger: milestone.trigger,
  });
}

/** Serializes idempotency across Workers without an in-memory limiter. */
function lockBillingKey(
  tx: { execute: Database["execute"] },
  tenantId: string,
  idempotencyKey: string,
) {
  return tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${tenantId}:billing:${idempotencyKey}`},0))`,
  );
}

async function contractRow(
  tx: Database,
  tenantId: string,
  contractId: string,
): Promise<typeof c.contracts.$inferSelect> {
  const [row] = await tx
    .select()
    .from(c.contracts)
    .where(
      and(eq(c.contracts.tenantId, tenantId), eq(c.contracts.id, contractId)),
    );
  if (!row) throw new OperationError(404, "Contract not found");
  return row;
}

async function billingFacts(
  tx: Database,
  tenantId: string,
  contract: typeof c.contracts.$inferSelect,
): Promise<BillingFacts> {
  const accepted = await tx
    .select({ id: c.changeOrders.id })
    .from(c.changeOrders)
    .where(
      and(
        eq(c.changeOrders.tenantId, tenantId),
        eq(c.changeOrders.contractId, contract.id),
        eq(c.changeOrders.state, "customer-accepted"),
      ),
    );
  // Eligibility reads completion from the job's project, never from billing
  // rows: an issued invoice cannot make a milestone eligible for itself.
  const [job] = await tx
    .select({ status: c.jobs.status, projectId: c.jobs.projectId })
    .from(c.jobs)
    .where(
      and(eq(c.jobs.tenantId, tenantId), eq(c.jobs.contractId, contract.id)),
    );
  const completed =
    job === undefined
      ? []
      : await tx
          .select({ id: s.milestones.id })
          .from(s.milestones)
          .where(
            and(
              eq(s.milestones.tenantId, tenantId),
              eq(s.milestones.projectId, job.projectId),
              eq(s.milestones.status, "complete"),
            ),
          );
  return {
    contractExecuted: contract.state === "executed",
    completedProjectMilestoneIds: completed.map((row) => row.id),
    substantialCompletion:
      job !== undefined &&
      (job.status === "substantially-complete" || job.status === "closed"),
    acceptedChangeOrderIds: accepted.map((row) => row.id),
  };
}

async function latestReceipt(
  tx: Database,
  tenantId: string,
  milestoneId: string,
): Promise<ReceiptRow | undefined> {
  const [row] = await tx
    .select()
    .from(c.accountingReceipts)
    .where(
      and(
        eq(c.accountingReceipts.tenantId, tenantId),
        eq(c.accountingReceipts.milestoneId, milestoneId),
      ),
    )
    .orderBy(
      desc(c.accountingReceipts.verifiedAt),
      desc(c.accountingReceipts.createdAt),
      desc(c.accountingReceipts.id),
    )
    .limit(1);
  return row;
}

export async function createBillingSchedule(
  db: Database,
  context: Context,
  contractId: string,
  raw: unknown,
) {
  manager(context);
  const input = parse(createScheduleInput, raw);
  if (!UUID.test(contractId))
    throw new OperationError(404, "Contract not found");
  if (input.contractId !== undefined && input.contractId !== contractId)
    throw new OperationError(
      422,
      "The billing schedule body names a different contract",
    );
  return db.transaction(async (tx) => {
    await lockBillingKey(tx, context.tenantId, input.idempotencyKey);
    const [contract] = await tx
      .select()
      .from(c.contracts)
      .where(
        and(
          eq(c.contracts.tenantId, context.tenantId),
          eq(c.contracts.id, contractId),
        ),
      )
      .for("update");
    if (!contract) throw new OperationError(404, "Contract not found");
    if (contract.state !== "executed")
      throw new BillingRequestError(
        "Only an executed contract may have a billing schedule.",
      );

    const currency = currencyOf(contract.currency);
    const total: Money = { currency, amountMinor: contract.totalMinor };
    const schedule = buildBillingSchedule(total, input.terms);

    const existing = await tx
      .select()
      .from(c.billingMilestones)
      .where(
        and(
          eq(c.billingMilestones.tenantId, context.tenantId),
          eq(c.billingMilestones.contractId, contractId),
          // Change-order milestones are issued separately and live at
          // sequence 1000+, so they never count as the base schedule.
          ne(c.billingMilestones.kind, "change-order"),
        ),
      )
      .orderBy(asc(c.billingMilestones.sequence));
    if (existing.length > 0) {
      // A replay with the same body produces the identical deterministic
      // schedule, so it returns the stored rows instead of failing.
      const stored = existing.map(milestoneFromRow);
      const replay =
        stored.length === schedule.length &&
        stored.every(
          (milestone, index) =>
            canonicalMilestone(milestone) ===
            canonicalMilestone(schedule[index] as BillingMilestone),
        );
      if (!replay)
        throw new BillingRequestError(
          "A billing schedule already exists for this contract.",
        );
      return {
        contractId,
        currency,
        milestones: existing.map((row) => ({
          id: row.id,
          sequence: row.sequence,
          kind: row.kind,
          label: row.label,
          amount: {
            currency: currencyOf(row.currency),
            amountMinor: row.amountMinor,
          },
          trigger: row.trigger,
          accountingStatus: row.accountingStatus,
        })),
      };
    }

    const inserted = await tx
      .insert(c.billingMilestones)
      .values(
        schedule.map((milestone) => ({
          id: crypto.randomUUID(),
          tenantId: context.tenantId,
          contractId,
          sequence: milestone.sequence,
          kind: milestone.kind,
          label: milestone.label,
          amountMinor: milestone.amount.amountMinor,
          currency: milestone.amount.currency,
          trigger: milestone.trigger as unknown as Record<string, unknown>,
          changeOrderId: null,
          accountingStatus: "not-requested",
        })),
      )
      .returning();

    const updated = await tx
      .update(c.contracts)
      .set({ lockVersion: sql`${c.contracts.lockVersion} + 1` })
      .where(
        and(
          eq(c.contracts.tenantId, context.tenantId),
          eq(c.contracts.id, contractId),
          eq(c.contracts.lockVersion, contract.lockVersion),
        ),
      )
      .returning({ id: c.contracts.id });
    if (updated.length === 0)
      throw new OperationError(
        409,
        "This contract was updated concurrently. Retry.",
      );

    return {
      contractId,
      currency,
      milestones: inserted.map((row) => ({
        id: row.id,
        sequence: row.sequence,
        kind: row.kind,
        label: row.label,
        amount: {
          currency: currencyOf(row.currency),
          amountMinor: row.amountMinor,
        },
        trigger: row.trigger,
        accountingStatus: row.accountingStatus,
      })),
    };
  });
}

export interface ContractBillingView {
  readonly contractId: string;
  readonly currency: Currency;
  readonly milestones: readonly {
    readonly id: string;
    readonly sequence: number;
    readonly kind: string;
    readonly label: string;
    readonly amount: Money;
    readonly trigger: BillingTrigger;
    readonly eligibility: "eligible" | "not-eligible";
    readonly accounting: BillingAccountingState;
  }[];
  readonly summary: BillingSummary | null;
  readonly accountingConnected: boolean;
}

export async function getContractBilling(
  db: Database,
  context: Context,
  contractId: string,
): Promise<ContractBillingView> {
  if (!UUID.test(contractId))
    throw new OperationError(404, "Contract not found");
  const contract = await contractRow(db, context.tenantId, contractId);
  const facts = await billingFacts(db, context.tenantId, contract);
  const rows = await db
    .select()
    .from(c.billingMilestones)
    .where(
      and(
        eq(c.billingMilestones.tenantId, context.tenantId),
        eq(c.billingMilestones.contractId, contractId),
      ),
    )
    .orderBy(asc(c.billingMilestones.sequence));

  const receipts =
    rows.length === 0
      ? []
      : await db
          .select()
          .from(c.accountingReceipts)
          .where(
            and(
              eq(c.accountingReceipts.tenantId, context.tenantId),
              inArray(
                c.accountingReceipts.milestoneId,
                rows.map((row) => row.id),
              ),
            ),
          )
          .orderBy(
            asc(c.accountingReceipts.verifiedAt),
            asc(c.accountingReceipts.createdAt),
          );
  // Ascending order means the final write per milestone is its newest evidence.
  const newest = new Map<string, ReceiptRow>();
  for (const receipt of receipts) newest.set(receipt.milestoneId, receipt);

  const pairs = rows.map((row) => {
    const milestone = milestoneFromRow(row);
    const receipt = newest.get(row.id);
    const accounting: BillingAccountingState =
      receipt === undefined
        ? nonVerifiedState(row.accountingStatus)
        : applyAccountingReceipt(milestone, receiptFromRow(receipt));
    return { row, milestone, accounting };
  });

  const summary =
    pairs.length === 0
      ? null
      : summarizeBilling(
          pairs.map((pair) => ({
            milestone: pair.milestone,
            state: pair.accounting,
          })),
        );

  return {
    contractId,
    currency: currencyOf(contract.currency),
    milestones: pairs.map((pair) => ({
      id: pair.row.id,
      sequence: pair.row.sequence,
      kind: pair.row.kind,
      label: pair.row.label,
      amount: pair.milestone.amount,
      trigger: pair.milestone.trigger,
      eligibility: billingEligibility(pair.milestone, facts),
      accounting: pair.accounting,
    })),
    summary,
    accountingConnected: getAccountingPort() !== null,
  };
}

type ActionOutcome =
  | { readonly kind: "ok"; readonly value: Record<string, unknown> }
  | { readonly kind: "transient" };

function accountingFailure(error: unknown): never {
  if (error instanceof AccountingError) {
    if (error.code === "validation")
      throw new BillingRequestError(error.message);
    if (error.code === "conflict") throw new OperationError(409, error.message);
    if (error.code === "not-found")
      throw new OperationError(
        409,
        "The invoice could not be found in QuickBooks.",
      );
  }
  throw error;
}

async function customerForContract(
  tx: Database,
  context: Context,
  contract: typeof c.contracts.$inferSelect,
): Promise<AccountingCustomerRef> {
  const [customer] = await tx
    .select({ id: s.customers.id, name: s.customers.name })
    .from(p.proposals)
    .innerJoin(
      s.customers,
      and(
        eq(s.customers.tenantId, p.proposals.tenantId),
        eq(s.customers.id, p.proposals.customerId),
      ),
    )
    .where(
      and(
        eq(p.proposals.tenantId, context.tenantId),
        eq(p.proposals.id, contract.proposalId),
      ),
    );
  if (!customer)
    throw new BillingRequestError(
      "The contract is not linked to a billable customer.",
    );
  return {
    apexCustomerId: customer.id,
    externalId: null,
    displayName: customer.name,
  };
}

async function storeReceipt(
  tx: Database,
  context: Context,
  milestoneId: string,
  receipt: AccountingInvoiceReceipt,
) {
  await tx.insert(c.accountingReceipts).values({
    id: crypto.randomUUID(),
    tenantId: context.tenantId,
    milestoneId,
    source: receipt.source,
    externalInvoiceId: receipt.externalInvoiceId,
    status: receipt.status,
    totalMinor: receipt.totalMinor,
    paidMinor: receipt.paidMinor,
    currency: receipt.currency,
    documentType: receipt.documentType ?? null,
    verifiedAt: new Date(receipt.verifiedAt),
    recordedBy: context.userId,
  });
}

export async function billingMilestoneAction(
  db: Database,
  context: Context,
  milestoneId: string,
  raw: unknown,
): Promise<Record<string, unknown>> {
  manager(context);
  const input = parse(milestoneActionInput, raw);
  if (!UUID.test(milestoneId))
    throw new OperationError(404, "Billing milestone not found");

  const outcome = await db.transaction(async (tx): Promise<ActionOutcome> => {
    const dbtx = tx as unknown as Database;
    if (input.idempotencyKey)
      await lockBillingKey(
        tx,
        context.tenantId,
        `${input.action}:${input.idempotencyKey}`,
      );
    const [row] = await tx
      .select()
      .from(c.billingMilestones)
      .where(
        and(
          eq(c.billingMilestones.tenantId, context.tenantId),
          eq(c.billingMilestones.id, milestoneId),
        ),
      )
      .for("update");
    if (!row) throw new OperationError(404, "Billing milestone not found");
    const milestone = milestoneFromRow(row);
    const contract = await contractRow(dbtx, context.tenantId, row.contractId);
    const facts = await billingFacts(dbtx, context.tenantId, contract);

    if (input.action === "request-invoice") {
      if (billingEligibility(milestone, facts) !== "eligible")
        throw new BillingRequestError(
          "This billing milestone is not yet eligible for an invoice.",
        );
      if (row.accountingStatus === "verified") {
        const receipt = await latestReceipt(
          dbtx,
          context.tenantId,
          milestoneId,
        );
        if (!receipt)
          throw new OperationError(
            409,
            "Verified accounting evidence is missing for this milestone.",
          );
        return {
          kind: "ok",
          value: {
            milestoneId,
            queued: false,
            accounting: applyAccountingReceipt(
              milestone,
              receiptFromRow(receipt),
            ),
          },
        };
      }
      const port = getAccountingPort();
      if (port === null) {
        if (row.accountingStatus === "requested")
          return {
            kind: "ok",
            value: {
              milestoneId,
              queued: true,
              reason: "QuickBooks is not connected",
              accounting: { status: "requested" },
            },
          };
        const queued = await tx
          .update(c.billingMilestones)
          .set({ accountingStatus: "requested" })
          .where(
            and(
              eq(c.billingMilestones.tenantId, context.tenantId),
              eq(c.billingMilestones.id, milestoneId),
              inArray(c.billingMilestones.accountingStatus, [
                "not-requested",
                "unknown",
              ]),
            ),
          )
          .returning({ id: c.billingMilestones.id });
        if (queued.length === 0)
          throw new OperationError(
            409,
            "This milestone was updated concurrently. Retry.",
          );
        return {
          kind: "ok",
          value: {
            milestoneId,
            queued: true,
            reason: "QuickBooks is not connected",
            accounting: { status: "requested" },
          },
        };
      }

      const customer = await customerForContract(dbtx, context, contract);
      const request = buildInvoiceRequest({
        tenantId: context.tenantId,
        milestoneId,
        contractId: contract.id,
        sequence: row.sequence,
        label: row.label,
        amount: milestone.amount,
        customer,
        contractReference: contract.id.replace(/-/g, "").slice(0, 8),
      });

      let receipt: AccountingInvoiceReceipt;
      try {
        receipt = await port.createInvoice(request);
      } catch (error) {
        if (error instanceof AccountingError && error.code === "transient") {
          // Leave durable evidence of the uncertain attempt, then report 503.
          await tx
            .update(c.billingMilestones)
            .set({ accountingStatus: "unknown" })
            .where(
              and(
                eq(c.billingMilestones.tenantId, context.tenantId),
                eq(c.billingMilestones.id, milestoneId),
                inArray(c.billingMilestones.accountingStatus, [
                  "not-requested",
                  "requested",
                  "unknown",
                ]),
              ),
            );
          return { kind: "transient" };
        }
        return accountingFailure(error);
      }

      await storeReceipt(dbtx, context, milestoneId, receipt);
      const verified = await tx
        .update(c.billingMilestones)
        .set({ accountingStatus: "verified" })
        .where(
          and(
            eq(c.billingMilestones.tenantId, context.tenantId),
            eq(c.billingMilestones.id, milestoneId),
            inArray(c.billingMilestones.accountingStatus, [
              "not-requested",
              "requested",
              "unknown",
            ]),
          ),
        )
        .returning({ id: c.billingMilestones.id });
      if (verified.length === 0)
        throw new OperationError(
          409,
          "This milestone was updated concurrently. Retry.",
        );
      return {
        kind: "ok",
        value: {
          milestoneId,
          queued: false,
          accounting: applyAccountingReceipt(milestone, receipt),
        },
      };
    }

    // refresh-status: receipts are immutable evidence, so a refresh always
    // appends a new snapshot instead of ever rewriting an older one.
    const receipt = await latestReceipt(dbtx, context.tenantId, milestoneId);
    if (!receipt)
      throw new OperationError(409, "No invoice has been issued yet");
    const port = getAccountingPort();
    if (port === null)
      throw new OperationError(503, "QuickBooks is not connected");

    let latest: AccountingInvoiceReceipt;
    try {
      latest = await port.fetchInvoice(receipt.externalInvoiceId);
    } catch (error) {
      if (error instanceof AccountingError && error.code === "transient")
        return { kind: "transient" };
      return accountingFailure(error);
    }

    await storeReceipt(dbtx, context, milestoneId, latest);
    const verified = await tx
      .update(c.billingMilestones)
      .set({ accountingStatus: "verified" })
      .where(
        and(
          eq(c.billingMilestones.tenantId, context.tenantId),
          eq(c.billingMilestones.id, milestoneId),
        ),
      )
      .returning({ id: c.billingMilestones.id });
    if (verified.length === 0)
      throw new OperationError(
        409,
        "This milestone was updated concurrently. Retry.",
      );
    return {
      kind: "ok",
      value: {
        milestoneId,
        accounting: applyAccountingReceipt(milestone, latest),
      },
    };
  });

  if (outcome.kind === "transient")
    throw new OperationError(503, "Accounting is temporarily unavailable");
  return outcome.value;
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function body(request: Request) {
  return readJsonBody(request, {
    limit: 65536,
    keepBom: false,
    fail: (failure) =>
      failure === "unsupported-media-type"
        ? new OperationError(415, "Use application/json")
        : failure === "too-large"
          ? new OperationError(413, "Billing input exceeds 64 KiB")
          : failure === "missing"
            ? new OperationError(400, "Provide JSON details")
            : new OperationError(400, "Invalid JSON"),
  });
}

const idempotencyConstraints = new Set([
  "billing_milestones_tenant_id_contract_id_sequence_unique",
]);

function isIdempotencyConflict(error: unknown) {
  for (
    let e: unknown = error, depth = 0;
    e && typeof e === "object" && depth < 5;
    e = (e as { cause?: unknown }).cause, depth++
  ) {
    const { code, constraint } = e as { code?: unknown; constraint?: unknown };
    if (
      code === "23505" &&
      typeof constraint === "string" &&
      idempotencyConstraints.has(constraint)
    )
      return true;
  }
  return false;
}

export function billingErrorResponse(error: unknown): Response {
  const reply = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers: privateHeaders });
  if (error instanceof OperationError)
    return reply(error.message, error.status);
  if (error instanceof BillingRequestError || error instanceof BillingError)
    return reply(error.message, 422);
  if (error instanceof AccountingError && error.code === "validation")
    return reply(error.message, 422);
  if (error instanceof ZodError)
    return reply("Provide valid billing details", 422);
  if (isIdempotencyConflict(error))
    return reply("This billing request was already recorded", 409);
  reportServerError(error, { route: "billing", status: 503 });
  return reply("Billing is unavailable. Please retry.", 503);
}

export function handleContractBilling(request: Request, contractId: string) {
  return withDatabase(async () => {
    try {
      if (request.method !== "GET") assertSameOrigin(request);
      if (request.method !== "GET" && request.method !== "POST")
        throw new OperationError(405, "Method not allowed");
      const { db, context } = await authorize(request);
      const data =
        request.method === "GET"
          ? await getContractBilling(db, context, contractId)
          : await createBillingSchedule(
              db,
              context,
              contractId,
              await body(request),
            );
      return Response.json(data, {
        status: request.method === "GET" ? 200 : 201,
        headers: privateHeaders,
      });
    } catch (error) {
      return billingErrorResponse(error);
    }
  });
}

export function handleBillingMilestoneAction(
  request: Request,
  milestoneId: string,
) {
  return withDatabase(async () => {
    try {
      if (request.method !== "POST")
        throw new OperationError(405, "Method not allowed");
      assertSameOrigin(request);
      const { db, context } = await authorize(request);
      const data = await billingMilestoneAction(
        db,
        context,
        milestoneId,
        await body(request),
      );
      return Response.json(data, { headers: privateHeaders });
    } catch (error) {
      return billingErrorResponse(error);
    }
  });
}
