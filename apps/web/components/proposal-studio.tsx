"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOperations } from "./operations-provider";
import { Button, EmptyState, PageHeader } from "./ui";
import type { contractReviewPacket } from "../lib/proposal-handoff";
import type { ProposalDesignOption } from "./proposal-launchpad";
import { ProposalContract } from "./proposal-contract";
import {
  EstimateBuilder,
  type EstimateBuilderState,
  type EstimateController,
} from "./estimate-builder";
import "./proposal-studio.css";
import { readJsonBody } from "../lib/read-json";

type Summary = {
  id: string;
  opportunityId: string;
  title: string;
  status: string;
  currentVersion: number;
  readiness: string;
  createdAt: string;
};
type SourceList = {
  proposals: Summary[];
  designs: ProposalDesignOption[];
  opportunities: { id: string; name: string }[];
};
type Detail = {
  id: string;
  status: string;
  shareActive: boolean;
  currentVersion: number;
  submittedBy: string | null;
  versionCreatedBy: string | null;
  opportunityTitle?: string | null;
  versionId: string;
  version: number;
  document: {
    title: string;
    customerName: string;
    contentHash: string;
    expiresAt: string | null;
  };
  validation: {
    state: string;
    issues: { message: string; critical: boolean }[];
  };
  versions: {
    id: string;
    version: number;
    contentHash: string;
    readiness: string;
    createdAt: string;
  }[];
  events: {
    id: string;
    eventType: string;
    createdAt: string;
    payload?: { selfApproved?: boolean };
  }[];
};
const readable = (text: string) => text.replaceAll("-", " ");
export function ProposalStudio({
  initialProposalId = "",
  initialOpportunityId = "",
}: {
  initialProposalId?: string;
  initialOpportunityId?: string;
}) {
  const { data } = useOperations();
  const [sources, setSources] = useState<SourceList>({
    proposals: [],
    designs: [],
    opportunities: [],
  });
  const [opportunityId, setOpportunityId] = useState(initialOpportunityId);
  const [designRevisionId, setDesignRevisionId] = useState("");
  const [selected, setSelected] = useState(initialProposalId);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selectedVersion, setSelectedVersion] = useState("");
  const estimateController = useRef<EstimateController | null>(null);
  const estimateDirty = useRef(false);
  const [estimateState, setEstimateState] = useState<EstimateBuilderState>({
    dirty: false,
    loaded: false,
    failed: false,
  });
  const [expiresAt, setExpiresAt] = useState("");
  const [reviewUrl, setReviewUrl] = useState("");
  const [handoff, setHandoff] = useState<ReturnType<
    typeof contractReviewPacket
  > | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const onEstimateState = useCallback((state: EstimateBuilderState) => {
    estimateDirty.current = state.dirty;
    setEstimateState((previous) =>
      previous.dirty === state.dirty &&
      previous.loaded === state.loaded &&
      previous.failed === state.failed
        ? previous
        : state,
    );
  }, []);
  // Switching opportunity or proposal would drop typed estimate changes: ask first.
  const confirmLeave = () => {
    if (!estimateDirty.current) return true;
    if (
      !window.confirm(
        "You have unsaved estimate changes. Leave without saving them?",
      )
    )
      return false;
    // Leaving on purpose discards them: they are not offered back later.
    estimateController.current?.discard();
    return true;
  };
  const loadSources = useCallback(async () => {
    const response = await fetch("/api/proposals", { cache: "no-store" });
    const result = await readJsonBody(response);
    if (!response.ok)
      throw new Error(result.error ?? "Proposal Studio is unavailable");
    setSources({
      proposals: result.proposals ?? [],
      designs: result.designs ?? [],
      opportunities: result.opportunities ?? [],
    });
  }, []);
  const loadDetail = useCallback(async (id: string, versionId = "") => {
    const response = await fetch(
      `/api/proposals/${encodeURIComponent(id)}${versionId ? `?versionId=${encodeURIComponent(versionId)}` : ""}`,
      { cache: "no-store" },
    );
    const result = await readJsonBody(response);
    if (!response.ok)
      throw new Error(result.error ?? "Proposal version unavailable");
    setDetail(result);
  }, []);
  useEffect(() => {
    void loadSources().catch((cause) => setError(cause.message));
  }, [loadSources]);
  useEffect(() => {
    setHandoff(null);
    if (!selected) {
      setDetail(null);
      return;
    }
    setDetail(null);
    let alive = true;
    const query = selectedVersion
      ? `?versionId=${encodeURIComponent(selectedVersion)}`
      : "";
    void fetch(`/api/proposals/${encodeURIComponent(selected)}${query}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const result = await readJsonBody(response);
        if (!response.ok)
          throw new Error(result.error ?? "Proposal version unavailable");
        if (alive) setDetail(result);
      })
      .catch((cause) => {
        if (alive) setError(cause.message);
      });
    return () => {
      alive = false;
    };
  }, [selected, selectedVersion]);
  if (!data) return null;
  if (data.role === "member")
    return (
      <EmptyState
        kind="locked"
        title="Proposal Studio access restricted"
        description="A manager or administrator is required to prepare and approve proposals."
      />
    );
  // The estimate belongs to the opportunity, which a proposal opened by link (?id=) also
  // names: the builder must load for it, and nothing is generated until it has.
  const effectiveOpportunityId =
    opportunityId ||
    sources.proposals.find((entry) => entry.id === selected)?.opportunityId ||
    "";
  const builderDesigns = sources.designs.filter(
    (entry) => entry.opportunityId === effectiveOpportunityId,
  );
  const waitingForEstimate =
    (!!selected && !effectiveOpportunityId) ||
    (!!effectiveOpportunityId && !estimateState.loaded);
  function keyFor(value: unknown) {
    const signature = JSON.stringify(value);
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, key: crypto.randomUUID() };
    return attempt.current.key;
  }
  async function generate(
    requestedType: "preliminary" | "contract-ready",
    revise = false,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setHandoff(null);
    setReviewUrl("");
    try {
      // Generation always uses the saved estimate: unsaved edits are saved first.
      let estimate: { id: string; version: number } | undefined;
      if (waitingForEstimate)
        throw new Error(
          "The estimate has not loaded yet, so nothing was generated. Wait for it, or retry loading it.",
        );
      if (effectiveOpportunityId) {
        if (!estimateController.current)
          throw new Error("The estimate is not available. Reload the page.");
        const saved = await estimateController.current.save({
          confirmRestored: true,
        });
        if (saved === null)
          throw new Error(
            "The estimate could not be saved, so no proposal was generated. Fix the message in the estimate and try again.",
          );
        if (saved !== "none") estimate = saved;
      }
      const payload = {
        opportunityId: effectiveOpportunityId,
        ...(designRevisionId ? { designRevisionId } : {}),
        requestedType,
        ...(revise && selected ? { proposalId: selected } : {}),
        ...(estimate ? { estimate } : {}),
      };
      if (!payload.opportunityId)
        throw new Error(
          "Choose an existing opportunity before generating a proposal.",
        );
      const response = await fetch("/api/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, idempotencyKey: keyFor(payload) }),
      });
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(
          result.error ??
            "Proposal generation was blocked. Review the source information.",
        );
      attempt.current = null;
      setSelectedVersion("");
      setSelected(result.id);
      await Promise.all([loadSources(), loadDetail(result.id)]);
      setNotice(
        `Created immutable proposal version ${result.version}. Nothing has been sent.`,
      );
      window.history.replaceState(
        null,
        "",
        `/proposal-studio?id=${encodeURIComponent(result.id)}`,
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not generate proposal",
      );
    } finally {
      setBusy(false);
    }
  }
  async function act(action: string) {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setHandoff(null);
    try {
      if (action === "share" && !expiresAt)
        throw new Error(
          "Choose an expiration time for this private review link.",
        );
      const payload = {
        action,
        versionId: detail.versionId,
        ...(action === "share"
          ? { expiresAt: new Date(expiresAt).toISOString() }
          : {}),
      };
      const response = await fetch(
        `/api/proposals/${encodeURIComponent(detail.id)}/actions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, idempotencyKey: keyFor(payload) }),
        },
      );
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(
          result.error ??
            "This action is unavailable for the selected version.",
        );
      attempt.current = null;
      if (result.handoff) setHandoff(result.handoff);
      if (result.reviewUrl) setReviewUrl(result.reviewUrl);
      await Promise.all([loadSources(), loadDetail(detail.id)]);
      setNotice(
        action === "share"
          ? "Private review access created. Copy the link to share it through an authorized channel; no message was sent."
          : "Exact-version action recorded.",
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not update proposal",
      );
    } finally {
      setBusy(false);
    }
  }
  const current = detail && detail.version === detail.currentVersion;
  // Separation of duties: a manager who submitted or created this exact version may not
  // approve it; an administrator may. The server still enforces this; the UI only disables
  // the action for the non-admin.
  const viewerId = data?.currentUser.id;
  const ownVersion =
    !!viewerId &&
    !!detail &&
    (detail.submittedBy === viewerId || detail.versionCreatedBy === viewerId);
  const sameReviewer = ownVersion && data?.role !== "admin";
  const adminSelfApproval = ownVersion && data?.role === "admin";
  // A revoked or lapsed link can be replaced while customer review is still open.
  const reshare =
    !!detail &&
    ["shared", "customer-review"].includes(detail.status) &&
    !detail.shareActive;
  return (
    <div className="proposal-studio">
      <PageHeader
        eyebrow="Commercial"
        title="Proposal Studio"
        description="A considered invitation. Grounded in your project. Preserved with every decision."
      />
      <div className="proposal-studio-intro">
        <p className="proposal-eyebrow">
          APEX Designer Pools · Architectural proposals
        </p>
        <h2>Beautiful decisions begin with a clear proposal.</h2>
        <p>
          Generate a private draft from authorized project records. Review the
          sources, approve an exact version, then explicitly create homeowner
          access.
        </p>
      </div>
      {error && (
        <p className="proposal-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="proposal-notice" role="status">
          {notice}
        </p>
      )}
      <fieldset disabled={busy} className="proposal-edit-lock">
        <section className="proposal-controls">
          <div>
            <h2>Create an invitation</h2>
            <label>
              Proposal opportunity
              <select
                value={effectiveOpportunityId}
                onChange={(event) => {
                  if (!confirmLeave()) return;
                  setOpportunityId(event.target.value);
                  setDesignRevisionId("");
                }}
              >
                <option value="">Choose an opportunity</option>
                {sources.opportunities.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Design source revision
              <select
                value={designRevisionId}
                onChange={(event) => setDesignRevisionId(event.target.value)}
              >
                <option value="">No design selected · preliminary</option>
                {sources.designs
                  .filter(
                    (entry) => entry.opportunityId === effectiveOpportunityId,
                  )
                  .map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title} · revision {entry.revision}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="proposal-generation-actions">
            <Button
              type="button"
              variant="primary"
              disabled={waitingForEstimate}
              onClick={() => void generate("preliminary")}
            >
              {busy ? "Working…" : "Generate Proposal"}
            </Button>
            <Button
              type="button"
              disabled={waitingForEstimate}
              onClick={() => void generate("contract-ready")}
            >
              Validate contract-ready proposal
            </Button>
            <p>
              Missing upstream records are disclosed. Contract-ready generation
              is blocked until required sources and financial terms are
              verified.
            </p>
          </div>
        </section>
        {effectiveOpportunityId && (
          <EstimateBuilder
            key={effectiveOpportunityId}
            opportunityId={effectiveOpportunityId}
            designs={builderDesigns}
            designRevisionId={designRevisionId}
            ref={estimateController}
            onStateChange={onEstimateState}
          />
        )}
        <section className="proposal-library">
          <h2>Proposal library</h2>
          {!sources.proposals.length ? (
            <p>No proposals yet. Start with an existing opportunity.</p>
          ) : (
            <div className="proposal-records">
              {sources.proposals.map((proposal) => (
                <button
                  type="button"
                  key={proposal.id}
                  className={selected === proposal.id ? "active" : ""}
                  onClick={() => {
                    if (
                      proposal.opportunityId !== effectiveOpportunityId &&
                      !confirmLeave()
                    )
                      return;
                    setSelected(proposal.id);
                    setSelectedVersion("");
                    setReviewUrl("");
                    setHandoff(null);
                    setError("");
                    setOpportunityId(proposal.opportunityId);
                  }}
                >
                  <strong>{proposal.title}</strong>
                  <span>
                    Version {proposal.currentVersion} ·{" "}
                    {readable(proposal.status)} · {proposal.readiness}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
        {detail && (
          <section className="proposal-inspection">
            <div className="proposal-version-heading">
              <div>
                <p className="proposal-eyebrow">
                  {detail.document.customerName}
                </p>
                <h2>{detail.document.title}</h2>
                {detail.opportunityTitle &&
                  detail.opportunityTitle !== detail.document.title && (
                    <p>Opportunity: {detail.opportunityTitle}</p>
                  )}
                <p>
                  Version {detail.version} · {readable(detail.status)} ·{" "}
                  {detail.validation.state}
                </p>
              </div>
              <label>
                Proposal version
                <select
                  value={detail.versionId}
                  onChange={(event) => {
                    setSelectedVersion(event.target.value);
                    setReviewUrl("");
                    setHandoff(null);
                  }}
                >
                  {detail.versions.map((version) => (
                    <option key={version.id} value={version.id}>
                      Version {version.version} · {version.readiness}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {!current && (
              <p className="proposal-notice">
                Historical snapshot. Approval and sharing actions apply only to
                the current version.
              </p>
            )}
            {detail.validation.issues.length > 0 && (
              <details className="proposal-readiness" open>
                <summary>Source readiness and qualifications</summary>
                <ul>
                  {detail.validation.issues.map((issue, index) => (
                    <li key={`${index}-${issue.message}`}>{issue.message}</li>
                  ))}
                </ul>
              </details>
            )}
            <div className="proposal-review-actions">
              <a
                className="button button-secondary"
                href={`/api/proposals/${encodeURIComponent(detail.id)}/pdf?versionId=${encodeURIComponent(detail.versionId)}`}
                target="_blank"
                rel="noreferrer"
              >
                Download private PDF
              </a>
              <a
                href={`/api/proposals/${encodeURIComponent(detail.id)}/preview?versionId=${encodeURIComponent(detail.versionId)}`}
                target="_blank"
                rel="noreferrer"
              >
                Open digital preview ↗
              </a>
              {current && detail.status === "draft" && (
                <Button type="button" onClick={() => void act("submit")}>
                  Submit for internal review
                </Button>
              )}
              {current && detail.status === "internal-review" && (
                <>
                  <Button
                    type="button"
                    onClick={() => void act("approve")}
                    disabled={sameReviewer}
                    aria-describedby={
                      sameReviewer || adminSelfApproval
                        ? `own-approval-${detail.versionId}`
                        : undefined
                    }
                  >
                    Approve exact version
                  </Button>
                  {sameReviewer && (
                    <small id={`own-approval-${detail.versionId}`}>
                      You created or submitted this version, so another manager
                      or administrator must approve it.
                    </small>
                  )}
                  {adminSelfApproval && (
                    <small id={`own-approval-${detail.versionId}`}>
                      This version is yours; approving it is recorded as an
                      administrator self-approval.
                    </small>
                  )}
                </>
              )}
              {current && (detail.status === "approved" || reshare) && (
                <>
                  <label>
                    Private review link expires
                    <input
                      type="datetime-local"
                      value={expiresAt}
                      onChange={(event) => setExpiresAt(event.target.value)}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => void act("share")}
                  >
                    {reshare
                      ? "Issue new private review link"
                      : "Create private review link"}
                  </Button>
                </>
              )}
              {current &&
                ["shared", "customer-review"].includes(detail.status) && (
                  <Button type="button" onClick={() => void act("expire")}>
                    Expire customer access
                  </Button>
                )}
              <Button
                type="button"
                disabled={waitingForEstimate}
                onClick={() => void generate("preliminary", true)}
              >
                Generate revised proposal
              </Button>
            </div>
            {reviewUrl && (
              <div className="proposal-share-receipt">
                <label>
                  Private homeowner review link
                  <input readOnly value={reviewUrl} />
                </label>
                <Button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(
                        new URL(reviewUrl, window.location.origin).href,
                      )
                      .then(() =>
                        setNotice("Private link copied. No message sent."),
                      )
                      .catch(() =>
                        setError("Copy the private link from the field."),
                      );
                  }}
                >
                  Copy review link
                </Button>
                <p>
                  This link grants access to this customer’s exact proposal
                  version. Treat it as confidential.
                </p>
              </div>
            )}
            <iframe
              sandbox=""
              referrerPolicy="no-referrer"
              className="proposal-preview"
              title={`Proposal version ${detail.version} private preview`}
              src={`/api/proposals/${encodeURIComponent(detail.id)}/preview?versionId=${encodeURIComponent(detail.versionId)}`}
            />
            {current &&
              [
                "shared",
                "customer-review",
                "accepted",
                "declined",
                "revision-requested",
              ].includes(detail.status) && (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => void act("revoke")}
                >
                  Revoke customer access
                </Button>
              )}
            {current && detail.status === "accepted" && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => void act("handoff")}
              >
                Prepare contract review packet
              </Button>
            )}
            {handoff !== null &&
              handoff.source.proposalId === detail.id &&
              handoff.source.versionId === detail.versionId &&
              handoff.source.contentHash === detail.document.contentHash && (
                <details open>
                  <summary>
                    Contract review packet · no contract signed or project
                    created
                  </summary>
                  <pre>{JSON.stringify(handoff, null, 2)}</pre>
                </details>
              )}
            {detail.status === "accepted" && (
              <ProposalContract
                proposalId={detail.id}
                versionId={detail.versionId}
                versionNumber={detail.version}
                canManage={data.role === "manager" || data.role === "admin"}
              />
            )}
            <details className="proposal-audit">
              <summary>Version and action receipt</summary>
              <p className="proposal-hash">
                Content SHA-256: {detail.document.contentHash}
              </p>
              <p>
                Approvals and acknowledgment retain the exact version. Customer
                acknowledgment is not a signed construction contract.
              </p>
              <ul>
                {detail.events.map((event) => (
                  <li key={event.id}>
                    {readable(event.eventType)}
                    {event.payload?.selfApproved
                      ? " (administrator self-approval)"
                      : ""}{" "}
                    · {new Date(event.createdAt).toLocaleString()}
                  </li>
                ))}
              </ul>
            </details>
          </section>
        )}
      </fieldset>
    </div>
  );
}
