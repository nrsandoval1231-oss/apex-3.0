"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOperations } from "./operations-provider";
import { Button, EmptyState, PageHeader } from "./ui";
import {
  ESTIMATE_QUANTITY_NOTICE,
  evaluateEstimate,
  type EstimateContent,
  type EstimateFeeTerms,
  type EstimateLine,
} from "../../../packages/domain/src/estimate";
import type { EstimateView } from "../lib/server/estimates";
import {
  bpsFromPercent,
  centsFromDollars,
  dollarsFromCents,
  formatCents,
  percentFromBps,
} from "../lib/estimate-form";
import { readJsonBody } from "../lib/read-json";
import "./estimates.css";

type PriceMode = "unpriced" | "unit" | "lump-sum" | "not-applicable";
type LineForm = {
  id: string;
  scopeId: string;
  description: string;
  kind: "direct" | "allowance" | "tax";
  allowanceLabel: string;
  allowanceQualification: string;
  /** Design lines keep the server-built fact; manual lines are free text. */
  design: Extract<
    NonNullable<EstimateLine["quantity"]>,
    { source: "design" }
  > | null;
  manual: { value: string; unit: string; provenance: string } | null;
  priceMode: PriceMode;
  amount: string;
  reference: string;
  recordedOn: string;
  validThrough: string;
  recordedBy: string;
  reason: string;
  decidedOn: string;
};
type FeeForm = {
  mode: "none" | "percentage" | "fixed";
  percent: string;
  direct: boolean;
  allowance: boolean;
  amount: string;
  reference: string;
};
const today = () => new Date().toISOString().slice(0, 10);

function lineToForm(line: EstimateLine): LineForm {
  const price = line.price;
  return {
    id: line.id,
    scopeId: line.scopeId,
    description: line.description,
    kind: line.kind,
    allowanceLabel: line.allowance?.customerLabel ?? "",
    allowanceQualification: line.allowance?.qualification ?? "",
    design: line.quantity?.source === "design" ? line.quantity : null,
    manual:
      line.quantity?.source === "manual"
        ? {
            value: line.quantity.value,
            unit: line.quantity.unit,
            provenance: line.quantity.provenance,
          }
        : null,
    priceMode: price ? price.kind : "unpriced",
    amount:
      price?.kind === "unit"
        ? dollarsFromCents(price.unitPriceCents)
        : price?.kind === "lump-sum"
          ? dollarsFromCents(price.amountCents)
          : "",
    reference:
      price && price.kind !== "not-applicable" ? price.basis.reference : "",
    recordedOn:
      price && price.kind !== "not-applicable"
        ? price.basis.recordedOn
        : today(),
    validThrough:
      price && price.kind !== "not-applicable"
        ? (price.basis.validThrough ?? "")
        : "",
    recordedBy:
      price?.kind === "not-applicable"
        ? price.decidedBy
        : price
          ? price.basis.recordedBy
          : "",
    reason: price?.kind === "not-applicable" ? price.reason : "",
    decidedOn: price?.kind === "not-applicable" ? price.decidedOn : today(),
  };
}
function quantityUnit(form: LineForm) {
  return form.design ? form.design.fact.unit : (form.manual?.unit ?? "");
}
/** Null when a money field is not exact; the line then shows as unpriced. */
function formToLine(form: LineForm, actor: string): EstimateLine {
  const who = form.recordedBy || actor;
  const cents = centsFromDollars(form.amount);
  const basis = {
    reference: form.reference,
    recordedBy: who,
    recordedOn: form.recordedOn,
    ...(form.validThrough ? { validThrough: form.validThrough } : {}),
  };
  let price: EstimateLine["price"] = null;
  if (form.priceMode === "unit" && cents !== null)
    price = {
      kind: "unit",
      unitPriceCents: cents,
      unit: quantityUnit(form),
      basis,
    };
  else if (form.priceMode === "lump-sum" && cents !== null)
    price = { kind: "lump-sum", amountCents: cents, basis };
  else if (form.priceMode === "not-applicable")
    price = {
      kind: "not-applicable",
      reason: form.reason,
      decidedBy: who,
      decidedOn: form.decidedOn,
    };
  return {
    id: form.id,
    scopeId: form.scopeId,
    description: form.description,
    kind: form.kind,
    ...(form.kind === "allowance"
      ? {
          allowance: {
            customerLabel: form.allowanceLabel,
            qualification: form.allowanceQualification,
          },
        }
      : {}),
    quantity: form.design
      ? form.design
      : form.manual
        ? { source: "manual", ...form.manual }
        : null,
    price,
  };
}
function feeToForm(fee: EstimateFeeTerms | null): FeeForm {
  if (!fee)
    return {
      mode: "none",
      percent: "",
      direct: true,
      allowance: true,
      amount: "",
      reference: "",
    };
  return fee.kind === "percentage"
    ? {
        mode: "percentage",
        percent: percentFromBps(fee.rateBps),
        direct: fee.basisKinds.includes("direct"),
        allowance: fee.basisKinds.includes("allowance"),
        amount: "",
        reference: fee.reference,
      }
    : {
        mode: "fixed",
        percent: "",
        direct: true,
        allowance: true,
        amount: dollarsFromCents(fee.amountCents),
        reference: fee.reference,
      };
}
function formToFee(form: FeeForm): EstimateFeeTerms | null {
  if (form.mode === "percentage") {
    const rateBps = bpsFromPercent(form.percent);
    if (rateBps === null) return null;
    return {
      kind: "percentage",
      rateBps,
      basisKinds: [
        ...(form.direct ? (["direct"] as const) : []),
        ...(form.allowance ? (["allowance"] as const) : []),
      ],
      reference: form.reference,
    };
  }
  if (form.mode === "fixed") {
    const amountCents = centsFromDollars(form.amount);
    return amountCents === null
      ? null
      : { kind: "fixed", amountCents, reference: form.reference };
  }
  return null;
}
const kindLabel = { direct: "Direct cost", allowance: "Allowance", tax: "Tax" };

export function EstimateWorkspace({ id }: { id: string }) {
  const { data } = useOperations();
  const [view, setView] = useState<EstimateView | null>(null);
  const [lines, setLines] = useState<LineForm[]>([]);
  const [fee, setFee] = useState<FeeForm>(feeToForm(null));
  const [disclosure, setDisclosure] = useState<"summary" | "total-only">(
    "summary",
  );
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [addCode, setAddCode] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);

  const adopt = useCallback((next: EstimateView) => {
    setView(next);
    setLines(next.content.lines.map(lineToForm));
    setFee(feeToForm(next.content.fee));
    setDisclosure(next.content.disclosure);
    setDirty(false);
  }, []);
  const load = useCallback(async () => {
    const response = await fetch(`/api/estimates/${encodeURIComponent(id)}`, {
      cache: "no-store",
    });
    const result = await readJsonBody(response);
    if (!response.ok) throw new Error(result.error ?? "Estimate unavailable");
    adopt(result);
  }, [id, adopt]);
  useEffect(() => {
    void load().catch((cause) => setError(cause.message));
  }, [load]);

  const me = data?.currentUser.id ?? "";
  const role = data?.role ?? "member";
  const draft = view?.status === "draft";
  const opportunity = data?.crm?.leads.find(
    (lead) => lead.id === view?.opportunityId,
  );

  // Live evaluation of the working copy with the same domain rules the server applies.
  const live = useMemo(() => {
    if (!view) return null;
    const content: EstimateContent = {
      ...view.content,
      lines: lines.map((line) => formToLine(line, me)),
      fee: formToFee(fee),
      disclosure,
    };
    return evaluateEstimate(content, {
      asOf: new Date().toISOString(),
      ...(view.source
        ? { currentDesignRevisionId: view.source.currentDesignRevisionId }
        : {}),
    });
  }, [view, lines, fee, disclosure, me]);

  if (!data) return null;
  if (role === "member")
    return (
      <EmptyState
        kind="locked"
        title="Estimating access restricted"
        description="A manager or administrator is required to price and approve estimates."
      />
    );
  if (!view || !live)
    return error ? (
      <div className="estimate-page">
        <p className="estimate-error" role="alert">
          {error}
        </p>
      </div>
    ) : (
      <p role="status">Loading estimate…</p>
    );

  function keyFor(signature: string) {
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, key: crypto.randomUUID() };
    return attempt.current.key;
  }
  const edit = (change: (current: LineForm[]) => LineForm[]) => {
    setLines(change);
    setDirty(true);
    setNotice("");
  };
  const patchLine = (lineId: string, patch: Partial<LineForm>) =>
    edit((current) =>
      current.map((line) =>
        line.id === lineId ? { ...line, ...patch } : line,
      ),
    );

  function payload(extraDesign?: string) {
    const body = lines.map((line) => {
      const cents = centsFromDollars(line.amount);
      if (
        (line.priceMode === "unit" || line.priceMode === "lump-sum") &&
        cents === null
      )
        throw new Error(
          `${line.description || line.id}: enter the price in dollars, like 1234.56.`,
        );
      const basis = {
        reference: line.reference,
        recordedOn: line.recordedOn,
        ...(line.validThrough ? { validThrough: line.validThrough } : {}),
      };
      return {
        id: line.id,
        scopeId: line.scopeId,
        description: line.description,
        kind: line.kind,
        ...(line.kind === "allowance"
          ? {
              allowance: {
                customerLabel: line.allowanceLabel,
                qualification: line.allowanceQualification,
              },
            }
          : {}),
        quantity: line.design
          ? { source: "design" as const, code: line.design.fact.code }
          : line.manual
            ? { source: "manual" as const, ...line.manual }
            : null,
        price:
          line.priceMode === "unit"
            ? {
                kind: "unit" as const,
                unitPriceCents: cents!,
                unit: quantityUnit(line),
                basis,
              }
            : line.priceMode === "lump-sum"
              ? { kind: "lump-sum" as const, amountCents: cents!, basis }
              : line.priceMode === "not-applicable"
                ? {
                    kind: "not-applicable" as const,
                    reason: line.reason,
                    decidedOn: line.decidedOn,
                  }
                : null,
      };
    });
    if (extraDesign) {
      const quantity = view!.source?.quantities.find(
        (item) => item.code === extraDesign,
      );
      body.push({
        id: `q:${extraDesign}`,
        scopeId: `design:${extraDesign}`,
        description: quantity?.label ?? extraDesign,
        kind: "direct",
        quantity: { source: "design" as const, code: extraDesign },
        price: null,
      });
    }
    const feeInput =
      fee.mode === "percentage"
        ? {
            kind: "percentage" as const,
            rateBps: bpsFromPercent(fee.percent) ?? -1,
            basisKinds: [
              ...(fee.direct ? (["direct"] as const) : []),
              ...(fee.allowance ? (["allowance"] as const) : []),
            ],
            reference: fee.reference,
          }
        : fee.mode === "fixed"
          ? {
              kind: "fixed" as const,
              amountCents: centsFromDollars(fee.amount) ?? -1,
              reference: fee.reference,
            }
          : null;
    if (feeInput?.kind === "percentage" && feeInput.rateBps < 0)
      throw new Error("Enter the fee as a percent, like 15 or 12.5.");
    if (feeInput?.kind === "fixed" && feeInput.amountCents < 0)
      throw new Error("Enter the fixed fee in dollars, like 2500.00.");
    return { lines: body, fee: feeInput, disclosure };
  }

  async function send(
    url: string,
    method: string,
    body: unknown,
    done: string,
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(
          response.status === 409
            ? `${result.error ?? "This estimate changed."} Reload to see the latest.`
            : (result.error ?? "The estimate could not be updated."),
        );
      attempt.current = null;
      if (result.id !== id) {
        window.location.assign(`/estimates/${encodeURIComponent(result.id)}`);
        return;
      }
      adopt(result);
      setNotice(done);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  async function save(extraDesign?: string) {
    let body;
    try {
      body = payload(extraDesign);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Check the entries");
      return;
    }
    const signature = JSON.stringify({ body, version: view!.version });
    await send(
      `/api/estimates/${encodeURIComponent(id)}`,
      "PATCH",
      { version: view!.version, idempotencyKey: keyFor(signature), ...body },
      "Draft saved.",
    );
    setAddCode("");
  }
  async function act(
    action: "approve" | "revise" | "repin",
    extra: Record<string, unknown> = {},
  ) {
    const signature = JSON.stringify({ action, extra, version: view!.version });
    await send(
      `/api/estimates/${encodeURIComponent(id)}/actions`,
      "POST",
      {
        action,
        version: view!.version,
        idempotencyKey: keyFor(signature),
        ...extra,
      },
      action === "approve"
        ? "Estimate approved. The digest is pinned and the content can no longer change."
        : action === "repin"
          ? "Quantities re-pinned to the current design revision."
          : "New draft revision created.",
    );
  }

  const mine = view.createdBy === me || view.updatedBy === me;
  const approver = role === "admin" || role === "manager";
  const ownerException = mine && role === "admin";
  const blockersFor = (lineId: string) =>
    live.blockers.filter((blocker) => blocker.lineId === lineId);
  const unusedCodes =
    view.source?.quantities.filter(
      (item) => !lines.some((line) => line.design?.fact.code === item.code),
    ) ?? [];
  const totals = live.totals;
  const locked = !draft || busy;

  return (
    <div className="estimate-page">
      <PageHeader
        eyebrow="Estimating"
        title={`Estimate revision ${view.revision}`}
        description={`${opportunity?.name ?? "Opportunity"} · ${draft ? "Draft, not yet approved" : "Approved, immutable"}`}
      />
      <p className="estimate-links">
        <Link href={`/opportunities/${encodeURIComponent(view.opportunityId)}`}>
          ← Opportunity
        </Link>
        {" · "}
        <Link
          href={`/estimates?opportunityId=${encodeURIComponent(view.opportunityId)}`}
        >
          All estimates
        </Link>
      </p>
      {error && (
        <p className="estimate-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="estimate-notice" role="status">
          {notice}
        </p>
      )}
      {view.source?.stale && (
        <section
          className="estimate-panel estimate-warning"
          aria-label="Design changed"
        >
          <h2>The design has changed</h2>
          <p>
            This estimate prices design revision {view.source.designRevision}; a
            newer revision has been saved. Quantities below are out of date and
            the estimate cannot be approved or used for a proposal until it is
            re-pinned.
          </p>
          {draft && view.source.repinCandidate ? (
            <Button
              type="button"
              disabled={busy || dirty}
              onClick={() =>
                void act("repin", {
                  designerEstimateId: view.source!.repinCandidate!.id,
                })
              }
            >
              Re-pin to design revision{" "}
              {view.source.repinCandidate.designRevision}
            </Button>
          ) : draft ? (
            <p>
              Create a Designer quantity source for the newer revision in{" "}
              <Link href="/design-studio">Design Studio</Link>, then reload this
              page to re-pin.
            </p>
          ) : (
            <p>Create a new revision of this estimate, then re-pin it.</p>
          )}
          {dirty && draft && <p>Save your edits before re-pinning.</p>}
        </section>
      )}
      <section
        className={`estimate-panel ${live.blockers.length ? "estimate-blocked" : "estimate-clear"}`}
        aria-label="Blockers"
      >
        <h2>
          {live.blockers.length
            ? `${live.blockers.length} blocker${live.blockers.length === 1 ? "" : "s"} before approval`
            : "No blockers"}
        </h2>
        {live.blockers.length > 0 && (
          <ul data-testid="estimate-blockers">
            {live.blockers.map((blocker, index) => (
              <li key={`${blocker.code}-${blocker.lineId ?? index}`}>
                {blocker.lineId ? (
                  <a href={`#line-${blocker.lineId}`}>
                    {lines.find((line) => line.id === blocker.lineId)
                      ?.description || blocker.lineId}
                  </a>
                ) : (
                  <strong>Estimate</strong>
                )}
                {": "}
                {blocker.message}
              </li>
            ))}
          </ul>
        )}
        {dirty && (
          <p>Unsaved edits. Blockers shown are for your working copy.</p>
        )}
      </section>

      <section className="estimate-panel" aria-label="Scope and prices">
        <div className="estimate-heading">
          <h2>Scope and prices</h2>
          {live.notices.length > 0 && (
            <details>
              <summary>Notices</summary>
              <ul>
                {live.notices.map((notice) => (
                  <li key={notice}>{notice}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
        {view.source && (
          <p className="estimate-note">
            Quantities: design revision {view.source.designRevision}, quantity
            model {view.source.quantityModelVersion}. {ESTIMATE_QUANTITY_NOTICE}
          </p>
        )}
        {lines.length === 0 && (
          <p>No scope lines yet. Add a Designer quantity or a manual line.</p>
        )}
        <div className="estimate-lines">
          {lines.map((line, index) => {
            const evaluated = live.lines[index];
            const lineBlockers = blockersFor(line.id);
            const unit = quantityUnit(line);
            return (
              <article
                key={line.id}
                id={`line-${line.id}`}
                className="estimate-line"
                aria-labelledby={`line-title-${index}`}
              >
                <header>
                  <h3 id={`line-title-${index}`}>
                    {line.description || "Untitled line"}
                  </h3>
                  <span className="estimate-chip">{kindLabel[line.kind]}</span>
                  {line.design ? (
                    <span
                      className="estimate-chip estimate-chip-source"
                      title={`Calculation ${line.design.fact.calcId}`}
                    >
                      Designer · {line.design.fact.code}
                      {line.design.fact.basis === "construction-assumption"
                        ? " · assumption-based"
                        : ""}
                    </span>
                  ) : (
                    <span className="estimate-chip">Manual</span>
                  )}
                </header>
                <fieldset disabled={locked} className="estimate-fields">
                  <label>
                    Description
                    <input
                      value={line.description}
                      maxLength={2000}
                      onChange={(event) =>
                        patchLine(line.id, { description: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Type
                    <select
                      value={line.kind}
                      onChange={(event) =>
                        patchLine(line.id, {
                          kind: event.target.value as LineForm["kind"],
                        })
                      }
                    >
                      <option value="direct">Direct cost</option>
                      <option value="allowance">
                        Allowance (customer-selectable budget)
                      </option>
                      <option value="tax">Tax</option>
                    </select>
                  </label>
                  {line.kind === "allowance" && (
                    <>
                      <label>
                        Allowance label shown to the customer
                        <input
                          value={line.allowanceLabel}
                          onChange={(event) =>
                            patchLine(line.id, {
                              allowanceLabel: event.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        What the allowance assumes
                        <input
                          value={line.allowanceQualification}
                          onChange={(event) =>
                            patchLine(line.id, {
                              allowanceQualification: event.target.value,
                            })
                          }
                        />
                      </label>
                    </>
                  )}
                  {line.design ? (
                    <p
                      className="estimate-quantity"
                      data-testid="line-quantity"
                    >
                      Quantity{" "}
                      <strong>
                        {evaluated.quantity ?? line.design.fact.value}
                      </strong>{" "}
                      {unit} · from calculation {line.design.fact.calcId}
                    </p>
                  ) : line.manual ? (
                    <>
                      <label>
                        Quantity
                        <input
                          inputMode="decimal"
                          value={line.manual.value}
                          onChange={(event) =>
                            patchLine(line.id, {
                              manual: {
                                ...line.manual!,
                                value: event.target.value,
                              },
                            })
                          }
                        />
                      </label>
                      <label>
                        Unit
                        <input
                          value={line.manual.unit}
                          maxLength={40}
                          onChange={(event) =>
                            patchLine(line.id, {
                              manual: {
                                ...line.manual!,
                                unit: event.target.value,
                              },
                            })
                          }
                        />
                      </label>
                      <label className="estimate-wide">
                        How it was measured, and by whom
                        <input
                          value={line.manual.provenance}
                          onChange={(event) =>
                            patchLine(line.id, {
                              manual: {
                                ...line.manual!,
                                provenance: event.target.value,
                              },
                            })
                          }
                        />
                      </label>
                    </>
                  ) : (
                    <p className="estimate-quantity">
                      No quantity: priced as a lump sum.
                    </p>
                  )}
                  <label>
                    Price type
                    <select
                      value={line.priceMode}
                      onChange={(event) =>
                        patchLine(line.id, {
                          priceMode: event.target.value as PriceMode,
                        })
                      }
                    >
                      <option value="unpriced">Not priced yet</option>
                      {(line.design || line.manual) && (
                        <option value="unit">Unit price</option>
                      )}
                      {!line.design && (
                        <option value="lump-sum">Lump sum</option>
                      )}
                      <option value="not-applicable">
                        Not applicable (explicit decision)
                      </option>
                    </select>
                  </label>
                  {(line.priceMode === "unit" ||
                    line.priceMode === "lump-sum") && (
                    <>
                      <label>
                        {line.priceMode === "unit"
                          ? `Price per ${unit || "unit"} ($)`
                          : "Amount ($)"}
                        <input
                          inputMode="decimal"
                          value={line.amount}
                          aria-invalid={
                            line.amount !== "" &&
                            centsFromDollars(line.amount) === null
                          }
                          onChange={(event) =>
                            patchLine(line.id, { amount: event.target.value })
                          }
                        />
                      </label>
                      <label className="estimate-wide">
                        Price basis: quote, vendor or document
                        <input
                          value={line.reference}
                          onChange={(event) =>
                            patchLine(line.id, {
                              reference: event.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        Basis date
                        <input
                          type="date"
                          value={line.recordedOn}
                          onChange={(event) =>
                            patchLine(line.id, {
                              recordedOn: event.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        Price valid through (optional)
                        <input
                          type="date"
                          value={line.validThrough}
                          onChange={(event) =>
                            patchLine(line.id, {
                              validThrough: event.target.value,
                            })
                          }
                        />
                      </label>
                    </>
                  )}
                  {line.priceMode === "not-applicable" && (
                    <>
                      <label className="estimate-wide">
                        Reason this line does not apply
                        <input
                          value={line.reason}
                          onChange={(event) =>
                            patchLine(line.id, { reason: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        Decision date
                        <input
                          type="date"
                          value={line.decidedOn}
                          onChange={(event) =>
                            patchLine(line.id, {
                              decidedOn: event.target.value,
                            })
                          }
                        />
                      </label>
                    </>
                  )}
                </fieldset>
                <p className="estimate-extended">
                  {evaluated.extendedCents === null ? (
                    "Extended amount: not available until this line is complete"
                  ) : evaluated.status === "not-applicable" ? (
                    "Not applicable: $0.00"
                  ) : (
                    <>
                      Extended amount{" "}
                      <strong data-testid="line-extended">
                        {formatCents(evaluated.extendedCents)}
                      </strong>
                    </>
                  )}
                  {line.recordedBy && line.priceMode !== "unpriced" && (
                    <span className="estimate-muted">
                      {" "}
                      · recorded by{" "}
                      {line.recordedBy === me ? "you" : "a teammate"}
                    </span>
                  )}
                </p>
                {lineBlockers.length > 0 && (
                  <ul className="estimate-line-blockers">
                    {lineBlockers.map((blocker) => (
                      <li key={blocker.code}>{blocker.message}</li>
                    ))}
                  </ul>
                )}
                {draft && (
                  <Button
                    type="button"
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      edit((current) =>
                        current.filter((item) => item.id !== line.id),
                      )
                    }
                  >
                    Remove line
                  </Button>
                )}
              </article>
            );
          })}
        </div>
        {draft && (
          <div className="estimate-add">
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                edit((current) => [
                  ...current,
                  {
                    id: `m:${crypto.randomUUID()}`,
                    scopeId: `manual:${crypto.randomUUID()}`,
                    description: "",
                    kind: "direct",
                    allowanceLabel: "",
                    allowanceQualification: "",
                    design: null,
                    manual: null,
                    priceMode: "lump-sum",
                    amount: "",
                    reference: "",
                    recordedOn: today(),
                    validThrough: "",
                    recordedBy: "",
                    reason: "",
                    decidedOn: today(),
                  },
                ])
              }
            >
              Add manual line
            </Button>
            {unusedCodes.length > 0 && (
              <>
                <label>
                  Designer quantity
                  <select
                    value={addCode}
                    onChange={(event) => setAddCode(event.target.value)}
                  >
                    <option value="">Choose a quantity</option>
                    {unusedCodes.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label} ({item.unit})
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  type="button"
                  disabled={busy || !addCode}
                  onClick={() => void save(addCode)}
                >
                  Add Designer quantity (saves)
                </Button>
              </>
            )}
          </div>
        )}
      </section>

      <section className="estimate-panel" aria-label="Fee terms">
        <h2>Fee terms</h2>
        <p className="estimate-note">
          Nothing is assumed. The fee is a <strong>markup on cost</strong>, not
          a margin; the margin it earns on price is shown separately.
        </p>
        <fieldset disabled={locked} className="estimate-fields">
          <label>
            Fee type
            <select
              value={fee.mode}
              onChange={(event) => {
                setFee({ ...fee, mode: event.target.value as FeeForm["mode"] });
                setDirty(true);
              }}
            >
              <option value="none">Not entered</option>
              <option value="percentage">Percentage markup on cost</option>
              <option value="fixed">Fixed fee</option>
            </select>
          </label>
          {fee.mode === "percentage" && (
            <>
              <label>
                Markup on cost (%)
                <input
                  inputMode="decimal"
                  value={fee.percent}
                  onChange={(event) => {
                    setFee({ ...fee, percent: event.target.value });
                    setDirty(true);
                  }}
                />
              </label>
              <div
                className="estimate-checks"
                role="group"
                aria-label="Fee applies to"
              >
                <label>
                  <input
                    type="checkbox"
                    checked={fee.direct}
                    onChange={(event) => {
                      setFee({ ...fee, direct: event.target.checked });
                      setDirty(true);
                    }}
                  />{" "}
                  Direct costs
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={fee.allowance}
                    onChange={(event) => {
                      setFee({ ...fee, allowance: event.target.checked });
                      setDirty(true);
                    }}
                  />{" "}
                  Allowances
                </label>
              </div>
            </>
          )}
          {fee.mode === "fixed" && (
            <label>
              Fixed fee ($)
              <input
                inputMode="decimal"
                value={fee.amount}
                onChange={(event) => {
                  setFee({ ...fee, amount: event.target.value });
                  setDirty(true);
                }}
              />
            </label>
          )}
          {fee.mode !== "none" && (
            <label className="estimate-wide">
              Where these fee terms come from
              <input
                value={fee.reference}
                onChange={(event) => {
                  setFee({ ...fee, reference: event.target.value });
                  setDirty(true);
                }}
              />
            </label>
          )}
          <label>
            Customer disclosure
            <select
              value={disclosure}
              onChange={(event) => {
                setDisclosure(event.target.value as typeof disclosure);
                setDirty(true);
              }}
            >
              <option value="summary">Show a cost summary</option>
              <option value="total-only">Show the total only</option>
            </select>
          </label>
        </fieldset>
      </section>

      <section className="estimate-panel" aria-label="Totals">
        <h2>Totals</h2>
        {totals ? (
          <dl className="estimate-totals" data-testid="estimate-totals">
            <div>
              <dt>Direct costs</dt>
              <dd>{formatCents(totals.directCents)}</dd>
            </div>
            <div>
              <dt>Allowances</dt>
              <dd>{formatCents(totals.allowanceCents)}</dd>
            </div>
            <div>
              <dt>Taxes</dt>
              <dd>{formatCents(totals.taxCents)}</dd>
            </div>
            <div>
              <dt>
                {totals.feeKind === "percentage"
                  ? `Fee: ${percentFromBps(totals.markupBps ?? 0)}% markup on cost`
                  : "Fixed fee"}
              </dt>
              <dd>{formatCents(totals.feeCents)}</dd>
            </div>
            {totals.impliedMarginBps !== null && (
              <div className="estimate-muted">
                <dt>Margin on price this markup earns</dt>
                <dd>{percentFromBps(totals.impliedMarginBps)}%</dd>
              </div>
            )}
            <div className="estimate-total">
              <dt>Customer total</dt>
              <dd data-testid="estimate-total">
                {formatCents(totals.totalCents)}
              </dd>
            </div>
          </dl>
        ) : (
          <p>
            Totals appear once every line is priced or decided and the fee terms
            are entered. No partial total is shown.
          </p>
        )}
        {dirty && totals && <p>Totals reflect unsaved edits.</p>}
      </section>

      {draft ? (
        <section className="estimate-panel" aria-label="Save and approve">
          <h2>Save and approve</h2>
          <div className="estimate-actions">
            <Button
              type="button"
              variant="primary"
              disabled={busy || !dirty}
              onClick={() => void save()}
            >
              {busy ? "Working…" : "Save draft"}
            </Button>
          </div>
          {approver && (
            <div className="estimate-approve">
              <label>
                <input
                  type="checkbox"
                  checked={reviewed}
                  onChange={(event) => setReviewed(event.target.checked)}
                />{" "}
                {view.source
                  ? `I reviewed the calculated quantities against design revision ${view.source.designRevision}. They are planning quantities, not a certified construction approval.`
                  : "This estimate has no Designer quantities."}
              </label>
              <p className="estimate-note">
                Unchecked, quantities stay unvalidated in any proposal made from
                this estimate.
              </p>
              {mine && !ownerException && (
                <p className="estimate-note" role="note">
                  You prepared or last edited this draft, so another manager or
                  administrator must approve it.
                </p>
              )}
              <Button
                type="button"
                variant="primary"
                disabled={
                  busy ||
                  dirty ||
                  live.blockers.length > 0 ||
                  (mine && !ownerException)
                }
                onClick={() =>
                  void act("approve", {
                    quantitiesReviewed: reviewed,
                    ...(mine && ownerException ? { ownerException: true } : {}),
                  })
                }
              >
                {mine && ownerException
                  ? "Approve as owner exception"
                  : "Approve estimate"}
              </Button>
              {dirty && (
                <p className="estimate-note">
                  Save your edits before approving.
                </p>
              )}
            </div>
          )}
        </section>
      ) : (
        <section className="estimate-panel" aria-label="Approval evidence">
          <h2>Approval evidence</h2>
          <dl className="estimate-evidence">
            <div>
              <dt>Approved</dt>
              <dd>
                {view.approval
                  ? new Date(view.approval.approvedAt).toLocaleString()
                  : ""}
              </dd>
            </div>
            <div>
              <dt>Approver role</dt>
              <dd>
                {view.approval?.role}
                {view.approval?.selfApproved
                  ? " · owner exception (approved own work)"
                  : ""}
              </dd>
            </div>
            <div>
              <dt>Quantity review attested</dt>
              <dd>
                {view.approval?.quantitiesReviewed
                  ? "Yes"
                  : "No: quantities stay unvalidated"}
              </dd>
            </div>
            <div>
              <dt>Content digest (SHA-256)</dt>
              <dd className="estimate-digest" data-testid="estimate-digest">
                {view.digest}
              </dd>
            </div>
          </dl>
          <div className="estimate-actions">
            <Button
              type="button"
              disabled={busy}
              onClick={() => void act("revise")}
            >
              Create new revision
            </Button>
            <Link
              className="button button-primary"
              href={`/proposal-studio?opportunityId=${encodeURIComponent(view.opportunityId)}`}
            >
              Generate proposal from this estimate
            </Link>
          </div>
        </section>
      )}

      <section className="estimate-panel" aria-label="History">
        <h2>History</h2>
        <ul>
          {view.events.map((event) => (
            <li key={event.id}>
              {event.type} · {new Date(event.createdAt).toLocaleString()}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
