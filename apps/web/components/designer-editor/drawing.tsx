"use client";
import { useRef, useState } from "react";
import { Button } from "../ui";
import { renderPlanView } from "../../../../packages/designer-engine/src/planView";
import { renderSectionView } from "../../../../packages/designer-engine/src/sectionView";
import { depthStations } from "../../../../packages/designer-engine/src/profile";
import type { Job } from "../../../../packages/designer-engine/src/types";
import { checkEngineSvg } from "../../lib/designer-editor/svg-safety";
import {
  applyPlanDrag,
  applySectionDrag,
  grabOffset,
  nudgeObject,
  nudgePoolWall,
  nudgeStation,
  pointerToFeet,
  readPlanTarget,
  readSectionTarget,
  selectableObjects,
  type DrawingFrame,
  type PlanTarget,
  type SectionTarget,
} from "../../lib/designer-editor/pointer";

interface Drawn {
  readonly svg: string;
  readonly frame: DrawingFrame;
}

/** Draw, and check the markup is plain SVG before it goes into the page. */
function draw(
  make: () => { svg: string } & DrawingFrame,
): { drawn: Drawn } | { error: string } {
  try {
    const view = make();
    const verdict = checkEngineSvg(view.svg);
    if (!verdict.safe)
      return {
        error: `The drawing was not shown because its markup was not plain SVG (${verdict.reason}).`,
      };
    return { drawn: { svg: view.svg, frame: view } };
  } catch {
    return {
      error:
        "This model cannot be drawn as entered. Check the highlighted values in the form.",
    };
  }
}

const NUDGE_FT = 0.5;
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function PlanDrawing({
  job,
  readOnly,
  onJob,
}: {
  job: Job;
  readOnly: boolean;
  onJob: (job: Job) => void;
}) {
  const [selected, setSelected] = useState<string>("");
  const objects = selectableObjects(job);
  const selectedObject = objects.find(
    (o) => `${o.target.kind}:${o.target.id}` === selected,
  );
  const selectedId = selectedObject?.target.id;
  const result = draw(() =>
    renderPlanView(job, 1040, { interactive: !readOnly, selectedId }),
  );
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    target: PlanTarget;
    grab: { alongFt: number; xFt: number; yFt: number };
  } | null>(null);

  const pointToFeet = (event: React.PointerEvent) => {
    const svg = host.current?.querySelector("svg");
    if (!svg || !("drawn" in result)) return null;
    return pointerToFeet(
      { x: event.clientX, y: event.clientY },
      svg.getBoundingClientRect(),
      result.drawn.frame,
    );
  };

  if ("error" in result)
    return (
      <p className="de-problem" role="alert">
        {result.error}
      </p>
    );

  return (
    <div className="de-drawing">
      <div
        ref={host}
        className={`de-sheet${readOnly ? "" : " de-interactive"}`}
        data-testid="plan-drawing"
        tabIndex={readOnly ? -1 : 0}
        role="group"
        aria-label="Plan view. Drag objects and pool walls, or select an object below and use the arrow keys."
        onPointerDown={(event) => {
          if (readOnly) return;
          const element = (event.target as Element).closest<SVGElement>(
            "[data-move-kind], [data-resize-kind]",
          );
          if (!element) return;
          const target = readPlanTarget({ ...element.dataset });
          const point = pointToFeet(event);
          if (!target || !point) return;
          event.preventDefault();
          host.current?.setPointerCapture(event.pointerId);
          drag.current = { target, grab: grabOffset(job, target, point) };
          if (target.type === "move")
            setSelected(`${target.kind}:${target.id}`);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          const point = pointToFeet(event);
          if (!point) return;
          const next = applyPlanDrag(
            job,
            drag.current.target,
            point,
            drag.current.grab,
          );
          if (next !== job) onJob(next);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onKeyDown={(event) => {
          if (readOnly || !selectedObject) return;
          const arrow = ARROWS[event.key];
          if (!arrow) return;
          event.preventDefault();
          onJob(
            nudgeObject(
              job,
              selectedObject.target,
              arrow[0] * NUDGE_FT,
              arrow[1] * NUDGE_FT,
            ),
          );
        }}
        // The markup was checked by `checkEngineSvg` above.
        dangerouslySetInnerHTML={{ __html: result.drawn.svg }}
      />
      {readOnly ? null : (
        <div
          className="de-nudge"
          role="group"
          aria-label="Move without dragging"
        >
          <label htmlFor="de-select-object">Object to move</label>
          <select
            id="de-select-object"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">Select an object</option>
            {objects.map((o) => (
              <option
                key={`${o.target.kind}:${o.target.id}`}
                value={`${o.target.kind}:${o.target.id}`}
              >
                {o.label}
              </option>
            ))}
          </select>
          <div className="de-arrows">
            {(
              [
                ["Left", -1, 0],
                ["Up", 0, -1],
                ["Down", 0, 1],
                ["Right", 1, 0],
              ] as const
            ).map(([name, dx, dy]) => (
              <Button
                key={name}
                type="button"
                size="small"
                disabled={!selectedObject}
                aria-label={`Move ${name.toLowerCase()} 6 in`}
                onClick={() =>
                  selectedObject &&
                  onJob(
                    nudgeObject(
                      job,
                      selectedObject.target,
                      dx * NUDGE_FT,
                      dy * NUDGE_FT,
                    ),
                  )
                }
              >
                {name}
              </Button>
            ))}
          </div>
          <div className="de-arrows" role="group" aria-label="Pool size">
            <Button
              type="button"
              size="small"
              onClick={() => onJob(nudgePoolWall(job, "deep", NUDGE_FT))}
            >
              Longer 6 in
            </Button>
            <Button
              type="button"
              size="small"
              onClick={() => onJob(nudgePoolWall(job, "deep", -NUDGE_FT))}
            >
              Shorter 6 in
            </Button>
            <Button
              type="button"
              size="small"
              onClick={() => onJob(nudgePoolWall(job, "bottom", NUDGE_FT))}
            >
              Wider 6 in
            </Button>
            <Button
              type="button"
              size="small"
              onClick={() => onJob(nudgePoolWall(job, "bottom", -NUDGE_FT))}
            >
              Narrower 6 in
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SectionDrawing({
  job,
  readOnly,
  onJob,
}: {
  job: Job;
  readOnly: boolean;
  onJob: (job: Job) => void;
}) {
  const stations = depthStations(job.pool.profile);
  const [selected, setSelected] = useState("");
  const result = draw(() =>
    renderSectionView(job, 1040, {
      interactive: !readOnly,
      stationHandles: !readOnly,
    }),
  );
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<SectionTarget | null>(null);
  const target = ((): SectionTarget | null => {
    const [type, index] = selected.split(":");
    return (type === "depth" || type === "position") &&
      /^\d+$/.test(index ?? "")
      ? { type, index: Number(index) }
      : null;
  })();

  if ("error" in result)
    return (
      <p className="de-problem" role="alert">
        {result.error}
      </p>
    );
  const frame = result.drawn.frame;
  const toFeet = (event: React.PointerEvent) => {
    const svg = host.current?.querySelector("svg");
    return svg
      ? pointerToFeet(
          { x: event.clientX, y: event.clientY },
          svg.getBoundingClientRect(),
          frame,
        )
      : null;
  };
  return (
    <div className="de-drawing">
      <div
        ref={host}
        className={`de-sheet${readOnly ? "" : " de-interactive"}`}
        data-testid="section-drawing"
        role="group"
        aria-label="Section view. Drag the depth stations, or select a station below and use the buttons."
        onPointerDown={(event) => {
          if (readOnly) return;
          const element = (event.target as Element).closest<SVGElement>(
            "[data-sec-station-depth], [data-sec-station-position]",
          );
          const found = element && readSectionTarget({ ...element.dataset });
          if (!found) return;
          event.preventDefault();
          host.current?.setPointerCapture(event.pointerId);
          drag.current = found;
          setSelected(`${found.type}:${found.index}`);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          const point = toFeet(event);
          if (!point) return;
          const next = applySectionDrag(job, drag.current, point);
          if (next !== job) onJob(next);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        dangerouslySetInnerHTML={{ __html: result.drawn.svg }}
      />
      {readOnly ? null : (
        <div
          className="de-nudge"
          role="group"
          aria-label="Adjust a station without dragging"
        >
          <label htmlFor="de-select-station">Station to adjust</label>
          <select
            id="de-select-station"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">Select a station</option>
            {stations.flatMap((_, index) => [
              <option key={`d${index}`} value={`depth:${index}`}>
                Station {index + 1} depth
              </option>,
              ...(index > 0 && index < stations.length - 1
                ? [
                    <option key={`p${index}`} value={`position:${index}`}>
                      Station {index + 1} position
                    </option>,
                  ]
                : []),
            ])}
          </select>
          <div className="de-arrows">
            <Button
              type="button"
              size="small"
              disabled={!target}
              onClick={() => target && onJob(nudgeStation(job, target, -1))}
            >
              {target?.type === "position" ? "Earlier 6 in" : "Shallower 3 in"}
            </Button>
            <Button
              type="button"
              size="small"
              disabled={!target}
              onClick={() => target && onJob(nudgeStation(job, target, 1))}
            >
              {target?.type === "position" ? "Later 6 in" : "Deeper 3 in"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
