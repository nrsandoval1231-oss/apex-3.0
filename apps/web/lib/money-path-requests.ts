/**
 * Zod request schemas for the contract, change-order and billing API.
 *
 * Pure and deterministic: these schemas only validate client payloads and map
 * them to the pure domain types. No I/O, no clock and no randomness lives here;
 * the server supplies identities, timestamps and the signer IP address.
 *
 * Money is integer minor units (cents). Every object is strict so unknown
 * fields (for example a client-supplied `ipAddress`) are rejected outright.
 */
import { z } from "zod";
import type { Currency, Money } from "../../../packages/domain/src/proposal.js";
import type { AcceptanceMethod } from "../../../packages/domain/src/contract.js";
import type { ChangeOrderLine } from "../../../packages/domain/src/change-order.js";

/** Intentional, customer-safe request rejection; never a generic RangeError. */
export class MoneyPathRequestError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "MoneyPathRequestError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const LINE_ID = /^[A-Za-z0-9_-]+$/;
const CURRENCIES: readonly string[] = ["USD", "CAD", "EUR", "GBP"];

const uuid = () =>
  z.string().regex(UUID, "must be a lowercase UUID").describe("UUID");

const sha256 = () =>
  z.string().regex(SHA256_HEX, "must be 64 lowercase hexadecimal characters");

const isoUtc = () =>
  z
    .string()
    .regex(ISO_UTC, "must be an ISO-8601 UTC timestamp ending in Z")
    .refine(
      (value) => Number.isFinite(Date.parse(value)),
      "must be a real calendar instant",
    );

const positiveSafeInteger = () =>
  z
    .number()
    .refine(
      (value) => Number.isSafeInteger(value) && value > 0,
      "must be a positive safe integer of minor units",
    );

const optionalText = (max: number) => z.string().trim().min(1).max(max);

// 1. Create a contract from an approved proposal version.
export const createContractRequest = z
  .object({
    idempotencyKey: uuid(),
    proposalId: uuid(),
    versionId: uuid(),
    termsRevision: optionalText(100),
  })
  .strict();

export type CreateContractRequest = z.infer<typeof createContractRequest>;

// 2. Record customer acceptance. The server fills the signer IP address.
export const executeContractRequest = z
  .object({
    idempotencyKey: uuid(),
    signerName: optionalText(200),
    signerEmail: z.string().trim().max(254).pipe(z.email()).nullable(),
    method: z.enum(["click-accept", "e-sign", "wet-ink-upload"]),
    acceptedAt: isoUtc(),
    contentHash: sha256(),
    evidenceSha256: sha256().nullable(),
  })
  .strict()
  .refine(
    (value) => value.method === "click-accept" || value.evidenceSha256 !== null,
    {
      message:
        "e-sign and wet-ink-upload require a 64-character evidence digest",
      path: ["evidenceSha256"],
    },
  );

export type ExecuteContractRequest = z.infer<typeof executeContractRequest>;

// 3. Void a contract with a documented reason.
export const voidContractRequest = z
  .object({
    idempotencyKey: uuid(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export type VoidContractRequest = z.infer<typeof voidContractRequest>;

// 4. One change-order line. `kind` decides the sign; amounts stay positive.
export const changeOrderLineInput = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(LINE_ID, "must match [A-Za-z0-9_-]"),
    description: optionalText(500),
    kind: z.enum(["add", "credit"]),
    amountMinor: positiveSafeInteger(),
  })
  .strict();

export type ChangeOrderLineInput = z.infer<typeof changeOrderLineInput>;

const changeOrderLines = z
  .array(changeOrderLineInput)
  .min(1)
  .max(100)
  .refine(
    (lines) => new Set(lines.map((line) => line.id)).size === lines.length,
    "change-order line ids must be unique",
  );

// 5. Create a change order with at least one line.
export const createChangeOrderRequest = z
  .object({
    idempotencyKey: uuid(),
    contractId: uuid(),
    reason: optionalText(1000),
    lines: changeOrderLines,
  })
  .strict();

export type CreateChangeOrderRequest = z.infer<typeof createChangeOrderRequest>;

// 6. Edit a draft change order's reason and/or lines.
export const editChangeOrderRequest = z
  .object({
    idempotencyKey: uuid(),
    reason: optionalText(1000).optional(),
    lines: changeOrderLines.optional(),
  })
  .strict()
  .refine((value) => value.reason !== undefined || value.lines !== undefined, {
    message: "provide at least one of reason or lines",
    path: ["reason"],
  });

export type EditChangeOrderRequest = z.infer<typeof editChangeOrderRequest>;

// 7. Workflow transition, discriminated on the target state.
const noExtra = <T extends string>(to: T) =>
  z.object({ to: z.literal(to) }).strict();

export const transitionChangeOrderRequest = z.discriminatedUnion("to", [
  noExtra("internal-review"),
  noExtra("approved"),
  noExtra("draft"),
  noExtra("rejected"),
  noExtra("voided"),
  z
    .object({
      to: z.literal("customer-accepted"),
      signerName: optionalText(200),
      acceptedAt: isoUtc(),
      contentHash: sha256(),
    })
    .strict(),
]);

export type TransitionChangeOrderRequest = z.infer<
  typeof transitionChangeOrderRequest
>;

// 8. Billing schedule terms.
const percentBasis = z
  .object({
    type: z.literal("percent"),
    bps: z.number().int().min(1).max(10_000),
  })
  .strict();

const fixedBasis = z
  .object({
    type: z.literal("fixed"),
    amountMinor: positiveSafeInteger(),
  })
  .strict();

const billingBasis = z.discriminatedUnion("type", [percentBasis, fixedBasis]);

const billingTrigger = z.discriminatedUnion("type", [
  z.object({ type: z.literal("contract-executed") }).strict(),
  z
    .object({
      type: z.literal("milestone-complete"),
      projectMilestoneId: uuid(),
    })
    .strict(),
  z.object({ type: z.literal("substantial-completion") }).strict(),
]);

export const billingTermInput = z
  .object({
    id: z.string().trim().min(1).max(100),
    kind: z.enum(["deposit", "progress", "final"]),
    label: optionalText(120),
    basis: billingBasis,
    trigger: billingTrigger,
  })
  .strict();

export type BillingTermInput = z.infer<typeof billingTermInput>;

export const billingScheduleRequest = z
  .object({
    idempotencyKey: uuid(),
    contractId: uuid(),
    terms: z
      .array(billingTermInput)
      .min(1)
      .max(20)
      .refine(
        (terms) => new Set(terms.map((term) => term.id)).size === terms.length,
        "billing term ids must be unique",
      ),
  })
  .strict();

export type BillingScheduleRequest = z.infer<typeof billingScheduleRequest>;

/** Maps parsed acceptance evidence to the domain signer record. */
export function toSignerEvidence(
  request: ExecuteContractRequest,
  ipAddress: string | null,
): {
  readonly signerName: string;
  readonly signerEmail: string | null;
  readonly method: AcceptanceMethod;
  readonly acceptedAt: string;
  readonly contentHash: string;
  readonly evidenceSha256: string | null;
  readonly ipAddress: string | null;
} {
  if (ipAddress !== null && !ipAddress.trim())
    throw new MoneyPathRequestError(
      "Signer IP address must be non-empty text or null.",
    );
  const method: AcceptanceMethod = request.method;
  return {
    signerName: request.signerName,
    signerEmail: request.signerEmail,
    method,
    acceptedAt: request.acceptedAt,
    contentHash: request.contentHash,
    evidenceSha256: request.evidenceSha256,
    ipAddress: ipAddress === null ? null : ipAddress.trim(),
  };
}

/** Maps parsed lines to domain lines, attaching the contract currency. */
export function toChangeOrderLines(
  lines: readonly ChangeOrderLineInput[],
  currency: Currency,
): ChangeOrderLine[] {
  if (!CURRENCIES.includes(currency))
    throw new MoneyPathRequestError(
      "Change-order currency must be USD, CAD, EUR or GBP.",
    );
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 100)
    throw new MoneyPathRequestError(
      "A change order requires between 1 and 100 lines.",
    );
  const ids = new Set<string>();
  return lines.map((line) => {
    if (!Number.isSafeInteger(line.amountMinor) || line.amountMinor <= 0)
      throw new MoneyPathRequestError(
        "Change-order line amounts must be positive safe integer minor units.",
      );
    if (ids.has(line.id))
      throw new MoneyPathRequestError(
        `Duplicate change-order line identity "${line.id}".`,
      );
    ids.add(line.id);
    const amount: Money = { currency, amountMinor: line.amountMinor };
    return {
      id: line.id,
      description: line.description,
      kind: line.kind,
      amount,
    };
  });
}
