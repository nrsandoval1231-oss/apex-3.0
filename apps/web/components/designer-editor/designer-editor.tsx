"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState, PageHeader, Button, StatusBadge } from "../ui";
import { useOperations } from "../operations-provider";
import { readJsonBody } from "../../lib/read-json";
import type { DesignRevision } from "../../lib/design";
import {
  parseJob,
  serializeJob,
} from "../../../../packages/designer-engine/src/jobFile";
import type { Job } from "../../../../packages/designer-engine/src/types";
import {
  estimateRequest,
  estimateTarget,
  failureMessage,
  MODEL_LABELS,
  modelState,
  saveRequest,
} from "../../lib/designer-editor/api";
import {
  starterJob,
  TEMPLATE_NOTICE,
} from "../../lib/designer-editor/job-edit";
import {
  analyzeJob,
  saveReadiness,
  type LiveResult,
} from "../../lib/designer-editor/live";
import { Controls } from "./controls";
import { PlanDrawing, SectionDrawing } from "./drawing";
import { TextField } from "./fields";
import { Quantities } from "./quantities";
import "./designer-editor.css";

type StoredRevision = DesignRevision & { version: number };

const newKey = () => crypto.randomUUID();

/** What the editor is showing, and whether it can be changed. */
interface Working {
  readonly job: Job;
  /** Revision the job came from, or null for the template. */
  readonly source: StoredRevision | null;
  readonly editable: boolean;
  readonly origin: "template" | "revision";
}

function jobFromRevision(revision: StoredRevision): Job | null {
  if (!revision.geometryEnvelope) return null;
  const parsed = parseJob(revision.geometryEnvelope.jobFile);
  return parsed.ok ? parsed.job : null;
}

export function DesignerEditor({
  designId,
  opportunityId,
}: {
  designId: string | null;
  opportunityId: string | null;
}) {
  const { data } = useOperations();
  const router = useRouter();
  const [revisions, setRevisions] = useState<StoredRevision[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const loaded = useRef(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/designs", { cache: "no-store" });
    const body = await readJsonBody(response);
    if (!response.ok) throw new Error(body.error ?? "Could not load designs");
    return body as StoredRevision[];
  }, []);

  useEffect(() => {
    if (!designId || loaded.current) return;
    loaded.current = true;
    load()
      .then((all) =>
        setRevisions(
          all
            .filter((r) => r.designId === designId)
            .sort((a, b) => b.revision - a.revision),
        ),
      )
      .catch((error: Error) => setLoadError(error.message));
  }, [designId, load]);

  if (!data) return null;
  if (data.role === "member")
    return (
      <EmptyState
        kind="locked"
        title="Designer access restricted"
        description="The Designer is available to managers and administrators."
      />
    );
  if (designId && loadError)
    return (
      <EmptyState
        kind="error"
        title="Design unavailable"
        description={loadError}
        action={<Link href="/design-studio">Back to Design Studio</Link>}
      />
    );
  if (designId && !revisions)
    return (
      <p className="operation-hint" role="status">
        Loading design…
      </p>
    );
  if (designId && revisions && revisions.length === 0)
    return (
      <EmptyState
        title="Design not found"
        description="This design may not exist or you may not have access."
        action={<Link href="/design-studio">Back to Design Studio</Link>}
      />
    );
  const opportunity = (data.crm?.leads ?? []).find(
    (lead) => lead.id === (revisions?.[0]?.opportunityId ?? opportunityId),
  );
  if (!designId && !opportunity)
    return (
      <EmptyState
        title="Choose an opportunity"
        description="A Designer model belongs to an existing opportunity. Start one from Design Studio."
        action={<Link href="/design-studio">Back to Design Studio</Link>}
      />
    );
  return (
    <EditorBody
      key={designId ?? "new"}
      designId={designId}
      opportunityId={revisions?.[0]?.opportunityId ?? opportunityId!}
      opportunityName={opportunity?.name ?? "this opportunity"}
      initialRevisions={revisions ?? []}
      reload={load}
      go={(href) => router.push(href)}
      replace={(href) => router.replace(href)}
    />
  );
}

function EditorBody({
  designId,
  opportunityId,
  opportunityName,
  initialRevisions,
  reload,
  go,
  replace,
}: {
  designId: string | null;
  opportunityId: string;
  opportunityName: string;
  initialRevisions: StoredRevision[];
  reload: () => Promise<StoredRevision[]>;
  go: (href: string) => void;
  replace: (href: string) => void;
}) {
  const [revisions, setRevisions] = useState(initialRevisions);
  const latest = revisions[0] ?? null;
  const initial = useMemo<Working>(() => {
    const parsed = latest ? jobFromRevision(latest) : null;
    if (latest && parsed) {
      const current = modelState(latest.geometryEnvelope) === "current";
      return {
        job: parsed,
        source: latest,
        editable: current,
        origin: "revision",
      };
    }
    return {
      job: starterJob(`${opportunityName} pool`),
      source: null,
      editable: true,
      origin: "template",
    };
    // The first render decides what is opened; later saves must not reset it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [working, setWorking] = useState<Working>(initial);
  const { job } = working;
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [live, setLive] = useState<LiveResult | null>(null);
  const [version, setVersion] = useState<number | null>(
    latest?.version ?? null,
  );
  const [title, setTitle] = useState(
    latest?.title ?? `${opportunityName}: Designer model`,
  );
  const [description, setDescription] = useState(
    latest?.description ??
      "Pool geometry and quantities from the Designer. Dimensions entered by staff; not surveyed.",
  );
  const [sourceReference, setSourceReference] = useState(
    latest?.sourceReference ?? "Designer editor; dimensions entered by staff",
  );
  const [baseline, setBaseline] = useState(() => safeSerialize(initial.job));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [creating, setCreating] = useState(false);
  const requestId = useRef(newKey());
  const estimateKeys = useRef(new Map<string, string>());

  const problemList = Object.values(problems);
  const dirty = safeSerialize(job) !== baseline;
  const update = useCallback(
    (edit: (current: Job) => Job) =>
      setWorking((w) => (w.editable ? { ...w, job: edit(w.job) } : w)),
    [],
  );
  const onProblem = useCallback((id: string, text: string | null) => {
    setProblems((current) => {
      if (text === null) {
        if (!(id in current)) return current;
        const { [id]: _removed, ...rest } = current;
        void _removed;
        return rest;
      }
      return current[id] === text ? current : { ...current, [id]: text };
    });
  }, []);
  const clearProblems = useCallback((prefix: string) => {
    setProblems((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([id]) => !id.startsWith(prefix)),
      ),
    );
  }, []);

  // Recalculate shortly after the last edit, so dragging stays smooth.
  const [pending, setPending] = useState(false);
  useEffect(() => {
    setPending(true);
    const timer = setTimeout(() => {
      setLive(analyzeJob(job));
      setPending(false);
    }, 200);
    return () => clearTimeout(timer);
  }, [job]);

  const readiness = useMemo(() => saveReadiness(job), [job]);
  const textReady =
    title.trim().length > 0 &&
    description.trim().length > 0 &&
    sourceReference.trim().length > 0;
  const saveBlocked = !working.editable
    ? "Open a new revision to edit and save."
    : problemList.length > 0
      ? "Fix the highlighted values first."
      : !readiness.ok
        ? readiness.reason
        : !textReady
          ? "Add a title, description and source reference."
          : !dirty && working.origin === "revision"
            ? "No changes since the last saved revision."
            : "";

  async function save() {
    if (saveBlocked || !readiness.ok) return;
    setSaving(true);
    setMessage(null);
    try {
      const request = saveRequest({
        designId,
        opportunityId,
        version,
        requestId: requestId.current,
        title,
        description,
        sourceReference,
        jobFile: readiness.jobFile,
      });
      const response = await fetch(request.url, {
        method: request.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.body),
      });
      const body = await readJsonBody(response);
      if (!response.ok) {
        setMessage({
          kind: "error",
          text: failureMessage(response.status, body, "save"),
        });
        return;
      }
      requestId.current = newKey();
      if (!designId) {
        // A new design lives at its own address, so reloading shows it.
        replace(`/design-studio/${body.designId}/editor`);
        return;
      }
      const all = (await reload())
        .filter((r) => r.designId === designId)
        .sort((a, b) => b.revision - a.revision);
      setRevisions(all);
      setVersion(all[0]?.version ?? body.version);
      setBaseline(readiness.jobFile);
      setWorking((w) => ({
        ...w,
        source: all.find((r) => r.id === body.id) ?? all[0] ?? null,
        origin: "revision",
        editable: true,
      }));
      setMessage({
        kind: "ok",
        text: `Saved as revision ${body.revision}. It cannot be changed; further edits are saved as a new revision.`,
      });
    } catch {
      setMessage({
        kind: "error",
        text: failureMessage(0, null, "save"),
      });
    } finally {
      setSaving(false);
    }
  }

  async function createEstimate() {
    const revision = working.source;
    if (!revision) return;
    setCreating(true);
    setMessage(null);
    try {
      const keys = estimateKeys.current;
      const key = keys.get(revision.id) ?? newKey();
      keys.set(revision.id, key);
      const request = estimateRequest(revision.id, key);
      const response = await fetch(request.url, {
        method: request.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.body),
      });
      const body = await readJsonBody(response);
      if (!response.ok) {
        setMessage({
          kind: "error",
          text: failureMessage(response.status, body, "estimate"),
        });
        return;
      }
      go(estimateTarget(opportunityId, body.id));
    } catch {
      setMessage({
        kind: "error",
        text: failureMessage(0, null, "estimate"),
      });
    } finally {
      setCreating(false);
    }
  }

  const sourceState = modelState(working.source?.geometryEnvelope);
  const canEstimate =
    working.origin === "revision" &&
    working.source !== null &&
    sourceState === "current" &&
    !dirty &&
    live?.status === "ok" &&
    live.blockers.length === 0;
  const estimateReason = !working.source
    ? "Save a revision first."
    : sourceState !== "current"
      ? "This revision uses an older quantity model. Re-save it in the current model first."
      : dirty
        ? "Save your changes first; estimates are made from a saved revision."
        : live?.status !== "ok"
          ? "The model cannot be calculated."
          : live.blockers.length > 0
            ? "Resolve the blocking reasons shown with the quantities."
            : "";

  function viewRevision(revision: StoredRevision) {
    const parsed = jobFromRevision(revision);
    setProblems({});
    setMessage(null);
    if (!parsed) {
      setWorking({
        job: starterJob(`${opportunityName} pool`),
        source: revision,
        editable: false,
        origin: "revision",
      });
      return;
    }
    setBaseline(safeSerialize(parsed));
    setWorking({
      job: parsed,
      source: revision,
      editable:
        revision.id === latest?.id &&
        modelState(revision.geometryEnvelope) === "current",
      origin: "revision",
    });
  }

  function editFrom(revision: StoredRevision) {
    const parsed =
      jobFromRevision(revision) ?? starterJob(`${opportunityName} pool`);
    setProblems({});
    setMessage(null);
    setBaseline(safeSerialize(parsed));
    setWorking({
      job: parsed,
      source: revision,
      editable: true,
      origin: "revision",
    });
    // Force "unsaved" so the first save is allowed: a new revision from this one.
    setBaseline("");
  }

  const viewing = working.source;
  const viewingOld =
    viewing !== null &&
    (viewing.id !== latest?.id || sourceState !== "current");

  return (
    <main className="designer-editor">
      <PageHeader
        eyebrow="Design"
        title="Designer"
        description={`Edit the pool for ${opportunityName}, see the drawings and quantities update, and save an immutable revision.`}
      >
        <Link className="button button-secondary" href="/design-studio">
          Design Studio
        </Link>
      </PageHeader>

      {working.origin === "template" ? (
        <p className="de-notice" role="note" data-testid="template-notice">
          {TEMPLATE_NOTICE}
        </p>
      ) : null}
      {viewing && !working.editable ? (
        <div className="de-notice" role="status" data-testid="read-only-notice">
          <strong>
            Read only: revision {viewing.revision} ({MODEL_LABELS[sourceState]}
            ).
          </strong>{" "}
          {sourceState === "older"
            ? "It was saved with an older quantity model. The quantities below are recalculated with the current model, and no estimate can be made from this revision. Re-save it in the current model to use it commercially."
            : sourceState === "none"
              ? "No geometry was saved with this revision."
              : "A newer revision exists."}{" "}
          <Button type="button" size="small" onClick={() => editFrom(viewing)}>
            {sourceState === "older"
              ? "Re-save in the current model"
              : "Start a new revision from this one"}
          </Button>
        </div>
      ) : null}

      <div className="de-layout">
        <div className="de-drawings">
          <h2>Plan</h2>
          <PlanDrawing
            job={job}
            readOnly={!working.editable}
            onJob={(next) => update(() => next)}
          />
          <h2>Section</h2>
          <SectionDrawing
            job={job}
            readOnly={!working.editable}
            onJob={(next) => update(() => next)}
          />
        </div>
        <div className="de-inputs">
          <Controls
            job={job}
            disabled={!working.editable}
            update={update}
            onProblem={onProblem}
            clearProblems={clearProblems}
          />
        </div>
        <div className="de-results">
          <Quantities live={live} problems={problemList} pending={pending} />

          <section className="de-save" aria-labelledby="de-save-title">
            <h2 id="de-save-title">Save a revision</h2>
            <TextField
              label="Title"
              value={title}
              maxLength={160}
              required
              disabled={!working.editable}
              onValue={setTitle}
            />
            <TextField
              label="Description"
              value={description}
              maxLength={10000}
              multiline
              required
              disabled={!working.editable}
              onValue={setDescription}
            />
            <TextField
              label="Source reference"
              value={sourceReference}
              maxLength={2000}
              required
              disabled={!working.editable}
              onValue={setSourceReference}
            />
            <div className="de-actions">
              <Button
                type="button"
                variant="primary"
                disabled={saving || saveBlocked !== ""}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Save revision"}
              </Button>
              <Button
                type="button"
                disabled={creating || !canEstimate}
                onClick={() => void createEstimate()}
              >
                {creating ? "Creating…" : "Create estimate"}
              </Button>
            </div>
            {saveBlocked ? (
              <p className="de-hint" data-testid="save-blocked">
                Cannot save: {saveBlocked}
              </p>
            ) : null}
            {!canEstimate ? (
              <p className="de-hint" data-testid="estimate-blocked">
                Cannot create an estimate yet: {estimateReason}
              </p>
            ) : null}
            {message ? (
              <p
                className={message.kind === "ok" ? "de-saved" : "de-problem"}
                role={message.kind === "ok" ? "status" : "alert"}
                data-testid="save-message"
              >
                {message.text}
              </p>
            ) : null}
          </section>

          <section className="de-history" aria-labelledby="de-history-title">
            <h2 id="de-history-title">Revision history</h2>
            {revisions.length === 0 ? (
              <p className="de-hint">Nothing saved yet.</p>
            ) : (
              <ol>
                {revisions.map((revision) => {
                  const state = modelState(revision.geometryEnvelope);
                  const open = viewing?.id === revision.id;
                  return (
                    <li key={revision.id}>
                      <div>
                        <strong>Revision {revision.revision}</strong>{" "}
                        <StatusBadge>{MODEL_LABELS[state]}</StatusBadge>
                        <br />
                        <small>
                          {revision.title} ·{" "}
                          {new Date(revision.createdAt).toLocaleString()}
                        </small>
                      </div>
                      <Button
                        type="button"
                        size="small"
                        aria-pressed={open}
                        onClick={() => viewRevision(revision)}
                      >
                        {open ? "Showing" : "View"}
                      </Button>
                    </li>
                  );
                })}
              </ol>
            )}
            {viewingOld && working.editable ? (
              <p className="de-hint">
                Editing from revision {viewing?.revision}. Saving adds a new
                revision; the old one is unchanged.
              </p>
            ) : null}
          </section>
        </div>
      </div>
    </main>
  );
}

function safeSerialize(job: Job): string {
  try {
    return serializeJob(job);
  } catch {
    return "";
  }
}
