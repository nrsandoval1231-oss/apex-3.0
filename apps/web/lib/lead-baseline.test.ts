import { describe, expect, it } from "vitest";
import type { Lead } from "./crm";
import { rebaseAfterOwnChange } from "./lead-baseline";

const lead = (version: number, propertyId: string | null = null) =>
  ({
    id: "l1",
    version,
    propertyId,
    email: "a@example.test",
  }) as unknown as Lead;

describe("rebaseAfterOwnChange", () => {
  it("moves the baseline to the version the user's own change produced", () => {
    const next = rebaseAfterOwnChange(lead(3), lead(4, "p1"), {
      from: 3,
      to: 4,
    });
    expect(next).toMatchObject({ version: 4, propertyId: "p1" });
  });

  it("keeps an outside change visible even when the user then changes the property", () => {
    // Opened at v3, someone else saved v4, the user's property change went v4 -> v5.
    expect(
      rebaseAfterOwnChange(lead(3), lead(5), { from: 4, to: 5 }),
    ).toBeNull();
  });

  it("leaves other versions to show the stale notice", () => {
    expect(
      rebaseAfterOwnChange(lead(3), lead(6), { from: 3, to: 4 }),
    ).toBeNull();
    expect(rebaseAfterOwnChange(lead(3), lead(4), null)).toBeNull();
  });

  it("does nothing when the baseline is already current", () => {
    expect(
      rebaseAfterOwnChange(lead(4), lead(4), { from: 3, to: 4 }),
    ).toBeNull();
  });
});
