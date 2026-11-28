// Strict boundary validation for proposal price evidence.
// The shape mirrors exactly what packages/domain/src/proposal.ts reads from
// `snapshot.pricing.value`: a revision-pinned set of effective-dated records.
import { z } from "zod";

/** Rejected price evidence. Extends RangeError so callers can classify it as input. */
export class PriceEvidenceInputError extends RangeError {
  readonly zodError: z.ZodError;
  constructor(message: string, zodError: z.ZodError) {
    super(message);
    this.name = "PriceEvidenceInputError";
    this.zodError = zodError;
  }
}

const MAX_TEXT = 10000;
const MAX_REVISION = 100;
const MAX_RECORD_ID = 64;
const MAX_RECORDS = 500;
// Same accepted format as the domain's dateValue: a UTC calendar date, optionally
// followed by a whole-second (or millisecond) UTC time.
const ISO_UTC_DATE = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z)?$/;

/** Non-empty, bounded text that is not pure whitespace; never trimmed in place. */
const requiredText = (max: number, label: string) =>
  z
    .string()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`)
    .refine((value) => value.trim().length > 0, {
      message: `${label} must not be blank`,
    });

const isoUtcDate = (label: string) =>
  z
    .string()
    .regex(ISO_UTC_DATE, `${label} must be an ISO UTC date`)
    .refine(
      (value) => {
        const parsed = Date.parse(value);
        return (
          Number.isFinite(parsed) &&
          new Date(parsed).toISOString().slice(0, 10) === value.slice(0, 10)
        );
      },
      { message: `${label} is not a calendar date` },
    );

export const priceEvidenceSource = z
  .object({
    module: requiredText(MAX_TEXT, "Source module"),
    recordId: requiredText(MAX_TEXT, "Source record id"),
    revision: requiredText(MAX_TEXT, "Source revision"),
    provenance: requiredText(MAX_TEXT, "Source provenance"),
    effectiveFrom: isoUtcDate("Effective-from date").optional(),
    effectiveTo: isoUtcDate("Effective-to date").optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.effectiveFrom || !value.effectiveTo) return;
    const from = Date.parse(value.effectiveFrom);
    const to =
      Date.parse(value.effectiveTo) +
      (value.effectiveTo.length === 10 ? 86399999 : 0);
    if (to < from)
      ctx.addIssue({
        code: "custom",
        path: ["effectiveTo"],
        message: "Source effective-date interval is inverted",
      });
  });

export const priceMoney = z
  .object({
    currency: z.enum(["USD", "CAD", "EUR", "GBP"]),
    amountMinor: z
      .number()
      .refine(Number.isSafeInteger, {
        message: "Price amount must be integer minor units",
      })
      .refine((value) => value >= 0, {
        message: "Price amount must not be negative",
      }),
  })
  .strict();

export const priceEvidenceRecord = z
  .object({
    id: requiredText(MAX_RECORD_ID, "Price record id"),
    amount: priceMoney,
    source: priceEvidenceSource,
  })
  .strict();

export const priceEvidenceInput = z
  .object({
    revision: requiredText(MAX_REVISION, "Price revision"),
    records: z
      .array(priceEvidenceRecord)
      .min(1, "At least one price record is required")
      .max(MAX_RECORDS, `At most ${MAX_RECORDS} price records are allowed`),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.records.forEach((record, index) => {
      if (seen.has(record.id))
        ctx.addIssue({
          code: "custom",
          path: ["records", index, "id"],
          message: `Duplicate price record id: ${record.id}`,
        });
      seen.add(record.id);
    });
  });

export type PriceEvidenceSourceInput = z.infer<typeof priceEvidenceSource>;
export type PriceMoneyInput = z.infer<typeof priceMoney>;
export type PriceEvidenceRecordInput = z.infer<typeof priceEvidenceRecord>;
export type PriceEvidenceInput = z.infer<typeof priceEvidenceInput>;

function describe(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid proposal price evidence";
  const path = issue.path.length ? `${issue.path.join(".")}: ` : "";
  return `Invalid proposal price evidence: ${path}${issue.message}`;
}

/** Parse untrusted price evidence, throwing {@link PriceEvidenceInputError}. */
export function parsePriceEvidenceInput(value: unknown): PriceEvidenceInput {
  const parsed = priceEvidenceInput.safeParse(value);
  if (!parsed.success)
    throw new PriceEvidenceInputError(describe(parsed.error), parsed.error);
  return parsed.data;
}
