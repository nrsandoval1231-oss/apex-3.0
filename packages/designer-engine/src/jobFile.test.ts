/**
 * Job save / load.
 *
 * The file format is the one place a job can be corrupted between sessions, so
 * these tests are mostly about what survives a round trip and what is refused.
 */

import { describe, expect, it } from "vitest";
import {
  JOB_FILE_VERSION,
  jobFileName,
  parseJob,
  serializeJob,
  validateJob,
} from "./jobFile.ts";
import { runTakeoff } from "./index.ts";
import { exportDesignerQuantityPayload } from "./approvedTakeoff.ts";
import { EXAMPLE_CURVE } from "./pumpCatalog.ts";
import { sportsPoolProfile } from "./profile.ts";
import { STANDARD_MODEL } from "./standardModel.ts";
import { SCENARIOS } from "./jobs/scenarios.ts";
import type { Job } from "./types.ts";

// The test runtime provides structuredClone; this package's lib set does not declare it.
declare function structuredClone<T>(value: T): T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- these tests mutate arbitrary parsed JSON on purpose
type Loose = any;

const roundTrip = (job: Job): Job => {
  const r = parseJob(serializeJob(job));
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.job;
};

describe("round trip", () => {
  const back = roundTrip(STANDARD_MODEL);

  it("preserves the geometry", () => {
    expect(back.pool.lengthFt).toBe(30);
    expect(back.pool.widthFt).toBe(15);
    expect(back.pool.profile).toEqual(STANDARD_MODEL.pool.profile);
  });

  it("preserves steps and seats, including the leading-edge lengths", () => {
    expect(back.pool.steps).toEqual(STANDARD_MODEL.pool.steps);
    expect(back.pool.seats).toEqual(STANDARD_MODEL.pool.seats);
  });

  it("keeps Infinity on the bottom soil layer, which JSON would turn into null", () => {
    const bottom =
      back.excavation.soilLayers[back.excavation.soilLayers.length - 1]!;
    expect(bottom.thicknessFt).toBe(Infinity);
    // And the naive round trip really would have broken it.
    expect(JSON.parse(JSON.stringify({ t: Infinity })).t).toBeNull();
  });

  it("re-resolves the pump from the catalogue instead of embedding its curves", () => {
    expect(back.hydraulics?.pumpModel?.id).toBe("SP32900VSPX1");
    expect(back.hydraulics?.pumpModel?.curves?.length).toBe(5);
    // The file carries an id, not the curves. (headFt does appear in the file,
    // but as the filter/heater equipment losses, which are job inputs.)
    const text = serializeJob(STANDARD_MODEL);
    expect(text).toContain('"pumpModelId": "SP32900VSPX1"');
    expect(text).not.toContain('"curves"');
    expect(text).not.toContain("LITTS90095026");
    expect(text).toContain('"equipmentLosses"');
  });

  it("produces the same takeoff after a round trip", () => {
    const before = runTakeoff(STANDARD_MODEL);
    const after = runTakeoff(back);
    expect(after.geometry.totalVolumeGal.value).toBeCloseTo(
      before.geometry.totalVolumeGal.value,
      6,
    );
    expect(after.excavation.truckCount.value).toBe(
      before.excavation.truckCount.value,
    );
    expect(after.hydraulics!.systemFlowGpm).toBeCloseTo(
      before.hydraulics!.systemFlowGpm,
      6,
    );
    expect(after.finishes!.copingPieces.value).toBe(
      before.finishes!.copingPieces.value,
    );
  });

  it("preserves numerical takeoff parity for every source scenario", () => {
    for (const scenario of SCENARIOS) {
      const parsed = parseJob(serializeJob(scenario.job));
      expect(parsed.ok, scenario.tab).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.warnings, scenario.tab).toEqual([]);
      expect(runTakeoff(parsed.job), scenario.tab).toEqual(
        runTakeoff(scenario.job),
      );
    }
  });

  it("preserves a selected pump candidate subset by catalog identity", () => {
    const restricted: Job = {
      ...STANDARD_MODEL,
      equipment: {
        ...STANDARD_MODEL.equipment!,
        pumpCandidates: [
          STANDARD_MODEL.equipment!.pumpCandidates?.[1] ??
            STANDARD_MODEL.hydraulics!.pumpModel!,
        ],
      },
    };
    const text = serializeJob(restricted);
    expect(text).toContain('"pumpCandidateIds"');
    expect(text).not.toContain('"pumpCandidates"');
    const parsed = parseJob(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok)
      expect(
        parsed.job.equipment?.pumpCandidates?.map((pump) => pump.id),
      ).toEqual(restricted.equipment?.pumpCandidates?.map((pump) => pump.id));
  });

  it("refuses to encode a pump model that is not the selected catalog record", () => {
    const forged = {
      ...STANDARD_MODEL,
      hydraulics: {
        ...STANDARD_MODEL.hydraulics!,
        pumpModel: {
          ...STANDARD_MODEL.hydraulics!.pumpModel!,
          id: "FORGED999",
          totalHp: 999,
        },
      },
    } as unknown as Job;
    expect(() => serializeJob(forged)).toThrow(/catalogue/i);
  });

  it("writes a version so a future format change can be detected", () => {
    expect(JSON.parse(serializeJob(STANDARD_MODEL)).apexDesignerJob).toBe(
      JOB_FILE_VERSION,
    );
  });

  it("migrates version 1 global overdig files to the confirmed two-region field rule", () => {
    const legacy = JSON.parse(serializeJob(STANDARD_MODEL));
    legacy.apexDesignerJob = 1;
    delete legacy.job.excavation.bondBeamFormOffsetFt;
    delete legacy.job.excavation.bondBeamDepthFt;
    legacy.job.excavation.overDigHorizontalFt = 1;
    legacy.job.excavation.overDigFloorFt = 0.5;

    const result = parseJob(JSON.stringify(legacy));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.job.excavation).toMatchObject({
      shellThicknessFt: 0.5,
      bondBeamFormOffsetFt: 1,
      bondBeamDepthFt: 1,
    });
    expect(
      result.warnings.some((warning) => /two-region.*overdig/i.test(warning)),
    ).toBe(true);
  });

  it("names the file after the job", () => {
    expect(jobFileName(STANDARD_MODEL)).toMatch(/\.apex\.json$/);
    expect(
      jobFileName({ ...STANDARD_MODEL, name: "Smith / 15x30 — deep" }),
    ).toBe("smith-15x30-deep.apex.json");
  });
});

describe("what it refuses to load", () => {
  it("refuses text that is not JSON", () => {
    const r = parseJob("not json at all");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/not valid json/i);
  });

  it("refuses a JSON file that is not one of ours", () => {
    const r = parseJob(JSON.stringify({ some: "other file" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/refusing to guess/i);
  });

  it("refuses a file from a newer format rather than dropping fields", () => {
    const r = parseJob(
      JSON.stringify({ apexDesignerJob: JOB_FILE_VERSION + 5, job: {} }),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/newer version/i);
  });

  it("refuses invalid file versions instead of accepting negative or fractional formats", () => {
    for (const version of [-1, 0, 1.5]) {
      const result = parseJob(
        JSON.stringify({ apexDesignerJob: version, job: STANDARD_MODEL }),
      );
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.errors.join(" ")).toMatch(/invalid.*version/i);
    }
  });

  it("supports historical v1-v3 files with an explicit candidate-subset warning", () => {
    for (const version of [1, 2, 3]) {
      const file = JSON.parse(serializeJob(STANDARD_MODEL));
      file.apexDesignerJob = version;
      const result = parseJob(JSON.stringify(file));
      expect(result.ok, `v${version}`).toBe(true);
      if (result.ok)
        expect(result.warnings.join(" ")).toMatch(
          /did not preserve a pump candidate subset/i,
        );
    }
  });

  it("returns validation errors for malformed nested and optional module data without throwing", () => {
    const base = JSON.parse(serializeJob(STANDARD_MODEL));
    const malformed: Array<{
      name: string;
      mutate: (file: Loose) => void;
      expectedPath: string;
    }> = [
      {
        name: "null depth stations",
        mutate: (file) => {
          file.job.pool.profile.kind = "linear-stations";
          file.job.pool.profile.stations = [null, null];
        },
        expectedPath: "pool.profile.stations[0]",
      },
      {
        name: "empty finishes",
        mutate: (file) => {
          file.job.finishes = {};
        },
        expectedPath: "finishes.waterlineBandHeightIn",
      },
      {
        name: "empty cover",
        mutate: (file) => {
          file.job.cover = {};
        },
        expectedPath: "cover.manufacturer",
      },
      {
        name: "null fitting",
        mutate: (file) => {
          file.job.hydraulics.runs[0].fittings = [null];
        },
        expectedPath: "hydraulics.runs[0].fittings[0]",
      },
      {
        name: "empty deck",
        mutate: (file) => {
          file.job.deck = {};
        },
        expectedPath: "deck.outline",
      },
      {
        name: "empty equipment",
        mutate: (file) => {
          file.job.equipment = {};
        },
        expectedPath: "equipment.distanceFromPoolFt",
      },
      {
        name: "zero reference flow",
        mutate: (file) => {
          file.job.hydraulics.equipmentLosses[0].atGpm = 0;
        },
        expectedPath: "hydraulics.equipmentLosses[0].atGpm",
      },
      {
        name: "infinite cover rating",
        mutate: (file) => {
          file.job.hydraulics.mainDrains.intendedCoverRatingGpm =
            "__Infinity__";
        },
        expectedPath: "Infinity sentinel",
      },
      {
        name: "infinite gas meter",
        mutate: (file) => {
          file.job.equipment.gas.meterCapacityCfh = "__Infinity__";
        },
        expectedPath: "Infinity sentinel",
      },
      {
        name: "forged embedded pump",
        mutate: (file) => {
          delete file.job.hydraulics.pumpModelId;
          file.job.hydraulics.pumpModel = { id: "FORGED999", totalHp: 999 };
        },
        expectedPath: "hydraulics.pumpModel",
      },
      {
        name: "null-prototype key",
        mutate: (file) => {
          Object.defineProperty(file.job, "__proto__", {
            value: { name: "inherited" },
            enumerable: true,
          });
        },
        expectedPath: "reserved object keys",
      },
    ];

    for (const sample of malformed) {
      const file = structuredClone(base);
      sample.mutate(file);
      let parsed;
      expect(() => {
        parsed = parseJob(JSON.stringify(file));
      }, sample.name).not.toThrow();
      expect(parsed!.ok, sample.name).toBe(false);
      if (!parsed!.ok)
        expect(parsed!.errors.join(" ").toLowerCase(), sample.name).toContain(
          sample.expectedPath.toLowerCase(),
        );
    }
  });

  it("rejects corrupt encoder inputs instead of emitting lossy JSON", () => {
    const invalid: Job[] = [
      {
        ...STANDARD_MODEL,
        site: { ...STANDARD_MODEL.site, distanceToFoundationFt: Number.NaN },
      },
      {
        ...STANDARD_MODEL,
        site: {
          ...STANDARD_MODEL.site,
          distanceToFoundationFt: Number.NEGATIVE_INFINITY,
        },
      },
      {
        ...STANDARD_MODEL,
        site: {
          ...STANDARD_MODEL.site,
          distanceToFoundationFt: Number.POSITIVE_INFINITY,
        },
      },
    ];
    for (const job of invalid)
      expect(() => serializeJob(job)).toThrow(/invalid job/i);
    expect(() => serializeJob(Object.create(STANDARD_MODEL) as Job)).toThrow(
      /non-plain|invalid job/i,
    );
    const reserved = structuredClone(STANDARD_MODEL) as Job &
      Record<string, unknown>;
    Object.defineProperty(reserved, "constructor", {
      value: { name: "spoofed" },
      enumerable: true,
    });
    expect(() => serializeJob(reserved)).toThrow(/reserved object keys/i);
    const circular = structuredClone(STANDARD_MODEL) as Job &
      Record<string, unknown>;
    circular["extra"] = circular;
    expect(() => serializeJob(circular)).toThrow(/circular job data/i);
  });

  it("refuses a job for another jurisdiction", () => {
    const errs = validateJob({ ...STANDARD_MODEL, jurisdiction: "Dallas, TX" });
    expect(errs.join(" ")).toMatch(/scoped to Lubbock/i);
  });

  it("refuses a single-suction-outlet job at the door", () => {
    const bad: unknown = {
      ...STANDARD_MODEL,
      hydraulics: {
        ...STANDARD_MODEL.hydraulics!,
        mainDrains: { count: 1, separationFt: 0, onDifferentSurfaces: false },
      },
    };
    expect(validateJob(bad).join(" ")).toMatch(
      /dual suction outlets are mandatory/i,
    );
  });

  it("refuses a soil layer with no swell factor, and says why there is no default", () => {
    const bad: unknown = {
      ...STANDARD_MODEL,
      excavation: {
        ...STANDARD_MODEL.excavation,
        soilLayers: [
          {
            name: "Caliche",
            topDepthFt: 0,
            thicknessFt: 10,
            compactionYield: 0.85,
          },
        ],
      },
    };
    expect(validateJob(bad).join(" ")).toMatch(/swell has no default/i);
  });

  it("requires the foundation setback, since 307.2.2.2 needs it on every job", () => {
    const bad: unknown = {
      ...STANDARD_MODEL,
      site: { foundationDescription: "house" },
    };
    expect(validateJob(bad).join(" ")).toMatch(/307\.2\.2\.2/);
  });

  it("refuses malformed nested records before any calculation can read them", () => {
    const malformed = [
      {
        path: "pool.steps[0].id",
        job: {
          ...STANDARD_MODEL,
          pool: { ...STANDARD_MODEL.pool, steps: [{}] },
        },
      },
      {
        path: "pool.seats[0].kind",
        job: {
          ...STANDARD_MODEL,
          pool: { ...STANDARD_MODEL.pool, seats: [{}] },
        },
      },
      {
        path: "spa.lengthFt",
        job: { ...STANDARD_MODEL, spa: {} },
      },
      {
        path: "hydraulics.runs[0].lengthFt",
        job: {
          ...STANDARD_MODEL,
          hydraulics: { ...STANDARD_MODEL.hydraulics!, runs: [{}] },
        },
      },
      {
        path: "equipment.gas.connectedLoad[0].btuPerHour",
        job: {
          ...STANDARD_MODEL,
          equipment: {
            ...STANDARD_MODEL.equipment!,
            gas: { ...STANDARD_MODEL.equipment!.gas!, connectedLoad: [{}] },
          },
        },
      },
    ];

    for (const sample of malformed) {
      const errors = validateJob(sample.job);
      expect(errors.join(" "), sample.path).toContain(sample.path);
      const parsed = parseJob(
        JSON.stringify({
          apexDesignerJob: JOB_FILE_VERSION,
          savedFrom: "test",
          job: sample.job,
        }),
      );
      expect(parsed.ok, sample.path).toBe(false);
    }
  });

  it("collects every problem rather than stopping at the first", () => {
    const errs = validateJob({ jurisdiction: "Lubbock, TX" });
    expect(errs.length).toBeGreaterThan(2);
  });

  it("accepts the standard model as valid", () => {
    expect(validateJob(STANDARD_MODEL)).toEqual([]);
  });
});

describe("loading a job whose pump this build does not know", () => {
  it("loads the job and warns, instead of failing or inventing a pump", () => {
    const text = serializeJob(STANDARD_MODEL).replace(
      '"SP32900VSPX1"',
      '"SOME-OLD-MODEL"',
    );
    const r = parseJob(text);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.job.hydraulics?.pumpModel).toBeUndefined();
      expect(r.warnings.join(" ")).toMatch(/not in this build's catalogue/i);
      // The rest of hydraulics still computes.
      const takeoff = runTakeoff(r.job);
      expect(takeoff.hydraulics!.flow.designFlow.value).toBeGreaterThan(0);
      expect(takeoff.hydraulics!.operatingPoint).toBeNull();
    }
  });
});

describe("strict imported values at the safety boundary", () => {
  // Exercise optional fields as well as the complete standard fixture. This is
  // deliberately synthetic input, not another product or engineering fixture.
  const completeWireJob = () => {
    const file = JSON.parse(serializeJob(STANDARD_MODEL));
    const job = file.job;
    job.pool.profile = sportsPoolProfile(job.pool.lengthFt);
    for (const placed of [job.pool.steps[0], job.pool.seats[0], job.spa]) {
      placed.position = { xFt: 0, yFt: 0 };
      placed.placement = { wall: "shallow", alongFt: 0 };
    }
    job.pool.accessories = [
      {
        id: "test-feature",
        kind: "bubbler",
        position: { xFt: 0, yFt: 0 },
        placement: { wall: "top", alongFt: 0 },
      },
    ];
    job.spa.insetIntoPool = false;
    job.spa.jetCount = 6;
    job.hydraulics.runs[0].size = "2";
    job.hydraulics.pumpCurve = EXAMPLE_CURVE;
    job.hydraulics.mainDrains.intendedCoverRatingGpm = 100;
    job.equipment.pumpCandidateIds = ["SP32900VSPX1"];
    job.equipment.gas.intendedSizeLabel = "1 1/4 in";
    job.cover = {
      manufacturer: "TEST",
      model: "synthetic cover",
      specSource: "test input",
      specRevisionDate: "test",
      vaultLengthFt: 17,
      vaultWidthFt: 2,
      vaultDepthFt: 2,
      bondBeamDropIn: 2,
      trackLengthFt: 30,
      astmF1346Listed: false,
      servesAsBarrier: false,
      distributorApproval: false,
    };
    return file;
  };

  const setPath = (
    target: Loose,
    path: readonly (string | number)[],
    value: unknown,
  ) => {
    const parent = path
      .slice(0, -1)
      .reduce((record, key) => record[key], target);
    parent[path.at(-1)!] = value;
  };

  const enumCases: Array<{ path: (string | number)[]; valid: string }> = [
    { path: ["jurisdiction"], valid: "Lubbock, TX" },
    { path: ["pool", "profile", "kind"], valid: "linear-stations" },
    { path: ["pool", "profile", "preset"], valid: "sports-3-5-3" },
    { path: ["pool", "steps", 0, "placement", "wall"], valid: "shallow" },
    { path: ["pool", "seats", 0, "placement", "wall"], valid: "top" },
    { path: ["pool", "accessories", 0, "placement", "wall"], valid: "bottom" },
    { path: ["spa", "placement", "wall"], valid: "deep" },
    { path: ["pool", "seats", 0, "kind"], valid: "bench" },
    { path: ["pool", "accessories", 0, "kind"], valid: "bubbler" },
    { path: ["site", "propertyLines", 0, "side"], valid: "left" },
    { path: ["hydraulics", "runs", 0, "role"], valid: "suction-branch" },
    { path: ["hydraulics", "runs", 0, "size"], valid: "2" },
    { path: ["hydraulics", "runs", 0, "fittings", 0, "kind"], valid: "90-ell" },
    { path: ["hydraulics", "runs", 0, "flowBasis"], valid: "full-system" },
    { path: ["equipment", "gas", "fuel"], valid: "propane" },
  ];

  it.each(enumCases)(
    "rejects coerced or unknown enum at $path in every supported format",
    ({ path, valid }) => {
      for (const version of [1, 2, 3, 4]) {
        for (const invalid of [
          [valid],
          [[valid]],
          {},
          true,
          2,
          null,
          "unknown-value",
        ]) {
          const file = completeWireJob();
          file.apexDesignerJob = version;
          if (version < 4) delete file.job.equipment.pumpCandidateIds;
          setPath(file.job, path, valid);
          expect(
            parseJob(JSON.stringify(file)).ok,
            `valid ${path.join(".")} v${version}`,
          ).toBe(true);
          setPath(file.job, path, invalid);
          expect(
            parseJob(JSON.stringify(file)).ok,
            `${path.join(".")} v${version}: ${JSON.stringify(invalid)}`,
          ).toBe(false);
        }
      }
    },
  );

  it("rejects type substitution for every supplied primitive field, including optional flags and provenance", () => {
    const base = completeWireJob();
    expect(parseJob(JSON.stringify(base)).ok).toBe(true);
    const leaves: Array<{
      path: (string | number)[];
      value: string | number | boolean;
    }> = [];
    const collect = (value: Loose, path: (string | number)[]) => {
      if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value))
          collect(child, [...path, Array.isArray(value) ? Number(key) : key]);
      } else if (["string", "number", "boolean"].includes(typeof value))
        leaves.push({ path, value });
    };
    collect(base.job, []);
    for (const { path, value } of leaves) {
      const invalidValues =
        value === "__Infinity__"
          ? ["1", [value], true]
          : typeof value === "number"
            ? [String(value), [value], true]
            : typeof value === "boolean"
              ? [String(value), [value], Number(value)]
              : [[value], {}, 1];
      for (const invalid of invalidValues) {
        const file = structuredClone(base);
        setPath(file.job, path, invalid);
        expect(
          parseJob(JSON.stringify(file)).ok,
          `${path.join(".")}: ${JSON.stringify(invalid)}`,
        ).toBe(false);
      }
    }
  });

  it("also refuses malformed discriminator and optional fields when serializing", () => {
    const parsed = parseJob(JSON.stringify(completeWireJob()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    for (const { path, valid } of enumCases) {
      const job = structuredClone(parsed.job);
      setPath(job, path, [valid]);
      expect(() => serializeJob(job), path.join(".")).toThrow(/invalid job/);
    }
    for (const path of [
      ["spa", "insetIntoPool"],
      ["cover", "distributorApproval"],
      ["equipment", "gas", "connectedLoad", 1, "placeholder"],
      ["excavation", "soilLayers", 0, "source"],
    ]) {
      const job = structuredClone(parsed.job);
      setPath(job, path, ["true"]);
      expect(() => serializeJob(job), path.join(".")).toThrow(/invalid job/);
    }
  });

  it("does not let legacy migration hide malformed profile or excavation values", () => {
    for (const version of [1, 2]) {
      for (const key of ["kind", "preset", "stations", "shallowRun"]) {
        const file = JSON.parse(serializeJob(STANDARD_MODEL));
        file.apexDesignerJob = version;
        file.job.pool.profile[key] = ["malformed"];
        expect(parseJob(JSON.stringify(file)).ok, `v${version} ${key}`).toBe(
          false,
        );
      }
    }
    for (const key of [
      "shellThicknessFt",
      "bondBeamFormOffsetFt",
      "bondBeamDepthFt",
      "overDigHorizontalFt",
      "overDigFloorFt",
    ]) {
      const file = JSON.parse(serializeJob(STANDARD_MODEL));
      file.apexDesignerJob = 1;
      file.job.excavation[key] = "0.5";
      expect(parseJob(JSON.stringify(file)).ok, key).toBe(false);
    }
  });

  it("cannot bypass a bench code failure and reach approved quantity export via an array kind", () => {
    const file = JSON.parse(serializeJob(STANDARD_MODEL));
    delete file.job.hydraulics;
    delete file.job.equipment;
    const healthy = parseJob(JSON.stringify(file));
    expect(healthy.ok).toBe(true);
    if (!healthy.ok) return;
    expect(
      exportDesignerQuantityPayload(runTakeoff(healthy.job)).quantities.length,
    ).toBeGreaterThan(0);
    file.job.pool.seats[0].surfaceDepthIn = 5;
    const unsafe = parseJob(JSON.stringify(file));
    expect(unsafe.ok).toBe(true);
    if (!unsafe.ok) return;
    const takeoff = runTakeoff(unsafe.job);
    expect(takeoff.hasCodeFailure).toBe(true);
    expect(() => exportDesignerQuantityPayload(takeoff)).toThrow(
      /safety failures/,
    );
    file.job.pool.seats[0].kind = ["bench"];
    expect(parseJob(JSON.stringify(file)).ok).toBe(false);
  });

  it("preserves propane arithmetic and labeling, rejecting a value that would disagree between them", () => {
    const file = JSON.parse(serializeJob(STANDARD_MODEL));
    file.job.equipment.gas.fuel = "propane";
    const parsed = parseJob(JSON.stringify(file));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const gas = runTakeoff(parsed.job).equipment!.gas!;
    expect(gas.heaterCfh.value).toBe(100);
    expect(gas.heaterCfh.label).toMatch(/propane/i);
    expect(gas.heaterCfh.source).toBe("NFPA 58");
    file.job.equipment.gas.fuel = ["propane"];
    expect(parseJob(JSON.stringify(file)).ok).toBe(false);
  });

  it("keeps the placeholder caveat and blocks export for the valid flag, refusing string flags", () => {
    const file = JSON.parse(serializeJob(STANDARD_MODEL));
    const parsed = parseJob(JSON.stringify(file));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const takeoff = runTakeoff(parsed.job);
    expect(takeoff.equipment!.gas!.meterCheck.status).toBe("fail");
    expect(takeoff.equipment!.gas!.meterCheck.message).toMatch(
      /not yet a finding about the real house/,
    );
    expect(() => exportDesignerQuantityPayload(takeoff)).toThrow(
      /safety failures/,
    );
    for (const load of file.job.equipment.gas.connectedLoad) {
      if (load.placeholder === true) load.placeholder = "true";
    }
    expect(parseJob(JSON.stringify(file)).ok).toBe(false);
  });
});

describe("unambiguous station profile compatibility", () => {
  it("refuses stale first/max depths, orphan stations, and incompatible runs in every supported version", () => {
    const mutations: Array<(profile: Loose) => void> = [
      (profile) => {
        profile.shallowDepth = 4;
      },
      (profile) => {
        profile.deepDepth = 3;
      },
      (profile) => {
        profile.stations[2].depthFt = 8;
      },
      (profile) => {
        profile.shallowRun += 1;
      },
      (profile) => {
        delete profile.kind;
      },
    ];
    for (const mutate of mutations) {
      for (const version of [1, 2, 3, 4]) {
        const file = JSON.parse(serializeJob(STANDARD_MODEL));
        file.apexDesignerJob = version;
        file.job.pool.profile = sportsPoolProfile(file.job.pool.lengthFt);
        expect(parseJob(JSON.stringify(file)).ok).toBe(true);
        mutate(file.job.pool.profile);
        const result = parseJob(JSON.stringify(file));
        expect(
          result.ok,
          `v${version} ${JSON.stringify(file.job.pool.profile)}`,
        ).toBe(false);
        if (!result.ok)
          expect(result.errors.join(" ")).toContain("pool.profile");
      }
    }
  });

  it("refuses to encode conflicting compatibility depths rather than changing the job", () => {
    const original = sportsPoolProfile(STANDARD_MODEL.pool.lengthFt);
    const job: Job = {
      ...STANDARD_MODEL,
      pool: { ...STANDARD_MODEL.pool, profile: { ...original, deepDepth: 3 } },
    };
    expect(() => serializeJob(job)).toThrow(/maximum station depth/);
    expect(job.pool.profile.deepDepth).toBe(3);
  });

  it("refuses legacy runs that do not reach the pool end before migrating", () => {
    for (const version of [1, 2, 3, 4]) {
      const file = JSON.parse(serializeJob(STANDARD_MODEL));
      file.apexDesignerJob = version;
      file.job.pool.profile.deepRun += 0.5;
      expect(parseJob(JSON.stringify(file)).ok).toBe(false);
    }
  });
});

describe("inputs that used to crash or produce nonsense are refused with a message", () => {
  const withMutation = (mutate: (job: Loose) => void) => {
    const file = JSON.parse(serializeJob(STANDARD_MODEL));
    mutate(file.job);
    return parseJob(JSON.stringify(file));
  };
  const errorsOf = (result: ReturnType<typeof parseJob>) =>
    result.ok ? [] : result.errors;

  it("two seats with the same id", () => {
    const r = withMutation((j) => j.pool.seats.push({ ...j.pool.seats[0] }));
    expect(errorsOf(r).join(" ")).toMatch(
      /pool\.seats has two entries with the id "B1"/,
    );
  });

  it("two pad items with the same label", () => {
    const r = withMutation((j) =>
      j.equipment.padItems.push({ ...j.equipment.padItems[0] }),
    );
    expect(errorsOf(r).join(" ")).toMatch(
      /equipment\.padItems has two entries with the label/,
    );
  });

  it("two equipment losses with the same label", () => {
    const r = withMutation((j) =>
      j.hydraulics.equipmentLosses.push({ ...j.hydraulics.equipmentLosses[0] }),
    );
    expect(errorsOf(r).join(" ")).toMatch(
      /hydraulics\.equipmentLosses has two entries/,
    );
  });

  it("truck capacity zero or negative, and negative freeboard", () => {
    expect(
      errorsOf(withMutation((j) => (j.excavation.truckCapacityLcy = 0))).join(
        " ",
      ),
    ).toMatch(/truckCapacityLcy must be greater than zero/);
    expect(
      errorsOf(withMutation((j) => (j.excavation.truckCapacityLcy = -12))).join(
        " ",
      ),
    ).toMatch(/truckCapacityLcy must be greater than zero/);
    expect(
      errorsOf(withMutation((j) => (j.excavation.freeboardFt = -2))).join(" "),
    ).toMatch(/freeboardFt cannot be negative/);
  });

  it("a negative swell factor", () => {
    expect(
      errorsOf(
        withMutation((j) => (j.excavation.soilLayers[0].swellFactor = -0.5)),
      ).join(" "),
    ).toMatch(/swellFactor cannot be negative/);
  });

  it("a negative over-excavation allowance", () => {
    expect(
      errorsOf(
        withMutation((j) => (j.excavation.overExcavationAllowanceCf = -1)),
      ).join(" "),
    ).toMatch(/overExcavationAllowanceCf/);
  });

  it("the standard model itself still loads cleanly", () => {
    const r = parseJob(serializeJob(STANDARD_MODEL));
    expect(r.ok && r.warnings.length === 0).toBe(true);
  });
});

describe("labels that used to collide with calculation symbols no longer crash the takeoff", () => {
  const withMutation = (mutate: (job: Loose) => void) => {
    const job = structuredClone(STANDARD_MODEL) as Loose;
    mutate(job);
    return job as typeof STANDARD_MODEL;
  };

  it("two gas appliances with the same label", () => {
    const job = withMutation((j) =>
      j.equipment.gas.connectedLoad.push({
        ...j.equipment.gas.connectedLoad[0],
      }),
    );
    expect(() => runTakeoff(job)).not.toThrow();
  });

  it("pad labels that differ only by whitespace", () => {
    const job = withMutation((j) => {
      j.equipment.padItems[0].label = "Filter  tank";
      j.equipment.padItems.push({
        ...j.equipment.padItems[0],
        label: "Filter tank",
      });
    });
    expect(() => runTakeoff(job)).not.toThrow();
  });

  it("an equipment loss labelled Q, the symbol for system flow", () => {
    const job = withMutation((j) => {
      j.hydraulics.equipmentLosses[0].label = "Q";
    });
    expect(() => runTakeoff(job)).not.toThrow();
  });
});
