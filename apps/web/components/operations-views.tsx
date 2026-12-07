"use client";
import { disambiguateStaff } from "../lib/staff-labels";
import { divisionLabels } from "../lib/crm";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useOperations } from "./operations-provider";
import { OperationEditor, CustomerEditor } from "./operation-editor";
import { Button, EmptyState, PageHeader, StatusBadge } from "./ui";
import {
  canChangeTask,
  findingLabel,
  scheduleFindings,
  type Task,
  type Finding,
} from "../lib/operations";
import { useTodayKey } from "./use-local-today";
import { CommercialPriorities } from "./commercial-priorities";
import { MarketingPriorities } from "./marketing-priorities";
import { ProjectBilling } from "./project-billing";
import { ProjectLinkedRecords } from "./linked-records";
import { statusLabel } from "../lib/status-label";
import { formatStaffDateTime } from "../lib/staff-time";

/** Sentence-case words for a stored status; the stored value never changes. */
const label = statusLabel;
function NoRecords({ kind }: { kind: string }) {
  return (
    <EmptyState
      title={`No ${kind} yet`}
      description={`Create ${kind} to start planning and tracking work.`}
    />
  );
}
function Findings({
  findings,
  withProject = false,
}: {
  findings: Finding[];
  /** Name the project first: a list across projects is unreadable without it. */
  withProject?: boolean;
}) {
  const { data } = useOperations();
  return findings.length ? (
    <ul className="finding-list">
      {findings.map((f, i) => {
        const name = withProject
          ? data?.projects.find((p) => p.id === f.projectId)?.name
          : undefined;
        return (
          <li key={i}>
            <Link
              href={
                f.taskId ? `/tasks/${f.taskId}` : `/projects/${f.projectId}`
              }
            >
              {findingLabel(f.summary, name)}
            </Link>
          </li>
        );
      })}
    </ul>
  ) : (
    <p>No schedule issues found.</p>
  );
}
export function ProjectsView() {
  const { data } = useOperations();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  if (!data) return null;
  const records = data.projects.filter(
    (p) =>
      (!status || p.status === status) &&
      `${p.name} ${p.address}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Projects"
        description="Plan the work, assign responsibility, and keep every deadline in view."
      >
        {data.role !== "member" && (
          <div className="operation-actions">
            <CustomerEditor />
            <OperationEditor kind="project" />
          </div>
        )}
      </PageHeader>
      <div className="operation-filters">
        <label>
          Search projects
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            type="search"
          />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {["planned", "active", "on_hold", "complete", "cancelled"].map(
              (s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ),
            )}
          </select>
        </label>
      </div>
      <section className="panel operations-section" aria-label="Projects">
        {records.map((p) => (
          <article className="operation-row" key={p.id}>
            <div className="operation-row-main">
              <Link href={`/projects/${p.id}`}>{p.name}</Link>
              <small>
                {data.customers.find((c) => c.id === p.customerId)?.name ||
                  "Customer not assigned"}{" "}
                · {p.address || "Address needed"}
              </small>
              <small>
                {data.users.find((u) => u.id === p.managerId)?.name ||
                  "Manager needed"}{" "}
                · Planned end {p.plannedEnd || "not set"}
              </small>
            </div>
            <StatusBadge>{label(p.status)}</StatusBadge>
          </article>
        ))}
        {!records.length &&
          (data.projects.length ? (
            <EmptyState
              title="No matching projects"
              description="Change the search or status filter."
            />
          ) : (
            <NoRecords kind="projects" />
          ))}
      </section>
    </>
  );
}
export function TaskRows({ tasks }: { tasks: Task[] }) {
  const { data } = useOperations();
  const today = useTodayKey();
  if (!data) return null;
  return tasks.length ? (
    <>
      {tasks.map((t) => (
        <article className="operation-row" key={t.id}>
          <div className="operation-row-main">
            <Link href={`/tasks/${t.id}`}>{t.title}</Link>
            <small>
              {data.projects.find((p) => p.id === t.projectId)?.name} ·{" "}
              {data.users.find((u) => u.id === t.ownerId)?.name || "Unassigned"}
            </small>
            <small>
              {statusLabel(t.priority)} priority ·{" "}
              {t.dueDate ? `Due ${t.dueDate}` : "No due date"}
            </small>
          </div>
          <StatusBadge>
            {t.status === "complete"
              ? "Complete"
              : t.dueDate && t.dueDate < today
                ? "Overdue"
                : label(t.status)}
          </StatusBadge>
        </article>
      ))}
    </>
  ) : (
    <NoRecords kind="tasks" />
  );
}
export function TasksView() {
  const { data } = useOperations();
  const search = useSearchParams();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(search.get("status") || "");
  const [owner, setOwner] = useState("");
  const [project, setProject] = useState("");
  if (!data) return null;
  const tasks = data.tasks.filter(
    (t) =>
      (!status || t.status === status) &&
      (!owner || (owner === "unassigned" ? !t.ownerId : t.ownerId === owner)) &&
      (!project || t.projectId === project) &&
      t.title.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Tasks"
        description="Shared work across your projects, with clear owners and due dates."
      >
        {data.projects.length > 0 && <OperationEditor kind="task" />}
      </PageHeader>
      <div className="operation-filters">
        <label>
          Search tasks
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {["open", "in_progress", "complete"].map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Owner
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">All owners</option>
            <option value="unassigned">Unassigned</option>
            {disambiguateStaff(data.users).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Project
          <select value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">All projects</option>
            {data.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <section className="panel operations-section">
        {tasks.length ? (
          <TaskRows tasks={tasks} />
        ) : (
          <EmptyState
            title="No matching tasks"
            description="Create a task from a project or adjust these filters."
          />
        )}
      </section>
    </>
  );
}
export function ActivityList({ projectId }: { projectId?: string }) {
  const { data } = useOperations();
  if (!data) return null;
  const events = data.activity
    .filter((a) => !projectId || a.projectId === projectId)
    .slice(0, 30);
  return events.length ? (
    <ul className="activity-list">
      {events.map((a) => (
        <li key={a.id}>
          <Link href={`/projects/${a.projectId}`}>{a.summary}</Link>
          <small>
            {data.users.find((u) => u.id === a.actorId)?.name ||
              "Workspace user"}{" "}
            ·{" "}
            <time dateTime={a.createdAt}>
              {formatStaffDateTime(a.createdAt)}
            </time>
          </small>
        </li>
      ))}
    </ul>
  ) : (
    <p>No activity recorded yet.</p>
  );
}
export function ProjectView({ id }: { id: string }) {
  const { data } = useOperations();
  const today = useTodayKey();
  if (!data) return null;
  const p = data.projects.find((p) => p.id === id);
  if (!p)
    return (
      <EmptyState
        title="Project unavailable"
        description="This project does not exist or is outside your workspace."
      />
    );
  const tasks = data.tasks.filter((t) => t.projectId === id);
  const milestones = data.milestones
    .filter((m) => m.projectId === id)
    .sort((a, b) =>
      (a.plannedDate || "9999").localeCompare(b.plannedDate || "9999"),
    );
  const details = {
    Customer:
      data.customers.find((c) => c.id === p.customerId)?.name || "Not assigned",
    Address: p.address || "Not set",
    Location: p.location || "Not set",
    "Project type": p.projectType || "Not set",
    Division:
      divisionLabels[p.division as keyof typeof divisionLabels] ||
      p.division ||
      "Not set",
    "Project manager":
      data.users.find((u) => u.id === p.managerId)?.name || "Unassigned",
    "Planned start": p.plannedStart || "Not set",
    "Planned end": p.plannedEnd || "Not set",
    "Actual start": p.actualStart || "Not set",
    "Actual end": p.actualEnd || "Not set",
  };
  return (
    <>
      <Link className="operation-back" href="/projects">
        ← All projects
      </Link>
      <PageHeader eyebrow="Project" title={p.name} description={p.description}>
        <StatusBadge>{label(p.status)}</StatusBadge>
        {data.role !== "member" && (
          <OperationEditor kind="project" record={p} />
        )}
      </PageHeader>
      <section className="panel operations-section">
        <h2>Project overview</h2>
        <dl className="operation-details">
          {Object.entries(details).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="operation-reference" title={p.id}>
          Ref {p.id.slice(0, 8)}
        </p>
      </section>
      {data.role !== "member" && <ProjectLinkedRecords projectId={id} />}
      <section className="panel operations-section">
        <h2>Needs attention</h2>
        <Findings
          findings={scheduleFindings(data, today).filter(
            (f) => f.projectId === id,
          )}
        />
      </section>
      <section className="panel operations-section">
        <div className="operation-heading">
          <h2>Tasks</h2>
          <OperationEditor kind="task" projectId={id} />
        </div>
        <TaskRows tasks={tasks} />
      </section>
      <section className="panel operations-section">
        <div className="operation-heading">
          <h2>Milestones</h2>
          {data.role !== "member" && (
            <OperationEditor kind="milestone" projectId={id} />
          )}
        </div>
        {milestones.map((m) => (
          <article key={m.id} className="operation-row">
            <div className="operation-row-main">
              <strong>{m.name}</strong>
              <small>
                {m.plannedDate ? `Planned ${m.plannedDate}` : "No planned date"}{" "}
                ·{" "}
                {data.users.find((u) => u.id === m.ownerId)?.name ||
                  "Unassigned"}
              </small>
              {m.completedAt && (
                <small>Completed {formatStaffDateTime(m.completedAt)}</small>
              )}
              {m.plannedDate && (
                <Link
                  className="operation-hint"
                  href={`/calendar?date=${m.plannedDate}`}
                >
                  View calendar
                </Link>
              )}
            </div>
            <StatusBadge>{label(m.status)}</StatusBadge>
            {data.role !== "member" && (
              <OperationEditor kind="milestone" projectId={id} record={m} />
            )}
          </article>
        ))}
        {!milestones.length && <NoRecords kind="milestones" />}
      </section>
      <section className="panel operations-section">
        <h2>Project activity</h2>
        <ActivityList projectId={id} />
      </section>
      <ProjectBilling
        projectId={id}
        canManage={data.role !== "member"}
        adminUserId={data.role === "admin" ? data.currentUser.id : undefined}
      />
    </>
  );
}
export function TaskView({ id }: { id: string }) {
  const { data, mutate } = useOperations();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  if (!data) return null;
  const task = data.tasks.find((t) => t.id === id);
  if (!task)
    return (
      <EmptyState
        title="Task unavailable"
        description="This task does not exist or is outside your workspace."
      />
    );
  async function complete() {
    if (!task) return;
    setPending(true);
    setError("");
    try {
      await mutate(`/api/tasks/${task.id}`, "PATCH", {
        status: task.status === "complete" ? "open" : "complete",
        expected: { status: task.status },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update task.");
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <Link href={`/projects/${task.projectId}`} className="operation-back">
        ← {data.projects.find((p) => p.id === task.projectId)?.name}
      </Link>
      <PageHeader eyebrow="Task" title={task.title}>
        <StatusBadge>{label(task.status)}</StatusBadge>
        {canChangeTask(data, task) && (
          <>
            <OperationEditor
              kind="task"
              record={task}
              projectId={task.projectId}
            />
            <Button
              variant="primary"
              disabled={pending}
              onClick={() => void complete()}
            >
              {pending
                ? "Saving…"
                : task.status === "complete"
                  ? "Reopen task"
                  : "Mark complete"}
            </Button>
          </>
        )}
      </PageHeader>
      {!canChangeTask(data, task) && (
        <p className="operation-hint">
          Only the assigned team member or a project manager can change this
          task.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <section className="panel operations-section">
        <p className="operation-description">
          {task.description || "No description recorded."}
        </p>
        <dl className="operation-details">
          <div>
            <dt>Owner</dt>
            <dd>
              {data.users.find((u) => u.id === task.ownerId)?.name ||
                "Unassigned"}
            </dd>
          </div>
          <div>
            <dt>Priority</dt>
            <dd>{statusLabel(task.priority)}</dd>
          </div>
          <div>
            <dt>Due date</dt>
            <dd>
              {task.dueDate || "Not set"}{" "}
              {task.dueDate && (
                <Link href={`/calendar?date=${task.dueDate}`}>
                  · View calendar
                </Link>
              )}
            </dd>
          </div>
          <div>
            <dt>Milestone</dt>
            <dd>
              {data.milestones.find((m) => m.id === task.milestoneId)?.name ||
                "None"}
            </dd>
          </div>
          <div>
            <dt>Completed</dt>
            <dd>
              {task.completedAt
                ? formatStaffDateTime(task.completedAt)
                : "Not completed"}
            </dd>
          </div>
        </dl>
      </section>
    </>
  );
}
export function TodayView() {
  const { data } = useOperations();
  const today = useTodayKey();
  if (!data) return null;
  const findings = scheduleFindings(data, today);
  const activeTasks = data.tasks.filter(
    (t) =>
      t.status !== "complete" &&
      !["complete", "cancelled"].includes(
        data.projects.find((p) => p.id === t.projectId)?.status || "",
      ),
  );
  const overdue = activeTasks.filter((t) => t.dueDate && t.dueDate < today);
  const due = activeTasks.filter((t) => t.dueDate === today);
  return (
    <>
      <PageHeader
        eyebrow={`APEX Designer Pools · ${today}`}
        title="Today"
        description="What needs a decision, what is due and what is blocked across the workspace."
        image="ranch-pool"
      >
        <Link href="/calendar" className="button">
          Open calendar →
        </Link>
      </PageHeader>
      <CommercialPriorities />
      <MarketingPriorities />
      <div className="operations-columns">
        <div>
          <section className="panel operations-section">
            <h2>Overdue tasks</h2>
            {overdue.length ? (
              <TaskRows tasks={overdue} />
            ) : (
              <p>No overdue tasks.</p>
            )}
          </section>
          <section className="panel operations-section">
            <h2>Due today</h2>
            {due.length ? <TaskRows tasks={due} /> : <p>No tasks due today.</p>}
          </section>
          <section className="panel operations-section">
            <h2>Upcoming milestones & deadlines</h2>
            <Findings
              withProject
              findings={findings.filter((f) =>
                [
                  "upcoming_task",
                  "upcoming_milestone",
                  "overdue_milestone",
                ].includes(f.kind),
              )}
            />
          </section>
        </div>
        <div>
          <section className="panel operations-section">
            <h2>Projects requiring attention</h2>
            <Findings
              withProject
              findings={findings.filter((f) =>
                ["incomplete_project", "unassigned_task"].includes(f.kind),
              )}
            />
          </section>
          <section className="panel operations-section">
            <h2>Recent project activity</h2>
            <ActivityList />
          </section>
        </div>
      </div>
    </>
  );
}
