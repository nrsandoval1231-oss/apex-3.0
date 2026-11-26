"use client";
import type { Calc } from "../../../../packages/designer-engine/src/calc";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";
import {
  QUANTITY_LABELS,
  type LiveResult,
} from "../../lib/designer-editor/live";

const number = (value: number, digits = 2) =>
  value.toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  });

export const PLANNING_NOTICE =
  "Calculated planning quantities from the dimensions entered here. They are not certified construction quantities, an engineering design, or code approval, and they carry no price.";

function Provenance({ calc }: { calc: Calc | undefined }) {
  if (!calc) return null;
  return (
    <details className="de-provenance">
      <summary>How this was calculated</summary>
      <p>
        <strong>Formula:</strong> <code>{calc.formula}</code>
      </p>
      <table>
        <caption>Inputs</caption>
        <tbody>
          {calc.inputs.map((input) => (
            <tr key={input.symbol}>
              <th scope="row">
                <code>{input.symbol}</code> {input.label}
              </th>
              <td>
                {number(input.value, 4)} {input.unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {calc.source ? <p>Source: {calc.source}</p> : null}
      {calc.notes?.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </details>
  );
}

export function Quantities({
  live,
  problems,
  pending,
}: {
  live: LiveResult | null;
  problems: readonly string[];
  pending: boolean;
}) {
  if (problems.length > 0)
    return (
      <section className="de-quantities" aria-labelledby="de-q-title">
        <h2 id="de-q-title">Quantities</h2>
        <p className="de-notice">{PLANNING_NOTICE}</p>
        <div
          className="de-blocked"
          role="status"
          data-testid="quantities-hidden"
        >
          <strong>Quantities are hidden until these values are fixed:</strong>
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      </section>
    );
  if (!live)
    return (
      <section className="de-quantities" aria-labelledby="de-q-title">
        <h2 id="de-q-title">Quantities</h2>
        <p role="status">Calculating…</p>
      </section>
    );
  if (live.status === "error")
    return (
      <section className="de-quantities" aria-labelledby="de-q-title">
        <h2 id="de-q-title">Quantities</h2>
        <p className="de-notice">{PLANNING_NOTICE}</p>
        <div className="de-blocked" role="alert" data-testid="quantities-error">
          <strong>This model cannot be calculated.</strong>
          <p>{live.message}</p>
        </div>
      </section>
    );
  const ledger = new Map(live.payload?.calcLedger.map((c) => [c.id, c]));
  const s = live.summary;
  return (
    <section
      className="de-quantities"
      aria-labelledby="de-q-title"
      aria-busy={pending}
    >
      <h2 id="de-q-title">Quantities</h2>
      <p className="de-notice">{PLANNING_NOTICE}</p>

      <h3>Measured from the drawing</h3>
      <dl className="de-summary">
        <div>
          <dt>Water volume</dt>
          <dd data-testid="summary-water-cf">{number(s.waterCf.value)} cf</dd>
          <dd data-testid="summary-water-gal">
            {number(s.waterGal.value, 0)} gal
          </dd>
        </div>
        <div>
          <dt>Wetted surface</dt>
          <dd data-testid="summary-wetted-sf">{number(s.wettedSf.value)} sf</dd>
        </div>
        <div>
          <dt>Plan area</dt>
          <dd data-testid="summary-plan-sf">{number(s.planSf.value)} sf</dd>
        </div>
        <div>
          <dt>Average depth</dt>
          <dd>{number(s.averageDepthFt.value)} ft</dd>
        </div>
      </dl>

      {live.blockers.length > 0 ? (
        <div
          className="de-blocked"
          role="alert"
          data-testid="quantities-blocked"
        >
          <strong>
            These cannot go to estimating yet. Fix the following first:
          </strong>
          <ul>
            {live.blockers.map((blocker, index) => (
              <li key={index}>
                <b>{blocker.title}.</b> {blocker.detail}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {live.warnings.length > 0 ? (
        <div className="de-warnings" data-testid="quantity-warnings">
          <strong>For review</strong>
          <ul>
            {live.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {live.payload ? (
        <>
          <h3>Quantities for estimating</h3>
          <p className="de-hint">
            Quantity model {QUANTITY_MODEL_VERSION}. Status: unapproved; no
            pricing.
          </p>
          <table className="de-qtable" data-testid="quantity-table">
            <thead>
              <tr>
                <th scope="col">Quantity</th>
                <th scope="col">Value</th>
                <th scope="col">Unit</th>
              </tr>
            </thead>
            <tbody>
              {live.payload.quantities.map((q) => (
                <tr key={q.code} data-quantity={q.code}>
                  <th scope="row">
                    {QUANTITY_LABELS[q.code]}
                    <Provenance calc={ledger.get(q.calcId)} />
                  </th>
                  <td>{number(q.value)}</td>
                  <td>{q.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </section>
  );
}
