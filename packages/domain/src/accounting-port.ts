// QuickBooks (external accounting authority) port, mapping and deterministic fake.
// Apex never marks an invoice paid on its own: payments are reported by the provider.
import type { AccountingInvoiceReceipt } from "./billing.js";
import type { Currency, Money } from "./proposal.js";

export type { AccountingInvoiceReceipt };

export type AccountingErrorCode =
  "validation" | "conflict" | "transient" | "not-found";

/** Every rejected input or illegal provider transition surfaces as this class. */
export class AccountingError extends RangeError {
  readonly code: AccountingErrorCode;
  constructor(code: AccountingErrorCode, message: string) {
    super(message);
    this.name = "AccountingError";
    this.code = code;
  }
}

const DECIMAL_PATTERN = /^-?\d+\.\d{2}$/;

/** Integer cents to a fixed two-decimal string, without floating-point math. */
export function minorToDecimalString(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor))
    throw new AccountingError(
      "validation",
      "Amount must be a safe integer number of minor units.",
    );
  const negative = amountMinor < 0;
  const absolute = Math.abs(amountMinor);
  const whole = Math.floor(absolute / 100);
  const cents = absolute % 100;
  const fraction = cents < 10 ? `0${cents}` : String(cents);
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

/** Strict two-decimal string to integer cents; exact inverse of minorToDecimalString. */
export function decimalStringToMinor(s: string): number {
  if (typeof s !== "string" || !DECIMAL_PATTERN.test(s))
    throw new AccountingError(
      "validation",
      'Decimal amount must match "-?\\d+\\.\\d{2}".',
    );
  const negative = s.startsWith("-");
  const unsigned = negative ? s.slice(1) : s;
  const [wholeText, fractionText] = unsigned.split(".");
  const whole = Number(wholeText);
  const cents = Number(fractionText);
  if (!Number.isSafeInteger(whole))
    throw new AccountingError(
      "validation",
      "Decimal amount is outside the safe integer range.",
    );
  const total = whole * 100 + cents;
  if (!Number.isSafeInteger(total))
    throw new AccountingError(
      "validation",
      "Decimal amount is outside the safe integer range.",
    );
  if (total === 0) return 0;
  return negative ? -total : total;
}

export interface AccountingCustomerRef {
  readonly apexCustomerId: string;
  readonly externalId: string | null;
  readonly displayName: string;
}

export interface InvoiceRequestLine {
  readonly description: string;
  readonly amountMinor: number;
}

export interface InvoiceRequest {
  readonly idempotencyKey: string;
  readonly tenantId: string;
  readonly customer: AccountingCustomerRef;
  readonly milestoneId: string;
  readonly docNumber: string;
  readonly currency: Currency;
  readonly lines: readonly InvoiceRequestLine[];
  readonly memo: string;
}

export interface AccountingPort {
  createInvoice(req: InvoiceRequest): Promise<AccountingInvoiceReceipt>;
  fetchInvoice(externalInvoiceId: string): Promise<AccountingInvoiceReceipt>;
}

const CURRENCIES: readonly Currency[] = ["USD", "CAD", "EUR", "GBP"];

/** QuickBooks DocNumber is limited to 21 characters. */
export const DOC_NUMBER_MAX_LENGTH = 21;
export const LINE_DESCRIPTION_MAX_LENGTH = 4000;
export const MEMO_MAX_LENGTH = 1000;
export const CUSTOMER_NAME_MAX_LENGTH = 100;

function requireNonEmptyString(value: unknown, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0)
    throw new AccountingError(
      "validation",
      `${name} must be a non-empty string.`,
    );
}

function requireCurrency(value: unknown): asserts value is Currency {
  if (!CURRENCIES.includes(value as Currency))
    throw new AccountingError(
      "validation",
      `Currency must be one of ${CURRENCIES.join(", ")}.`,
    );
}

function requirePositiveMinor(value: unknown, name: string): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    throw new AccountingError(
      "validation",
      `${name} must be a positive safe integer number of minor units.`,
    );
}

export interface BuildInvoiceRequestInput {
  readonly tenantId: string;
  readonly milestoneId: string;
  readonly contractId: string;
  readonly sequence: number;
  readonly label: string;
  readonly amount: Money;
  readonly customer: AccountingCustomerRef;
  readonly contractReference: string;
}

/** Pure mapping from an Apex milestone amount to a provider invoice request. */
export function buildInvoiceRequest(
  input: BuildInvoiceRequestInput,
): InvoiceRequest {
  requireNonEmptyString(input.tenantId, "tenantId");
  requireNonEmptyString(input.milestoneId, "milestoneId");
  requireNonEmptyString(input.contractId, "contractId");
  requireNonEmptyString(input.contractReference, "contractReference");
  if (!Number.isSafeInteger(input.sequence) || input.sequence <= 0)
    throw new AccountingError(
      "validation",
      "sequence must be a positive safe integer.",
    );
  const amountMinor = input.amount.amountMinor;
  if (typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor))
    throw new AccountingError(
      "validation",
      "Milestone amount must be a positive safe integer number of minor units.",
    );
  if (amountMinor < 0)
    throw new AccountingError(
      "validation",
      "Credit memos are issued in accounting; Apex does not create them",
    );
  requirePositiveMinor(amountMinor, "Milestone amount");
  requireCurrency(input.amount.currency);

  const docNumber = `APX-${input.contractReference}-${input.sequence}`;
  if (docNumber.length > DOC_NUMBER_MAX_LENGTH)
    throw new AccountingError(
      "validation",
      `DocNumber must be at most ${DOC_NUMBER_MAX_LENGTH} characters.`,
    );

  requireNonEmptyString(input.label, "label");
  if (input.label.length > LINE_DESCRIPTION_MAX_LENGTH)
    throw new AccountingError(
      "validation",
      `Line description must be at most ${LINE_DESCRIPTION_MAX_LENGTH} characters.`,
    );

  const memo = `Milestone ${input.sequence}: ${input.contractId}`;
  if (memo.length > MEMO_MAX_LENGTH)
    throw new AccountingError(
      "validation",
      `Memo must be at most ${MEMO_MAX_LENGTH} characters.`,
    );

  const request: InvoiceRequest = {
    idempotencyKey: `invoice:${input.tenantId}:${input.milestoneId}`,
    tenantId: input.tenantId,
    customer: {
      apexCustomerId: input.customer.apexCustomerId,
      externalId: input.customer.externalId,
      displayName: input.customer.displayName,
    },
    milestoneId: input.milestoneId,
    docNumber,
    currency: input.amount.currency,
    lines: [
      { description: input.label, amountMinor: input.amount.amountMinor },
    ],
    memo,
  };
  validateInvoiceRequest(request);
  return request;
}

/** Validates every provider-bound field before any network call is made. */
export function validateInvoiceRequest(req: InvoiceRequest): void {
  requireNonEmptyString(req.idempotencyKey, "idempotencyKey");
  requireNonEmptyString(req.tenantId, "tenantId");
  requireNonEmptyString(req.milestoneId, "milestoneId");
  requireNonEmptyString(req.docNumber, "docNumber");
  if (req.docNumber.length > DOC_NUMBER_MAX_LENGTH)
    throw new AccountingError(
      "validation",
      `DocNumber must be at most ${DOC_NUMBER_MAX_LENGTH} characters.`,
    );
  requireCurrency(req.currency);

  if (req.customer === null || typeof req.customer !== "object")
    throw new AccountingError("validation", "customer is required.");
  requireNonEmptyString(req.customer.apexCustomerId, "customer.apexCustomerId");
  if (
    req.customer.externalId !== null &&
    (typeof req.customer.externalId !== "string" ||
      req.customer.externalId.trim().length === 0)
  )
    throw new AccountingError(
      "validation",
      "customer.externalId must be null or a non-empty string.",
    );
  requireNonEmptyString(req.customer.displayName, "customer.displayName");
  if (req.customer.displayName.length > CUSTOMER_NAME_MAX_LENGTH)
    throw new AccountingError(
      "validation",
      `customer.displayName must be at most ${CUSTOMER_NAME_MAX_LENGTH} characters.`,
    );

  if (typeof req.memo !== "string")
    throw new AccountingError("validation", "memo must be a string.");
  if (req.memo.length > MEMO_MAX_LENGTH)
    throw new AccountingError(
      "validation",
      `Memo must be at most ${MEMO_MAX_LENGTH} characters.`,
    );

  if (!Array.isArray(req.lines) || req.lines.length === 0)
    throw new AccountingError(
      "validation",
      "Invoice must have at least one line.",
    );
  let total = 0;
  for (const [index, line] of req.lines.entries()) {
    if (line === null || typeof line !== "object")
      throw new AccountingError("validation", `lines[${index}] is required.`);
    if (typeof line.description !== "string")
      throw new AccountingError(
        "validation",
        `lines[${index}].description must be a string.`,
      );
    if (line.description.length > LINE_DESCRIPTION_MAX_LENGTH)
      throw new AccountingError(
        "validation",
        `lines[${index}].description must be at most ${LINE_DESCRIPTION_MAX_LENGTH} characters.`,
      );
    requirePositiveMinor(line.amountMinor, `lines[${index}].amountMinor`);
    total += line.amountMinor;
  }
  if (!Number.isSafeInteger(total))
    throw new AccountingError(
      "validation",
      "Invoice total is outside the safe integer range.",
    );
}

/** Sorted-key JSON so structurally identical requests compare equal. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${entries.join(",")}}`;
}

interface FakeInvoiceRecord {
  readonly payload: string;
  readonly request: InvoiceRequest;
  readonly receipt: AccountingInvoiceReceipt;
  paidMinor: number;
  status: "open" | "paid" | "void";
}

/** In-memory deterministic provider for tests and local development. */
export class FakeAccountingAdapter implements AccountingPort {
  private readonly clock: () => string;
  private readonly byKey = new Map<string, FakeInvoiceRecord>();
  private readonly byId = new Map<string, FakeInvoiceRecord>();
  private nextNumber = 1;
  private failNextCall = false;

  constructor(options: { readonly clock: () => string }) {
    if (typeof options?.clock !== "function")
      throw new AccountingError("validation", "clock must be a function.");
    this.clock = options.clock;
  }

  private consumeFailure(): void {
    if (this.failNextCall) {
      this.failNextCall = false;
      throw new AccountingError(
        "transient",
        "Simulated transient provider failure.",
      );
    }
  }

  private toReceipt(record: FakeInvoiceRecord): AccountingInvoiceReceipt {
    return {
      source: "fake",
      externalInvoiceId: record.receipt.externalInvoiceId,
      status: record.status,
      totalMinor: record.receipt.totalMinor,
      paidMinor: record.paidMinor,
      currency: record.receipt.currency,
      verifiedAt: this.clock(),
      documentType: "invoice",
    };
  }

  private requireRecord(externalInvoiceId: string): FakeInvoiceRecord {
    const record = this.byId.get(externalInvoiceId);
    if (record === undefined)
      throw new AccountingError(
        "not-found",
        `Invoice ${externalInvoiceId} was not found.`,
      );
    return record;
  }

  async createInvoice(req: InvoiceRequest): Promise<AccountingInvoiceReceipt> {
    this.consumeFailure();
    validateInvoiceRequest(req);
    const payload = canonicalJson(req);
    const existing = this.byKey.get(req.idempotencyKey);
    if (existing !== undefined) {
      if (existing.payload !== payload)
        throw new AccountingError(
          "conflict",
          `Idempotency key ${req.idempotencyKey} was already used with a different payload.`,
        );
      return this.toReceipt(existing);
    }
    const externalInvoiceId = `fake-inv-${this.nextNumber}`;
    this.nextNumber += 1;
    const totalMinor = req.lines.reduce(
      (sum, line) => sum + line.amountMinor,
      0,
    );
    const record: FakeInvoiceRecord = {
      payload,
      request: req,
      receipt: {
        source: "fake",
        externalInvoiceId,
        status: "open",
        totalMinor,
        paidMinor: 0,
        currency: req.currency,
        verifiedAt: this.clock(),
      },
      paidMinor: 0,
      status: "open",
    };
    this.byKey.set(req.idempotencyKey, record);
    this.byId.set(externalInvoiceId, record);
    return this.toReceipt(record);
  }

  async fetchInvoice(
    externalInvoiceId: string,
  ): Promise<AccountingInvoiceReceipt> {
    this.consumeFailure();
    return this.toReceipt(this.requireRecord(externalInvoiceId));
  }

  /** Test helper: provider-reported payment against an open invoice. */
  recordPayment(externalInvoiceId: string, amountMinor: number): void {
    const record = this.requireRecord(externalInvoiceId);
    if (record.status === "void")
      throw new AccountingError(
        "conflict",
        `Invoice ${externalInvoiceId} is void and cannot receive payment.`,
      );
    requirePositiveMinor(amountMinor, "Payment amount");
    record.paidMinor += amountMinor;
    record.status =
      record.paidMinor >= record.receipt.totalMinor ? "paid" : "open";
  }

  /** Test helper: provider-issued void. */
  voidInvoice(externalInvoiceId: string): void {
    const record = this.requireRecord(externalInvoiceId);
    record.status = "void";
  }

  /** Test helper: the next provider call fails once with a transient error. */
  failNext(code: "transient"): void {
    if (code !== "transient")
      throw new AccountingError(
        "validation",
        'failNext only supports "transient".',
      );
    this.failNextCall = true;
  }
}

export type ReconcileResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "amount-mismatch" | "currency-mismatch" | "voided";
    };

/** Compares an Apex expectation against provider-verified evidence. */
export function reconcileReceipt(
  expected: { readonly amount: Money },
  receipt: AccountingInvoiceReceipt,
): ReconcileResult {
  if (receipt.status === "void") return { ok: false, reason: "voided" };
  if (receipt.currency !== expected.amount.currency)
    return { ok: false, reason: "currency-mismatch" };
  if (receipt.totalMinor !== expected.amount.amountMinor)
    return { ok: false, reason: "amount-mismatch" };
  return { ok: true };
}
