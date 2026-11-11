import { describe, expect, it } from "vitest";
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
  it("uses a fourteen-day UTC stale boundary and seven-day inclusive consultation horizon", () => {
    const result = commercialPriorities(
      [
        {
          ...lead,
          updatedAt: "2026-10-28T23:59:59Z",
          consultationDate: "2026-11-18",
        },
        {
          ...lead,
          id: "recent",
          updatedAt: "2026-10-29T00:00:00Z",
          consultationDate: "2026-11-10",
        },
      ],
      "2026-11-11",
    );
    expect(
      result.filter((f) => f.kind === "stalled").map((f) => f.leadId),
    ).toEqual(["lead-a"]);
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
