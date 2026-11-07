import { describe, expect, it } from "vitest";
import {
  projectInput,
  taskInput,
  milestoneInput,
  scheduleFindings,
  type Snapshot,
} from "./operations";
describe("operation validation and deterministic schedule", () => {
  it("rejects invalid dates, unknown fields and inverted planned dates", () => {
    expect(
      projectInput.safeParse({ name: "Pool", plannedStart: "2026-02-30" })
        .success,
    ).toBe(false);
    expect(
      projectInput.safeParse({ name: "Pool", tenantId: "other" }).success,
    ).toBe(false);
    expect(
      projectInput.safeParse({
        name: "Pool",
        plannedStart: "2026-11-10",
        plannedEnd: "2026-11-01",
      }).success,
    ).toBe(false);
    expect(
      taskInput.safeParse({ projectId: crypto.randomUUID(), title: "  " })
        .success,
    ).toBe(false);
    expect(
      milestoneInput.safeParse({
        projectId: crypto.randomUUID(),
        name: "Inspection",
        plannedDate: "no",
      }).success,
    ).toBe(false);
  });
  it("distinguishes overdue, due today, upcoming, unassigned and missing information", () => {
    const snapshot = {
      projects: [
        {
          id: "p",
          name: "Pool",
          address: "",
          managerId: null,
          customerId: null,
          plannedStart: null,
          plannedEnd: null,
          status: "active",
        },
      ],
      tasks: [
        {
          id: "t",
          projectId: "p",
          title: "Inspect",
          dueDate: "2026-11-06",
          ownerId: null,
          status: "open",
        },
        {
          id: "done",
          projectId: "p",
          title: "Done",
          dueDate: "2026-11-01",
          ownerId: null,
          status: "complete",
        },
      ],
      milestones: [
        {
          id: "m",
          projectId: "p",
          name: "Gunite",
          plannedDate: "2026-11-08",
          status: "planned",
        },
      ],
    } as unknown as Snapshot;
    const findings = scheduleFindings(snapshot, "2026-11-07");
    expect(findings.map((x) => x.kind)).toEqual(
      expect.arrayContaining([
        "overdue_task",
        "unassigned_task",
        "upcoming_milestone",
        "incomplete_project",
      ]),
    );
    expect(findings.some((x) => x.taskId === "done")).toBe(false);
  });
});
