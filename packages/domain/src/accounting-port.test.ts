import { describe, expect, it } from "vitest";
import {
  AccountingError,
  FakeAccountingAdapter,
  buildInvoiceRequest,
  decimalStringToMinor,
  minorToDecimalString,
  reconcileReceipt,
  validateInvoiceRequest,
} from "./accounting-port.js";
import type {
  AccountingInvoiceReceipt,
  BuildInvoiceRequestInput,
  InvoiceRequest,
} from "./accounting-port.js";

const CLOCK = "2026-01-01T00:00:00.000Z";

function makeInput(
  overrides: Partial<BuildInvoiceRequestInput> = {},
): BuildInvoiceRequestInput {
  return {
    tenantId: "tenant-1",
    milestoneId: "milestone-1",
    contractId: "contract-1",
    sequence: 1,
    label: "Deposit",
    amount: { currency: "USD", amountMinor: 50_000 },
    customer: {
      apexCustomerId: "cust-1",
      externalId: null,
      displayName: "Ada Lovelace",
    },
    contractReference: "C-100",
    ...overrides,
  };
}

function makeReceipt(
  overrides: Partial<AccountingInvoiceReceipt> = {},
): AccountingInvoiceReceipt {
  return {
    source: "fake",
    externalInvoiceId: "fake-inv-9",
    status: "open",
    totalMinor: 50_000,
    paidMinor: 0,
    currency: "USD",
    verifiedAt: CLOCK,
    ...overrides,
  };
}

function makeAdapter(): FakeAccountingAdapter {
  return new FakeAccountingAdapter({ clock: () => CLOCK });
}

describe("minorToDecimalString", () => {
  it("formats integer minor units with exactly two decimals", () => {
    expect(minorToDecimalString(12_345)).toBe("123.45");
    expect(minorToDecimalString(-5)).toBe("-0.05");
    expect(minorToDecimalString(0)).toBe("0.00");
    expect(minorToDecimalString(100)).toBe("1.00");
    expect(minorToDecimalString(5)).toBe("0.05");
    expect(minorToDecimalString(-100)).toBe("-1.00");
    expect(minorToDecimalString(99)).toBe("0.99");
    expect(minorToDecimalString(-12_345)).toBe("-123.45");
  });

  it("rejects non-integer or unsafe amounts", () => {
    expect(() => minorToDecimalString(1.5)).toThrow(AccountingError);
    expect(() => minorToDecimalString(Number.NaN)).toThrow(AccountingError);
    expect(() => minorToDecimalString(Number.POSITIVE_INFINITY)).toThrow(
      AccountingError,
    );
    expect(() => minorToDecimalString(Number.MAX_SAFE_INTEGER + 1)).toThrow(
      AccountingError,
    );
  });
});

describe("decimalStringToMinor", () => {
  it("parses strict two-decimal strings exactly", () => {
    expect(decimalStringToMinor("123.45")).toBe(12_345);
    expect(decimalStringToMinor("-0.05")).toBe(-5);
    expect(decimalStringToMinor("0.00")).toBe(0);
    expect(decimalStringToMinor("-0.00")).toBe(0);
    expect(decimalStringToMinor("1.00")).toBe(100);
    expect(decimalStringToMinor("0.99")).toBe(99);
    expect(decimalStringToMinor("-123.45")).toBe(-12_345);
    expect(decimalStringToMinor("007.00")).toBe(700);
  });

  it("round-trips through minorToDecimalString", () => {
    for (const value of [
      0, 1, -1, 99, -99, 100, 12_345, -9_876_543, 900_719_925_474_099,
    ]) {
      expect(decimalStringToMinor(minorToDecimalString(value))).toBe(value);
    }
  });

  it("rejects anything not matching the strict pattern", () => {
    for (const bad of [
      "1",
      "1.0",
      "1.000",
      ".05",
      "1.",
      "1,00",
      " 1.00",
      "1.00 ",
      "+1.00",
      "1.00USD",
      "",
      "abc",
      "-",
      "--1.00",
    ]) {
      expect(() => decimalStringToMinor(bad)).toThrow(AccountingError);
    }
  });

  it("rejects values outside the safe integer range", () => {
    expect(() => decimalStringToMinor("90071992547410.00")).toThrow(
      AccountingError,
    );
    expect(() => decimalStringToMinor("99999999999999999999.00")).toThrow(
      AccountingError,
    );
  });
});

describe("buildInvoiceRequest", () => {
  it("maps every field deterministically", () => {
    const request = buildInvoiceRequest(makeInput());
    expect(request).toEqual({
      idempotencyKey: "invoice:tenant-1:milestone-1",
      tenantId: "tenant-1",
      customer: {
        apexCustomerId: "cust-1",
        externalId: null,
        displayName: "Ada Lovelace",
      },
      milestoneId: "milestone-1",
      docNumber: "APX-C-100-1",
      currency: "USD",
      lines: [{ description: "Deposit", amountMinor: 50_000 }],
      memo: "Milestone 1: contract-1",
    });
  });

  it("allows a 21-character doc number and rejects 22", () => {
    const ok = buildInvoiceRequest(
      makeInput({ contractReference: "A".repeat(15), sequence: 1 }),
    );
    expect(ok.docNumber).toHaveLength(21);
    expect(() =>
      buildInvoiceRequest(
        makeInput({ contractReference: "A".repeat(16), sequence: 1 }),
      ),
    ).toThrow(AccountingError);
  });

  it("allows a 4000-character description and rejects 4001", () => {
    expect(() =>
      buildInvoiceRequest(makeInput({ label: "x".repeat(4000) })),
    ).not.toThrow();
    expect(() =>
      buildInvoiceRequest(makeInput({ label: "x".repeat(4001) })),
    ).toThrow(AccountingError);
  });

  it("allows a 100-character customer name and rejects 101", () => {
    const customer = {
      apexCustomerId: "cust-1",
      externalId: "qb-1",
      displayName: "N".repeat(100),
    };
    expect(() => buildInvoiceRequest(makeInput({ customer }))).not.toThrow();
    expect(() =>
      buildInvoiceRequest(
        makeInput({ customer: { ...customer, displayName: "N".repeat(101) } }),
      ),
    ).toThrow(AccountingError);
  });

  it("rejects a memo longer than 1000 characters", () => {
    expect(() =>
      buildInvoiceRequest(makeInput({ contractId: "c".repeat(1000) })),
    ).toThrow(AccountingError);
  });

  it("rejects non-positive or unsafe amounts", () => {
    for (const amountMinor of [
      0,
      1.5,
      Number.NaN,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() =>
        buildInvoiceRequest(
          makeInput({ amount: { currency: "USD", amountMinor } }),
        ),
      ).toThrow(AccountingError);
    }
    expect(() =>
      buildInvoiceRequest(
        makeInput({ amount: { currency: "USD", amountMinor: -1 } }),
      ),
    ).toThrow(
      "Credit memos are issued in accounting; Apex does not create them",
    );
  });

  it("rejects an empty or whitespace line description", () => {
    for (const label of ["", "   ", "\t\n"]) {
      expect(() => buildInvoiceRequest(makeInput({ label }))).toThrow(
        AccountingError,
      );
      expect(() => buildInvoiceRequest(makeInput({ label }))).toThrow(
        /non-empty/,
      );
    }
  });

  it("rejects empty identity fields and bad sequence", () => {
    expect(() => buildInvoiceRequest(makeInput({ tenantId: " " }))).toThrow(
      AccountingError,
    );
    expect(() => buildInvoiceRequest(makeInput({ milestoneId: "" }))).toThrow(
      AccountingError,
    );
    expect(() => buildInvoiceRequest(makeInput({ contractId: "" }))).toThrow(
      AccountingError,
    );
    expect(() =>
      buildInvoiceRequest(makeInput({ contractReference: "" })),
    ).toThrow(AccountingError);
    expect(() => buildInvoiceRequest(makeInput({ sequence: 0 }))).toThrow(
      AccountingError,
    );
    expect(() => buildInvoiceRequest(makeInput({ sequence: 1.5 }))).toThrow(
      AccountingError,
    );
  });

  it("rejects an empty customer display name", () => {
    expect(() =>
      buildInvoiceRequest(
        makeInput({
          customer: {
            apexCustomerId: "cust-1",
            externalId: null,
            displayName: "   ",
          },
        }),
      ),
    ).toThrow(AccountingError);
  });
});

describe("validateInvoiceRequest", () => {
  it("accepts a request built by buildInvoiceRequest", () => {
    expect(() =>
      validateInvoiceRequest(buildInvoiceRequest(makeInput())),
    ).not.toThrow();
  });

  it("rejects missing identity and oversized doc numbers", () => {
    const base = buildInvoiceRequest(makeInput());
    expect(() =>
      validateInvoiceRequest({ ...base, idempotencyKey: "" }),
    ).toThrow(AccountingError);
    expect(() => validateInvoiceRequest({ ...base, tenantId: " " })).toThrow(
      AccountingError,
    );
    expect(() => validateInvoiceRequest({ ...base, milestoneId: "" })).toThrow(
      AccountingError,
    );
    expect(() => validateInvoiceRequest({ ...base, docNumber: "" })).toThrow(
      AccountingError,
    );
    expect(() =>
      validateInvoiceRequest({ ...base, docNumber: "D".repeat(22) }),
    ).toThrow(AccountingError);
  });

  it("rejects invalid currency and customer fields", () => {
    const base = buildInvoiceRequest(makeInput());
    expect(() =>
      validateInvoiceRequest({
        ...base,
        currency: "JPY" as unknown as InvoiceRequest["currency"],
      }),
    ).toThrow(AccountingError);
    expect(() =>
      validateInvoiceRequest({
        ...base,
        customer: null as unknown as InvoiceRequest["customer"],
      }),
    ).toThrow(AccountingError);
    expect(() =>
      validateInvoiceRequest({
        ...base,
        customer: { apexCustomerId: "", externalId: null, displayName: "A" },
      }),
    ).toThrow(AccountingError);
    expect(() =>
      validateInvoiceRequest({
        ...base,
        customer: { apexCustomerId: "c", externalId: "", displayName: "A" },
      }),
    ).toThrow(AccountingError);
    expect(() =>
      validateInvoiceRequest({
        ...base,
        customer: { apexCustomerId: "c", externalId: null, displayName: " " },
      }),
    ).toThrow(AccountingError);
    expect(() =>
      validateInvoiceRequest({
        ...base,
        customer: {
          apexCustomerId: "c",
          externalId: null,
          displayName: "N".repeat(101),
        },
      }),
    ).toThrow(AccountingError);
  });

  it("rejects bad memo, empty lines and bad line fields", () => {
    const base = buildInvoiceRequest(makeInput());
    expect(() =>
      validateInvoiceRequest({ ...base, memo: "m".repeat(1001) }),
    ).toThrow(AccountingError);
    expect(() => validateInvoiceRequest({ ...base, lines: [] })).toThrow(
      AccountingError,
    );
    expect(() =>
      validateInvoiceRequest({
        ...base,
        lines: [{ description: "x", amountMinor: 0 }],
      }),
    ).toThrow(AccountingError);
    expect(() =>
      validateInvoiceRequest({
        ...base,
        lines: [{ description: "x", amountMinor: -5 }],
      }),
    ).toThrow(AccountingError);
    expect(() =>
      validateInvoiceRequest({
        ...base,
        lines: [{ description: "x".repeat(4001), amountMinor: 100 }],
      }),
    ).toThrow(AccountingError);
    expect(() =>
      validateInvoiceRequest({
        ...base,
        lines: [null as unknown as InvoiceRequest["lines"][number]],
      }),
    ).toThrow(AccountingError);
  });
});

describe("AccountingError", () => {
  it("extends RangeError and exposes a code", () => {
    const error = new AccountingError("conflict", "boom");
    expect(error).toBeInstanceOf(RangeError);
    expect(error).toBeInstanceOf(AccountingError);
    expect(error.name).toBe("AccountingError");
    expect(error.code).toBe("conflict");
    expect(error.message).toBe("boom");
  });
});

describe("FakeAccountingAdapter", () => {
  it("creates sequential deterministic invoices", async () => {
    const adapter = makeAdapter();
    const first = await adapter.createInvoice(buildInvoiceRequest(makeInput()));
    expect(first).toEqual({
      source: "fake",
      externalInvoiceId: "fake-inv-1",
      status: "open",
      totalMinor: 50_000,
      paidMinor: 0,
      currency: "USD",
      verifiedAt: CLOCK,
      documentType: "invoice",
    });
    const second = await adapter.createInvoice(
      buildInvoiceRequest(makeInput({ milestoneId: "milestone-2" })),
    );
    expect(second.externalInvoiceId).toBe("fake-inv-2");
  });

  it("returns the same receipt for an identical idempotent retry", async () => {
    const adapter = makeAdapter();
    const request = buildInvoiceRequest(makeInput());
    const first = await adapter.createInvoice(request);
    const retry = await adapter.createInvoice(request);
    expect(retry).toEqual(first);
    const next = await adapter.createInvoice(
      buildInvoiceRequest(makeInput({ milestoneId: "milestone-2" })),
    );
    expect(next.externalInvoiceId).toBe("fake-inv-2");
  });

  it("stamps every returned receipt with the call-time clock and an invoice document type", async () => {
    let now = "2026-01-01T00:00:00Z";
    const adapter = new FakeAccountingAdapter({ clock: () => now });
    const request = buildInvoiceRequest(makeInput());
    const created = await adapter.createInvoice(request);
    expect(created.verifiedAt).toBe("2026-01-01T00:00:00Z");
    expect(created.documentType).toBe("invoice");
    now = "2026-01-02T00:00:00Z";
    const replay = await adapter.createInvoice(request);
    expect(replay.verifiedAt).toBe("2026-01-02T00:00:00Z");
    expect(replay.documentType).toBe("invoice");
    now = "2026-01-03T00:00:00Z";
    const fetched = await adapter.fetchInvoice(created.externalInvoiceId);
    expect(fetched.verifiedAt).toBe("2026-01-03T00:00:00Z");
    expect(fetched.documentType).toBe("invoice");
  });

  it("rejects the same key with a different payload as a conflict", async () => {
    const adapter = makeAdapter();
    await adapter.createInvoice(buildInvoiceRequest(makeInput()));
    const changed = buildInvoiceRequest(
      makeInput({ amount: { currency: "USD", amountMinor: 60_000 } }),
    );
    await expect(adapter.createInvoice(changed)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("fetches known invoices and rejects unknown ids", async () => {
    const adapter = makeAdapter();
    await adapter.createInvoice(buildInvoiceRequest(makeInput()));
    await expect(adapter.fetchInvoice("fake-inv-1")).resolves.toMatchObject({
      externalInvoiceId: "fake-inv-1",
      status: "open",
    });
    await expect(adapter.fetchInvoice("missing")).rejects.toMatchObject({
      code: "not-found",
    });
  });

  it("stays open on partial payment and becomes paid only when covered", async () => {
    const adapter = makeAdapter();
    await adapter.createInvoice(buildInvoiceRequest(makeInput()));
    adapter.recordPayment("fake-inv-1", 20_000);
    await expect(adapter.fetchInvoice("fake-inv-1")).resolves.toMatchObject({
      status: "open",
      paidMinor: 20_000,
    });
    adapter.recordPayment("fake-inv-1", 30_000);
    await expect(adapter.fetchInvoice("fake-inv-1")).resolves.toMatchObject({
      status: "paid",
      paidMinor: 50_000,
    });
  });

  it("treats overpayment as paid", async () => {
    const adapter = makeAdapter();
    await adapter.createInvoice(buildInvoiceRequest(makeInput()));
    adapter.recordPayment("fake-inv-1", 60_000);
    await expect(adapter.fetchInvoice("fake-inv-1")).resolves.toMatchObject({
      status: "paid",
      paidMinor: 60_000,
    });
  });

  it("rejects invalid payments and payments against void or unknown invoices", async () => {
    const adapter = makeAdapter();
    await adapter.createInvoice(buildInvoiceRequest(makeInput()));
    expect(() => adapter.recordPayment("unknown", 100)).toThrow(
      AccountingError,
    );
    expect(() => adapter.recordPayment("fake-inv-1", 0)).toThrow(
      AccountingError,
    );
    expect(() => adapter.recordPayment("fake-inv-1", 1.5)).toThrow(
      AccountingError,
    );
    adapter.voidInvoice("fake-inv-1");
    expect(() => adapter.recordPayment("fake-inv-1", 100)).toThrow(
      AccountingError,
    );
  });

  it("voids invoices and keeps them void", async () => {
    const adapter = makeAdapter();
    await adapter.createInvoice(buildInvoiceRequest(makeInput()));
    adapter.voidInvoice("fake-inv-1");
    adapter.voidInvoice("fake-inv-1");
    await expect(adapter.fetchInvoice("fake-inv-1")).resolves.toMatchObject({
      status: "void",
    });
    expect(() => adapter.voidInvoice("missing")).toThrow(AccountingError);
  });

  it("fails the next provider call once with a transient error", async () => {
    const adapter = makeAdapter();
    adapter.failNext("transient");
    await expect(
      adapter.createInvoice(buildInvoiceRequest(makeInput())),
    ).rejects.toMatchObject({ code: "transient" });
    await expect(
      adapter.createInvoice(buildInvoiceRequest(makeInput())),
    ).resolves.toMatchObject({ externalInvoiceId: "fake-inv-1" });

    adapter.failNext("transient");
    await expect(adapter.fetchInvoice("fake-inv-1")).rejects.toMatchObject({
      code: "transient",
    });
    await expect(adapter.fetchInvoice("fake-inv-1")).resolves.toMatchObject({
      externalInvoiceId: "fake-inv-1",
    });
  });

  it("validates the request before creating anything", async () => {
    const adapter = makeAdapter();
    const invalid = { ...buildInvoiceRequest(makeInput()), lines: [] };
    await expect(adapter.createInvoice(invalid)).rejects.toMatchObject({
      code: "validation",
    });
    await expect(adapter.fetchInvoice("fake-inv-1")).rejects.toMatchObject({
      code: "not-found",
    });
  });
});

describe("reconcileReceipt", () => {
  const expected = {
    amount: { currency: "USD" as const, amountMinor: 50_000 },
  };

  it("accepts matching evidence", () => {
    expect(reconcileReceipt(expected, makeReceipt())).toEqual({ ok: true });
  });

  it("reports amount mismatches", () => {
    expect(
      reconcileReceipt(expected, makeReceipt({ totalMinor: 49_999 })),
    ).toEqual({
      ok: false,
      reason: "amount-mismatch",
    });
  });

  it("reports currency mismatches", () => {
    expect(
      reconcileReceipt(expected, makeReceipt({ currency: "CAD" })),
    ).toEqual({
      ok: false,
      reason: "currency-mismatch",
    });
  });

  it("reports voided invoices before any other mismatch", () => {
    expect(
      reconcileReceipt(
        expected,
        makeReceipt({ status: "void", totalMinor: 1, currency: "EUR" }),
      ),
    ).toEqual({ ok: false, reason: "voided" });
  });

  it("still reconciles a paid invoice on amount and currency", () => {
    expect(
      reconcileReceipt(
        expected,
        makeReceipt({ status: "paid", paidMinor: 50_000 }),
      ),
    ).toEqual({ ok: true });
  });
});
