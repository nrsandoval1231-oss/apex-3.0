"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOperations } from "./operations-provider";
import { Button, EmptyState, PageHeader } from "./ui";
import type { contractReviewPacket } from "../lib/proposal-handoff";
import type { ProposalDesignOption } from "./proposal-launchpad";
import { ProposalContract } from "./proposal-contract";
import type { ContractState } from "./contract-panel";
import {
  CONTRACT_LIST_CAP,
  isEstimateLocked,
  isLockUnknown,
  mergeContractStates,
} from "../lib/estimate-lock";
import { formatStaffDate, formatStaffDateTime } from "../lib/staff-time";
import { statusLabel } from "../lib/status-label";
import {
  EstimateBuilder,
  type EstimateBuilderState,
  type EstimateController,
} from "./estimate-builder";
import "./proposal-studio.css";
import { readJsonBody } from "../lib/read-json";
import { issueText, readinessText } from "../lib/proposal-staff-text";
import {
  eventsForVersion,
  customerComments,
  eventLabel,
  eventMessage,
  shortReference,
} from "../lib/proposal-history";

type Summary = {
  id: string;
  opportunityId: string;
  customerName?: string;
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
  customerEmail?: string | null;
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
    issues: { code?: string; message: string; critical: boolean }[];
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
    versionId?: string | null;
    createdAt: string;
    payload?: { selfApproved?: boolean; message?: unknown };
  }[];
};
const readable = statusLabel;
type Loaded = "loading" | "ready" | "failed";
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
  // The library shows a loading note until the first fetch settles, never "No proposals yet".
  const [sourcesLoaded, setSourcesLoaded] = useState<Loaded>("loading");
  // Each proposal's contract state (from GET /api/contracts and the contract panel). The
  // estimate lock depends on it, so it is unknown until the first answer settles.
  const [contractStates, setContractStates] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  const [contractsStatus, setContractsStatus] = useState<Loaded>("loading");
  // The list is capped: a proposal it does not name is then unknown, not unlocked.
  const [contractsTruncated, setContractsTruncated] = useState(false);
  // Proposals whose state the contract panel reported; the list never overwrites those.
  const reportedContracts = useRef(new Set<string>());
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
    setSourcesLoaded("ready");
  }, []);
  // Merges the contract states into what is known; a failure keeps the lock "unknown".
  const loadContracts = useCallback(async () => {
    try {
      const response = await fetch("/api/contracts", { cache: "no-store" });
      const result = await readJsonBody(response);
      if (!response.ok || !Array.isArray(result))
        throw new Error("contracts unavailable");
      setContractStates((previous) =>
        mergeContractStates(previous, result, reportedContracts.current),
      );
      setContractsTruncated(result.length >= CONTRACT_LIST_CAP);
      setContractsStatus("ready");
    } catch {
      setContractsStatus("failed");
    }
  }, []);
  const noteContract = useCallback(
    (proposalId: string, state: ContractState | null) => {
      reportedContracts.current.add(proposalId);
      setContractStates((previous) => {
        if ((previous.get(proposalId) ?? null) === state) return previous;
        const next = new Map(previous);
        if (state === null) next.delete(proposalId);
        else next.set(proposalId, state);
        return next;
      });
    },
    [],
  );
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
    void loadSources().catch((cause) => {
      setSourcesLoaded("failed");
      setError(cause.message);
    });
  }, [loadSources]);
  const manager = data?.role === "manager" || data?.role === "admin";
  useEffect(() => {
    if (manager) void loadContracts();
  }, [manager, loadContracts]);
  // The estimate belongs to the opportunity, which a proposal opened by link (?id=) also
  // names: the builder must load for it, and nothing is generated until it has.
  const effectiveOpportunityId =
    opportunityId ||
    sources.proposals.find((entry) => entry.id === selected)?.opportunityId ||
    "";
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
  // Locked only by an executed contract on a proposal of this opportunity; until that
  // is known (or if it could not be checked) nothing may be saved or generated.
  const estimateLocked = isEstimateLocked({
    opportunityId: effectiveOpportunityId,
    proposals: sources.proposals,
    contracts: contractStates,
  });
  const lockUnknown =
    !estimateLocked &&
    isLockUnknown({
      opportunityId: effectiveOpportunityId,
      sourcesLoaded: sourcesLoaded === "ready",
      proposals: sources.proposals,
      contracts: contractStates,
      contractsStatus,
      contractsTruncated,
    });
  const generateBlocked = estimateLocked || lockUnknown;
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
          estimateState.failed
            ? "The estimate could not be loaded. Reload and try again."
            : "The estimate is still loading, so nothing was generated. Wait for it, or retry loading it.",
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
        `Version ${result.version} is ready for review. Nothing has been sent to the homeowner.`,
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
      // The server returns a relative path; the field and the Copy button use the full address.
      if (result.reviewUrl)
        setReviewUrl(new URL(result.reviewUrl, window.location.origin).href);
      await Promise.all([loadSources(), loadDetail(detail.id)]);
      setNotice(
        action === "share"
          ? "Private review link created. Copy it and share it yourself; no message was sent."
          : action === "handoff"
            ? "Contract review packet prepared. No contract is signed and no project is created."
            : "Done. This change applies to this version only.",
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
  const comments = detail
    ? customerComments(detail.events, detail.versions)
    : [];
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
        description="Prepare a proposal for a homeowner, review it, and share it only when you choose."
      />
      <div className="proposal-studio-intro">
        <p className="proposal-eyebrow">
          APEX Designer Pools · Homeowner proposals
        </p>
        <h2>Prepare a proposal from your project records.</h2>
        <p>
          Generate a draft from the opportunity and its estimate, check what is
          still missing, and approve the version you want. Nothing reaches the
          homeowner until you create a private review link.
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
            <h2>Create a proposal</h2>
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
              Design (optional)
              <select
                value={designRevisionId}
                onChange={(event) => setDesignRevisionId(event.target.value)}
              >
                <option value="">No design selected (preliminary)</option>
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
              disabled={waitingForEstimate || generateBlocked}
              onClick={() => void generate("preliminary")}
            >
              {busy ? "Working…" : "Generate Proposal"}
            </Button>
            <Button
              type="button"
              disabled={waitingForEstimate || generateBlocked}
              onClick={() => void generate("contract-ready")}
            >
              Generate contract-ready proposal
            </Button>
            {lockUnknown && (
              <p role={contractsStatus === "loading" ? "status" : "alert"}>
                {contractsStatus === "loading" || sourcesLoaded === "loading"
                  ? "Checking contract…"
                  : "The contract status could not be confirmed, so generating is turned off."}{" "}
                {contractsStatus !== "loading" &&
                  sourcesLoaded !== "loading" && (
                    <Button
                      type="button"
                      onClick={() => {
                        setContractsStatus("loading");
                        void loadContracts();
                      }}
                    >
                      Retry
                    </Button>
                  )}
              </p>
            )}
            <p>
              Generate Proposal makes a preliminary draft; anything missing is
              marked “to be confirmed”. A contract-ready proposal can be
              generated only once everything on the estimate checklist is
              complete and confirmed; otherwise you are told what is missing.
              Nothing is sent to the homeowner either way.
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
            readOnly={estimateLocked}
            inputsDisabled={lockUnknown}
          />
        )}
        <section className="proposal-library">
          <h2>Proposal library</h2>
          {sourcesLoaded === "loading" ? (
            <p role="status">Loading proposals…</p>
          ) : sourcesLoaded === "failed" ? (
            <p>
              The proposal library could not be loaded. Reload to try again.
            </p>
          ) : !sources.proposals.length ? (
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
                  <strong>
                    {proposal.customerName
                      ? `${proposal.customerName} · ${proposal.title}`
                      : proposal.title}
                  </strong>
                  <span>
                    Version {proposal.currentVersion} ·{" "}
                    {readable(proposal.status)} ·{" "}
                    {readinessText(proposal.readiness)}
                  </span>
                  <span>
                    Created {formatStaffDate(proposal.createdAt)}
                    {contractStates.get(proposal.id) === "executed" &&
                      " · Contract executed"}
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
                  {readinessText(detail.validation.state)}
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
                      Version {version.version} ·{" "}
                      {readinessText(version.readiness)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {!current && (
              <p className="proposal-notice">
                You are viewing an older version. Approving and sharing apply
                only to the current version.
              </p>
            )}
            {detail.validation.issues.length > 0 && (
              <details className="proposal-readiness" open>
                <summary>What is still missing or unconfirmed</summary>
                <ul>
                  {detail.validation.issues.map((issue, index) => (
                    <li key={`${index}-${issue.message}`}>
                      {issueText(issue)}
                    </li>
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
                    Approve this version
                  </Button>
                  <small>
                    Approval covers exactly this version. A revised proposal
                    needs its own approval.
                  </small>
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
                disabled={waitingForEstimate || generateBlocked}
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
                      .writeText(reviewUrl)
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
                key={detail.versionId}
                proposalId={detail.id}
                versionId={detail.versionId}
                versionNumber={detail.version}
                canManage={data.role === "manager" || data.role === "admin"}
                onContractState={(state) => noteContract(detail.id, state)}
                acceptanceDefaults={{
                  signerName: detail.document.customerName,
                  signerEmail: detail.customerEmail ?? null,
                }}
              />
            )}
            {comments.length > 0 && (
              <section
                className="proposal-customer-comments"
                aria-labelledby="proposal-customer-comments-heading"
              >
                <h3 id="proposal-customer-comments-heading">
                  Customer comments
                </h3>
                <ul>
                  {comments.map((event) => (
                    <li key={event.id}>
                      <strong>{eventLabel(event.eventType)}</strong>
                      {event.versionNumber !== null &&
                        ` on version ${event.versionNumber}`}{" "}
                      · {formatStaffDateTime(event.createdAt)}
                      <p className="proposal-comment-text">{event.message}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <details className="proposal-audit">
              <summary>History of this version</summary>
              <p className="proposal-hash">
                {shortReference(detail.document.contentHash)}
              </p>
              <p>
                Approvals and acknowledgment retain the exact version. Customer
                acknowledgment is not a signed construction contract.
              </p>
              <ul>
                {eventsForVersion(detail.events, detail.versionId).map(
                  (event) => (
                    <li key={event.id}>
                      {eventLabel(event.eventType)}
                      {event.payload?.selfApproved
                        ? " (administrator self-approval)"
                        : ""}{" "}
                      · {formatStaffDateTime(event.createdAt)}
                      {eventMessage(event) && (
                        <p className="proposal-comment-text">
                          {eventMessage(event)}
                        </p>
                      )}
                    </li>
                  ),
                )}
              </ul>
            </details>
          </section>
        )}
      </fieldset>
    </div>
  );
}
