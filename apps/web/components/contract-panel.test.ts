import { describe, expect, it } from "vitest";
import {
  ContractPanelError,
  acceptanceErrors,
  formatContractInstant,
  formatMinor,
  localInputToIsoUtc,
  toAcceptanceInput,
  voidReasonError,
  type AcceptanceForm,
} from "./contract-panel";

const base: AcceptanceForm = {
  signerName: "Dana Reed",
  signerEmail: "",
  method: "click-accept",
  acceptedAt: "2026-11-28T14:30",
  evidenceSha256: "",
};
const digest = "a".repeat(64);

describe("formatMinor", () => {
  it("formats integer minor units with the currency's fraction digits", () => {
    expect(formatMinor(123456, "USD")).toBe("$1,234.56");
    expect(formatMinor(100, "USD")).toBe("$1.00");
    expect(formatMinor(0, "USD")).toBe("$0.00");
    expect(formatMinor(-5, "USD")).toBe("-$0.05");
    expect(formatMinor(9000000, "CAD")).toBe("CA$90,000.00");
  });
  it("rejects non-integer and unsafe amounts", () => {
    for (const value of [
      1.5,
      Number.NaN,
      Infinity,
      Number.MAX_SAFE_INTEGER + 2,
    ])
      expect(() => formatMinor(value, "USD")).toThrow(ContractPanelError);
    expect(() => formatMinor(1, "USD")).not.toThrow();
  });
  it("accepts each supported currency", () => {
    expect(formatMinor(100, "EUR")).toBe("€1.00");
    expect(formatMinor(100, "GBP")).toBe("£1.00");
  });
  it("rejects malformed or unknown currencies", () => {
    for (const currency of ["usd", "US", "USDX", "", "XYZ"])
      expect(() => formatMinor(1, currency)).toThrow(ContractPanelError);
  });
});

describe("localInputToIsoUtc", () => {
  it("converts datetime-local values to ISO UTC deterministically", () => {
    expect(localInputToIsoUtc("2026-11-28T14:30")).toBe(
      "2026-11-28T14:30:00.000Z",
    );
    expect(localInputToIsoUtc("2026-11-28T14:30:07")).toBe(
      "2026-11-28T14:30:07.000Z",
    );
  });
  it("rejects malformed values and impossible dates", () => {
    for (const value of [
      "",
      "2026-11-28",
      "2026-02-30T10:00",
      "2026-13-01T10:00",
      "2026-11-28T24:00",
      "2026-11-28T10:60",
      "28/11/2026 10:00",
    ])
      expect(() => localInputToIsoUtc(value)).toThrow(ContractPanelError);
  });
});

describe("formatContractInstant", () => {
  it("formats an ISO instant in the viewer's zone with a short zone name", () => {
    expect(
      formatContractInstant("2026-11-28T14:30:00.000Z", "America/Chicago"),
    ).toBe("Nov 28, 2026, 8:30 AM CST (14:30 UTC)");
    expect(formatContractInstant("2026-11-28T14:30:00.000Z", "UTC")).toBe(
      "Nov 28, 2026, 2:30 PM UTC",
    );
  });
  it("accepts an ISO instant without fractional seconds", () => {
    expect(formatContractInstant("2026-11-28T14:30:00Z", "UTC")).toBe(
      "Nov 28, 2026, 2:30 PM UTC",
    );
  });
  it("rejects non-UTC or invalid timestamps", () => {
    for (const value of [
      "2026-11-28T14:30:00+00:00",
      "2026-02-30T00:00:00Z",
      "2026-11-31T00:00:00Z",
      "x",
    ])
      expect(() => formatContractInstant(value)).toThrow(ContractPanelError);
  });
});

describe("acceptanceErrors", () => {
  it("accepts a valid click-accept form", () => {
    expect(acceptanceErrors(base)).toEqual({});
    expect(toAcceptanceInput(base)).toEqual({
      signerName: "Dana Reed",
      signerEmail: null,
      method: "click-accept",
      acceptedAt: "2026-11-28T14:30:00.000Z",
      evidenceSha256: null,
    });
  });
  it("requires a signer name and caps it at 200 characters", () => {
    expect(
      acceptanceErrors({ ...base, signerName: "   " }).signerName,
    ).toBeTruthy();
    expect(
      acceptanceErrors({ ...base, signerName: " ".repeat(200) }).signerName,
    ).toBeTruthy();
    expect(
      acceptanceErrors({ ...base, signerName: "a".repeat(201) }).signerName,
    ).toBeTruthy();
    expect(
      acceptanceErrors({ ...base, signerName: "a".repeat(200) }).signerName,
    ).toBeUndefined();
  });
  it("accepts one @ in email or empty, rejects otherwise", () => {
    expect(
      acceptanceErrors({ ...base, signerEmail: "dana@example.com" })
        .signerEmail,
    ).toBeUndefined();
    for (const email of ["dana", "a@b@c", "a b@c"])
      expect(
        acceptanceErrors({ ...base, signerEmail: email }).signerEmail,
      ).toBeTruthy();
    expect(
      toAcceptanceInput({ ...base, signerEmail: "  dana@example.com " })
        ?.signerEmail,
    ).toBe("dana@example.com");
  });
  it("requires the accepted time", () => {
    expect(
      acceptanceErrors({ ...base, acceptedAt: "" }).acceptedAt,
    ).toBeTruthy();
  });
  it("requires a 64-char lowercase digest for e-sign and wet-ink-upload", () => {
    for (const method of ["e-sign", "wet-ink-upload"] as const) {
      expect(acceptanceErrors({ ...base, method }).evidenceSha256).toBeTruthy();
      expect(
        acceptanceErrors({ ...base, method, evidenceSha256: "A".repeat(64) })
          .evidenceSha256,
      ).toBeTruthy();
      expect(
        acceptanceErrors({ ...base, method, evidenceSha256: digest })
          .evidenceSha256,
      ).toBeUndefined();
      expect(
        toAcceptanceInput({ ...base, method, evidenceSha256: digest }),
      ).toMatchObject({ evidenceSha256: digest });
    }
  });
  it("ignores a digest supplied for click-accept", () => {
    expect(
      toAcceptanceInput({ ...base, evidenceSha256: digest })?.evidenceSha256,
    ).toBeNull();
  });
  it("returns null input while any field is invalid", () => {
    expect(toAcceptanceInput({ ...base, signerName: "" })).toBeNull();
  });
});

describe("voidReasonError", () => {
  it("requires 10..500 characters after trimming", () => {
    expect(voidReasonError("short")).toBeTruthy();
    expect(voidReasonError(" ".repeat(20))).toBeTruthy();
    expect(voidReasonError("a".repeat(10))).toBeNull();
    expect(voidReasonError("  " + "a".repeat(10) + "  ")).toBeNull();
    expect(voidReasonError("a".repeat(500))).toBeNull();
    expect(voidReasonError("a".repeat(501))).toBeTruthy();
  });
});
