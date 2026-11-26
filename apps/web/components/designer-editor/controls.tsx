"use client";
import type { ReactNode } from "react";
import { Button } from "../ui";
import {
  MAX_POOL_LENGTH_FT,
  MAX_POOL_WIDTH_FT,
  MIN_POOL_LENGTH_FT,
  MIN_POOL_WIDTH_FT,
} from "../../../../packages/designer-engine/src/poolResize";
import { depthStations } from "../../../../packages/designer-engine/src/profile";
import type {
  Job,
  SeatKind,
} from "../../../../packages/designer-engine/src/types";
import {
  addSeat,
  addStation,
  addStepSet,
  deckBorderFt,
  patchSeat,
  patchSpa,
  patchRunLength,
  patchStation,
  patchStepSet,
  removeSeat,
  removeStation,
  removeStepSet,
  setDeckBorder,
  setPadDistance,
  setPoolLength,
  setPoolWidth,
  setSpaMode,
  spaMode,
  type SpaMode,
} from "../../lib/designer-editor/job-edit";
import { NumberField } from "./fields";

export interface ControlsProps {
  readonly job: Job;
  readonly disabled: boolean;
  readonly update: (edit: (job: Job) => Job) => void;
  readonly onProblem: (id: string, message: string | null) => void;
  readonly clearProblems: (prefix: string) => void;
}

function Section({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <fieldset className="de-section">
      <legend>{title}</legend>
      {children}
      {actions ? <div className="de-actions">{actions}</div> : null}
    </fieldset>
  );
}

/** Parse "8, 10, 10" into inches, or null when it is not a list of positive numbers. */
export function parseRisers(text: string): number[] | null {
  const parts = text.split(",").map((part) => part.trim());
  if (parts.some((part) => part === "")) return null;
  const numbers = parts.map(Number);
  return numbers.every((n) => Number.isFinite(n) && n > 0) ? numbers : null;
}

export function Controls({
  job,
  disabled,
  update,
  onProblem,
  clearProblems,
}: ControlsProps) {
  const stations = depthStations(job.pool.profile);
  const mode = spaMode(job);
  const border = deckBorderFt(job);
  return (
    <div className="de-controls">
      <Section title="Pool size">
        <div className="de-grid">
          <NumberField
            id="pool.length"
            label="Pool length"
            unit="ft"
            value={job.pool.lengthFt}
            min={MIN_POOL_LENGTH_FT}
            max={MAX_POOL_LENGTH_FT}
            disabled={disabled}
            onValue={(value) => update((j) => setPoolLength(j, value))}
            onProblem={onProblem}
          />
          <NumberField
            id="pool.width"
            label="Pool width"
            unit="ft"
            value={job.pool.widthFt}
            min={MIN_POOL_WIDTH_FT}
            max={MAX_POOL_WIDTH_FT}
            disabled={disabled}
            onValue={(value) => update((j) => setPoolWidth(j, value))}
            onProblem={onProblem}
          />
        </div>
      </Section>

      <Section
        title="Depth stations"
        actions={
          <Button
            type="button"
            size="small"
            disabled={disabled}
            onClick={() => update(addStation)}
          >
            Add station
          </Button>
        }
      >
        <p className="de-hint">
          Water depth along the length, from the first end wall. The floor runs
          straight between stations.
        </p>
        {stations.map((station, index) => {
          const end = index === 0 || index === stations.length - 1;
          return (
            <div className="de-row" key={index}>
              <NumberField
                id={`station.${index}.position`}
                label={`Station ${index + 1} position`}
                unit="ft"
                value={station.stationFt}
                min={0}
                max={job.pool.lengthFt}
                disabled={disabled || end}
                onValue={(value) =>
                  update((j) => patchStation(j, index, { stationFt: value }))
                }
                onProblem={onProblem}
              />
              <NumberField
                id={`station.${index}.depth`}
                label={`Station ${index + 1} depth`}
                unit="ft"
                value={station.depthFt}
                min={1}
                max={12}
                step={0.25}
                disabled={disabled}
                onValue={(value) =>
                  update((j) => patchStation(j, index, { depthFt: value }))
                }
                onProblem={onProblem}
              />
              <Button
                type="button"
                size="small"
                variant="ghost"
                disabled={disabled || end}
                aria-label={`Remove station ${index + 1}`}
                onClick={() => {
                  clearProblems("station.");
                  update((j) => removeStation(j, index));
                }}
              >
                Remove
              </Button>
            </div>
          );
        })}
      </Section>

      <Section
        title="Entry steps"
        actions={
          <Button
            type="button"
            size="small"
            disabled={disabled}
            onClick={() => update(addStepSet)}
          >
            Add step set
          </Button>
        }
      >
        {job.pool.steps.length === 0 ? (
          <p className="de-hint">
            No steps. A means of entry and exit is required before quantities
            can go to estimating.
          </p>
        ) : null}
        {job.pool.steps.map((step) => (
          <div className="de-card" key={step.id}>
            <h4>Steps {step.id}</h4>
            <div className="de-grid">
              <NumberField
                id={`step.${step.id}.treads`}
                label="Treads"
                value={step.treadCount}
                integer
                min={1}
                max={8}
                step={1}
                disabled={disabled}
                onValue={(value) =>
                  update((j) => {
                    const risers = [...step.riserHeightsIn];
                    while (risers.length < value + 1)
                      risers.push(risers.at(-1) ?? 10);
                    return patchStepSet(j, step.id, {
                      treadCount: value,
                      riserHeightsIn: risers.slice(0, value + 1),
                    });
                  })
                }
                onProblem={onProblem}
              />
              <NumberField
                id={`step.${step.id}.run`}
                label="Tread run"
                unit="in"
                value={step.treadRunIn}
                min={1}
                max={48}
                step={1}
                disabled={disabled}
                onValue={(value) =>
                  update((j) => patchStepSet(j, step.id, { treadRunIn: value }))
                }
                onProblem={onProblem}
              />
              <NumberField
                id={`step.${step.id}.width`}
                label="Stair width"
                unit="in"
                value={step.treadWidthIn}
                min={1}
                max={600}
                step={6}
                disabled={disabled}
                onValue={(value) =>
                  update((j) =>
                    patchStepSet(j, step.id, { treadWidthIn: value }),
                  )
                }
                onProblem={onProblem}
              />
            </div>
            <RiserField
              key={`${step.treadCount}:${step.riserHeightsIn.join(",")}`}
              stepId={step.id}
              risers={step.riserHeightsIn}
              treads={step.treadCount}
              disabled={disabled}
              onValue={(riserHeightsIn) =>
                update((j) => patchStepSet(j, step.id, { riserHeightsIn }))
              }
              onProblem={onProblem}
            />
            <Button
              type="button"
              size="small"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                clearProblems(`step.${step.id}.`);
                update((j) => removeStepSet(j, step.id));
              }}
            >
              Remove steps {step.id}
            </Button>
          </div>
        ))}
      </Section>

      <Section
        title="Benches and ledges"
        actions={
          <Button
            type="button"
            size="small"
            disabled={disabled}
            onClick={() => update(addSeat)}
          >
            Add bench
          </Button>
        }
      >
        {job.pool.seats.length === 0 ? (
          <p className="de-hint">No benches or ledges.</p>
        ) : null}
        {job.pool.seats.map((seat) => (
          <div className="de-card" key={seat.id}>
            <h4>
              {seat.kind === "tanningLedge"
                ? "Tanning ledge"
                : seat.kind === "swimout"
                  ? "Swimout"
                  : "Bench"}{" "}
              {seat.id}
            </h4>
            <div className="de-field">
              <label htmlFor={`seat-kind-${seat.id}`}>Type</label>
              <select
                id={`seat-kind-${seat.id}`}
                value={seat.kind}
                disabled={disabled}
                onChange={(event) =>
                  update((j) =>
                    patchSeat(j, seat.id, {
                      kind: event.target.value as SeatKind,
                    }),
                  )
                }
              >
                <option value="bench">Bench</option>
                <option value="swimout">Swimout</option>
                <option value="tanningLedge">Tanning ledge</option>
              </select>
            </div>
            <div className="de-grid">
              <NumberField
                id={`seat.${seat.id}.below`}
                label="Depth below waterline"
                unit="in"
                value={seat.depthBelowWaterlineIn}
                min={0}
                max={60}
                step={1}
                disabled={disabled}
                onValue={(value) =>
                  update((j) =>
                    patchSeat(j, seat.id, { depthBelowWaterlineIn: value }),
                  )
                }
                onProblem={onProblem}
              />
              <NumberField
                id={`seat.${seat.id}.depth`}
                label="Surface depth"
                unit="in"
                value={seat.surfaceDepthIn}
                min={1}
                max={240}
                step={1}
                disabled={disabled}
                onValue={(value) =>
                  update((j) =>
                    patchSeat(j, seat.id, { surfaceDepthIn: value }),
                  )
                }
                onProblem={onProblem}
              />
              <NumberField
                id={`seat.${seat.id}.width`}
                label="Surface width"
                unit="in"
                value={seat.surfaceWidthIn}
                min={1}
                max={600}
                step={6}
                disabled={disabled}
                onValue={(value) =>
                  update((j) =>
                    patchSeat(j, seat.id, { surfaceWidthIn: value }),
                  )
                }
                onProblem={onProblem}
              />
              <NumberField
                id={`seat.${seat.id}.edge`}
                label="Leading edge"
                unit="ft"
                value={seat.leadingEdgeLengthFt}
                min={0}
                max={100}
                disabled={disabled}
                onValue={(value) =>
                  update((j) =>
                    patchSeat(j, seat.id, { leadingEdgeLengthFt: value }),
                  )
                }
                onProblem={onProblem}
              />
            </div>
            <Button
              type="button"
              size="small"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                clearProblems(`seat.${seat.id}.`);
                update((j) => removeSeat(j, seat.id));
              }}
            >
              Remove {seat.id}
            </Button>
          </div>
        ))}
      </Section>

      <Section title="Spa">
        <div className="de-field">
          <label htmlFor="de-spa-mode">Spa</label>
          <select
            id="de-spa-mode"
            value={mode}
            disabled={disabled}
            onChange={(event) => {
              clearProblems("spa.");
              update((j) => setSpaMode(j, event.target.value as SpaMode));
            }}
          >
            <option value="none">No spa</option>
            <option value="attached">Attached to the pool wall</option>
            <option value="inset">Set into the pool</option>
          </select>
        </div>
        <p className="de-hint">
          A free-standing spa is not offered: its shell is not modelled yet.
        </p>
        {job.spa ? (
          <div className="de-grid">
            <NumberField
              id="spa.length"
              label="Spa length"
              unit="ft"
              value={job.spa.lengthFt}
              min={2}
              max={20}
              disabled={disabled}
              onValue={(value) =>
                update((j) => patchSpa(j, { lengthFt: value }))
              }
              onProblem={onProblem}
            />
            <NumberField
              id="spa.width"
              label="Spa width"
              unit="ft"
              value={job.spa.widthFt}
              min={2}
              max={20}
              disabled={disabled}
              onValue={(value) =>
                update((j) => patchSpa(j, { widthFt: value }))
              }
              onProblem={onProblem}
            />
            <NumberField
              id="spa.depth"
              label="Spa depth"
              unit="ft"
              value={job.spa.depthFt}
              min={1}
              max={6}
              step={0.25}
              disabled={disabled}
              onValue={(value) =>
                update((j) => patchSpa(j, { depthFt: value }))
              }
              onProblem={onProblem}
            />
            <NumberField
              id="spa.dam"
              label="Dam wall height"
              unit="ft"
              value={job.spa.damWallHeightFt}
              min={0}
              max={6}
              step={0.25}
              disabled={disabled}
              onValue={(value) =>
                update((j) => patchSpa(j, { damWallHeightFt: value }))
              }
              onProblem={onProblem}
            />
          </div>
        ) : null}
      </Section>

      {job.deck ? (
        <Section title="Deck">
          {border === null ? (
            <p className="de-hint">
              This deck has a custom outline. Its size is kept as saved.
            </p>
          ) : (
            <NumberField
              id="deck.border"
              label="Deck border around the pool"
              unit="ft"
              value={border}
              min={0}
              max={30}
              disabled={disabled}
              onValue={(value) => update((j) => setDeckBorder(j, value))}
              onProblem={onProblem}
            />
          )}
        </Section>
      ) : null}

      {job.hydraulics || job.equipment ? (
        <Section title="Equipment and plumbing runs">
          <p className="de-hint">
            Run lengths are layout lengths, not measured routes. A starting
            template carries placeholder runs: replace them with this job&apos;s
            own.
          </p>
          {job.equipment ? (
            <NumberField
              id="pad.distance"
              label="Distance from pool to equipment pad"
              unit="ft"
              value={job.equipment.distanceFromPoolFt}
              min={1}
              max={200}
              disabled={disabled}
              onValue={(value) => update((j) => setPadDistance(j, value))}
              onProblem={onProblem}
            />
          ) : null}
          {(job.hydraulics?.runs ?? []).map((run) => (
            <NumberField
              key={run.id}
              id={`run.${run.id}`}
              label={run.label}
              unit="ft"
              value={run.lengthFt}
              min={0.5}
              max={500}
              disabled={disabled}
              onValue={(value) =>
                update((j) => patchRunLength(j, run.id, value))
              }
              onProblem={onProblem}
            />
          ))}
        </Section>
      ) : null}
    </div>
  );
}

function RiserField({
  stepId,
  risers,
  treads,
  disabled,
  onValue,
  onProblem,
}: {
  stepId: string;
  risers: readonly number[];
  treads: number;
  disabled: boolean;
  onValue: (risers: number[]) => void;
  onProblem: (id: string, message: string | null) => void;
}) {
  const id = `step.${stepId}.risers`;
  return (
    <div className="de-field">
      <label htmlFor={`de-${id}`}>
        Riser heights, bottom first <span className="de-unit">(in)</span>
      </label>
      <input
        id={`de-${id}`}
        type="text"
        defaultValue={risers.join(", ")}
        disabled={disabled}
        onChange={(event) => {
          const parsed = parseRisers(event.target.value);
          if (!parsed) {
            onProblem(
              id,
              `Riser heights: enter positive numbers separated by commas.`,
            );
            return;
          }
          if (parsed.length !== treads + 1) {
            onProblem(
              id,
              `Riser heights: ${treads} treads need ${treads + 1} risers.`,
            );
            return;
          }
          onProblem(id, null);
          onValue(parsed);
        }}
      />
    </div>
  );
}
