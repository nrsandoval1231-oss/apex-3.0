import { describe, expect, it } from "vitest";
import {
  canonicalSha256,
  deriveDesignerEstimateDraft,
  DesignerEstimateError,
  isDeliberateDesignerError,
  proposalGeometryFromJobFile,
} from "./designer-estimate";
import { DESIGNER_ENGINE_VERSION } from "../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../packages/designer-engine/src/approvedTakeoff";
import { STANDARD_MODEL } from "../../../packages/designer-engine/src/standardModel";
import { serializeJob } from "../../../packages/designer-engine/src/jobFile";
import {
  sportsPoolProfile,
  segmentsFromProfile,
} from "../../../packages/designer-engine/src/profile";
import { resizePool } from "../../../packages/designer-engine/src/poolResize";
import { deckOutlineFromBorder } from "../../../packages/designer-engine/src/deck";
import type { Job } from "../../../packages/designer-engine/src/types";
import { GeometryInputError } from "../../../packages/designer-engine/src/geometry";
import { ExcavationInputError } from "../../../packages/designer-engine/src/excavation";

const envelope = (model: Job = { ...STANDARD_MODEL, equipment: undefined }) =>
  ({
    schemaVersion: 1 as const,
    engineVersion: DESIGNER_ENGINE_VERSION,
    quantityModelVersion: QUANTITY_MODEL_VERSION,
    jobFile: serializeJob(model),
  }) as const;

describe("Designer estimate adapter", () => {
  it("derives versioned measured quantities tied to the exact saved revision without asserting approval or price", () => {
    const draft = deriveDesignerEstimateDraft(envelope(), {
      id: "rev-1",
      revision: 4,
    });
    expect(draft).toMatchObject({
      status: "unapproved",
      designRevision: { id: "rev-1", revision: "4" },
      engineVersion: DESIGNER_ENGINE_VERSION,
      quantityModelVersion: QUANTITY_MODEL_VERSION,
    });
    expect(draft.quantities.length).toBeGreaterThan(0);
    expect(draft.quantities.every((q) => q.code && q.unit && q.calcId)).toBe(
      true,
    );
    expect(
      draft.quantities.find((q) => q.code === "pool.water-volume")?.basis,
    ).toBe("geometry-derived");
    expect(
      draft.quantities.find(
        (q) => q.code === "utilities.bonding-conductor-length",
      )?.basis,
    ).toBe("construction-assumption");
    expect(
      draft.assumptions.some(
        (item) =>
          item.code === "utilities.bonding-conductor-length" &&
          item.description.includes("24 lf") &&
          item.description.includes("100 lf"),
      ),
    ).toBe(true);
    expect(
      draft.calcLedger.some((calc) =>
        draft.quantities.some((q) => q.calcId === calc.id),
      ),
    ).toBe(true);
    expect(draft.quantityPayloadSha256).toMatch(/^[a-f0-9]{64}$/);
    expect("price" in draft).toBe(false);
    expect("approvedBy" in draft).toBe(false);
  });

  it("changes the derived evidence when a saved revision has edited geometry", () => {
    const first = deriveDesignerEstimateDraft(envelope(), {
      id: "rev-1",
      revision: 1,
    });
    const changed = deriveDesignerEstimateDraft(
      envelope({
        ...STANDARD_MODEL,
        pool: {
          ...STANDARD_MODEL.pool,
          lengthFt: STANDARD_MODEL.pool.lengthFt + 1,
          profile: {
            ...STANDARD_MODEL.pool.profile,
            deepRun: STANDARD_MODEL.pool.profile.deepRun + 1,
          },
        },
        equipment: undefined,
      }),
      { id: "rev-2", revision: 2 },
    );
    expect(first.designRevision).toEqual({ id: "rev-1", revision: "1" });
    expect(changed.designRevision).toEqual({ id: "rev-2", revision: "2" });
    expect(changed.jobInputSha256).not.toBe(first.jobInputSha256);
    expect(changed.quantityPayloadSha256).not.toBe(first.quantityPayloadSha256);
    expect(first.status).toBe("unapproved");
  });

  it("refuses unsupported or warning-bearing saved job files instead of guessing", () => {
    expect(() =>
      deriveDesignerEstimateDraft(
        { ...envelope(), jobFile: "{}" },
        { id: "rev-bad", revision: 1 },
      ),
    ).toThrow(/cannot be safely recomputed/);
  });

  it("refuses structural details outside the engine envelope instead of exporting quantities", () => {
    // No plumbing: this test is about the structural envelope, and the catalogue
    // pump cannot deliver the design flow of an 80 ft pool.
    const resized = resizePool(
      { ...STANDARD_MODEL, equipment: undefined, hydraulics: undefined },
      "deep",
      80,
    );
    const outOfEnvelope = {
      ...resized,
      deck: {
        ...resized.deck!,
        outline: deckOutlineFromBorder(
          resized.pool.lengthFt,
          resized.pool.widthFt,
          4,
        ),
      },
    };
    expect(() =>
      deriveDesignerEstimateDraft(envelope(outOfEnvelope), {
        id: "rev-outside",
        revision: 1,
      }),
    ).toThrow(/in-envelope stored structural detail/);
  });

  it("surfaces named semantic geometry and excavation input errors unchanged", () => {
    const badProfile = {
      ...STANDARD_MODEL,
      pool: {
        ...STANDARD_MODEL.pool,
        profile: {
          ...STANDARD_MODEL.pool.profile,
          shallowDepth: 5,
          deepDepth: 3,
        },
      },
      equipment: undefined,
    };
    const badExcavation = {
      ...STANDARD_MODEL,
      excavation: { ...STANDARD_MODEL.excavation, shellThicknessFt: 0 },
      equipment: undefined,
    };
    expect(() =>
      deriveDesignerEstimateDraft(envelope(badProfile), {
        id: "rev-profile",
        revision: 1,
      }),
    ).toThrow(GeometryInputError);
    expect(() =>
      deriveDesignerEstimateDraft(envelope(badExcavation), {
        id: "rev-shell",
        revision: 1,
      }),
    ).toThrow(ExcavationInputError);
  });

  it("maps ordinary and sports profiles using the engine's authoritative profile segments", () => {
    for (const model of [
      { ...STANDARD_MODEL, equipment: undefined },
      {
        ...STANDARD_MODEL,
        pool: {
          ...STANDARD_MODEL.pool,
          profile: sportsPoolProfile(STANDARD_MODEL.pool.lengthFt),
        },
        equipment: undefined,
      },
    ]) {
      const geometry = proposalGeometryFromJobFile(serializeJob(model));
      expect(geometry.profile).toEqual(
        segmentsFromProfile(model.pool.profile).map((segment) => ({
          length: segment.length,
          startDepth: segment.d1,
          endDepth: segment.d2,
        })),
      );
      expect(
        geometry.profile.reduce((sum, segment) => sum + segment.length, 0),
      ).toBe(geometry.length);
    }
  });
});

describe("quantity model v7 evidence", () => {
  const draft = () =>
    deriveDesignerEstimateDraft(envelope(), { id: "rev-1", revision: 1 });

  it("is stamped designer-quantity-v7", () => {
    expect(QUANTITY_MODEL_VERSION).toBe("designer-quantity-v7");
    expect(draft().quantityModelVersion).toBe("designer-quantity-v7");
  });

  it("the stored quantities re-hash to the stored digest, in any key order", () => {
    const d = draft();
    // PostgreSQL jsonb returns keys in its own order; shuffle every object's keys.
    const reordered = JSON.parse(
      JSON.stringify(d.quantities, (_key, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).reverse())
          : value,
      ),
    );
    expect(canonicalSha256(reordered)).toBe(d.quantityPayloadSha256);
    expect(canonicalSha256(JSON.parse(JSON.stringify(d.calcLedger)))).toBe(
      d.calcLedgerSha256,
    );
  });

  it("the digest covers the basis tag, so changing a basis changes the hash", () => {
    const d = draft();
    const altered = d.quantities.map((q, i) =>
      i === 0 ? { ...q, basis: "construction-assumption" } : q,
    );
    expect(canonicalSha256(altered)).not.toBe(d.quantityPayloadSha256);
  });

  it("tags developed plumbing run length as a construction assumption", () => {
    const withPlumbing = deriveDesignerEstimateDraft(
      envelope({
        ...STANDARD_MODEL,
        equipment: STANDARD_MODEL.equipment
          ? { ...STANDARD_MODEL.equipment, gas: undefined }
          : undefined,
      }),
      { id: "rev-1", revision: 1 },
    );
    const run = withPlumbing.quantities.find(
      (q) => q.code === "plumbing.developed-run-length",
    );
    expect(run?.basis).toBe("construction-assumption");
    expect(
      withPlumbing.assumptions.some(
        (a) =>
          a.code === "plumbing.developed-run-length" &&
          /layout lengths/.test(a.description),
      ),
    ).toBe(true);
  });

  it("only deliberate engine and derivation errors are safe to show", () => {
    expect(isDeliberateDesignerError(new DesignerEstimateError("x"))).toBe(
      true,
    );
    expect(isDeliberateDesignerError(new GeometryInputError("x"))).toBe(true);
    expect(isDeliberateDesignerError(new TypeError("internal bug"))).toBe(
      false,
    );
    expect(isDeliberateDesignerError(new RangeError("internal bug"))).toBe(
      false,
    );
  });
});

describe("estimate assumptions carry the limitations of the takeoff", () => {
  const draft = (model: Job) =>
    deriveDesignerEstimateDraft(envelope(model), { id: "r", revision: 1 });
  const codes = (model: Job) => draft(model).assumptions.map((a) => a.code);

  it("an inset spa says its interior walls and raised floor are not in gunite or steel", () => {
    const inset = {
      ...STANDARD_MODEL,
      equipment: undefined,
      spa: { ...STANDARD_MODEL.spa!, insetIntoPool: true },
    };
    const found = draft(inset).assumptions.find(
      (a) => a.code === "shell.inset-spa-limitation",
    );
    expect(found?.description).toMatch(/interior walls and raised floor/);
    expect(found?.description).toMatch(/NOT in these quantities/);
    expect(codes({ ...STANDARD_MODEL, equipment: undefined })).not.toContain(
      "shell.inset-spa-limitation",
    );
  });

  it("steps and benches are stated as formed within the shell", () => {
    expect(codes({ ...STANDARD_MODEL, equipment: undefined })).toContain(
      "shell.step-bench-solids",
    );
  });

  it("a job with plumbing but no pump curve says turnover was not checked against a pump", () => {
    const base = { ...STANDARD_MODEL, equipment: undefined };
    const noCurve = {
      ...base,
      hydraulics: {
        ...base.hydraulics!,
        pumpModel: undefined,
        pumpCurve: undefined,
      },
    };
    const found = draft(noCurve).assumptions.find(
      (a) => a.code === "hydraulics.no-pump-curve",
    );
    expect(found?.description).toMatch(/No pump curve is entered/);
    expect(found?.description).toMatch(
      /turnover has not been checked against any pump/,
    );
    // With a catalogue pump the operating point exists, so the statement is absent.
    expect(codes(base)).not.toContain("hydraulics.no-pump-curve");
  });
});
