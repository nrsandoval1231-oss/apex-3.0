"use client";
import * as Dialog from "@radix-ui/react-dialog";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useOperations } from "./operations-provider";
import { OperationEditor } from "./operation-editor";
import { Button, EmptyState, StatusBadge } from "./ui";
import { readJsonBody } from "../lib/read-json";
import {
  evidenceTypeLabels,
  EVIDENCE_TYPES,
  type ConstructionEvidence,
  type ConstructionGate,
  type ConstructionMilestone,
  type ConstructionView,
  type EvidenceType,
} from "../lib/construction";
import type { Milestone } from "../lib/operations";
import "./construction.css";

const gateStateLabel = {
  met: "Met",
  unmet: "Not met",
  failed: "Failed",
  wrong_type: "Wrong evidence type",
} as const;

function useConstructionView(projectId: string) {
  const { data } = useOperations();
  const [view, setView] = useState<ConstructionView | null>(null);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const request = ++generation.current;
    try {
      const response = await fetch(`/api/projects/${projectId}/construction`, {
        cache: "no-store",
      });
      const result = await readJsonBody(response);
      if (request !== generation.current) return;
      if (!response.ok)
        throw new Error(
          result.error || "Construction records are unavailable.",
        );
      setView(result as ConstructionView);
      setError("");
    } catch (e) {
      if (request === generation.current)
        setError(
          e instanceof Error
            ? e.message
            : "Construction records are unavailable.",
        );
    }
  }, [projectId]);
  // The shared snapshot refreshes on every mutation, focus and cross-tab change.
  useEffect(() => {
    void reload();
  }, [reload, data]);
  return { view, error, reload };
}

async function send(path: string, body: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await readJsonBody(response);
  if (!response.ok)
    throw new Error(result.error || "Unable to save. Please retry.");
  return result;
}

function ActionDialog({
  title,
  description,
  trigger,
  children,
  onSubmit,
  submitLabel,
  onOpenChange,
}: {
  title: string;
  description: string;
  trigger: string;
  submitLabel: string;
  children?: ReactNode;
  onSubmit: (form: FormData) => Promise<void>;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      await onSubmit(form);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save.");
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (pending) return;
        setOpen(value);
        setError("");
        onOpenChange?.(value);
      }}
    >
      <Dialog.Trigger asChild>
        <Button size="small">{trigger}</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="operation-dialog">
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description>{description}</Dialog.Description>
          <form className="operation-form" onSubmit={submit}>
            {children}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <Dialog.Close asChild>
                <Button type="button" disabled={pending}>
                  Cancel
                </Button>
              </Dialog.Close>
              <Button type="submit" variant="primary" disabled={pending}>
                {pending ? "Saving…" : submitLabel}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function EvidenceDialog({
  milestone,
  gate,
  supersedes,
  onSaved,
}: {
  milestone: ConstructionMilestone;
  gate: ConstructionGate | null;
  supersedes: string | null;
  onSaved: () => Promise<void>;
}) {
  // One key per dialog session: a retry after a dropped connection is not recorded twice.
  const key = useRef(crypto.randomUUID());
  return (
    <ActionDialog
      title={
        gate ? `Record evidence: ${gate.label}` : "Add supporting evidence"
      }
      description={
        gate
          ? "Recorded evidence cannot be edited. If something changes, record a new result that supersedes this one."
          : "Supporting evidence is kept with the milestone and is never edited. File uploads are not available; give a reference instead."
      }
      trigger={
        gate
          ? gate.currentEvidenceId
            ? "Record new result"
            : "Record evidence"
          : "Add supporting evidence"
      }
      submitLabel="Save evidence"
      onOpenChange={(open) => {
        if (open) key.current = crypto.randomUUID();
      }}
      onSubmit={async (form) => {
        const type = (gate?.evidenceType ??
          form.get("evidenceType")) as EvidenceType;
        await send(`/api/milestones/${milestone.id}/evidence`, {
          gateId: gate?.id ?? null,
          evidenceType: type,
          ...(gate ? { outcome: form.get("outcome") } : {}),
          description: form.get("description"),
          reference: form.get("reference") || null,
          supersedesId: supersedes,
          idempotencyKey: key.current,
        });
        key.current = crypto.randomUUID();
        await onSaved();
      }}
    >
      {gate ? (
        <label>
          Result
          <select name="outcome" defaultValue="passed" required>
            <option value="passed">Passed</option>
            <option value="failed">Failed</option>
          </select>
        </label>
      ) : (
        <label>
          Evidence type
          <select name="evidenceType" defaultValue="photo_reference" required>
            {EVIDENCE_TYPES.map((t) => (
              <option key={t} value={t}>
                {evidenceTypeLabels[t]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        What was observed or decided
        <textarea name="description" required maxLength={2000} />
      </label>
      <label>
        Reference (optional)
        <input
          name="reference"
          maxLength={500}
          placeholder="Inspection number, photo log or document name"
        />
        <small>Reference text only. Links are not accepted.</small>
      </label>
    </ActionDialog>
  );
}

function GateDialog({
  milestoneId,
  onSaved,
}: {
  milestoneId: string;
  onSaved: () => Promise<void>;
}) {
  return (
    <ActionDialog
      title="Add requirement"
      description="A required evidence item that must pass before this milestone can be completed. It cannot be removed once added."
      trigger="Add requirement"
      submitLabel="Add requirement"
      onSubmit={async (form) => {
        const label = String(form.get("label") ?? "").trim();
        await send(`/api/milestones/${milestoneId}/gates`, {
          key:
            label
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-+|-+$/g, "")
              .slice(0, 60) || "requirement",
          label,
          evidenceType: form.get("evidenceType"),
        });
        await onSaved();
      }}
    >
      <label>
        Requirement
        <input name="label" required maxLength={200} />
      </label>
      <label>
        Evidence needed
        <select name="evidenceType" defaultValue="inspection" required>
          {EVIDENCE_TYPES.map((t) => (
            <option key={t} value={t}>
              {evidenceTypeLabels[t]}
            </option>
          ))}
        </select>
      </label>
    </ActionDialog>
  );
}

function ReopenDialog({
  milestone,
  onSaved,
}: {
  milestone: ConstructionMilestone;
  onSaved: () => Promise<void>;
}) {
  const key = useRef(crypto.randomUUID());
  return (
    <ActionDialog
      title="Reopen milestone"
      description="Reopening is recorded with your name and reason. It is refused once billing from this milestone carries an external invoice or payment reference."
      trigger="Reopen milestone"
      submitLabel="Reopen milestone"
      onOpenChange={(open) => {
        if (open) key.current = crypto.randomUUID();
      }}
      onSubmit={async (form) => {
        await send(`/api/milestones/${milestone.id}/reopen`, {
          expectedVersion: milestone.version,
          reason: form.get("reason"),
          idempotencyKey: key.current,
        });
        await onSaved();
      }}
    >
      <label>
        Reason
        <textarea name="reason" required minLength={3} maxLength={1000} />
      </label>
    </ActionDialog>
  );
}

function EvidenceItem({
  record,
  who,
}: {
  record: ConstructionEvidence;
  who: string;
}) {
  return (
    <li className={record.current ? undefined : "superseded"}>
      <span>
        <strong>{evidenceTypeLabels[record.evidenceType]}</strong>
        {record.gateId ? ` · ${record.outcome}` : " · supporting"}
        {record.current ? "" : " · superseded"}
      </span>
      <span>{record.description}</span>
      {record.reference && <small>Reference: {record.reference}</small>}
      <small>
        {who} ·{" "}
        <time dateTime={record.recordedAt}>
          {new Date(record.recordedAt).toLocaleString()}
        </time>
      </small>
    </li>
  );
}

function Readiness({
  milestone,
  view,
  reload,
}: {
  milestone: ConstructionMilestone;
  view: ConstructionView;
  reload: () => Promise<void>;
}) {
  const { data, refresh } = useOperations();
  const completeKey = useRef<{ version: number; key: string } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const name = (id: string) =>
    data?.users.find((u) => u.id === id)?.name ?? "Workspace user";
  const records = view.evidence
    .filter((e) => e.milestoneId === milestone.id)
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  const supporting = records.filter((e) => e.gateId === null && e.current);
  const editable = view.canManage && view.writable;
  const planned = milestone.status === "planned";
  const saved = async () => {
    await refresh();
    await reload();
  };
  async function complete() {
    setPending(true);
    setError("");
    // The same key is reused for a retry of this exact decision, so a repeated
    // click or a dropped connection cannot complete the milestone twice.
    if (completeKey.current?.version !== milestone.version)
      completeKey.current = {
        version: milestone.version,
        key: crypto.randomUUID(),
      };
    try {
      await send(`/api/milestones/${milestone.id}/complete`, {
        expectedVersion: milestone.version,
        idempotencyKey: completeKey.current.key,
      });
      setConfirming(false);
      await saved();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to complete the milestone.",
      );
      await reload();
    } finally {
      setPending(false);
    }
  }
  const met = milestone.gates.filter(
    (g) => !g.required || g.state === "met",
  ).length;
  return (
    <details className="readiness">
      <summary>
        Readiness
        {milestone.gates.length > 0
          ? ` · ${met} of ${milestone.gates.length} requirements met`
          : " · no requirements"}
      </summary>
      {milestone.gates.length > 0 && (
        <ul
          className="gate-list"
          aria-label={`Requirements for ${milestone.name}`}
        >
          {milestone.gates.map((gate) => {
            const current = records.find(
              (r) => r.id === gate.currentEvidenceId,
            );
            return (
              <li key={gate.id}>
                <div className="gate-head">
                  <span>
                    {gate.label}
                    <small>
                      {evidenceTypeLabels[gate.evidenceType]} required
                    </small>
                  </span>
                  <span className={`gate-state gate-${gate.state}`}>
                    {gateStateLabel[gate.state]}
                  </span>
                </div>
                {current && (
                  <small>
                    {current.description} — {name(current.recordedBy)},{" "}
                    {new Date(current.recordedAt).toLocaleDateString()}
                  </small>
                )}
                {editable && planned && (
                  <EvidenceDialog
                    milestone={milestone}
                    gate={gate}
                    supersedes={gate.currentEvidenceId}
                    onSaved={saved}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {records.length > 0 && (
        <>
          <h4>Evidence history</h4>
          <ul className="evidence-list">
            {records.map((r) => (
              <EvidenceItem key={r.id} record={r} who={name(r.recordedBy)} />
            ))}
          </ul>
        </>
      )}
      {records.length === 0 && milestone.gates.length === 0 && (
        <p className="operation-hint">No evidence recorded yet.</p>
      )}
      {editable && planned && (
        <div className="operation-actions readiness-actions">
          <EvidenceDialog
            milestone={milestone}
            gate={null}
            supersedes={supporting[0]?.id ?? null}
            onSaved={saved}
          />
          <GateDialog milestoneId={milestone.id} onSaved={saved} />
        </div>
      )}
      {planned && editable && (
        <div className="complete-block">
          {milestone.blockers.length > 0 && (
            <p className="operation-hint" id={`blockers-${milestone.id}`}>
              Required before completion: {milestone.blockers.join("; ")}.
            </p>
          )}
          {confirming ? (
            <div className="operation-actions">
              <Button
                variant="primary"
                disabled={pending}
                onClick={() => void complete()}
              >
                {pending ? "Completing…" : "Confirm completion"}
              </Button>
              <Button disabled={pending} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              variant="primary"
              disabled={milestone.blockers.length > 0}
              aria-describedby={
                milestone.blockers.length
                  ? `blockers-${milestone.id}`
                  : undefined
              }
              onClick={() => {
                setError("");
                setConfirming(true);
              }}
            >
              Complete milestone
            </Button>
          )}
          {confirming && (
            <p className="operation-hint">
              Completion is recorded with your name and the current evidence.
            </p>
          )}
        </div>
      )}
      {!planned && editable && (
        <div className="complete-block">
          <p className="operation-hint">
            Completed{" "}
            {milestone.completedAt &&
              new Date(milestone.completedAt).toLocaleString()}{" "}
            by {milestone.completedBy ? name(milestone.completedBy) : "unknown"}
            . Evidence is retained.
          </p>
          <ReopenDialog milestone={milestone} onSaved={saved} />
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}

function ApplyTemplate({
  view,
  projectId,
  onSaved,
}: {
  view: ConstructionView;
  projectId: string;
  onSaved: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const template = view.templates[0];
  if (!template) return null;
  async function apply() {
    if (!template) return;
    setPending(true);
    setError("");
    try {
      await send(`/api/projects/${projectId}/construction`, {
        templateKey: template.key,
        templateVersion: template.version,
      });
      await onSaved();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to apply the template.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="template-offer">
      <p>
        Start this project from the {template.phaseCount}-phase construction
        template.{" "}
        {template.status === "unapproved_default" &&
          "This default is a placeholder: the owner has not approved the phase list or its requirements yet."}
      </p>
      <Button disabled={pending} onClick={() => void apply()}>
        {pending ? "Applying…" : "Apply construction template"}
      </Button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function MilestonesPanel({
  projectId,
  milestones,
}: {
  projectId: string;
  milestones: Milestone[];
}) {
  const { data, refresh } = useOperations();
  const { view, error, reload } = useConstructionView(projectId);
  if (!data) return null;
  const manager = data.role !== "member";
  const readiness = (id: string) => view?.milestones.find((m) => m.id === id);
  const saved = async () => {
    await refresh();
    await reload();
  };
  const row = (m: Milestone) => {
    const r = readiness(m.id);
    return (
      <article key={m.id} className="operation-row construction-milestone">
        <div className="operation-row-main">
          <strong>{m.name}</strong>
          <small>
            {m.plannedDate ? `Planned ${m.plannedDate}` : "No planned date"} ·{" "}
            {data.users.find((u) => u.id === m.ownerId)?.name || "Unassigned"}
          </small>
          {m.completedAt && (
            <small>
              Completed {new Date(m.completedAt).toLocaleDateString()}
            </small>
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
        <StatusBadge>{m.status}</StatusBadge>
        {manager && m.status === "planned" && view?.writable !== false && (
          <OperationEditor kind="milestone" projectId={projectId} record={m} />
        )}
        {view && r && <Readiness milestone={r} view={view} reload={saved} />}
      </article>
    );
  };
  const phased = (view?.phases ?? []).map((phase) => ({
    phase,
    items: milestones
      .filter((m) => m.phaseId === phase.id)
      .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)),
  }));
  const loose = milestones
    .filter((m) => !m.phaseId || !view?.phases.some((p) => p.id === m.phaseId))
    .sort((a, b) =>
      (a.plannedDate || "9999").localeCompare(b.plannedDate || "9999"),
    );
  return (
    <section
      className="panel operations-section construction-panel"
      aria-labelledby="milestones-heading"
    >
      <div className="operation-heading">
        <h2 id="milestones-heading">Milestones</h2>
        {manager && view?.writable !== false && (
          <OperationEditor kind="milestone" projectId={projectId} />
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          Construction readiness is unavailable: {error}
        </p>
      )}
      {view?.plan && (
        <p className="operation-hint">
          Template {view.plan.templateKey} v{view.plan.templateVersion}
          {view.plan.templateStatus === "unapproved_default" &&
            " — placeholder awaiting owner approval"}
          . Applied by{" "}
          {data.users.find((u) => u.id === view.plan?.appliedBy)?.name ??
            "a team member"}
          .
        </p>
      )}
      {view && !view.plan && view.canManage && view.writable && (
        <ApplyTemplate view={view} projectId={projectId} onSaved={saved} />
      )}
      {view && !view.writable && (
        <p className="operation-hint">
          This project is {view.project.status.replaceAll("_", " ")}, so
          construction records are read-only.
        </p>
      )}
      {phased.map(({ phase, items }) => {
        const done = items.filter((m) => m.status === "complete").length;
        return (
          <div className="construction-phase" key={phase.id}>
            <h3>
              {phase.sequence}. {phase.name}
              <small>
                {done} of {items.length} complete
              </small>
            </h3>
            {items.map(row)}
          </div>
        );
      })}
      {loose.length > 0 && (
        <div className="construction-phase">
          {phased.length > 0 && <h3>Other milestones</h3>}
          {loose.map(row)}
        </div>
      )}
      {!milestones.length && (
        <EmptyState
          title="No milestones yet"
          description="Create milestones to start planning and tracking work."
        />
      )}
    </section>
  );
}
