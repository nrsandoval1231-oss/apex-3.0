/**
 * Job save / load — build order step 11.
 *
 * Jobs persist as a JSON file. No backend, no database.
 *
 * Two things JSON cannot carry straight through, both of which would corrupt a
 * job quietly if ignored:
 *
 *   1. `Infinity`, which the bottom soil layer uses for its thickness.
 *      JSON.stringify turns it into `null`. Round-tripped naively, the layer
 *      stops reaching the bottom of the cut and the excavation module throws —
 *      or worse, a finite value slips in and the caliche volume is wrong.
 *   2. The pump model, which is a catalogue object carrying five performance
 *      curves. Embedding it would bloat the file and, worse, freeze a copy of
 *      manufacturer data that is supposed to be re-checked against its source.
 *      It is stored as an id and re-resolved from the catalogue on load.
 *
 * Loading validates before returning. A file that does not describe a job comes
 * back as errors, never as a partly-filled job that computes wrong numbers.
 */

import { findPumpModel } from "./pumpCatalog.ts";
import {
  legacyProfileToStations,
  profileFacts,
  validateDepthStations,
} from "./profile.ts";
import type { Job } from "./types.ts";

/** Bumped when the shape changes in a way an older file cannot satisfy. */
export const JOB_FILE_VERSION = 4;

const INFINITY_SENTINEL = "__Infinity__";

export interface JobFile {
  readonly apexDesignerJob: number;
  readonly savedFrom: string;
  readonly job: unknown;
}

export function serializeJob(job: Job): string {
  const circularPath = findCircularPath(job);
  if (circularPath)
    throw new TypeError(
      `Cannot serialize circular job data at ${circularPath}.`,
    );
  const nonPlainPath = findNonPlainObjectPath(job);
  if (nonPlainPath)
    throw new TypeError(
      `Cannot serialize non-plain object data at ${nonPlainPath}.`,
    );
  const errors = validateJob(job);
  if (errors.length > 0) {
    throw new TypeError(
      `Cannot serialize invalid job:\n${errors.map((error) => `- ${error}`).join("\n")}`,
    );
  }
  const prototypeKeys = findReservedKeys(job);
  if (prototypeKeys.length > 0) {
    throw new TypeError(
      `Cannot serialize reserved object keys: ${prototypeKeys.join(", ")}`,
    );
  }
  const file: JobFile = {
    apexDesignerJob: JOB_FILE_VERSION,
    savedFrom: "Apex Designer",
    job: toWire(job),
  };
  try {
    return JSON.stringify(file, null, 2);
  } catch (error) {
    throw new TypeError(
      `Cannot serialize job as JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

function toWire(job: Job): unknown {
  const clone: Record<string, unknown> = JSON.parse(
    JSON.stringify(job, (_k, v) => (v === Infinity ? INFINITY_SENTINEL : v)),
  );

  // Pump model by reference, not by value.
  const hyd = clone["hydraulics"] as Record<string, unknown> | undefined;
  if (hyd && job.hydraulics?.pumpModel) {
    delete hyd["pumpModel"];
    hyd["pumpModelId"] = job.hydraulics.pumpModel.id;
  }
  // Pump candidates are a catalogue slice; the catalogue is the source.
  const eq = clone["equipment"] as Record<string, unknown> | undefined;
  if (eq && job.equipment?.pumpCandidates) {
    delete eq["pumpCandidates"];
    eq["pumpCandidateIds"] = job.equipment.pumpCandidates.map(
      (model) => model.id,
    );
  }

  return clone;
}

export type ParseResult =
  | {
      readonly ok: true;
      readonly job: Job;
      readonly warnings: readonly string[];
    }
  | { readonly ok: false; readonly errors: readonly string[] };

export function parseJob(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return {
      ok: false,
      errors: [`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`],
    };
  }

  if (typeof raw !== "object" || raw === null) {
    return { ok: false, errors: ["File does not contain an object."] };
  }

  const file = raw as Record<string, unknown>;
  let reservedKeys: string[];
  try {
    reservedKeys = findReservedKeys(raw);
  } catch (error) {
    return {
      ok: false,
      errors: [
        `Job file could not be inspected safely: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
  if (reservedKeys.length > 0) {
    return {
      ok: false,
      errors: [
        `Job file contains reserved object keys: ${reservedKeys.join(", ")}.`,
      ],
    };
  }
  if (!Object.hasOwn(file, "apexDesignerJob")) {
    return {
      ok: false,
      errors: [
        "This is not an Apex Designer job file — it has no apexDesignerJob version. Refusing to guess at its contents.",
      ],
    };
  }
  const version = file["apexDesignerJob"];
  if (typeof version !== "number") {
    return {
      ok: false,
      errors: [
        "This is not an Apex Designer job file — it has no apexDesignerJob version. Refusing to guess at its contents.",
      ],
    };
  }
  if (!Number.isInteger(version) || version < 1) {
    return {
      ok: false,
      errors: ["This job file has an invalid apexDesignerJob version."],
    };
  }
  if (version > JOB_FILE_VERSION) {
    return {
      ok: false,
      errors: [
        `This file was written by a newer version (format ${version}; this build reads ${JOB_FILE_VERSION}). Loading it could drop inputs silently.`,
      ],
    };
  }

  const warnings: string[] = [];
  if (!Object.hasOwn(file, "job"))
    return { ok: false, errors: ["Job file must own its job field."] };
  const body = file["job"];
  if (!isRec(body)) {
    return { ok: false, errors: ["File has no job in it."] };
  }

  try {
    const wireErrors = validateWire(body, version);
    if (wireErrors.length > 0) return { ok: false, errors: wireErrors };
    const restored = fromWire(
      body as Record<string, unknown>,
      warnings,
      version,
    );
    if (version === 1) migrateVersion1Overdig(restored, warnings);
    if (version < 3) migrateLegacyDepthProfile(restored, warnings);
    const errors = validateJob(restored);
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, job: restored as Job, warnings };
  } catch (error) {
    return {
      ok: false,
      errors: [
        `Job could not be restored safely: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
}

function migrateLegacyDepthProfile(job: unknown, warnings: string[]): void {
  if (!isRec(job) || !isRec(job["pool"]) || !isRec(job["pool"]["profile"]))
    return;
  const profile = job["pool"]["profile"];
  if (profile["kind"] === "linear-stations") return;
  const values = profile as unknown as import("./types.ts").LegacyDepthProfile;
  job["pool"]["profile"] = legacyProfileToStations(values);
  warnings.push(
    "Migrated the legacy shallow/transition/deep profile to equivalent linear depth stations. Quantities are unchanged.",
  );
}

function fromWire(
  body: Record<string, unknown>,
  warnings: string[],
  version: number,
): unknown {
  const revive = (v: unknown, path: string): unknown => {
    if (v === INFINITY_SENTINEL) return Infinity;
    if (Array.isArray(v))
      return v.map((child, index) => revive(child, `${path}[${index}]`));
    if (v && typeof v === "object") {
      const out = Object.create(null) as Record<string, unknown>;
      for (const [k, val] of Object.entries(v as Record<string, unknown>))
        out[k] = revive(val, path ? `${path}.${k}` : k);
      return out;
    }
    return v;
  };

  const job = revive(body, "job") as Record<string, unknown>;

  const hyd = job["hydraulics"] as Record<string, unknown> | undefined;
  if (hyd && typeof hyd["pumpModelId"] === "string") {
    const id = hyd["pumpModelId"] as string;
    const model = findPumpModel(id);
    if (model) {
      hyd["pumpModel"] = model;
    } else {
      warnings.push(
        `Pump "${id}" is not in this build's catalogue, so the job loaded without a pump. Flow, velocity and TDH still compute; no operating point will converge until a pump is chosen.`,
      );
    }
    delete hyd["pumpModelId"];
  }

  const equipment = job["equipment"] as Record<string, unknown> | undefined;
  if (equipment && Array.isArray(equipment["pumpCandidateIds"])) {
    const ids = equipment["pumpCandidateIds"] as string[];
    const models = ids.map((id) => findPumpModel(id));
    const unknown = ids.filter((_id, index) => !models[index]);
    if (unknown.length > 0) {
      throw new Error(
        `Pump candidate ids are not in this build's catalogue: ${unknown.join(", ")}. Select catalogued candidates before loading.`,
      );
    }
    equipment["pumpCandidates"] = models;
    delete equipment["pumpCandidateIds"];
  } else if (equipment && version < 4) {
    warnings.push(
      `Format ${version} did not preserve a pump candidate subset. The job loaded with the full current catalogue; reselect candidates if this job used a restriction.`,
    );
  }

  return job;
}

function validateWire(
  body: Record<string, unknown>,
  version: number,
): string[] {
  const errors: string[] = [];
  const infinityPath = `job.excavation.soilLayers`;
  const check = (value: unknown, path: string): void => {
    if (value === INFINITY_SENTINEL) {
      const layers = (
        body["excavation"] as Record<string, unknown> | undefined
      )?.["soilLayers"];
      const index = Array.isArray(layers) ? layers.length - 1 : -1;
      if (path !== `${infinityPath}[${index}].thicknessFt`)
        errors.push(
          `${path} uses the Infinity sentinel outside the bottom soil-layer thickness.`,
        );
      return;
    }
    if (Array.isArray(value))
      value.forEach((item, index) => check(item, `${path}[${index}]`));
    else if (isRec(value))
      for (const [key, item] of Object.entries(value))
        check(item, `${path}.${key}`);
  };
  check(body, "job");
  // Check fields that migrations replace before they can discard malformed input.
  const pool = body["pool"];
  if (isRec(pool) && isRec(pool["profile"]))
    validateProfile(pool["profile"], pool["lengthFt"], errors);
  if (version === 1 && isRec(body["excavation"])) {
    const excavation = body["excavation"];
    for (const key of [
      "shellThicknessFt",
      "bondBeamFormOffsetFt",
      "bondBeamDepthFt",
      "overDigHorizontalFt",
      "overDigFloorFt",
    ]) {
      if (hasOwn(excavation, key) && !isNum(excavation[key]))
        errors.push(`excavation.${key} must be a finite number when present.`);
    }
  }
  const hyd = body["hydraulics"];
  if (isRec(hyd)) {
    if (Object.hasOwn(hyd, "pumpModel"))
      errors.push(
        "hydraulics.pumpModel must be stored as a catalog pumpModelId.",
      );
    if (
      Object.hasOwn(hyd, "pumpModelId") &&
      typeof hyd["pumpModelId"] !== "string"
    )
      errors.push("hydraulics.pumpModelId must be a string.");
  }
  const equipment = body["equipment"];
  if (isRec(equipment)) {
    if (Object.hasOwn(equipment, "pumpCandidates"))
      errors.push(
        "equipment.pumpCandidates must be stored as catalog pumpCandidateIds.",
      );
    if (Object.hasOwn(equipment, "pumpCandidateIds")) {
      const ids = equipment["pumpCandidateIds"];
      if (
        !Array.isArray(ids) ||
        ids.some((id) => typeof id !== "string" || !id)
      ) {
        errors.push(
          "equipment.pumpCandidateIds must be a list of catalog pump ids.",
        );
      }
      if (version < 4)
        errors.push(
          "pumpCandidateIds are supported only in format 4 and newer.",
        );
    }
  }
  if (
    version >= 4 &&
    isRec(equipment) &&
    Object.hasOwn(equipment, "pumpCandidates")
  ) {
    errors.push("Format 4 does not accept embedded pump candidate objects.");
  }
  return errors;
}

function findReservedKeys(value: unknown): string[] {
  const found: string[] = [];
  const visit = (item: unknown, path: string): void => {
    if (Array.isArray(item))
      item.forEach((child, index) => visit(child, `${path}[${index}]`));
    else if (isRec(item))
      for (const [key, child] of Object.entries(item)) {
        const childPath = path ? `${path}.${key}` : key;
        if (key === "__proto__" || key === "prototype" || key === "constructor")
          found.push(childPath);
        visit(child, childPath);
      }
  };
  visit(value, "");
  return found;
}

function findCircularPath(value: unknown): string | undefined {
  const active = new WeakSet<object>();
  const visit = (item: unknown, path: string): string | undefined => {
    if (!item || typeof item !== "object") return undefined;
    if (active.has(item)) return path || "job";
    active.add(item);
    if (Array.isArray(item)) {
      for (let index = 0; index < item.length; index++) {
        const result = visit(item[index], `${path}[${index}]`);
        if (result) return result;
      }
    } else {
      for (const [key, child] of Object.entries(item)) {
        const result = visit(child, path ? `${path}.${key}` : key);
        if (result) return result;
      }
    }
    active.delete(item);
    return undefined;
  };
  return visit(value, "");
}

function findNonPlainObjectPath(value: unknown): string | undefined {
  const visit = (item: unknown, path: string): string | undefined => {
    if (!item || typeof item !== "object") return undefined;
    if (!Array.isArray(item) && !isRec(item)) return path || "job";
    if (Array.isArray(item)) {
      for (let index = 0; index < item.length; index++) {
        const result = visit(item[index], `${path}[${index}]`);
        if (result) return result;
      }
    } else {
      for (const [key, child] of Object.entries(item)) {
        const result = visit(child, path ? `${path}.${key}` : key);
        if (result) return result;
      }
    }
    return undefined;
  };
  return visit(value, "");
}

function migrateVersion1Overdig(job: unknown, warnings: string[]): void {
  if (typeof job !== "object" || job === null) return;
  const excavation = (job as Record<string, unknown>)["excavation"];
  if (typeof excavation !== "object" || excavation === null) return;
  const values = excavation as Record<string, unknown>;

  // Version 1 incorrectly treated 12 in as a global offset beyond the shell.
  // That unsafe value cannot be carried forward as though it described either
  // of the now-explicit field regions.
  values["shellThicknessFt"] = 0.5;
  values["bondBeamFormOffsetFt"] = 1;
  values["bondBeamDepthFt"] = 1;
  delete values["overDigHorizontalFt"];
  delete values["overDigFloorFt"];
  warnings.push(
    "Migrated version 1 excavation to the confirmed two-region overdig rule: 6 in ordinary shell offset; 12 in bond-beam form offset through a 12 in depth.",
  );
}

// --- validation -------------------------------------------------------------

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype ||
    Object.getPrototypeOf(v) === null);
const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
// Never coerce discriminators: consumers branch on strict string equality.
const isEnum = (value: unknown, allowed: readonly string[]): value is string =>
  typeof value === "string" && allowed.includes(value);
const hasOwn = (v: Rec, key: string): boolean => Object.hasOwn(v, key);

function validateProfile(
  profile: Rec,
  lengthFt: unknown,
  errors: string[],
): void {
  for (const key of [
    "shallowRun",
    "transitionRun",
    "deepRun",
    "shallowDepth",
    "deepDepth",
  ]) {
    if (!isNum(profile[key]) || profile[key] < 0)
      errors.push(`pool.profile.${key} must be a number of 0 or more.`);
  }
  if (
    isNum(lengthFt) &&
    isNum(profile["shallowRun"]) &&
    isNum(profile["transitionRun"]) &&
    isNum(profile["deepRun"]) &&
    Math.abs(
      profile["shallowRun"] +
        profile["transitionRun"] +
        profile["deepRun"] -
        lengthFt,
    ) > 0.01
  ) {
    errors.push("pool.profile compatibility runs must sum to the pool length.");
  }
  if (
    profile["stations"] !== undefined &&
    profile["kind"] !== "linear-stations"
  ) {
    errors.push(
      "pool.profile.stations require kind linear-stations; refusing ambiguous profile authority.",
    );
  }
  if (
    profile["kind"] !== undefined &&
    !isEnum(profile["kind"], ["linear-stations"])
  ) {
    errors.push("pool.profile.kind must be linear-stations when present.");
  }
  if (
    profile["preset"] !== undefined &&
    !isEnum(profile["preset"], ["sports-3-5-3"])
  ) {
    errors.push("pool.profile.preset must be sports-3-5-3 when present.");
  }
  // Validate supplied stations even when a legacy discriminator would ignore them.
  if (
    profile["kind"] === "linear-stations" ||
    profile["stations"] !== undefined
  ) {
    const stations = profile["stations"];
    if (!Array.isArray(stations)) {
      errors.push("pool.profile.stations must be a list.");
    } else if (
      stations.every(
        (station) =>
          isRec(station) &&
          isNum(station["stationFt"]) &&
          isNum(station["depthFt"]),
      )
    ) {
      if (isNum(lengthFt)) {
        const stationProfile = {
          ...profile,
          kind: "linear-stations",
        } as unknown as import("./types.ts").DepthProfile;
        const stationErrors = validateDepthStations(stationProfile, lengthFt);
        errors.push(
          ...stationErrors.map((message) => `pool.profile: ${message}`),
        );
        if (stationErrors.length === 0) {
          const facts = profileFacts(stationProfile);
          if (profile["shallowDepth"] !== facts.firstDepthFt)
            errors.push(
              "pool.profile.shallowDepth must equal the first station depth.",
            );
          if (profile["deepDepth"] !== facts.maxDepthFt)
            errors.push(
              "pool.profile.deepDepth must equal the maximum station depth.",
            );
        }
      }
    } else {
      stations.forEach((station, index) => {
        if (!isRec(station))
          errors.push(`pool.profile.stations[${index}] must be an object.`);
        else {
          if (!isNum(station["stationFt"]))
            errors.push(
              `pool.profile.stations[${index}].stationFt must be a finite number.`,
            );
          if (!isNum(station["depthFt"]))
            errors.push(
              `pool.profile.stations[${index}].depthFt must be a finite number.`,
            );
        }
      });
    }
  }
}

function validatePositioning(
  record: Rec,
  path: string,
  errors: string[],
): void {
  if (record["position"] !== undefined) {
    const point = record["position"];
    if (!isRec(point)) errors.push(`${path}.position must be an object.`);
    else {
      if (!isNum(point["xFt"]))
        errors.push(`${path}.position.xFt must be finite.`);
      if (!isNum(point["yFt"]))
        errors.push(`${path}.position.yFt must be finite.`);
    }
  }
  if (record["placement"] !== undefined) {
    const placement = record["placement"];
    if (!isRec(placement)) errors.push(`${path}.placement must be an object.`);
    else {
      if (!isEnum(placement["wall"], ["shallow", "deep", "top", "bottom"]))
        errors.push(`${path}.placement.wall is invalid.`);
      if (!isNum(placement["alongFt"]) || placement["alongFt"] < 0)
        errors.push(`${path}.placement.alongFt must be non-negative.`);
    }
  }
}

function validateCurve(value: unknown, path: string, errors: string[]): void {
  if (!isRec(value)) {
    errors.push(`${path} must be an object.`);
    return;
  }
  for (const key of [
    "id",
    "manufacturer",
    "model",
    "speed",
    "source",
    "revisionDate",
  ]) {
    if (typeof value[key] !== "string" || !value[key])
      errors.push(`${path}.${key} is required.`);
  }
  const points = value["points"];
  if (!Array.isArray(points) || points.length < 2) {
    errors.push(`${path}.points must contain at least two points.`);
    return;
  }
  points.forEach((point, index) => {
    const pointPath = `${path}.points[${index}]`;
    if (!isRec(point)) {
      errors.push(`${pointPath} must be an object.`);
      return;
    }
    if (!isNum(point["gpm"]) || point["gpm"] < 0)
      errors.push(`${pointPath}.gpm must be non-negative.`);
    if (!isNum(point["headFt"]) || point["headFt"] < 0)
      errors.push(`${pointPath}.headFt must be non-negative.`);
    const previous = points[index - 1];
    if (
      index > 0 &&
      isRec(previous) &&
      isNum(previous["gpm"]) &&
      isNum(point["gpm"]) &&
      point["gpm"] <= previous["gpm"]
    )
      errors.push(`${path}.points must use strictly increasing flow values.`);
  });
}

function validateCatalogPump(
  value: unknown,
  path: string,
  errors: string[],
): void {
  if (!isRec(value) || typeof value["id"] !== "string") {
    errors.push(`${path} must identify a pump in the current catalogue.`);
    return;
  }
  const catalogModel = findPumpModel(value["id"]);
  const stable = (item: unknown): string => {
    if (Array.isArray(item)) return `[${item.map(stable).join(",")}]`;
    if (isRec(item))
      return `{${Object.keys(item)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stable(item[key])}`)
        .join(",")}}`;
    return JSON.stringify(item);
  };
  if (!catalogModel || stable(value) !== stable(catalogModel)) {
    errors.push(
      `${path} must match a pump record in the current catalogue; embedded or modified pump data is refused.`,
    );
  }
}

/**
 * Structural validation only. The engine does the engineering checks — this
 * exists so a malformed file fails as a file, with a readable message, instead
 * of failing deep inside a calculation.
 */
export function validateJob(value: unknown): string[] {
  const e: string[] = [];
  if (!isRec(value)) return ["Job is not an object."];

  // JSON can represent null at any depth, but null is not part of the Job
  // contract. Reject it before shape-specific validators can dereference an
  // element such as a depth station or fitting.
  const nullPaths: string[] = [];
  const findNulls = (item: unknown, path: string): void => {
    if (item === null) {
      nullPaths.push(path || "job");
    } else if (Array.isArray(item)) {
      item.forEach((child, index) => findNulls(child, `${path}[${index}]`));
    } else if (isRec(item)) {
      for (const [key, child] of Object.entries(item)) {
        findNulls(child, path ? `${path}.${key}` : key);
      }
    }
  };
  findNulls(value, "");
  if (nullPaths.length > 0)
    return nullPaths.map((path) => `${path} must not be null.`);

  const job = value;
  const layersForInfinity = isRec(job["excavation"])
    ? job["excavation"]["soilLayers"]
    : undefined;
  const bottomSoilThicknessPath = `excavation.soilLayers[${Array.isArray(layersForInfinity) ? layersForInfinity.length - 1 : -1}].thicknessFt`;
  const checkNumbers = (item: unknown, path: string): void => {
    if (
      typeof item === "number" &&
      !Number.isFinite(item) &&
      !(item === Infinity && path === bottomSoilThicknessPath)
    ) {
      e.push(
        `${path} must be finite; Infinity is only valid for the bottom soil-layer thickness.`,
      );
    } else if (Array.isArray(item))
      item.forEach((child, index) => checkNumbers(child, `${path}[${index}]`));
    else if (isRec(item))
      for (const [key, child] of Object.entries(item))
        checkNumbers(child, path ? `${path}.${key}` : key);
  };
  checkNumbers(value, "");
  if (!hasOwn(job, "name")) e.push("name must be an own field of the job.");
  if (typeof job["name"] !== "string" || !job["name"])
    e.push("name is missing.");
  if (job["jurisdiction"] !== "Lubbock, TX") {
    e.push(
      `jurisdiction is "${String(job["jurisdiction"])}". This tool is scoped to Lubbock and must not be used elsewhere without re-checking the local amendments.`,
    );
  }

  const pool = job["pool"];
  if (!isRec(pool)) {
    e.push("pool is missing.");
  } else {
    for (const k of ["lengthFt", "widthFt"]) {
      if (!isNum(pool[k]) || (pool[k] as number) <= 0)
        e.push(`pool.${k} must be a positive number.`);
    }
    const p = pool["profile"];
    if (!isRec(p)) {
      e.push("pool.profile is missing.");
    } else {
      validateProfile(p, pool["lengthFt"], e);
    }
    const steps = pool["steps"];
    if (!Array.isArray(steps)) {
      e.push("pool.steps must be a list (it may be empty).");
    } else {
      steps.forEach((step, i) => {
        const path = `pool.steps[${i}]`;
        if (!isRec(step)) {
          e.push(`${path} is not an object.`);
          return;
        }
        if (typeof step["id"] !== "string" || !step["id"])
          e.push(`${path}.id is missing.`);
        if (
          !isNum(step["treadCount"]) ||
          !Number.isInteger(step["treadCount"]) ||
          step["treadCount"] <= 0
        ) {
          e.push(`${path}.treadCount must be a positive integer.`);
        }
        for (const key of ["treadRunIn", "treadWidthIn", "floorDepthFt"]) {
          if (!isNum(step[key]) || step[key] <= 0)
            e.push(`${path}.${key} must be a positive number.`);
        }
        const risers = step["riserHeightsIn"];
        if (!Array.isArray(risers) || risers.some((r) => !isNum(r) || r < 0)) {
          e.push(
            `${path}.riserHeightsIn must be a list of non-negative numbers.`,
          );
        }
        if (typeof step["isRequiredEntryExit"] !== "boolean") {
          e.push(`${path}.isRequiredEntryExit must be true or false.`);
        }
        validatePositioning(step, path, e);
      });
    }

    const seats = pool["seats"];
    if (!Array.isArray(seats)) {
      e.push("pool.seats must be a list (it may be empty).");
    } else {
      seats.forEach((seat, i) => {
        const path = `pool.seats[${i}]`;
        if (!isRec(seat)) {
          e.push(`${path} is not an object.`);
          return;
        }
        if (typeof seat["id"] !== "string" || !seat["id"])
          e.push(`${path}.id is missing.`);
        if (!isEnum(seat["kind"], ["bench", "swimout", "tanningLedge"])) {
          e.push(`${path}.kind must be bench, swimout, or tanningLedge.`);
        }
        for (const key of [
          "depthBelowWaterlineIn",
          "surfaceDepthIn",
          "surfaceWidthIn",
          "leadingEdgeLengthFt",
          "floorDepthFt",
        ]) {
          if (!isNum(seat[key]) || seat[key] < 0)
            e.push(`${path}.${key} must be a non-negative number.`);
        }
        if (typeof seat["isRequiredEntryExit"] !== "boolean") {
          e.push(`${path}.isRequiredEntryExit must be true or false.`);
        }
        validatePositioning(seat, path, e);
      });
    }
    const accessories = pool["accessories"];
    if (accessories !== undefined) {
      if (!Array.isArray(accessories))
        e.push("pool.accessories must be a list.");
      else
        accessories.forEach((accessory, index) => {
          const path = `pool.accessories[${index}]`;
          if (!isRec(accessory)) {
            e.push(`${path} must be an object.`);
            return;
          }
          if (typeof accessory["id"] !== "string" || !accessory["id"])
            e.push(`${path}.id is required.`);
          if (!isEnum(accessory["kind"], ["bubbler", "deck-jet"]))
            e.push(`${path}.kind is invalid.`);
          validatePositioning(accessory, path, e);
        });
    }
  }

  const spa = job["spa"];
  if (spa !== undefined) {
    if (!isRec(spa)) {
      e.push("spa must be an object when present.");
    } else {
      for (const key of [
        "lengthFt",
        "widthFt",
        "depthFt",
        "damWallThicknessIn",
      ]) {
        if (!isNum(spa[key]) || spa[key] <= 0)
          e.push(`spa.${key} must be a positive number.`);
      }
      if (!isNum(spa["damWallHeightFt"]) || spa["damWallHeightFt"] < 0) {
        e.push("spa.damWallHeightFt must be a non-negative number.");
      }
      if (typeof spa["attachedToPool"] !== "boolean")
        e.push("spa.attachedToPool must be true or false.");
      if (
        spa["insetIntoPool"] !== undefined &&
        typeof spa["insetIntoPool"] !== "boolean"
      ) {
        e.push("spa.insetIntoPool must be true or false when present.");
      }
      if (
        spa["jetCount"] !== undefined &&
        (!Number.isInteger(spa["jetCount"]) || (spa["jetCount"] as number) < 0)
      ) {
        e.push("spa.jetCount must be a non-negative integer when supplied.");
      }
      validatePositioning(spa, "spa", e);
    }
  }

  const site = job["site"];
  if (!isRec(site)) {
    e.push("site is missing.");
  } else if (
    !isNum(site["distanceToFoundationFt"]) ||
    (site["distanceToFoundationFt"] as number) < 0
  ) {
    e.push(
      "site.distanceToFoundationFt must be a number of 0 or more. Local 307.2.2.2 couples it to depth, so it is required on every job.",
    );
  }
  if (isRec(site)) {
    if (
      typeof site["foundationDescription"] !== "string" ||
      !site["foundationDescription"]
    )
      e.push("site.foundationDescription is required.");
    if (site["propertyLines"] !== undefined) {
      if (!Array.isArray(site["propertyLines"]))
        e.push("site.propertyLines must be a list.");
      else
        site["propertyLines"].forEach((line, index) => {
          const path = `site.propertyLines[${index}]`;
          if (!isRec(line)) {
            e.push(`${path} must be an object.`);
            return;
          }
          if (!isEnum(line["side"], ["left", "right", "top", "bottom"]))
            e.push(`${path}.side is invalid.`);
          if (!isNum(line["distanceFt"]) || line["distanceFt"] < 0)
            e.push(`${path}.distanceFt must be non-negative.`);
          if (typeof line["label"] !== "string" || !line["label"])
            e.push(`${path}.label is required.`);
        });
    }
  }

  const exc = job["excavation"];
  if (!isRec(exc)) {
    e.push("excavation is missing.");
  } else {
    for (const k of [
      "shellThicknessFt",
      "bondBeamFormOffsetFt",
      "bondBeamDepthFt",
      "freeboardFt",
      "truckCapacityLcy",
    ]) {
      if (!isNum(exc[k])) e.push(`excavation.${k} must be a number.`);
    }
    if (isNum(exc["freeboardFt"]) && exc["freeboardFt"] < 0)
      e.push("excavation.freeboardFt cannot be negative.");
    if (isNum(exc["truckCapacityLcy"]) && exc["truckCapacityLcy"] <= 0)
      e.push("excavation.truckCapacityLcy must be greater than zero.");
    if (
      exc["overExcavationAllowanceCf"] !== undefined &&
      !(
        isNum(exc["overExcavationAllowanceCf"]) &&
        exc["overExcavationAllowanceCf"] >= 0
      )
    )
      e.push(
        "excavation.overExcavationAllowanceCf must be zero or a positive number when present.",
      );
    const layers = exc["soilLayers"];
    if (!Array.isArray(layers) || layers.length === 0) {
      e.push("excavation.soilLayers must list at least one layer.");
    } else {
      layers.forEach((l, i) => {
        if (!isRec(l)) {
          e.push(`excavation.soilLayers[${i}] is not an object.`);
          return;
        }
        if (l["source"] !== undefined && typeof l["source"] !== "string")
          e.push(
            `excavation.soilLayers[${i}].source must be a string when present.`,
          );
        if (typeof l["name"] !== "string")
          e.push(`excavation.soilLayers[${i}].name is missing.`);
        if (!isNum(l["topDepthFt"]))
          e.push(`excavation.soilLayers[${i}].topDepthFt must be a number.`);
        const t = l["thicknessFt"];
        if (!(isNum(t) || t === Infinity)) {
          e.push(
            `excavation.soilLayers[${i}].thicknessFt must be a number, or Infinity for the bottom layer.`,
          );
        }
        if (!isNum(l["swellFactor"])) {
          e.push(
            `excavation.soilLayers[${i}].swellFactor must be a number. Swell has no default — the engine does not supply a caliche figure.`,
          );
        }
        if (isNum(l["swellFactor"]) && l["swellFactor"] < 0) {
          e.push(`excavation.soilLayers[${i}].swellFactor cannot be negative.`);
        }
        if (
          !isNum(l["compactionYield"]) ||
          (l["compactionYield"] as number) <= 0
        ) {
          e.push(
            `excavation.soilLayers[${i}].compactionYield must be a positive number.`,
          );
        }
      });
    }
  }

  const hyd = job["hydraulics"];
  if (hyd !== undefined) {
    if (!isRec(hyd)) {
      e.push("hydraulics must be an object when present.");
    } else {
      const md = hyd["mainDrains"];
      if (!isRec(md) || !isNum(md["count"])) {
        e.push("hydraulics.mainDrains.count is required.");
      } else if ((md["count"] as number) < 2) {
        e.push(
          "hydraulics.mainDrains.count is under 2. Dual suction outlets are mandatory and the tool will not load a single-outlet job.",
        );
      }
      const runs = hyd["runs"];
      if (!Array.isArray(runs)) {
        e.push("hydraulics.runs must be a list.");
      } else {
        runs.forEach((run, i) => {
          const path = `hydraulics.runs[${i}]`;
          if (!isRec(run)) {
            e.push(`${path} is not an object.`);
            return;
          }
          if (typeof run["id"] !== "string" || !run["id"])
            e.push(`${path}.id is missing.`);
          if (typeof run["label"] !== "string" || !run["label"])
            e.push(`${path}.label is missing.`);
          if (
            !isEnum(run["role"], [
              "suction-branch",
              "suction-trunk",
              "skimmer",
              "return-trunk",
              "return-branch",
              "spa-jet",
            ])
          ) {
            e.push(`${path}.role is invalid.`);
          }
          if (!isNum(run["lengthFt"]) || run["lengthFt"] < 0)
            e.push(`${path}.lengthFt must be a non-negative number.`);
          if (!Array.isArray(run["fittings"]))
            e.push(`${path}.fittings must be a list.`);
          else
            run["fittings"].forEach((fitting, index) => {
              const fittingPath = `${path}.fittings[${index}]`;
              if (!isRec(fitting)) {
                e.push(`${fittingPath} must be an object.`);
                return;
              }
              if (
                !isEnum(fitting["kind"], [
                  "90-ell",
                  "45-ell",
                  "tee-run",
                  "tee-branch",
                  "ball-valve",
                  "gate-valve",
                  "check-valve",
                  "sweep-90",
                ])
              ) {
                e.push(`${fittingPath}.kind is invalid.`);
              }
              if (!isNum(fitting["count"]) || fitting["count"] < 0)
                e.push(`${fittingPath}.count must be a non-negative number.`);
            });
          if (
            run["size"] !== undefined &&
            !isEnum(run["size"], ["1.5", "2", "2.5", "3"])
          ) {
            e.push(`${path}.size is invalid.`);
          }
          const basis = run["flowBasis"];
          if (
            basis !== "full-system" &&
            (!isRec(basis) ||
              !isNum(basis["dividedBy"]) ||
              basis["dividedBy"] <= 0)
          ) {
            e.push(
              `${path}.flowBasis must be full-system or carry a positive dividedBy value.`,
            );
          }
        });
      }
      if (
        !isNum(hyd["turnoverHours"]) ||
        (hyd["turnoverHours"] as number) <= 0
      ) {
        e.push("hydraulics.turnoverHours must be a positive number.");
      }
      if (!isNum(hyd["staticLiftFt"]) || hyd["staticLiftFt"] < 0)
        e.push("hydraulics.staticLiftFt must be a non-negative number.");
      if (
        !Number.isInteger(hyd["hydrostaticReliefValves"]) ||
        (hyd["hydrostaticReliefValves"] as number) < 0
      ) {
        e.push(
          "hydraulics.hydrostaticReliefValves must be a non-negative integer.",
        );
      }
      const losses = hyd["equipmentLosses"];
      if (!Array.isArray(losses))
        e.push("hydraulics.equipmentLosses must be a list.");
      else
        losses.forEach((loss, index) => {
          const path = `hydraulics.equipmentLosses[${index}]`;
          if (!isRec(loss)) {
            e.push(`${path} must be an object.`);
            return;
          }
          if (typeof loss["label"] !== "string" || !loss["label"])
            e.push(`${path}.label is missing.`);
          if (!isNum(loss["headFt"]) || loss["headFt"] < 0)
            e.push(`${path}.headFt must be a non-negative number.`);
          if (!isNum(loss["atGpm"]) || loss["atGpm"] <= 0)
            e.push(`${path}.atGpm must be a positive finite number.`);
          if (typeof loss["source"] !== "string" || !loss["source"])
            e.push(`${path}.source is missing.`);
        });
      const drains = hyd["mainDrains"];
      if (isRec(drains)) {
        if (
          !Number.isInteger(drains["count"]) ||
          (drains["count"] as number) < 2
        )
          e.push(
            "hydraulics.mainDrains.count must be an integer of at least 2.",
          );
        if (!isNum(drains["separationFt"]) || drains["separationFt"] < 0)
          e.push("hydraulics.mainDrains.separationFt must be non-negative.");
        if (typeof drains["onDifferentSurfaces"] !== "boolean")
          e.push(
            "hydraulics.mainDrains.onDifferentSurfaces must be true or false.",
          );
        if (
          drains["intendedCoverRatingGpm"] !== undefined &&
          (!isNum(drains["intendedCoverRatingGpm"]) ||
            drains["intendedCoverRatingGpm"] <= 0)
        ) {
          e.push(
            "hydraulics.mainDrains.intendedCoverRatingGpm must be a positive finite number.",
          );
        }
      }
      if (hyd["pumpCurve"] !== undefined)
        validateCurve(hyd["pumpCurve"], "hydraulics.pumpCurve", e);
      if (hyd["pumpModel"] !== undefined)
        validateCatalogPump(hyd["pumpModel"], "hydraulics.pumpModel", e);
    }
  }

  const finishes = job["finishes"];
  if (finishes !== undefined) {
    if (!isRec(finishes)) e.push("finishes must be an object when present.");
    else {
      for (const key of [
        "waterlineBandHeightIn",
        "copingUnitLengthIn",
        "copingWidthIn",
        "contrastStripeHeightIn",
      ]) {
        if (!isNum(finishes[key]) || finishes[key] <= 0)
          e.push(`finishes.${key} must be a positive number.`);
      }
      for (const key of ["tileWaste", "copingWaste", "plasterWaste"]) {
        if (!isNum(finishes[key]) || finishes[key] < 0)
          e.push(`finishes.${key} must be a non-negative number.`);
      }
    }
  }

  const cover = job["cover"];
  if (cover !== undefined) {
    if (!isRec(cover)) e.push("cover must be an object when present.");
    else {
      for (const key of [
        "manufacturer",
        "model",
        "specSource",
        "specRevisionDate",
      ]) {
        if (typeof cover[key] !== "string" || !cover[key])
          e.push(`cover.${key} is required.`);
      }
      for (const key of [
        "vaultLengthFt",
        "vaultWidthFt",
        "vaultDepthFt",
        "bondBeamDropIn",
        "trackLengthFt",
      ]) {
        if (!isNum(cover[key]) || cover[key] <= 0)
          e.push(`cover.${key} must be a positive number.`);
      }
      for (const key of ["astmF1346Listed", "servesAsBarrier"]) {
        if (typeof cover[key] !== "boolean")
          e.push(`cover.${key} must be true or false.`);
      }
      if (
        cover["distributorApproval"] !== undefined &&
        typeof cover["distributorApproval"] !== "boolean"
      ) {
        e.push("cover.distributorApproval must be true or false.");
      }
    }
  }

  const deck = job["deck"];
  if (deck !== undefined) {
    if (!isRec(deck)) e.push("deck must be an object when present.");
    else {
      const outline = deck["outline"];
      if (!isRec(outline)) e.push("deck.outline must be an object.");
      else
        for (const key of ["xFt", "yFt", "widthFt", "heightFt"]) {
          if (
            !isNum(outline[key]) ||
            (["widthFt", "heightFt"].includes(key) && outline[key] <= 0)
          ) {
            e.push(
              `deck.outline.${key} must be a finite${["widthFt", "heightFt"].includes(key) ? " positive" : ""} number.`,
            );
          }
        }
      for (const key of [
        "slopeInPerFt",
        "tableMinimumSlopeInPerFt",
        "deckDrainLengthFt",
      ]) {
        if (!isNum(deck[key]) || deck[key] < 0)
          e.push(`deck.${key} must be a non-negative number.`);
      }
      if (
        !Number.isInteger(deck["gradeTransitions"]) ||
        (deck["gradeTransitions"] as number) < 0
      )
        e.push("deck.gradeTransitions must be a non-negative integer.");
      if (typeof deck["deckMaterial"] !== "string" || !deck["deckMaterial"])
        e.push("deck.deckMaterial is required.");
      if (typeof deck["usesPerformancePath"] !== "boolean")
        e.push("deck.usesPerformancePath must be true or false.");
    }
  }

  const equipment = job["equipment"];
  if (equipment !== undefined) {
    if (!isRec(equipment)) {
      e.push("equipment must be an object when present.");
    } else {
      if (
        !isNum(equipment["distanceFromPoolFt"]) ||
        equipment["distanceFromPoolFt"] < 0
      )
        e.push("equipment.distanceFromPoolFt must be non-negative.");
      for (const key of ["actuatedValves", "manualValves"]) {
        if (!Number.isInteger(equipment[key]) || (equipment[key] as number) < 0)
          e.push(`equipment.${key} must be a non-negative integer.`);
      }
      const padItems = equipment["padItems"];
      if (!Array.isArray(padItems))
        e.push("equipment.padItems must be a list.");
      else
        padItems.forEach((item, index) => {
          const path = `equipment.padItems[${index}]`;
          if (!isRec(item)) {
            e.push(`${path} must be an object.`);
            return;
          }
          if (typeof item["label"] !== "string" || !item["label"])
            e.push(`${path}.label is required.`);
          for (const key of ["widthFt", "depthFt", "clearanceFt"]) {
            if (!isNum(item[key]) || item[key] < 0)
              e.push(`${path}.${key} must be non-negative.`);
          }
        });
      const gas = equipment["gas"];
      if (gas !== undefined) {
        if (!isRec(gas)) {
          e.push("equipment.gas must be an object when present.");
        } else {
          if (!isEnum(gas["fuel"], ["natural-gas", "propane"]))
            e.push("equipment.gas.fuel is invalid.");
          for (const key of [
            "heaterBtuPerHour",
            "runLengthFt",
            "fittingEquivalentLengthFt",
          ]) {
            if (!isNum(gas[key]) || gas[key] < 0)
              e.push(`equipment.gas.${key} must be a non-negative number.`);
          }
          if (
            gas["meterCapacityCfh"] !== undefined &&
            (!isNum(gas["meterCapacityCfh"]) || gas["meterCapacityCfh"] <= 0)
          ) {
            e.push(
              "equipment.gas.meterCapacityCfh must be a positive finite number when supplied.",
            );
          }
          if (typeof gas["pipeMaterial"] !== "string" || !gas["pipeMaterial"])
            e.push("equipment.gas.pipeMaterial is required.");
          if (typeof gas["tableBasis"] !== "string" || !gas["tableBasis"])
            e.push("equipment.gas.tableBasis is required.");
          if (
            gas["intendedSizeLabel"] !== undefined &&
            typeof gas["intendedSizeLabel"] !== "string"
          ) {
            e.push("equipment.gas.intendedSizeLabel must be a string.");
          }
          const loads = gas["connectedLoad"];
          if (!Array.isArray(loads)) {
            e.push("equipment.gas.connectedLoad must be a list.");
          } else {
            loads.forEach((load, i) => {
              const path = `equipment.gas.connectedLoad[${i}]`;
              if (!isRec(load)) {
                e.push(`${path} is not an object.`);
                return;
              }
              if (typeof load["label"] !== "string" || !load["label"])
                e.push(`${path}.label is missing.`);
              if (!isNum(load["btuPerHour"]) || load["btuPerHour"] < 0) {
                e.push(`${path}.btuPerHour must be a non-negative number.`);
              }
              if (
                load["placeholder"] !== undefined &&
                typeof load["placeholder"] !== "boolean"
              )
                e.push(
                  `${path}.placeholder must be true or false when present.`,
                );
              if (typeof load["isNew"] !== "boolean")
                e.push(`${path}.isNew must be true or false.`);
            });
          }
          if (!Array.isArray(gas["capacityTable"]))
            e.push("equipment.gas.capacityTable must be a list.");
          else
            gas["capacityTable"].forEach((row, index) => {
              const path = `equipment.gas.capacityTable[${index}]`;
              if (!isRec(row)) {
                e.push(`${path} must be an object.`);
                return;
              }
              if (typeof row["sizeLabel"] !== "string" || !row["sizeLabel"])
                e.push(`${path}.sizeLabel is required.`);
              if (!isNum(row["lengthFt"]) || row["lengthFt"] <= 0)
                e.push(`${path}.lengthFt must be positive.`);
              if (!isNum(row["capacityCfh"]) || row["capacityCfh"] < 0)
                e.push(`${path}.capacityCfh must be non-negative.`);
            });
        }
      }
      if (equipment["pumpCandidates"] !== undefined) {
        if (!Array.isArray(equipment["pumpCandidates"]))
          e.push("equipment.pumpCandidates must be a list.");
        else
          equipment["pumpCandidates"].forEach((pump, index) =>
            validateCatalogPump(pump, `equipment.pumpCandidates[${index}]`, e),
          );
      }
    }
  }

  // Names the engine uses as calculation symbols must be unique within a list,
  // or the takeoff throws a generic error instead of a clear input message.
  const duplicates = (
    list: unknown,
    key: string,
    path: string,
    what: string,
  ): void => {
    if (!Array.isArray(list)) return;
    const seen = new Set<string>();
    for (const item of list) {
      const name = isRec(item) ? item[key] : undefined;
      if (typeof name !== "string" || !name) continue;
      if (seen.has(name))
        e.push(
          `${path} has two entries with the ${what} "${name}"; each must be unique.`,
        );
      seen.add(name);
    }
  };
  const poolRec = isRec(job["pool"]) ? job["pool"] : undefined;
  duplicates(poolRec?.["steps"], "id", "pool.steps", "id");
  duplicates(poolRec?.["seats"], "id", "pool.seats", "id");
  const hydRec = isRec(job["hydraulics"]) ? job["hydraulics"] : undefined;
  duplicates(hydRec?.["runs"], "id", "hydraulics.runs", "id");
  duplicates(
    hydRec?.["equipmentLosses"],
    "label",
    "hydraulics.equipmentLosses",
    "label",
  );
  const eqRec = isRec(job["equipment"]) ? job["equipment"] : undefined;
  duplicates(eqRec?.["padItems"], "label", "equipment.padItems", "label");

  return e;
}

/** Filename that sorts sensibly and says what it is. */
export function jobFileName(job: Job): string {
  const slug = job.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${slug || "job"}.apex.json`;
}
