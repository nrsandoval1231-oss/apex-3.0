import { describe, it, expect } from "vitest";
import { inquiryInput, leadUpdateInput } from "./crm";
const inquiry = {
  submissionId: crypto.randomUUID(),
  name: "  Jane Doe ",
  email: "JANE@EXAMPLE.TEST",
  division: "designer-pools",
  details: "Pool request",
  landingPage: "/contact",
  consent: false,
};
describe("CRM validation", () => {
  it("normalizes contact data and records optional consent accurately", () => {
    const value = inquiryInput.parse(inquiry);
    expect(value.email).toBe("jane@example.test");
    expect(value.name).toBe("Jane Doe");
    expect(value.consent).toBe(false);
  });
  it("rejects forged authority and attribution keys", () => {
    expect(
      inquiryInput.safeParse({ ...inquiry, tenantId: crypto.randomUUID() })
        .success,
    ).toBe(false);
    expect(
      inquiryInput.safeParse({
        ...inquiry,
        attribution: { arbitrary: "secret" },
      }).success,
    ).toBe(false);
  });
  it("bounds text, validates dates and requires optimistic versions", () => {
    expect(
      inquiryInput.safeParse({ ...inquiry, details: "a".repeat(4001) }).success,
    ).toBe(false);
    expect(
      leadUpdateInput.safeParse({ version: 1, nextFollowUp: "2026-02-30" })
        .success,
    ).toBe(false);
    expect(leadUpdateInput.safeParse({ stage: "won" }).success).toBe(false);
    expect(
      leadUpdateInput.safeParse({ version: 1, nextFollowUp: "0000-01-01" })
        .success,
    ).toBe(false);
    expect(leadUpdateInput.parse({ version: 1, note: " Staff note " })).toEqual(
      { version: 1, note: "Staff note" },
    );
  });
  it("lets a note alone omit the version but not a field change", () => {
    expect(leadUpdateInput.parse({ note: " Staff note " })).toEqual({
      note: "Staff note",
    });
    expect(
      leadUpdateInput.safeParse({ note: "Staff note", stage: "won" }).success,
    ).toBe(false);
    expect(
      leadUpdateInput.safeParse({
        note: "Staff note",
        newProperty: { street: "1 Test Way" },
      }).success,
    ).toBe(false);
    expect(leadUpdateInput.safeParse({}).success).toBe(false);
    const missing = leadUpdateInput.safeParse({ stage: "won" });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.path).toEqual(["version"]);
  });
});
