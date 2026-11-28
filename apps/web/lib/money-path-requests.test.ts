import { describe, expect, it } from "vitest";
import {
  billingScheduleRequest,
  changeOrderLineInput,
  createChangeOrderRequest,
  createContractRequest,
  editChangeOrderRequest,
  executeContractRequest,
  MoneyPathRequestError,
  toChangeOrderLines,
  toSignerEvidence,
  transitionChangeOrderRequest,
  voidContractRequest,
} from "./money-path-requests";

const KEY = "11111111-1111-4111-8111-111111111111";
const KEY2 = "22222222-2222-4222-8222-222222222222";
const KEY3 = "33333333-3333-4333-8333-333333333333";
const HASH = "a".repeat(64);
const HASH2 = "b".repeat(64);

const ok = (
  schema: { safeParse: (v: unknown) => { success: boolean } },
  v: unknown,
) => schema.safeParse(v).success;

const errorsOf = (
  schema: { safeParse: (v: unknown) => { success: boolean } },
  v: unknown,
): number => {
  const parsed = schema.safeParse(v) as {
    success: boolean;
    error?: { issues: unknown[] };
  };
  return parsed.success ? 0 : (parsed.error?.issues.length ?? 0);
};

const line = (over: Record<string, unknown> = {}) => ({
  id: "L1",
  description: "Extra excavation",
  kind: "add" as const,
  amountMinor: 125_00,
  ...over,
});

const term = (over: Record<string, unknown> = {}) => ({
  id: "T1",
  kind: "deposit" as const,
  label: "Deposit",
  basis: { type: "percent" as const, bps: 3_000 },
  trigger: { type: "contract-executed" as const },
  ...over,
});

describe("createContractRequest", () => {
  const valid = {
    idempotencyKey: KEY,
    proposalId: KEY2,
    versionId: KEY3,
    termsRevision: "2026-01 terms",
  };

  it("accepts a valid payload", () => {
    expect(ok(createContractRequest, valid)).toBe(true);
  });

  it("trims termsRevision", () => {
    const parsed = createContractRequest.parse({
      ...valid,
      termsRevision: "  rev-1  ",
    });
    expect(parsed.termsRevision).toBe("rev-1");
  });

  it("rejects unknown keys", () => {
    expect(ok(createContractRequest, { ...valid, tenantId: KEY })).toBe(false);
  });

  it("rejects an invalid uuid", () => {
    expect(ok(createContractRequest, { ...valid, proposalId: "nope" })).toBe(
      false,
    );
    expect(
      ok(createContractRequest, {
        ...valid,
        versionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".toUpperCase(),
      }),
    ).toBe(false);
  });

  it("rejects empty and overlong termsRevision", () => {
    expect(ok(createContractRequest, { ...valid, termsRevision: "   " })).toBe(
      false,
    );
    expect(
      ok(createContractRequest, { ...valid, termsRevision: "x".repeat(101) }),
    ).toBe(false);
    expect(
      ok(createContractRequest, { ...valid, termsRevision: "x".repeat(100) }),
    ).toBe(true);
  });
});

describe("executeContractRequest", () => {
  const clickAccept = {
    idempotencyKey: KEY,
    signerName: "Dana Owner",
    signerEmail: "dana@example.com",
    method: "click-accept" as const,
    acceptedAt: "2026-11-28T17:33:39Z",
    contentHash: HASH,
    evidenceSha256: null,
  };

  it("accepts click-accept with null evidence", () => {
    expect(ok(executeContractRequest, clickAccept)).toBe(true);
  });

  it("accepts e-sign with evidence", () => {
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        method: "e-sign",
        evidenceSha256: HASH2,
      }),
    ).toBe(true);
  });

  it("accepts wet-ink-upload with evidence", () => {
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        method: "wet-ink-upload",
        evidenceSha256: HASH2,
      }),
    ).toBe(true);
  });

  it("rejects e-sign and wet-ink-upload without evidence", () => {
    expect(
      ok(executeContractRequest, { ...clickAccept, method: "e-sign" }),
    ).toBe(false);
    expect(
      ok(executeContractRequest, { ...clickAccept, method: "wet-ink-upload" }),
    ).toBe(false);
  });

  it("flags the missing evidence on the evidenceSha256 path", () => {
    const parsed = executeContractRequest.safeParse({
      ...clickAccept,
      method: "e-sign",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(parsed.error.issues[0]?.path).toEqual(["evidenceSha256"]);
  });

  it("does not accept ipAddress from the client", () => {
    expect(
      ok(executeContractRequest, { ...clickAccept, ipAddress: "1.2.3.4" }),
    ).toBe(false);
    expect(
      errorsOf(executeContractRequest, {
        ...clickAccept,
        ipAddress: "1.2.3.4",
      }),
    ).toBeGreaterThan(0);
  });

  it("accepts a null signer email", () => {
    expect(
      ok(executeContractRequest, { ...clickAccept, signerEmail: null }),
    ).toBe(true);
  });

  it("rejects a malformed signer email", () => {
    expect(
      ok(executeContractRequest, { ...clickAccept, signerEmail: "not-mail" }),
    ).toBe(false);
  });

  it("rejects an unknown acceptance method", () => {
    expect(ok(executeContractRequest, { ...clickAccept, method: "sms" })).toBe(
      false,
    );
  });

  it("rejects a timestamp without the trailing Z", () => {
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        acceptedAt: "2026-11-28T17:33:39+00:00",
      }),
    ).toBe(false);
    expect(
      ok(executeContractRequest, { ...clickAccept, acceptedAt: "2026-11-28" }),
    ).toBe(false);
  });

  it("rejects an impossible calendar instant", () => {
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        acceptedAt: "2026-13-45T99:99:99Z",
      }),
    ).toBe(false);
  });

  it("accepts milliseconds in the timestamp", () => {
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        acceptedAt: "2026-11-28T17:33:39.123Z",
      }),
    ).toBe(true);
  });

  it("rejects malformed hashes", () => {
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        contentHash: "A".repeat(64),
      }),
    ).toBe(false);
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        contentHash: "a".repeat(63),
      }),
    ).toBe(false);
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        method: "e-sign",
        evidenceSha256: "z".repeat(64),
      }),
    ).toBe(false);
  });

  it("rejects empty and overlong signer names", () => {
    expect(
      ok(executeContractRequest, { ...clickAccept, signerName: "   " }),
    ).toBe(false);
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        signerName: "x".repeat(201),
      }),
    ).toBe(false);
    expect(
      ok(executeContractRequest, {
        ...clickAccept,
        signerName: "x".repeat(200),
      }),
    ).toBe(true);
  });
});

describe("voidContractRequest", () => {
  const valid = { idempotencyKey: KEY, reason: "Customer withdrew" };

  it("accepts a valid payload", () => {
    expect(ok(voidContractRequest, valid)).toBe(true);
  });

  it("rejects reasons shorter than 10 characters", () => {
    expect(ok(voidContractRequest, { ...valid, reason: "x".repeat(9) })).toBe(
      false,
    );
    expect(ok(voidContractRequest, { ...valid, reason: "x".repeat(10) })).toBe(
      true,
    );
  });

  it("rejects reasons longer than 500 characters", () => {
    expect(ok(voidContractRequest, { ...valid, reason: "x".repeat(501) })).toBe(
      false,
    );
    expect(ok(voidContractRequest, { ...valid, reason: "x".repeat(500) })).toBe(
      true,
    );
  });

  it("rejects unknown keys and bad uuid", () => {
    expect(ok(voidContractRequest, { ...valid, by: "me" })).toBe(false);
    expect(ok(voidContractRequest, { ...valid, idempotencyKey: "k" })).toBe(
      false,
    );
  });
});

describe("changeOrderLineInput", () => {
  it("accepts a valid line", () => {
    expect(ok(changeOrderLineInput, line())).toBe(true);
  });

  it("accepts id characters from [A-Za-z0-9_-]", () => {
    expect(ok(changeOrderLineInput, line({ id: "A_z-9" }))).toBe(true);
  });

  it("rejects ids with other characters", () => {
    expect(ok(changeOrderLineInput, line({ id: "a b" }))).toBe(false);
    expect(ok(changeOrderLineInput, line({ id: "L.1" }))).toBe(false);
  });

  it("rejects empty and overlong ids", () => {
    expect(ok(changeOrderLineInput, line({ id: "" }))).toBe(false);
    expect(ok(changeOrderLineInput, line({ id: "x".repeat(65) }))).toBe(false);
    expect(ok(changeOrderLineInput, line({ id: "x".repeat(64) }))).toBe(true);
  });

  it("rejects zero, negative, float and unsafe amounts", () => {
    expect(ok(changeOrderLineInput, line({ amountMinor: 0 }))).toBe(false);
    expect(ok(changeOrderLineInput, line({ amountMinor: -1 }))).toBe(false);
    expect(ok(changeOrderLineInput, line({ amountMinor: 10.5 }))).toBe(false);
    expect(
      ok(changeOrderLineInput, {
        amountMinor: Number.MAX_SAFE_INTEGER + 1,
      }),
    ).toBe(false);
  });

  it("rejects string amounts", () => {
    expect(ok(changeOrderLineInput, line({ amountMinor: "100" }))).toBe(false);
  });

  it("rejects an unknown kind", () => {
    expect(ok(changeOrderLineInput, line({ kind: "discount" }))).toBe(false);
  });

  it("rejects empty and overlong descriptions", () => {
    expect(ok(changeOrderLineInput, line({ description: "  " }))).toBe(false);
    expect(
      ok(changeOrderLineInput, line({ description: "x".repeat(501) })),
    ).toBe(false);
    expect(
      ok(changeOrderLineInput, line({ description: "x".repeat(500) })),
    ).toBe(true);
  });

  it("rejects unknown keys", () => {
    expect(ok(changeOrderLineInput, line({ currency: "USD" }))).toBe(false);
  });
});

describe("createChangeOrderRequest", () => {
  const valid = {
    idempotencyKey: KEY,
    contractId: KEY2,
    reason: "Add a spa heater",
    lines: [line()],
  };

  it("accepts a valid payload", () => {
    expect(ok(createChangeOrderRequest, valid)).toBe(true);
  });

  it("accepts 100 distinct lines", () => {
    const lines = Array.from({ length: 100 }, (_, i) => line({ id: `L${i}` }));
    expect(ok(createChangeOrderRequest, { ...valid, lines })).toBe(true);
  });

  it("rejects zero lines and more than 100 lines", () => {
    expect(ok(createChangeOrderRequest, { ...valid, lines: [] })).toBe(false);
    const lines = Array.from({ length: 101 }, (_, i) => line({ id: `L${i}` }));
    expect(ok(createChangeOrderRequest, { ...valid, lines })).toBe(false);
  });

  it("rejects duplicate line ids", () => {
    expect(
      ok(createChangeOrderRequest, {
        ...valid,
        lines: [line({ id: "L1" }), line({ id: "L1" })],
      }),
    ).toBe(false);
  });

  it("rejects an empty or overlong reason", () => {
    expect(ok(createChangeOrderRequest, { ...valid, reason: "  " })).toBe(
      false,
    );
    expect(
      ok(createChangeOrderRequest, { ...valid, reason: "x".repeat(1001) }),
    ).toBe(false);
    expect(
      ok(createChangeOrderRequest, { ...valid, reason: "x".repeat(1000) }),
    ).toBe(true);
  });

  it("rejects a bad contract id and unknown keys", () => {
    expect(
      ok(createChangeOrderRequest, { ...valid, contractId: "contract-1" }),
    ).toBe(false);
    expect(ok(createChangeOrderRequest, { ...valid, state: "draft" })).toBe(
      false,
    );
  });
});

describe("editChangeOrderRequest", () => {
  const valid = { idempotencyKey: KEY };

  it("accepts reason only", () => {
    expect(ok(editChangeOrderRequest, { ...valid, reason: "New reason" })).toBe(
      true,
    );
  });

  it("accepts lines only", () => {
    expect(ok(editChangeOrderRequest, { ...valid, lines: [line()] })).toBe(
      true,
    );
  });

  it("accepts both", () => {
    expect(
      ok(editChangeOrderRequest, {
        ...valid,
        reason: "New reason",
        lines: [line()],
      }),
    ).toBe(true);
  });

  it("rejects an empty patch", () => {
    expect(ok(editChangeOrderRequest, valid)).toBe(false);
  });

  it("rejects invalid nested values and unknown keys", () => {
    expect(ok(editChangeOrderRequest, { ...valid, reason: "" })).toBe(false);
    expect(
      ok(editChangeOrderRequest, {
        ...valid,
        lines: [line({ amountMinor: -5 })],
      }),
    ).toBe(false);
    expect(ok(editChangeOrderRequest, { ...valid, state: "draft" })).toBe(
      false,
    );
  });

  it("rejects duplicate line ids", () => {
    expect(
      ok(editChangeOrderRequest, {
        ...valid,
        lines: [line(), line()],
      }),
    ).toBe(false);
  });
});

describe("transitionChangeOrderRequest", () => {
  it.each(["internal-review", "approved", "draft", "rejected", "voided"])(
    "accepts the bare %s transition",
    (to) => {
      expect(ok(transitionChangeOrderRequest, { to })).toBe(true);
    },
  );

  it("accepts customer-accepted with evidence", () => {
    expect(
      ok(transitionChangeOrderRequest, {
        to: "customer-accepted",
        signerName: "Dana Owner",
        acceptedAt: "2026-11-28T17:33:39Z",
        contentHash: HASH,
      }),
    ).toBe(true);
  });

  it("rejects extra fields on bare transitions", () => {
    expect(
      ok(transitionChangeOrderRequest, {
        to: "approved",
        signerName: "Dana",
      }),
    ).toBe(false);
    expect(
      ok(transitionChangeOrderRequest, { to: "voided", contentHash: HASH }),
    ).toBe(false);
  });

  it("rejects incomplete customer-accepted payloads", () => {
    expect(
      ok(transitionChangeOrderRequest, {
        to: "customer-accepted",
        signerName: "Dana Owner",
        acceptedAt: "2026-11-28T17:33:39Z",
      }),
    ).toBe(false);
    expect(
      ok(transitionChangeOrderRequest, {
        to: "customer-accepted",
        signerName: "",
        acceptedAt: "2026-11-28T17:33:39Z",
        contentHash: HASH,
      }),
    ).toBe(false);
    expect(
      ok(transitionChangeOrderRequest, {
        to: "customer-accepted",
        signerName: "Dana Owner",
        acceptedAt: "2026-11-28T17:33:39Z",
        contentHash: "deadbeef",
      }),
    ).toBe(false);
  });

  it("rejects an unknown target state", () => {
    expect(ok(transitionChangeOrderRequest, { to: "archived" })).toBe(false);
    expect(ok(transitionChangeOrderRequest, {})).toBe(false);
  });
});

describe("billingScheduleRequest", () => {
  const valid = {
    idempotencyKey: KEY,
    contractId: KEY2,
    terms: [
      term(),
      term({
        id: "T2",
        kind: "progress",
        label: "Shell complete",
        basis: { type: "fixed", amountMinor: 40_000_00 },
        trigger: { type: "milestone-complete", projectMilestoneId: KEY3 },
      }),
      term({
        id: "T3",
        kind: "final",
        label: "Substantial completion",
        basis: { type: "percent", bps: 10_000 },
        trigger: { type: "substantial-completion" },
      }),
    ],
  };

  it("accepts a valid schedule", () => {
    expect(ok(billingScheduleRequest, valid)).toBe(true);
  });

  it("accepts percent and fixed bases and all triggers", () => {
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [
          term({ basis: { type: "percent", bps: 1 } }),
          term({
            id: "T2",
            basis: { type: "fixed", amountMinor: 1 },
            trigger: { type: "substantial-completion" },
          }),
        ],
      }),
    ).toBe(true);
  });

  it("rejects zero terms and more than 20 terms", () => {
    expect(ok(billingScheduleRequest, { ...valid, terms: [] })).toBe(false);
    const terms = Array.from({ length: 21 }, (_, i) => term({ id: `T${i}` }));
    expect(ok(billingScheduleRequest, { ...valid, terms })).toBe(false);
    const twenty = Array.from({ length: 20 }, (_, i) => term({ id: `T${i}` }));
    expect(ok(billingScheduleRequest, { ...valid, terms: twenty })).toBe(true);
  });

  it("rejects out-of-range percent basis points", () => {
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ basis: { type: "percent", bps: 0 } })],
      }),
    ).toBe(false);
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ basis: { type: "percent", bps: 10_001 } })],
      }),
    ).toBe(false);
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ basis: { type: "percent", bps: 50.5 } })],
      }),
    ).toBe(false);
  });

  it("rejects non-positive fixed amounts", () => {
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ basis: { type: "fixed", amountMinor: 0 } })],
      }),
    ).toBe(false);
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ basis: { type: "fixed", amountMinor: -1 } })],
      }),
    ).toBe(false);
  });

  it("rejects an unknown basis or trigger type", () => {
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ basis: { type: "loan", bps: 1 } })],
      }),
    ).toBe(false);
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ trigger: { type: "manual" } })],
      }),
    ).toBe(false);
  });

  it("rejects a bad project milestone id", () => {
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [
          term({
            trigger: { type: "milestone-complete", projectMilestoneId: "m-1" },
          }),
        ],
      }),
    ).toBe(false);
  });

  it("rejects extra fields inside triggers and terms", () => {
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [{ ...term(), extra: true }],
      }),
    ).toBe(false);
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ trigger: { type: "contract-executed", at: "x" } })],
      }),
    ).toBe(false);
  });

  it("rejects overlong labels and unknown term kinds", () => {
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ label: "x".repeat(121) })],
      }),
    ).toBe(false);
    expect(
      ok(billingScheduleRequest, {
        ...valid,
        terms: [term({ kind: "retainage" })],
      }),
    ).toBe(false);
  });
});

describe("toSignerEvidence", () => {
  const request = {
    idempotencyKey: KEY,
    signerName: "Dana Owner",
    signerEmail: "dana@example.com",
    method: "e-sign" as const,
    acceptedAt: "2026-11-28T17:33:39Z",
    contentHash: HASH,
    evidenceSha256: HASH2,
  };

  it("maps the parsed request and injected IP", () => {
    expect(toSignerEvidence(request, "203.0.113.7")).toEqual({
      signerName: "Dana Owner",
      signerEmail: "dana@example.com",
      method: "e-sign",
      acceptedAt: "2026-11-28T17:33:39Z",
      contentHash: HASH,
      evidenceSha256: HASH2,
      ipAddress: "203.0.113.7",
    });
  });

  it("passes null identities through and trims the IP", () => {
    expect(
      toSignerEvidence({ ...request, signerEmail: null }, "  203.0.113.7  "),
    ).toMatchObject({ signerEmail: null, ipAddress: "203.0.113.7" });
    expect(toSignerEvidence(request, null).ipAddress).toBeNull();
  });

  it("rejects a blank injected IP", () => {
    expect(() => toSignerEvidence(request, "   ")).toThrow(
      MoneyPathRequestError,
    );
  });
});

describe("toChangeOrderLines", () => {
  it("maps lines to money in the contract currency", () => {
    expect(
      toChangeOrderLines(
        [
          line({ id: "L1", description: "Heater", amountMinor: 125_00 }),
          line({
            id: "L2",
            kind: "credit",
            description: "Rock",
            amountMinor: 5_00,
          }),
        ],
        "CAD",
      ),
    ).toEqual([
      {
        id: "L1",
        description: "Heater",
        kind: "add",
        amount: { currency: "CAD", amountMinor: 125_00 },
      },
      {
        id: "L2",
        description: "Rock",
        kind: "credit",
        amount: { currency: "CAD", amountMinor: 5_00 },
      },
    ]);
  });

  it("rejects an unsupported currency", () => {
    expect(() =>
      toChangeOrderLines([line()], "JPY" as unknown as "USD"),
    ).toThrow(MoneyPathRequestError);
  });

  it("rejects duplicate line ids", () => {
    expect(() => toChangeOrderLines([line(), line()], "USD")).toThrow(
      MoneyPathRequestError,
    );
  });

  it("rejects non-positive or non-integer amounts", () => {
    expect(() => toChangeOrderLines([line({ amountMinor: 0 })], "USD")).toThrow(
      MoneyPathRequestError,
    );
    expect(() =>
      toChangeOrderLines([line({ amountMinor: 2.5 })], "USD"),
    ).toThrow(MoneyPathRequestError);
  });

  it("rejects an empty list", () => {
    expect(() => toChangeOrderLines([], "USD")).toThrow(MoneyPathRequestError);
  });

  it("reports the error as a RangeError subclass", () => {
    try {
      toChangeOrderLines([], "USD");
      throw new Error("expected failure");
    } catch (error) {
      expect(error).toBeInstanceOf(RangeError);
      expect(error).toBeInstanceOf(MoneyPathRequestError);
      expect((error as Error).name).toBe("MoneyPathRequestError");
    }
  });
});
