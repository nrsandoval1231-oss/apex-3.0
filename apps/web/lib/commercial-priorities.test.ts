import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commercialPriorities } from "./commercial-priorities";

describe("Today commercial priorities", () => {
  const lead = {
    id: "lead-a",
    name: "Fictional Pool Inquiry",
    stage: "new",
    ownerId: null,
    nextFollowUp: "2026-11-10",
    consultationDate: "2026-11-12",
    updatedAt: "2026-10-25T23:59:00Z",
  };
  it("surfaces new, overdue, unassigned, upcoming consultations and stalled leads", () => {
    expect(
      commercialPriorities([lead], "2026-11-11").map((f) => f.kind),
    ).toEqual([
      "new_inquiry",
      "overdue_followup",
      "unassigned",
      "consultation",
      "stalled",
    ]);
  });
  it("keeps due and upcoming follow-ups actionable and excludes terminal leads", () => {
    const result = commercialPriorities(
      [
        {
          ...lead,
          stage: "contacted",
          ownerId: "owner",
          nextFollowUp: "2026-11-11",
          consultationDate: null,
          updatedAt: "2026-11-11T00:00:00Z",
        },
        {
          ...lead,
          id: "upcoming",
          stage: "qualified",
          nextFollowUp: "2026-11-18",
          consultationDate: "2026-11-19",
          updatedAt: "2026-11-11T00:00:00Z",
        },
        { ...lead, id: "won", stage: "won" },
        { ...lead, id: "lost", stage: "lost" },
      ],
      "2026-11-11",
    );
    expect(
      result.filter((f) => f.leadId === "lead-a").map((f) => f.kind),
    ).toEqual(["followup_today"]);
    expect(
      result.filter((f) => f.leadId === "upcoming").map((f) => f.kind),
    ).toEqual(["upcoming_followup", "unassigned"]);
    expect(result.some((f) => ["won", "lost"].includes(f.leadId))).toBe(false);
  });
  describe("in the viewer's local time zone (America/Chicago)", () => {
    let previousTz: string | undefined;
    beforeAll(() => {
      previousTz = process.env.TZ;
      process.env.TZ = "America/Chicago";
    });
    afterAll(() => {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    });
    it("uses a fourteen-day local stale boundary and seven-day inclusive consultation horizon", () => {
      const result = commercialPriorities(
        [
          {
            ...lead,
            // 6:59pm CDT on Oct 28: the boundary day itself.
            updatedAt: "2026-10-28T23:59:59Z",
            consultationDate: "2026-11-18",
          },
          {
            ...lead,
            id: "evening",
            // 10pm CDT on Oct 28, although the UTC date is already Oct 29.
            updatedAt: "2026-10-29T03:00:00Z",
            consultationDate: null,
          },
          {
            ...lead,
            id: "recent",
            // Midnight CDT on Oct 29.
            updatedAt: "2026-10-29T05:00:00Z",
            consultationDate: "2026-11-10",
          },
        ],
        "2026-11-11",
      );
      expect(
        result.filter((f) => f.kind === "stalled").map((f) => f.leadId),
      ).toEqual(["lead-a", "evening"]);
      expect(
        result.filter((f) => f.kind === "consultation").map((f) => f.leadId),
      ).toEqual(["lead-a"]);
    });
  });
  it("keeps a seven-day inclusive consultation horizon", () => {
    const result = commercialPriorities(
      [
        { ...lead, consultationDate: "2026-11-18" },
        { ...lead, id: "past", consultationDate: "2026-11-10" },
        { ...lead, id: "beyond", consultationDate: "2026-11-19" },
      ],
      "2026-11-11",
    );
    expect(
      result.filter((f) => f.kind === "consultation").map((f) => f.leadId),
    ).toEqual(["lead-a"]);
  });
  it("surfaces a repeat inquiry on an existing active lead once", () => {
    const result = commercialPriorities(
      [{ ...lead, stage: "contacted" }],
      "2026-11-11",
      [lead.id],
    );
    expect(result.filter((f) => f.kind === "new_inquiry")).toHaveLength(1);
    expect(
      commercialPriorities([lead], "2026-11-11", [lead.id]).filter(
        (f) => f.kind === "new_inquiry",
      ),
    ).toHaveLength(1);
  });
});
