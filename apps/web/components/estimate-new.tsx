"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useOperations } from "./operations-provider";
import { Button, EmptyState, PageHeader } from "./ui";
import { readJsonBody } from "../lib/read-json";
import "./estimates.css";

type SourceQuantity = {
  code: string;
  value: number;
  unit: string;
  calcId: string;
  basis: "geometry-derived" | "construction-assumption";
};
type Source = {
  id: string;
  estimateRevision: number;
  designRevision: number;
  stale: boolean;
  quantityModelVersion: string;
  quantities: SourceQuantity[];
  calcLedger: { id: string; label?: string }[];
  createdAt: string;
};

/** Start an estimate: choose a Designer quantity source and which quantities become scope lines. */
export function EstimateNew({
  opportunityId,
  designerEstimateId = "",
}: {
  opportunityId: string;
  designerEstimateId?: string;
}) {
  const { data } = useOperations();
  const router = useRouter();
  const [sources, setSources] = useState<Source[] | null>(null);
  const [sourceId, setSourceId] = useState(designerEstimateId);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  useEffect(() => {
    if (!opportunityId) return;
    let alive = true;
    void fetch(
      `/api/designer-estimates?opportunityId=${encodeURIComponent(opportunityId)}`,
      { cache: "no-store" },
    )
      .then(async (response) => {
        const result = await readJsonBody(response);
        if (!response.ok)
          throw new Error(
            result.error ?? "Designer quantities are unavailable",
          );
        if (alive) setSources(result);
      })
      .catch((cause) => {
        if (alive) setError(cause.message);
      });
    return () => {
      alive = false;
    };
  }, [opportunityId]);
  if (!data) return null;
  if (data.role === "member")
    return (
      <EmptyState
        kind="locked"
        title="Estimating access restricted"
        description="A manager or administrator is required to price and approve estimates."
      />
    );
  const opportunity = data.crm?.leads.find((lead) => lead.id === opportunityId);
  if (!opportunityId || (data.crm && !opportunity))
    return (
      <EmptyState
        kind="search"
        title="Choose an opportunity first"
        description="Estimates belong to an opportunity."
        action={<Link href="/estimates">Open Estimates</Link>}
      />
    );
  const source = sources?.find((item) => item.id === sourceId);
  const label = (item: Source, quantity: SourceQuantity) =>
    item.calcLedger.find((entry) => entry.id === quantity.calcId)?.label ??
    quantity.code;
  async function create() {
    if (busy) return;
    setBusy(true);
    setError("");
    const body = {
      opportunityId,
      ...(source
        ? { designerEstimateId: source.id, quantityCodes: chosen }
        : {}),
    };
    const signature = JSON.stringify(body);
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, key: crypto.randomUUID() };
    try {
      const response = await fetch("/api/estimates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, idempotencyKey: attempt.current.key }),
      });
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(result.error ?? "The estimate could not be created.");
      attempt.current = null;
      router.push(`/estimates/${encodeURIComponent(result.id)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Request failed");
      setBusy(false);
    }
  }
  return (
    <div className="estimate-page">
      <PageHeader
        eyebrow="Estimating"
        title="New estimate"
        description={`${opportunity?.name ?? "Opportunity"} · choose what to price. No prices are filled in for you.`}
      />
      {error && (
        <p className="estimate-error" role="alert">
          {error}
        </p>
      )}
      <section className="estimate-panel">
        <h2>Quantity source</h2>
        {sources === null && !error && (
          <p role="status">Loading Designer quantities…</p>
        )}
        {sources && (
          <label className="estimate-field">
            Designer quantities
            <select
              value={sourceId}
              onChange={(event) => {
                setSourceId(event.target.value);
                setChosen([]);
              }}
            >
              <option value="">No Designer source: manual estimate</option>
              {sources.map((item) => (
                <option key={item.id} value={item.id}>
                  Design revision {item.designRevision} · quantity set{" "}
                  {item.estimateRevision}
                  {item.stale ? " · design changed since" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {sources?.length === 0 && (
          <p>
            No saved Designer quantities for this opportunity yet. Save a design
            in <Link href="/design-studio">Design Studio</Link>, or start a
            manual estimate.
          </p>
        )}
        {source && (
          <>
            <p className="estimate-note">
              Quantity model {source.quantityModelVersion}. These are calculated
              planning quantities, not a certified construction approval. Choose
              the ones you want to price as scope lines.
            </p>
            {source.stale && (
              <p className="estimate-error" role="note">
                A newer design revision exists. An estimate made from this
                source cannot be approved until it is re-pinned.
              </p>
            )}
            <fieldset className="estimate-quantities">
              <legend>Quantities to price</legend>
              {source.quantities.map((quantity) => (
                <label key={quantity.code}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(quantity.code)}
                    onChange={(event) =>
                      setChosen((current) =>
                        event.target.checked
                          ? [...current, quantity.code]
                          : current.filter((code) => code !== quantity.code),
                      )
                    }
                  />{" "}
                  <span>
                    {label(source, quantity)}
                    <small>
                      {" "}
                      {quantity.code} ·{" "}
                      {quantity.value.toLocaleString("en-US", {
                        maximumFractionDigits: 4,
                      })}{" "}
                      {quantity.unit}
                      {quantity.basis === "construction-assumption"
                        ? " · depends on construction assumptions"
                        : ""}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
          </>
        )}
        <div className="estimate-actions">
          <Button
            type="button"
            variant="primary"
            disabled={
              busy ||
              sources === null ||
              (Boolean(source) && chosen.length === 0)
            }
            onClick={() => void create()}
          >
            {busy
              ? "Creating…"
              : source
                ? "Create estimate from chosen quantities"
                : "Create manual estimate"}
          </Button>
        </div>
      </section>
    </div>
  );
}
