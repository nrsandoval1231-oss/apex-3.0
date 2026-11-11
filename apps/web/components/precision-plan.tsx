"use client";
import { useState } from "react";
import {
  calculatePrecisionTakeoff,
  validatePrecisionPlan,
  type PrecisionPlan,
} from "../../../packages/domain/src/precision";

type Props = {
  plan: PrecisionPlan | null;
  onChange: (plan: PrecisionPlan | null) => void;
  sourceRevision: string;
};
export function PrecisionPlanEditor({ plan, onChange, sourceRevision }: Props) {
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [past, setPast] = useState<PrecisionPlan[]>([]);
  const [future, setFuture] = useState<PrecisionPlan[]>([]);
  const [error, setError] = useState("");
  const change = (next: PrecisionPlan) => {
    if (plan) setPast([...past, plan]);
    setFuture([]);
    onChange(next);
  };
  if (!plan)
    return (
      <section className="precision-workspace">
        <h2>Precision 2D plan</h2>
        <p>
          Add a rectangular plan with documented dimensions. Engineering and
          site verification remain separate.
        </p>
        <button
          type="button"
          onClick={() =>
            change({
              schemaVersion: 1,
              unit: "ft",
              length: 1,
              width: 1,
              profile: [{ length: 1, startDepth: 0, endDepth: 0 }],
            })
          }
        >
          Add precision plan
        </button>
      </section>
    );
  let takeoff: ReturnType<typeof calculatePrecisionTakeoff> | null = null;
  let validationError = "";
  try {
    takeoff = calculatePrecisionTakeoff(
      validatePrecisionPlan(plan),
      sourceRevision,
    );
  } catch (e) {
    validationError = e instanceof Error ? e.message : "Invalid geometry";
  }
  const input = (
    label: string,
    value: number,
    update: (value: number) => void,
  ) => (
    <label>
      {label}
      <input
        type="number"
        step="any"
        min="0"
        required
        value={Number.isFinite(value) ? value : ""}
        onChange={(event) =>
          update(event.target.value === "" ? NaN : Number(event.target.value))
        }
      />
    </label>
  );
  const validDrawing =
    Number.isFinite(plan.length) &&
    Number.isFinite(plan.width) &&
    plan.length > 0 &&
    plan.width > 0;
  const scale = validDrawing
    ? Math.min(600 / plan.length, 300 / plan.width)
    : 1;
  return (
    <section
      className="precision-workspace"
      aria-label="Precision 2D workspace"
    >
      <div className="precision-toolbar">
        <h2>Precision 2D plan</h2>
        <button type="button" onClick={() => setZoom(Math.min(4, zoom * 1.25))}>
          Zoom in
        </button>
        <button
          type="button"
          onClick={() => setZoom(Math.max(0.25, zoom / 1.25))}
        >
          Zoom out
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setOffset({ x: 0, y: 0 });
          }}
        >
          Fit plan
        </button>
        <button
          type="button"
          disabled={!past.length}
          onClick={() => {
            const prior = past[past.length - 1];
            setFuture([plan, ...future]);
            setPast(past.slice(0, -1));
            onChange(prior);
          }}
        >
          Undo geometry
        </button>
        <button
          type="button"
          disabled={!future.length}
          onClick={() => {
            setPast([...past, plan]);
            onChange(future[0]);
            setFuture(future.slice(1));
          }}
        >
          Redo geometry
        </button>
        <button type="button" onClick={() => onChange(null)}>
          Remove precision plan
        </button>
      </div>
      <svg
        className="precision-canvas"
        viewBox="0 0 800 450"
        role="img"
        aria-label="Dimensioned rectangular pool plan"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (event.buttons === 1) {
            const bounds = event.currentTarget.getBoundingClientRect();
            setOffset((current) => ({
              x: current.x + (event.movementX * 800) / bounds.width,
              y: current.y + (event.movementY * 450) / bounds.height,
            }));
          }
        }}
      >
        <defs>
          <pattern
            id="precision-grid"
            width="20"
            height="20"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 20 0 L 0 0 0 20"
              fill="none"
              stroke="#d8e3e5"
              strokeWidth="0.6"
            />
          </pattern>
        </defs>
        <rect width="800" height="450" fill="#faf8f1" />
        <rect width="800" height="450" fill="url(#precision-grid)" />
        {validDrawing && (
          <g
            transform={`translate(${100 + offset.x} ${75 + offset.y}) scale(${zoom})`}
          >
            <rect
              width={plan.length * scale}
              height={plan.width * scale}
              fill="#a6d0d0"
              fillOpacity="0.6"
              stroke="#078ccc"
              strokeWidth="2"
            />
            <text x={(plan.length * scale) / 2} y="-18" textAnchor="middle">
              {plan.length} {plan.unit}
            </text>
            <text x="0" y={plan.width * scale + 28}>
              {plan.width} {plan.unit} wide · rectangular boundary
            </text>
          </g>
        )}
      </svg>
      <p className="precision-note">
        Drag to pan. Grid is a visual guide; written dimensions control the
        geometry. Quantities describe the interior water boundary, without
        steps, benches, spa or ledges.
      </p>
      <div className="precision-fields">
        <label>
          Plan units
          <select
            value={plan.unit}
            onChange={(event) => {
              const unit = event.target.value as "ft" | "m";
              const factor = unit === "m" ? 0.3048 : 1 / 0.3048;
              change({
                ...plan,
                unit,
                length: plan.length * factor,
                width: plan.width * factor,
                profile: plan.profile.map((s) => ({
                  length: s.length * factor,
                  startDepth: s.startDepth * factor,
                  endDepth: s.endDepth * factor,
                })),
              });
            }}
          >
            <option value="ft">Feet</option>
            <option value="m">Metres</option>
          </select>
        </label>
        {input("Pool length", plan.length, (length) =>
          change({
            ...plan,
            length,
            profile:
              Number.isFinite(length) && length > 0
                ? plan.profile.map((s) => ({
                    ...s,
                    length:
                      (s.length * length) /
                      plan.profile.reduce((sum, zone) => sum + zone.length, 0),
                  }))
                : plan.profile,
          }),
        )}
        {input("Pool width", plan.width, (width) => change({ ...plan, width }))}
      </div>
      <h3>Depth profile along pool length ({plan.unit})</h3>
      {plan.profile.map((segment, index) => (
        <div className="precision-fields" key={index}>
          {input(`Zone ${index + 1} length`, segment.length, (length) =>
            change({
              ...plan,
              profile: plan.profile.map((s, i) =>
                i === index ? { ...s, length } : s,
              ),
            }),
          )}
          {input(
            plan.profile.length === 1
              ? "Start depth"
              : `Zone ${index + 1} start depth`,
            segment.startDepth,
            (startDepth) =>
              change({
                ...plan,
                profile: plan.profile.map((s, i) =>
                  i === index ? { ...s, startDepth } : s,
                ),
              }),
          )}
          {input(
            plan.profile.length === 1
              ? "End depth"
              : `Zone ${index + 1} end depth`,
            segment.endDepth,
            (endDepth) =>
              change({
                ...plan,
                profile: plan.profile.map((s, i) =>
                  i === index ? { ...s, endDepth } : s,
                ),
              }),
          )}
        </div>
      ))}
      <div className="precision-toolbar">
        <button
          type="button"
          onClick={() => {
            const last = plan.profile[plan.profile.length - 1];
            change({
              ...plan,
              profile: [
                ...plan.profile.slice(0, -1),
                {
                  ...last,
                  length: last.length / 2,
                  endDepth: (last.startDepth + last.endDepth) / 2,
                },
                {
                  length: last.length / 2,
                  startDepth: (last.startDepth + last.endDepth) / 2,
                  endDepth: last.endDepth,
                },
              ],
            });
          }}
        >
          Split last depth zone
        </button>
        <button
          type="button"
          disabled={!takeoff}
          onClick={() => {
            try {
              const blob = new Blob(
                [JSON.stringify({ plan, takeoff }, null, 2)],
                { type: "application/json" },
              );
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "apex-geometric-takeoff.json";
              a.click();
              URL.revokeObjectURL(url);
            } catch {
              setError("Could not export quantities");
            }
          }}
        >
          Export calculation evidence
        </button>
      </div>
      {(validationError || error) && (
        <p role="alert" className="design-error">
          {validationError || error}
        </p>
      )}
      {takeoff && (
        <>
          <h3>Geometric quantities · {sourceRevision}</h3>
          <p>
            Geometry validated mathematically. Source measurements remain
            unverified. This is not a construction BOM.
          </p>
          <div className="precision-quantities">
            {takeoff.lines.map((line) => (
              <details key={line.id}>
                <summary>
                  {line.description}:{" "}
                  <strong data-testid={`quantity-${line.id}`}>
                    {line.quantity.toLocaleString("en-US", {
                      maximumFractionDigits: 3,
                    })}{" "}
                    {line.unit}
                  </strong>
                </summary>
                <p>{line.formula}</p>
                <p>
                  {line.classification} · {line.validationStatus} ·{" "}
                  {line.sourceRevision}
                </p>
                <pre>{JSON.stringify(line.inputs, null, 2)}</pre>
                {line.assumptions.map((assumption) => (
                  <p key={assumption}>{assumption}</p>
                ))}
              </details>
            ))}
          </div>
          <h3>Required before construction takeoff</h3>
          <ul>
            {takeoff.missingInputs.map((missing) => (
              <li key={missing}>{missing}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
