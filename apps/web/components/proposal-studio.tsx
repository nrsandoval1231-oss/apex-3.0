"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOperations } from "./operations-provider";
import { Button, EmptyState, PageHeader } from "./ui";
import type { contractReviewPacket } from "../lib/proposal-handoff";
import type { ProposalDesignOption } from "./proposal-launchpad";
import "./proposal-studio.css";
import {
  CONTRACTABLE,
  ContractOrigin,
  RecordContractForm,
} from "./contract-panel";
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
type ApprovedEstimate = {
  id: string;
  revision: number;
  totalCents: number | null;
  stale: boolean;
  approvedAt: string | null;
};
const dollars = (cents: number) =>
  `$${Math.trunc(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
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
  lockVersion: number;
  versionId: string;
  version: number;
  priced: boolean;
  estimateId: string | null;
  document: {
    title: string;
    customerName: string;
    contentHash: string;
    expiresAt: string | null;
    investment: { currency: string; totalMinor: number } | null;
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
    priced: boolean;
    createdAt: string;
  }[];
  ownVersion: boolean;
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
  const [estimateId, setEstimateId] = useState("");
  const [approvedEstimates, setApprovedEstimates] = useState<
    ApprovedEstimate[]
  >([]);
  const [selected, setSelected] = useState(initialProposalId);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selectedVersion, setSelectedVersion] = useState("");
  const [manual, setManual] = useState("");
  const [manualSource, setManualSource] = useState("");
  const [manualVerified, setManualVerified] = useState(false);
  const [expiresAt, setExpiresAt] = useState("");
  const [reviewUrl, setReviewUrl] = useState("");
  const [handoff, setHandoff] = useState<ReturnType<
    typeof contractReviewPacket
  > | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);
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
    setEstimateId("");
    if (!opportunityId) {
      setApprovedEstimates([]);
      return;
    }
    let alive = true;
    void fetch(
      `/api/estimates?opportunityId=${encodeURIComponent(opportunityId)}&status=approved`,
      { cache: "no-store" },
    )
      .then(async (response) => {
        const result = await readJsonBody(response);
        if (alive) setApprovedEstimates(response.ok ? result : []);
      })
      .catch(() => {
        if (alive) setApprovedEstimates([]);
      });
    return () => {
      alive = false;
    };
  }, [opportunityId]);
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
      const parsed = manual.trim() ? JSON.parse(manual) : undefined;
      if (parsed && (!manualSource.trim() || !manualVerified))
        throw new Error(
          "Provide the manual source reference and confirm verification before generation.",
        );
      const payload = {
        opportunityId:
          opportunityId ||
          sources.proposals.find((entry) => entry.id === selected)
            ?.opportunityId,
        ...(designRevisionId && !estimateId ? { designRevisionId } : {}),
        ...(estimateId ? { estimateId } : {}),
        requestedType,
        ...(revise && selected ? { proposalId: selected } : {}),
        ...(parsed
          ? {
              manual: {
                ...parsed,
                sourceReference: manualSource.trim(),
                verified: true,
              },
            }
          : {}),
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
  async function act(action: string, extra: Record<string, unknown> = {}) {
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
        ...extra,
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
                value={opportunityId}
                onChange={(event) => {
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
                  .filter((entry) => entry.opportunityId === opportunityId)
                  .map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title} · revision {entry.revision}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Approved priced estimate
              <select
                value={estimateId}
                onChange={(event) => setEstimateId(event.target.value)}
              >
                <option value="">
                  No estimate · unpriced, cannot be shared
                </option>
                {approvedEstimates.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    Revision {entry.revision}
                    {entry.totalCents !== null
                      ? ` · ${dollars(entry.totalCents)}`
                      : ""}
                    {entry.stale ? " · design changed (stale)" : ""}
                  </option>
                ))}
              </select>
            </label>
            {opportunityId && (
              <p>
                <a href={`/opportunities/${encodeURIComponent(opportunityId)}`}>
                  Open this opportunity to manage estimates
                </a>
              </p>
            )}
          </div>
          <div className="proposal-generation-actions">
            <Button
              type="button"
              variant="primary"
              onClick={() => void generate("preliminary")}
            >
              {busy ? "Working…" : "Generate Proposal"}
            </Button>
            <Button
              type="button"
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
          <details className="proposal-manual">
            <summary>Verified manual source inputs</summary>
            <p>
              Use only documented, verified source data. These records are
              pinned to the generated version; they do not create supplier
              prices or amend a customer contract.
            </p>
            <label>
              Manual source reference
              <input
                value={manualSource}
                onChange={(event) => setManualSource(event.target.value)}
                placeholder="Document or quote reference and revision"
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={manualVerified}
                onChange={(event) => setManualVerified(event.target.checked)}
              />{" "}
              I have verified these records against their documented sources.
            </label>
            <p>
              Supported source keys: scope, financial, materials, design,
              takeoff, bom, pricing and expiresAt. Financial records require
              explicit currency, costs, contractual terms and source provenance.
            </p>
            <label>
              Manual source records (JSON)
              <textarea
                rows={8}
                value={manual}
                onChange={(event) => setManual(event.target.value)}
                spellCheck={false}
                placeholder="Paste documented source records using the approved Proposal Studio input contract"
              />
            </label>
          </details>
        </section>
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
                      Version {version.version} · {version.readiness} ·{" "}
                      {version.priced ? "priced" : "unpriced"}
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
            <p
              className={detail.priced ? "proposal-notice" : "proposal-error"}
              data-testid="proposal-priced-state"
            >
              {detail.priced
                ? detail.estimateId
                  ? "Priced from an approved estimate."
                  : "Priced from verified manual sources."
                : "Unpriced: this version cannot be shared until it is generated from an approved, priced estimate."}
            </p>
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
              {current &&
                detail.status === "internal-review" &&
                (!detail.ownVersion ? (
                  <Button type="button" onClick={() => void act("approve")}>
                    Approve exact version
                  </Button>
                ) : data.role === "admin" ? (
                  <Button
                    type="button"
                    onClick={() => void act("approve", { selfApproval: true })}
                  >
                    Approve as owner exception
                  </Button>
                ) : (
                  <p>
                    You authored or submitted this version. Another manager or
                    administrator must approve it.
                  </p>
                ))}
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
                    disabled={!detail.priced}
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
              {detail.status !== "contracted" && (
                <Button
                  type="button"
                  onClick={() => void generate("preliminary", true)}
                >
                  Generate revised proposal
                </Button>
              )}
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
            {current && CONTRACTABLE.includes(detail.status) && (
              <RecordContractForm
                proposal={{
                  id: detail.id,
                  status: detail.status,
                  version: detail.version,
                  versionId: detail.versionId,
                  contentHash: detail.document.contentHash,
                  lockVersion: detail.lockVersion,
                  customerName: detail.document.customerName,
                  title: detail.document.title,
                  totalMinor: detail.document.investment?.totalMinor ?? null,
                  currency: detail.document.investment?.currency ?? null,
                  readiness: detail.validation.state,
                }}
                onRecorded={async (message) => {
                  setReviewUrl("");
                  await Promise.all([loadSources(), loadDetail(detail.id)]);
                  setNotice(message);
                }}
              />
            )}
            {detail.status === "contracted" && (
              <>
                <p className="proposal-notice">
                  This version is contracted and read-only. Later changes are
                  recorded as change orders on the job.
                </p>
                <ContractOrigin lookup={{ proposalId: detail.id }} />
              </>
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
                      ? " (owner exception)"
                      : ""} · {new Date(event.createdAt).toLocaleString()}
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
