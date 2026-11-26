/**
 * Why a takeoff cannot be exported, in plain language.
 *
 * One list for the export refusal (so a rejected request says what failed, not
 * only that something did) and for the editor's blocking reasons.
 */
import type { CodeCheck } from "./codeChecks.ts";
import type { TakeoffResult } from "./index.ts";

export interface Blocker {
  readonly area: string;
  readonly title: string;
  readonly detail: string;
}

const AREA_TITLES: Record<string, string> = {
  amendments: "A Lubbock amendment check failed",
  hydraulics: "A plumbing or turnover check failed",
  gas: "The gas supply check failed",
  "equipment-pad": "The equipment pad cannot be laid out",
  structure: "No structural quantities can be produced",
};

const failing = (checks: readonly CodeCheck[] | undefined) =>
  (checks ?? []).filter((check) => check.status === "fail");

export function blockersOf(takeoff: TakeoffResult): Blocker[] {
  const out: Blocker[] = [];
  const add = (area: string, detail: string) =>
    out.push({ area, title: AREA_TITLES[area]!, detail });

  for (const check of [
    ...failing(takeoff.geometry.checks),
    ...failing(takeoff.yard?.checks),
    ...failing(takeoff.cover?.checks),
  ])
    add("amendments", `${check.title}: ${check.message}`);

  const h = takeoff.hydraulics;
  if (h) {
    for (const check of [
      ...h.flow.checks,
      ...h.runs.flatMap((run) => run.checks),
      ...h.outletChecks,
      ...h.operatingChecks,
    ])
      if (check.status === "fail") add("hydraulics", check.note);
  }
  const gas = takeoff.equipment?.gas;
  if (gas) {
    if (gas.meterCheck.status === "fail") add("gas", gas.meterCheck.message);
    if (gas.intendedSize.status === "too-small")
      add("gas", gas.intendedSize.message);
  }
  for (const run of takeoff.equipment?.pad.impossibleRuns ?? [])
    add("equipment-pad", `${run} is shorter than the distance to the pad.`);

  if (takeoff.structure.outcome !== "quantities")
    add("structure", takeoff.structure.message);
  return out;
}

/** Advisory flags that do not block. */
export function warningsOf(takeoff: TakeoffResult): string[] {
  const flags: string[] = [];
  for (const note of takeoff.geometry.notes)
    if (note.severity === "warning") flags.push(note.message);
  for (const check of [
    ...(takeoff.geometry.checks ?? []),
    ...(takeoff.yard?.checks ?? []),
    ...(takeoff.cover?.checks ?? []),
  ])
    if (check.status === "flag") flags.push(`${check.title}: ${check.message}`);
  for (const check of takeoff.hydraulics?.flow.checks ?? [])
    if (check.status === "flag") flags.push(check.note);
  return flags;
}
