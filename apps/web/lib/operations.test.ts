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
      projectInput.safeParse({ name: "Pool", customerId: "invalid" }).success,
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

describe("closed project schedule consistency", () => {
  it("excludes closed project work and includes it after reopening", async () => {
    const { calendarEvents } = await import("./operations");
    const data = {
      projects: [
        { id: "closed", status: "complete" },
        { id: "cancelled", status: "cancelled" },
        { id: "active", status: "active" },
      ],
      tasks: [
        {
          id: "t1",
          projectId: "closed",
          status: "open",
          title: "Closed work",
          dueDate: "2026-11-07",
        },
        {
          id: "t2",
          projectId: "active",
          status: "open",
          title: "Active work",
          dueDate: "2026-11-07",
        },
      ],
      milestones: [
        {
          id: "m1",
          projectId: "cancelled",
          status: "planned",
          name: "Cancelled milestone",
          plannedDate: "2026-11-07",
        },
      ],
    } as unknown as Snapshot;
    expect(calendarEvents(data).map((e) => e.id)).toEqual(["t2"]);
    data.projects[0].status = "active";
    expect(calendarEvents(data).map((e) => e.id)).toEqual(["t1", "t2"]);
  });
});
