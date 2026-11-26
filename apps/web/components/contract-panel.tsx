"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ContractDetail } from "../lib/server/contracts";
import { formatProposalMoney } from "../lib/proposal-money";
import { readJsonBody } from "../lib/read-json";
import { useOperations } from "./operations-provider";
import { Button, EmptyState, PageHeader, StatusBadge } from "./ui";
import "./contract.css";

const readable = (text: string) => text.replaceAll("-", " ");
const money = (minor: number, currency: string) =>
  formatProposalMoney(minor, currency);
const methodLabels: Record<string, string> = {
  "wet-signature": "Wet signature",
  "external-e-sign": "External e-signature provider",
  "recorded-by-staff": "Recorded by staff from a documented source",
};
const roleLabels: Record<string, string> = {
  owner: "Owner",
  "co-owner": "Co-owner",
  "authorized-representative": "Authorized representative",
};
type Lookup = {
  proposalId?: string;
  projectId?: string;
  opportunityId?: string;
};

/** Contract records belong to administrators and managers; members never request them. */
function useContractDetail(lookup: Lookup | null) {
  const { data } = useOperations();
  const allowed = !!data && data.role !== "member";
  const key = lookup
    ? new URLSearchParams(lookup as Record<string, string>).toString()
    : "";
  const [state, setState] = useState<{
    key: string;
    detail: ContractDetail | null;
    error: string;
  }>({ key: "", detail: null, error: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!allowed || !key) return;
    let alive = true;
    void fetch(`/api/contracts?${key}`, { cache: "no-store" })
      .then(async (response) => {
        const result = await readJsonBody(response);
        if (!response.ok)
          throw new Error(result.error ?? "Contract details are unavailable");
        if (alive) setState({ key, detail: result.contract, error: "" });
      })
      .catch((cause: Error) => {
        if (alive) setState({ key, detail: null, error: cause.message });
      });
    return () => {
      alive = false;
    };
  }, [allowed, key, tick]);
  const ready = state.key === key;
  return {
    allowed,
    loading: allowed && !!key && !ready,
    detail: ready ? state.detail : null,
    error: ready ? state.error : "",
    reload: useCallback(() => setTick((value) => value + 1), []),
  };
}

/**
 * The commercial origin of a record: contract, job, pinned proposal version, opportunity and
 * project, each linked. Renders nothing when there is no contract (or the viewer is a member).
 */
export function ContractOrigin({ lookup }: { lookup: Lookup }) {
  const { allowed, detail, error } = useContractDetail(lookup);
  if (!allowed) return null;
  if (error)
    return (
      <section className="panel operations-section contract-origin">
        <h2>Contract and job</h2>
        <p role="alert">{error}</p>
      </section>
    );
  if (!detail) return null;
  const { contract, job, project, pinnedVersion, opportunity, acceptance } =
    detail;
  return (
    <section
      className="panel operations-section contract-origin"
      aria-labelledby="contract-origin-heading"
    >
      <div className="operation-heading">
        <h2 id="contract-origin-heading">Contract and job</h2>
        <StatusBadge>{readable(contract.status)}</StatusBadge>
      </div>
      <dl className="operation-details">
        <div>
          <dt>Contract</dt>
          <dd>
            <Link href={`/contracts/${contract.id}`}>
              {contract.contractNumber}
            </Link>
            {acceptance ? ` · executed ${acceptance.executedOn}` : ""}
          </dd>
        </div>
        <div>
          <dt>Job</dt>
          <dd>
            {job ? `${job.jobNumber} · ${readable(job.status)}` : "Unavailable"}
          </dd>
        </div>
        <div>
          <dt>Contract value</dt>
          <dd>
            {money(contract.totalMinor, contract.currency)}
            {contract.adjustedTotalMinor === null
              ? " (approved change orders put the value out of range; review them)"
              : contract.adjustedTotalMinor !== contract.totalMinor &&
                ` (${money(contract.adjustedTotalMinor, contract.currency)} with approved change orders)`}
          </dd>
        </div>
        <div>
          <dt>Accepted proposal</dt>
          <dd>
            <Link href={`/proposal-studio?id=${pinnedVersion.proposalId}`}>
              Version {pinnedVersion.version ?? "?"}
            </Link>{" "}
            · <code>{pinnedVersion.contentHash.slice(0, 12)}</code>
          </dd>
        </div>
        {opportunity && (
          <div>
            <dt>Opportunity</dt>
            <dd>
              <Link href={`/opportunities/${opportunity.id}`}>
                {opportunity.name}
              </Link>{" "}
              · {opportunity.stage}
            </dd>
          </div>
        )}
        {project && (
          <div>
            <dt>Project</dt>
            <dd>
              <Link href={`/projects/${project.id}`}>{project.name}</Link>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

type ProposalFacts = {
  id: string;
  status: string;
  version: number;
  versionId: string;
  contentHash: string;
  lockVersion: number;
  customerName: string;
  title: string;
  totalMinor: number | null;
  currency: string | null;
  readiness: string;
};
export const CONTRACTABLE = [
  "approved",
  "shared",
  "customer-review",
  "accepted",
];
const localToday = () => {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/** Staff record that a contract for this exact approved version was executed outside Apex. */
export function RecordContractForm({
  proposal,
  onRecorded,
}: {
  proposal: ProposalFacts;
  onRecorded: (message: string) => Promise<void>;
}) {
  const { refresh } = useOperations();
  const [signerName, setSignerName] = useState("");
  const [signerRole, setSignerRole] = useState("owner");
  const [method, setMethod] = useState("wet-signature");
  const [executedOn, setExecutedOn] = useState(localToday);
  const [documentReference, setDocumentReference] = useState("");
  const [notes, setNotes] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const total =
    proposal.totalMinor !== null && proposal.currency
      ? money(proposal.totalMinor, proposal.currency)
      : null;
  const blocked = !total
    ? "Pricing is unavailable for this version, so it cannot be contracted."
    : "";
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const payload = {
        versionId: proposal.versionId,
        contentHash: proposal.contentHash,
        expectedLockVersion: proposal.lockVersion,
        signerName: signerName.trim(),
        signerRole,
        method,
        executedOn,
        documentReference: documentReference.trim(),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      };
      const signature = JSON.stringify(payload);
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, key: crypto.randomUUID() };
      const response = await fetch(
        `/api/proposals/${encodeURIComponent(proposal.id)}/contract`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            idempotencyKey: attempt.current.key,
          }),
        },
      );
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(result.error ?? "Contract acceptance was not recorded");
      attempt.current = null;
      // The new project must appear in Projects, Today and Calendar without a reload.
      await refresh();
      await onRecorded(
        result.replayed
          ? `Contract ${result.contract.contractNumber} was already recorded. Nothing new was created.`
          : `Contract ${result.contract.contractNumber} recorded. Job ${result.job.jobNumber} and its project were created.`,
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Contract acceptance was not recorded",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="contract-form"
      onSubmit={(event) => void submit(event)}
      aria-labelledby="record-contract-heading"
    >
      <h3 id="record-contract-heading">Record executed contract</h3>
      <p>
        Use this only after the construction contract has been executed outside
        Apex. A customer&rsquo;s review acknowledgment is not a signed contract.
        Recording creates the contract, its job and its project, and cannot be
        edited afterwards.
      </p>
      <h4 className="contract-accepting-title">What is being accepted</h4>
      <dl className="contract-accepting">
        <div>
          <dt>Customer</dt>
          <dd>{proposal.customerName}</dd>
        </div>
        <div>
          <dt>Proposal</dt>
          <dd>{proposal.title}</dd>
        </div>
        <div>
          <dt>Exact version</dt>
          <dd>
            Version {proposal.version} · {readable(proposal.status)}
          </dd>
        </div>
        <div>
          <dt>Content hash</dt>
          <dd>
            <code title={proposal.contentHash}>
              {proposal.contentHash.slice(0, 16)}
            </code>
          </dd>
        </div>
        <div>
          <dt>Contract value</dt>
          <dd>{total ?? "Not priced"}</dd>
        </div>
        <div>
          <dt>Readiness</dt>
          <dd>{proposal.readiness}</dd>
        </div>
      </dl>
      {proposal.readiness !== "Ready" && (
        <p>
          This version is preliminary: some sources are not fully verified. That
          label is recorded on the contract; it does not verify measurements,
          quantities or materials.
        </p>
      )}
      {blocked && <p role="alert">{blocked}</p>}
      {error && (
        <p role="alert" className="contract-error">
          {error}
        </p>
      )}
      <fieldset disabled={busy || !!blocked} className="contract-fields">
        <label>
          Signer name
          <input
            required
            maxLength={200}
            value={signerName}
            onChange={(event) => setSignerName(event.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          Signer role
          <select
            value={signerRole}
            onChange={(event) => setSignerRole(event.target.value)}
          >
            {Object.entries(roleLabels).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          How it was executed
          <select
            value={method}
            onChange={(event) => setMethod(event.target.value)}
          >
            {Object.entries(methodLabels).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          Date executed
          <input
            required
            type="date"
            value={executedOn}
            max={localToday()}
            onChange={(event) => setExecutedOn(event.target.value)}
          />
        </label>
        <label>
          Executed document reference
          <input
            required
            maxLength={500}
            value={documentReference}
            onChange={(event) => setDocumentReference(event.target.value)}
            placeholder="Where the executed contract is filed"
            autoComplete="off"
          />
        </label>
        <label>
          Notes (optional)
          <textarea
            rows={3}
            maxLength={4000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </label>
        <label className="contract-confirm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>
            I confirm the executed contract is for version {proposal.version}{" "}
            with this content hash.
          </span>
        </label>
        <Button type="submit" variant="primary" disabled={!confirmed || busy}>
          {busy ? "Recording…" : "Record executed contract"}
        </Button>
      </fieldset>
    </form>
  );
}

/** "12500.50" or "-300" to integer minor units without floating point. */
export function amountToMinor(text: string): number | null {
  const match = /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const minor =
    Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] ? -minor : minor;
}

function ChangeOrders({
  detail,
  reload,
}: {
  detail: ContractDetail;
  reload: () => void;
}) {
  const { data } = useOperations();
  const { job, contract, changeOrders } = detail;
  const live =
    !!job && ["contracted", "in-progress", "on-hold"].includes(job.status);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  async function post(url: string, body: unknown) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await readJsonBody(response);
    if (!response.ok)
      throw new Error(result.error ?? "The change order was not saved");
  }
  async function propose(event: React.FormEvent) {
    event.preventDefault();
    if (!job || busy) return;
    const minor = amountToMinor(amount);
    if (minor === null) {
      setError("Enter the price change as a number such as 1250.00 or -300.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        priceDeltaMinor: minor,
        sourceReference: source.trim(),
      };
      const signature = JSON.stringify(payload);
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, key: crypto.randomUUID() };
      await post(`/api/jobs/${job.id}/change-orders`, {
        ...payload,
        idempotencyKey: attempt.current.key,
      });
      attempt.current = null;
      setTitle("");
      setDescription("");
      setAmount("");
      setSource("");
      reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Not saved");
    } finally {
      setBusy(false);
    }
  }
  async function decide(
    id: string,
    decision: "approve" | "reject",
    selfApproval = false,
  ) {
    if (!job || busy) return;
    setBusy(true);
    setError("");
    try {
      await post(`/api/jobs/${job.id}/change-orders/${id}`, {
        decision,
        ...(selfApproval ? { selfApproval: true } : {}),
      });
      reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Not saved");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="panel operations-section"
      aria-labelledby="change-orders-heading"
    >
      <h2 id="change-orders-heading">Change orders</h2>
      <p>
        Changes after acceptance are recorded here. They never alter the
        executed contract or the accepted proposal version. The amount is
        entered from a supporting document; Apex does not calculate it.
      </p>
      {error && (
        <p role="alert" className="contract-error">
          {error}
        </p>
      )}
      {!changeOrders.length && <p>No change orders yet.</p>}
      {changeOrders.map((order) => (
        <article key={order.id} className="operation-row">
          <div className="operation-row-main">
            <strong>
              Change order {order.sequence}: {order.title}
            </strong>
            <small>
              {money(order.priceDeltaMinor, order.currency)} ·{" "}
              {order.sourceReference}
            </small>
            <small>{order.description}</small>
            {order.decidedAt && (
              <small>
                {order.status}
                {order.selfApproved ? " (owner exception)" : ""} by{" "}
                {order.decidedByName ?? "staff"} on{" "}
                {new Date(order.decidedAt).toLocaleDateString()}
              </small>
            )}
          </div>
          <StatusBadge>{order.status}</StatusBadge>
          {order.status === "draft" && live && (
            <div className="contract-row-actions">
              {order.createdBy !== data?.currentUser.id ? (
                <Button
                  type="button"
                  size="small"
                  disabled={busy}
                  onClick={() => void decide(order.id, "approve")}
                  aria-label={`Approve change order ${order.sequence}`}
                >
                  Approve
                </Button>
              ) : data?.role === "admin" ? (
                <Button
                  type="button"
                  size="small"
                  disabled={busy}
                  onClick={() => void decide(order.id, "approve", true)}
                  aria-label={`Approve change order ${order.sequence} as owner exception`}
                >
                  Approve as owner exception
                </Button>
              ) : (
                <small>
                  You proposed this. Another manager or administrator must
                  approve it.
                </small>
              )}
              <Button
                type="button"
                size="small"
                disabled={busy}
                onClick={() => void decide(order.id, "reject")}
                aria-label={`Reject change order ${order.sequence}`}
              >
                Reject
              </Button>
            </div>
          )}
        </article>
      ))}
      {live && (
        <form
          className="contract-form"
          onSubmit={(e) => void propose(e)}
          aria-labelledby="change-order-form-heading"
        >
          <h3 id="change-order-form-heading">Propose a change order</h3>
          <fieldset disabled={busy} className="contract-fields">
            <label>
              Title
              <input
                required
                maxLength={200}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label>
              What changes
              <textarea
                required
                rows={3}
                maxLength={4000}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <label>
              Price change ({contract.currency}, negative for a credit)
              <input
                required
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label>
              Supporting document reference
              <input
                required
                maxLength={500}
                value={source}
                onChange={(event) => setSource(event.target.value)}
              />
            </label>
            <Button type="submit">Save change order draft</Button>
          </fieldset>
        </form>
      )}
    </section>
  );
}

/** The full contract record: evidence, links both ways, the pinned version read-only, change orders. */
export function ContractView({ id }: { id: string }) {
  const { data } = useOperations();
  const [state, setState] = useState<{
    detail: ContractDetail | null;
    error: string;
  }>({ detail: null, error: "" });
  const [tick, setTick] = useState(0);
  const allowed = !!data && data.role !== "member";
  useEffect(() => {
    if (!allowed) return;
    let alive = true;
    void fetch(`/api/contracts/${encodeURIComponent(id)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const result = await readJsonBody(response);
        if (!response.ok)
          throw new Error(result.error ?? "Contract unavailable");
        if (alive) setState({ detail: result, error: "" });
      })
      .catch((cause: Error) => {
        if (alive) setState({ detail: null, error: cause.message });
      });
    return () => {
      alive = false;
    };
  }, [allowed, id, tick]);
  if (!data) return null;
  if (!allowed)
    return (
      <EmptyState
        kind="locked"
        title="Contract access restricted"
        description="A manager or administrator is required to view contracts and jobs."
      />
    );
  if (state.error)
    return (
      <EmptyState
        title="Contract unavailable"
        description={state.error}
        action={<Link href="/proposal-studio">Open Proposal Studio</Link>}
      />
    );
  const { detail } = state;
  if (!detail) return null;
  const {
    contract,
    acceptance,
    job,
    project,
    pinnedVersion,
    customer,
    opportunity,
  } = detail;
  const previewQuery = `versionId=${encodeURIComponent(pinnedVersion.versionId)}`;
  return (
    <>
      <Link
        className="operation-back"
        href={`/proposal-studio?id=${pinnedVersion.proposalId}`}
      >
        ← Proposal
      </Link>
      <PageHeader
        eyebrow="Contract"
        title={`${contract.contractNumber} · ${customer?.name ?? "Customer"}`}
        description="Executed contract evidence recorded by staff. Evidence is immutable; later changes are change orders."
      >
        <StatusBadge>{readable(contract.status)}</StatusBadge>
      </PageHeader>
      <section className="panel operations-section">
        <h2>Contract, job and project</h2>
        <dl className="operation-details">
          <div>
            <dt>Contract value</dt>
            <dd>{money(contract.totalMinor, contract.currency)}</dd>
          </div>
          <div>
            <dt>Proposal readiness when recorded</dt>
            <dd>{readable(contract.readiness)}</dd>
          </div>
          <div>
            <dt>With approved change orders</dt>
            <dd>
              {contract.adjustedTotalMinor === null
                ? "Out of range: approved change orders need review"
                : money(contract.adjustedTotalMinor, contract.currency)}
            </dd>
          </div>
          <div>
            <dt>Job</dt>
            <dd>
              {job
                ? `${job.jobNumber} · ${readable(job.status)}`
                : "Unavailable"}
            </dd>
          </div>
          {project && (
            <div>
              <dt>Project</dt>
              <dd>
                <Link href={`/projects/${project.id}`}>{project.name}</Link>
              </dd>
            </div>
          )}
          {opportunity && (
            <div>
              <dt>Opportunity</dt>
              <dd>
                <Link href={`/opportunities/${opportunity.id}`}>
                  {opportunity.name}
                </Link>{" "}
                · {opportunity.stage}
              </dd>
            </div>
          )}
        </dl>
      </section>
      {acceptance && (
        <section className="panel operations-section">
          <h2>Acceptance evidence</h2>
          <dl className="operation-details">
            <div>
              <dt>Signer</dt>
              <dd>
                {acceptance.signerName} ·{" "}
                {roleLabels[acceptance.signerRole] ?? acceptance.signerRole}
              </dd>
            </div>
            <div>
              <dt>Method</dt>
              <dd>{methodLabels[acceptance.method] ?? acceptance.method}</dd>
            </div>
            <div>
              <dt>Executed on</dt>
              <dd>{acceptance.executedOn}</dd>
            </div>
            <div>
              <dt>Executed document</dt>
              <dd>{acceptance.documentReference}</dd>
            </div>
            <div>
              <dt>Recorded</dt>
              <dd>
                {acceptance.recordedByName} ·{" "}
                {new Date(acceptance.recordedAt).toLocaleString()}
              </dd>
            </div>
            {acceptance.notes && (
              <div>
                <dt>Notes</dt>
                <dd>{acceptance.notes}</dd>
              </div>
            )}
          </dl>
        </section>
      )}
      <section className="panel operations-section">
        <h2>Accepted proposal version (read-only)</h2>
        <dl className="operation-details">
          <div>
            <dt>Version</dt>
            <dd>
              <Link href={`/proposal-studio?id=${pinnedVersion.proposalId}`}>
                {pinnedVersion.title || "Proposal"} · version{" "}
                {pinnedVersion.version ?? "?"}
              </Link>
            </dd>
          </div>
          <div>
            <dt>Content SHA-256</dt>
            <dd>
              <code className="contract-hash">{pinnedVersion.contentHash}</code>
            </dd>
          </div>
        </dl>
        <p>
          <a
            href={`/api/proposals/${pinnedVersion.proposalId}/pdf?${previewQuery}`}
            target="_blank"
            rel="noreferrer"
          >
            Download private PDF
          </a>
        </p>
        <iframe
          sandbox=""
          referrerPolicy="no-referrer"
          className="contract-preview"
          title={`Accepted proposal version ${pinnedVersion.version ?? ""} (read-only)`}
          src={`/api/proposals/${pinnedVersion.proposalId}/preview?${previewQuery}`}
        />
      </section>
      <ChangeOrders detail={detail} reload={() => setTick((v) => v + 1)} />
    </>
  );
}
