"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";
import "./proposal-studio.css";
import { proposalComparisonPrice } from "../lib/proposal-comparison";
import { readJsonBody } from "../lib/read-json";
import {
  materialsArePreliminary,
  proposalEventText,
  proposalExpiryLabel,
  PROPOSAL_NO_SUBSTITUTES,
  PROPOSAL_PRELIMINARY_MATERIALS,
  ACKNOWLEDGMENT_NOTICE,
  proposalReferenceLabel,
  proposalStatusText,
  PROPOSAL_TO_BE_CONFIRMED,
} from "../lib/proposal-labels";

type CustomerDocument = {
  id: string;
  version: number;
  title: string;
  customerName: string;
  contentHash: string;
  expiresAt: string | null;
  readiness: "ready" | "preliminary";
  materialsVerified?: boolean;
  materials: {
    name: string;
    description: string;
    productReference?: string;
    provenance?: string;
    noneApply?: boolean;
  }[];
  scope: { inclusions: string[]; exclusions: string[]; allowances: string[] };
  investment: {
    currency: string;
    rows: { label: string; amountMinor: number }[];
    totalMinor: number;
    notes?: string[];
  } | null;
};
type Review = {
  document: CustomerDocument;
  status: string;
  versionId: string;
  history: {
    id?: string;
    eventType?: string;
    message?: string;
    createdAt: string;
  }[];
  previousDocument?: CustomerDocument | null;
};
function ComparisonPrice({
  investment,
}: {
  investment: CustomerDocument["investment"];
}) {
  const price = proposalComparisonPrice(investment);
  return (
    <>
      <p>{price.total}</p>
      {price.notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </>
  );
}
export function ProposalCustomerReview({ token }: { token: string }) {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const [message, setMessage] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [compare, setCompare] = useState(false);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const base = `/api/proposal-review/${encodeURIComponent(token)}`;
  async function load() {
    const response = await fetch(base, { cache: "no-store" });
    const result = await readJsonBody(response);
    if (!response.ok)
      throw new Error(
        result.error ??
          "This private proposal is unavailable or its access has expired.",
      );
    setReview(result);
  }
  useEffect(() => {
    let active = true;
    void fetch(base, { cache: "no-store" })
      .then(async (response) => {
        const result = await readJsonBody(response);
        if (!response.ok)
          throw new Error(
            result.error ??
              "This private proposal is unavailable or its access has expired.",
          );
        if (active) setReview(result);
      })
      .catch((cause) => {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : "Private proposal unavailable",
          );
      });
    return () => {
      active = false;
    };
  }, [base]);
  async function refreshHistory() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await load();
      setRefreshNeeded(false);
    } catch {
      setError(
        "Your response was recorded, but proposal history could not refresh. Refresh the history before submitting another response.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function respond(
    action: "comment" | "change-request" | "acknowledge" | "decline",
  ) {
    if (busy || refreshNeeded || !review) return;
    setError("");
    setNotice("");
    if (
      (action === "comment" || action === "change-request") &&
      !message.trim()
    ) {
      setError(
        "Please add a message so the APEX team can understand your request.",
      );
      return;
    }
    if (action === "acknowledge" && !acknowledged) {
      setError("Please confirm you have reviewed this exact proposal version.");
      return;
    }
    const payload = {
      action,
      ...(message.trim() ? { message: message.trim() } : {}),
      versionId: review.versionId,
    };
    const signature = JSON.stringify(payload);
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const response = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          idempotencyKey: attempt.current.key,
        }),
      });
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(
          result.error ?? "Your response could not be recorded. Please retry.",
        );
      attempt.current = null;
      setMessage("");
      setReview((current) =>
        current && current.versionId === result.versionId
          ? { ...current, status: result.status }
          : current,
      );
      setNotice(
        action === "acknowledge"
          ? ACKNOWLEDGMENT_NOTICE
          : action === "change-request"
            ? "Your requested changes are recorded for the APEX team."
            : action === "decline"
              ? "Your response has been recorded."
              : "Your comment has been recorded.",
      );
      try {
        await load();
        setRefreshNeeded(false);
      } catch {
        setRefreshNeeded(true);
        setError(
          "Your response was recorded, but proposal history could not refresh. Refresh the history before submitting another response.",
        );
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not record response",
      );
    } finally {
      setBusy(false);
    }
  }
  const terminal =
    review &&
    [
      "expired",
      "superseded",
      "declined",
      "accepted",
      "revision-requested",
    ].includes(review.status);
  return (
    <main className="proposal-customer">
      <header className="proposal-customer-header">
        <span className="proposal-customer-logo-plate">
          <img
            src="/brand/apex-designer-pools.png"
            alt="APEX Designer Pools"
            width={800}
            height={228}
            className="proposal-customer-logo"
          />
        </span>
        <div>
          <p className="proposal-eyebrow">Your private proposal</p>
          <span>Thoughtfully designed. Clearly considered.</span>
        </div>
      </header>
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
      {refreshNeeded && (
        <Button
          type="button"
          disabled={busy}
          onClick={() => void refreshHistory()}
        >
          {busy ? "Refreshing history…" : "Refresh proposal history"}
        </Button>
      )}
      {!review && !error && (
        <p role="status">Preparing your private proposal…</p>
      )}
      {review && (
        <>
          <section className="proposal-customer-intro">
            <p className="proposal-eyebrow">
              Prepared for {review.document.customerName}
            </p>
            <h1>{review.document.title}</h1>
            <p>
              {proposalReferenceLabel(review.document)} ·{" "}
              {proposalStatusText(review.status)}
              {review.document.readiness === "preliminary"
                ? " · Preliminary, nonbinding"
                : ""}
            </p>
            {review.document.expiresAt && (
              <p>{proposalExpiryLabel(review.document.expiresAt)}</p>
            )}
            <p>
              Take your time with the design, materials and scope. Record your
              questions below; every response stays with this exact version.
            </p>
            <a
              className="button button-primary"
              href={`${base}/pdf`}
              target="_blank"
              rel="noreferrer"
            >
              Download your private PDF
            </a>
          </section>
          <iframe
            sandbox=""
            referrerPolicy="no-referrer"
            className="proposal-preview proposal-customer-preview"
            title={`Your proposal, version ${review.document.version}`}
            src={`${base}/preview`}
          />
          <section className="proposal-customer-materials">
            <p className="proposal-eyebrow">The Material Atelier</p>
            <h2>A palette for your place.</h2>
            {materialsArePreliminary(review.document) &&
              review.document.materials.length > 0 &&
              !review.document.materials.some((m) => m.noneApply) && (
                <p>
                  {PROPOSAL_PRELIMINARY_MATERIALS} {PROPOSAL_NO_SUBSTITUTES}
                </p>
              )}
            {review.document.materials.length ? (
              <div className="proposal-materials">
                {review.document.materials.map((material, index) => (
                  <article key={`${index}-${material.name}`}>
                    <h3>{material.name}</h3>
                    <p>{material.description}</p>
                    {material.productReference && (
                      <p>{material.productReference}</p>
                    )}
                    {material.provenance && (
                      <small>{material.provenance}</small>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <p>
                {PROPOSAL_TO_BE_CONFIRMED} {PROPOSAL_NO_SUBSTITUTES}
              </p>
            )}
          </section>
          {review.previousDocument && (
            <section className="proposal-comparison">
              <h2>What has changed</h2>
              <Button type="button" onClick={() => setCompare(!compare)}>
                {compare
                  ? "Hide version comparison"
                  : "Compare with previous shared version"}
              </Button>
              {compare && (
                <div>
                  <p>
                    Version {review.previousDocument.version} →{" "}
                    {review.document.version}
                  </p>
                  <div className="proposal-compare-grid">
                    <article>
                      <h3>Previous scope</h3>
                      <ul>
                        {review.previousDocument.scope.inclusions.map(
                          (item, index) => (
                            <li key={index}>{item}</li>
                          ),
                        )}
                      </ul>
                      <ComparisonPrice
                        investment={review.previousDocument.investment}
                      />
                    </article>
                    <article>
                      <h3>Current scope</h3>
                      <ul>
                        {review.document.scope.inclusions.map((item, index) => (
                          <li key={index}>{item}</li>
                        ))}
                      </ul>
                      <ComparisonPrice
                        investment={review.document.investment}
                      />
                    </article>
                  </div>
                  <p>
                    Review each version’s exclusions, allowances and financial
                    qualifications in its document before making a decision.
                  </p>
                </div>
              )}
            </section>
          )}
          <section className="proposal-customer-response">
            <p className="proposal-eyebrow">The Next Chapter</p>
            <h2>Let’s consider the details together.</h2>
            {terminal ? (
              <p>
                This version is closed ({proposalStatusText(review.status)}).
                Contact your APEX team if you need a new proposal or review
                link.
              </p>
            ) : (
              <fieldset
                disabled={busy || refreshNeeded}
                className="proposal-edit-lock"
              >
                <label>
                  Your comments or requested changes
                  <textarea
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    maxLength={4000}
                    rows={5}
                    placeholder="Tell us what you would like to explore or clarify"
                  />
                </label>
                <div className="proposal-review-actions">
                  <Button type="button" onClick={() => void respond("comment")}>
                    Add comment
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void respond("change-request")}
                  >
                    Request a revision
                  </Button>
                </div>
                <label
                  className="proposal-acknowledgment"
                  htmlFor="proposal-acknowledgment-check"
                >
                  <input
                    id="proposal-acknowledgment-check"
                    aria-labelledby="proposal-acknowledgment-text"
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(event) => setAcknowledged(event.target.checked)}
                  />
                  <span id="proposal-acknowledgment-text">
                    I have reviewed proposal version {review.document.version},
                    including its scope, qualifications and material selections.
                  </span>
                </label>
                <p className="proposal-contract-note">
                  Acknowledgment records your review only. It is not an
                  electronic signature, a construction contract, or
                  authorization to purchase materials or begin work.
                </p>
                <div className="proposal-review-actions">
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => void respond("acknowledge")}
                  >
                    Acknowledge this proposal
                  </Button>
                  <Button type="button" onClick={() => void respond("decline")}>
                    Decline this proposal
                  </Button>
                </div>
              </fieldset>
            )}
          </section>
          <section className="proposal-customer-history">
            <h2>Your review history</h2>
            {review.history.length ? (
              <ol>
                {review.history.map((event, index) => (
                  <li key={event.id ?? index}>
                    <strong>{proposalEventText(event.eventType)}</strong>
                    {event.message && <p>{event.message}</p>}
                    <small>{new Date(event.createdAt).toLocaleString()}</small>
                  </li>
                ))}
              </ol>
            ) : (
              <p>No review responses recorded.</p>
            )}
            <details className="proposal-hash">
              <summary>{proposalReferenceLabel(review.document)}</summary>
              <p>Full version fingerprint: {review.document.contentHash}</p>
            </details>
          </section>
        </>
      )}
      <footer className="proposal-customer-footer">
        APEX Designer Pools · Private homeowner proposal · Beautiful from
        beginning to end.
      </footer>
    </main>
  );
}
