import { z } from "zod";
const text = z.string().trim().max(4000);
export const calendarDateInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      Number(value.slice(0, 4)) > 0 &&
      !Number.isNaN(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
    "Use a valid calendar date",
  );
const date = calendarDateInput;
const ref = z.string().min(1).max(128).nullable();
export const projectStatuses = [
  "planned",
  "active",
  "on_hold",
  "complete",
  "cancelled",
] as const;
export const taskStatuses = ["open", "in_progress", "complete"] as const;
export const priorities = ["low", "normal", "high", "urgent"] as const;
export const projectInput = z
  .object({
    name: text.min(1).max(200),
    customerId: z.string().uuid().nullable().optional().default(null),
    address: text.max(500).optional().default(""),
    location: text.max(200).optional().default(""),
    projectType: text.max(100).optional().default(""),
    division: text.max(100).optional().default(""),
    status: z.enum(projectStatuses).optional().default("planned"),
    managerId: ref.optional().default(null),
    plannedStart: date.nullable().optional().default(null),
    plannedEnd: date.nullable().optional().default(null),
    actualStart: date.nullable().optional().default(null),
    actualEnd: date.nullable().optional().default(null),
    description: text.optional().default(""),
  })
  .strict()
  .refine(
    (p) => !p.plannedStart || !p.plannedEnd || p.plannedStart <= p.plannedEnd,
    {
      message: "Planned end must be on or after planned start",
      path: ["plannedEnd"],
    },
  )
  .refine(
    (p) => !p.actualStart || !p.actualEnd || p.actualStart <= p.actualEnd,
    {
      message: "Actual end must be on or after actual start",
      path: ["actualEnd"],
    },
  );
export const taskInput = z
  .object({
    projectId: z.string().uuid(),
    title: text.min(1).max(200),
    description: text.optional().default(""),
    ownerId: ref.optional().default(null),
    priority: z.enum(priorities).optional().default("normal"),
    status: z.enum(taskStatuses).optional().default("open"),
    dueDate: date.nullable().optional().default(null),
    milestoneId: z.string().uuid().nullable().optional().default(null),
  })
  .strict();
export const milestoneInput = z
  .object({
    projectId: z.string().uuid(),
    name: text.min(1).max(200),
    plannedDate: date.nullable().optional().default(null),
    status: z.enum(["planned", "complete"]).optional().default("planned"),
    ownerId: ref.optional().default(null),
  })
  .strict();
export type Project = z.infer<typeof projectInput> & { id: string };
export type Task = z.infer<typeof taskInput> & {
  id: string;
  completedAt: string | null;
};
export type Milestone = z.infer<typeof milestoneInput> & {
  id: string;
  completedAt: string | null;
};
export type Activity = {
  id: string;
  projectId: string;
  eventType: string;
  actorId: string;
  createdAt: string;
  summary: string;
};
export type Person = {
  id: string;
  name: string;
  email: string;
  role?: "admin" | "manager" | "member";
};
export type Snapshot = {
  crm?: import("./crm").CrmSnapshot | null;
  projects: Project[];
  tasks: Task[];
  milestones: Milestone[];
  activity: Activity[];
  users: Person[];
  customers: { id: string; name: string }[];
  currentUser: Person;
  role: "admin" | "manager" | "member";
};
/**
 * Separation of duties for tasks, mirroring the server rule: managers and
 * administrators may change any task; members only tasks assigned to them.
 */
export function canChangeTask(
  snapshot: Pick<Snapshot, "role" | "currentUser">,
  task: Pick<Task, "ownerId">,
) {
  return snapshot.role !== "member" || task.ownerId === snapshot.currentUser.id;
}

export type Finding = {
  kind:
    | "overdue_task"
    | "due_today"
    | "upcoming_task"
    | "unassigned_task"
    | "overdue_milestone"
    | "upcoming_milestone"
    | "incomplete_project";
  projectId: string;
  taskId?: string;
  milestoneId?: string;
  summary: string;
};
/** A finding's text, led by the project name when the list spans several projects. */
export function findingLabel(summary: string, projectName?: string): string {
  return projectName ? `${projectName}: ${summary}` : summary;
}

export function scheduleFindings(
  snapshot: Pick<Snapshot, "projects" | "tasks" | "milestones">,
  today: string,
): Finding[] {
  const horizon = new Date(`${today}T12:00:00Z`);
  horizon.setUTCDate(horizon.getUTCDate() + 7);
  const end = horizon.toISOString().slice(0, 10);
  const active = new Set(
    snapshot.projects
      .filter((p) => !["complete", "cancelled"].includes(p.status))
      .map((p) => p.id),
  );
  const findings: Finding[] = [];
  for (const task of snapshot.tasks) {
    if (task.status === "complete" || !active.has(task.projectId)) continue;
    const base = { projectId: task.projectId, taskId: task.id };
    if (task.dueDate && task.dueDate < today)
      findings.push({
        ...base,
        kind: "overdue_task",
        summary: `Overdue: ${task.title}`,
      });
    else if (task.dueDate === today)
      findings.push({
        ...base,
        kind: "due_today",
        summary: `Due today: ${task.title}`,
      });
    else if (task.dueDate && task.dueDate <= end)
      findings.push({
        ...base,
        kind: "upcoming_task",
        summary: `Upcoming: ${task.title}`,
      });
    if (!task.ownerId)
      findings.push({
        ...base,
        kind: "unassigned_task",
        summary: `Assign an owner: ${task.title}`,
      });
  }
  for (const m of snapshot.milestones) {
    if (m.status === "complete" || !active.has(m.projectId) || !m.plannedDate)
      continue;
    const base = { projectId: m.projectId, milestoneId: m.id };
    if (m.plannedDate < today)
      findings.push({
        ...base,
        kind: "overdue_milestone",
        summary: `Overdue milestone: ${m.name}`,
      });
    else if (m.plannedDate <= end)
      findings.push({
        ...base,
        kind: "upcoming_milestone",
        summary: `Upcoming milestone: ${m.name}`,
      });
  }
  for (const p of snapshot.projects) {
    if (!active.has(p.id)) continue;
    const missing = [
      !p.customerId && "customer",
      !p.address && "address",
      !p.managerId && "project manager",
      !p.plannedStart && "planned start",
      !p.plannedEnd && "planned end",
      !p.projectType && "project type",
      !p.division && "division",
    ].filter(Boolean);
    if (missing.length)
      findings.push({
        kind: "incomplete_project",
        projectId: p.id,
        summary: `Complete project information: ${missing.join(", ")}`,
      });
  }
  return findings;
}

/** Calendar uses the same active-project boundary as daily schedule findings. */
export function calendarEvents(
  snapshot: Pick<Snapshot, "projects" | "tasks" | "milestones"> &
    Partial<Pick<Snapshot, "crm">>,
): import("./calendar").CalendarEvent[] {
  // Opportunities: consultations and next follow-ups of open leads (never won or lost).
  const openLeads = (snapshot.crm?.leads ?? []).filter(
    (lead) => !["won", "lost"].includes(lead.stage),
  );
  const active = new Set(
    snapshot.projects
      .filter((p) => !["complete", "cancelled"].includes(p.status))
      .map((p) => p.id),
  );
  return [
    ...snapshot.tasks
      .filter(
        (t) => active.has(t.projectId) && t.status !== "complete" && t.dueDate,
      )
      .map((t) => ({
        id: t.id,
        title: t.title,
        date: t.dueDate!,
        time: "",
        kind: "task" as const,
        recordId: t.id,
        description: t.description || "Scheduled project task",
      })),
    ...snapshot.milestones
      .filter(
        (m) =>
          active.has(m.projectId) && m.status !== "complete" && m.plannedDate,
      )
      .map((m) => ({
        id: m.id,
        title: m.name,
        date: m.plannedDate!,
        time: "",
        kind: "milestone" as const,
        recordId: m.projectId,
        description: "Project milestone",
      })),
    ...openLeads
      .filter((lead) => lead.consultationDate)
      .map((lead) => ({
        id: `consultation-${lead.id}`,
        title: `Consultation: ${lead.name}`,
        date: lead.consultationDate!,
        time: "",
        kind: "consultation" as const,
        recordId: lead.id,
        description: `Consultation with ${lead.name}`,
      })),
    ...openLeads
      .filter((lead) => lead.nextFollowUp)
      .map((lead) => ({
        id: `follow-up-${lead.id}`,
        title: `Follow up: ${lead.name}`,
        date: lead.nextFollowUp!,
        time: "",
        kind: "follow-up" as const,
        recordId: lead.id,
        description: `Follow-up with ${lead.name}`,
      })),
  ];
}
