/**
 * Bill of materials.
 *
 * The BOM is what gets ordered from, so the risk is not a wrong number — the
 * engine's own tests cover those — it is a line quietly going missing. These
 * check that a refusing module is named rather than dropped.
 */

import { describe, expect, it } from "vitest";
import { buildBom } from "./bom.ts";
import { runTakeoff } from "./index.ts";
import { STANDARD_MODEL } from "./standardModel.ts";
import { APEX_STANDARD_DETAIL } from "./standardDetail.ts";
import { LUBBOCK_12X24 } from "./jobs/lubbockStandards.ts";
import type { Job } from "./types.ts";

const bom = buildBom(
  STANDARD_MODEL,
  runTakeoff(STANDARD_MODEL, [APEX_STANDARD_DETAIL]),
);
const line = (item: RegExp) =>
  bom.groups.flatMap((g) => g.lines).find((l) => item.test(l.item));

describe("what a builder orders", () => {
  it("gives rebar as a length and as stock bars", () => {
    const rebar = line(/rebar$/);
    expect(rebar?.item).toBe("#3 rebar");
    expect(rebar?.unit).toBe("ft");
    expect(rebar!.quantity).toBeGreaterThan(0);
    expect(line(/stock bars/)!.quantity).toBeGreaterThan(0);
  });

  it("counts the plumbing the way it is installed", () => {
    // The standard model carries two skimmers, four returns and two outlets.
    expect(line(/^Skimmers/)!.quantity).toBe(2);
    expect(line(/^Return inlets/)!.quantity).toBe(4);
    expect(line(/^Suction outlets/)!.quantity).toBe(2);
  });

  it("names the actual pump rather than a horsepower guess", () => {
    const pump = line(/^Pump/);
    expect(pump?.item).toMatch(/hp/);
    expect(pump?.quantity).toBe(1);
  });

  it("groups pipe by the size the engine selected", () => {
    const pipe = bom.groups
      .flatMap((g) => g.lines)
      .filter((l) => /PVC pipe$/.test(l.item));
    expect(pipe.length).toBeGreaterThan(0);
    // Every run's length lands in exactly one size bucket.
    const total = pipe.reduce((sum, l) => sum + l.quantity, 0);
    const runs = STANDARD_MODEL.hydraulics!.runs.reduce(
      (sum, r) => sum + r.lengthFt,
      0,
    );
    expect(total).toBe(runs);
  });

  it("marks the figures that already carry waste", () => {
    expect(line(/^Gunite/)?.includesWaste).toBe(true);
    expect(line(/^Plaster/)?.includesWaste).toBe(true);
    // A count of pieces is not a waste-bearing quantity.
    expect(line(/^Coping pieces/)?.includesWaste).toBeUndefined();
  });

  it("rounds truck loads up, because half a load is a load", () => {
    const loads = line(/^Truck loads/)!;
    expect(Number.isInteger(loads.quantity)).toBe(true);
    expect(loads.quantity).toBeGreaterThanOrEqual(
      Math.ceil(
        runTakeoff(STANDARD_MODEL, [APEX_STANDARD_DETAIL]).excavation
          .spoilHaulLooseCy.value / STANDARD_MODEL.excavation.truckCapacityLcy,
      ),
    );
  });
});

describe("what it refuses to invent", () => {
  it("names the shell as missing when no detail is stored, rather than dropping it", () => {
    const none = buildBom(STANDARD_MODEL, runTakeoff(STANDARD_MODEL, []));
    expect(none.groups.some((g) => g.title === "Shell")).toBe(false);
    expect(none.missing.join(" ")).toMatch(/no standard detail/i);
  });

  it("names plumbing as missing when the job has no hydraulics", () => {
    const dry: Job = { ...STANDARD_MODEL, hydraulics: undefined };
    const result = buildBom(dry, runTakeoff(dry, [APEX_STANDARD_DETAIL]));
    expect(result.groups.some((g) => g.title === "Plumbing")).toBe(false);
    expect(result.missing.join(" ")).toMatch(/no hydraulics/i);
  });

  it("says nothing is missing on a complete job", () => {
    expect(bom.missing).toEqual([]);
  });
});

describe("water features", () => {
  const preset = buildBom(
    LUBBOCK_12X24,
    runTakeoff(LUBBOCK_12X24, [APEX_STANDARD_DETAIL]),
  );
  const find = (item: RegExp) =>
    preset.groups.flatMap((g) => g.lines).find((l) => item.test(l.item));

  it("gives every spa its six wall jets", () => {
    expect(find(/^Spa jets/)?.quantity).toBe(6);
  });

  it("plumbs the spa as its own body of water", () => {
    // A spa needs a suction and a return of its own, not just a jet supply.
    const runs = LUBBOCK_12X24.hydraulics!.runs.map((r) => r.id);
    expect(runs).toContain("SPA-SUCTION");
    expect(runs).toContain("SPA-RETURN");
    // The preset therefore carries one more return than the base fixture.
    expect(find(/^Return inlets/)!.quantity).toBe(5);
  });

  it("counts bubblers and deck jets only when the job has them", () => {
    expect(find(/^Bubblers/)).toBeUndefined();
    const withFeatures: Job = {
      ...LUBBOCK_12X24,
      pool: {
        ...LUBBOCK_12X24.pool,
        accessories: [
          { id: "BB1", kind: "bubbler" },
          { id: "BB2", kind: "bubbler" },
          { id: "DJ1", kind: "deck-jet" },
        ],
      },
    };
    const bom2 = buildBom(
      withFeatures,
      runTakeoff(withFeatures, [APEX_STANDARD_DETAIL]),
    );
    const line2 = (item: RegExp) =>
      bom2.groups.flatMap((g) => g.lines).find((l) => item.test(l.item));
    expect(line2(/^Bubblers/)?.quantity).toBe(2);
    expect(line2(/^Deck jets/)?.quantity).toBe(1);
  });

  it("drops the spa jet line with the spa", () => {
    const noSpa: Job = { ...LUBBOCK_12X24, spa: undefined };
    const bom3 = buildBom(noSpa, runTakeoff(noSpa, [APEX_STANDARD_DETAIL]));
    expect(
      bom3.groups.flatMap((g) => g.lines).some((l) => /^Spa jets/.test(l.item)),
    ).toBe(false);
  });
});

describe("rebar is ordered per bar size", () => {
  const shell = bom.groups.find((g) => g.title === "Shell")!.lines;
  const find = (re: RegExp) => shell.find((l) => re.test(l.item));

  it("prints a footage line and a stock-bar line for #3 and for #4", () => {
    expect(find(/^#3 rebar$/)?.quantity).toBe(2538);
    expect(find(/^#4 rebar$/)?.quantity).toBe(432);
    expect(find(/^#3 stock bars/)).toBeDefined();
    expect(find(/^#4 stock bars/)).toBeDefined();
  });

  it("#4 bond beam: 4 continuous bars x 108 ft pack to exactly 22 twenty-foot bars", () => {
    // Bond-beam perimeter = pool 2 x (30 + 15) = 90 ft + three exterior spa
    // edges (6 + 6 + 6) = 108 ft; 4 bars x 108 = 432 ft required.
    // Each 108 ft bar = 5 whole 20 ft bars (100 ft) + an 8 ft remainder, so
    // 4 x 5 = 20 whole bars. The four 8 ft remainders pack two to a bar
    // (8 + 8 = 16 <= 20, a third would make 24): 2 bars. 20 + 2 = 22 bars.
    // Stock = 22 x 20 = 440 ft; drop = 440 - 432 = 8 ft = 1.818 %.
    expect(find(/^#4 stock bars/)?.quantity).toBe(22);
    expect(find(/^#4 stock bars/)?.basis).toBe("cut plan, 1.8% drop");
  });

  it("#3 shell steel: 2,538 ft packs to 137 bars, 7.4 % drop (not 0.1 %)", () => {
    // Required 2537.99 ft. 137 bars x 20 ft = 2740 ft; drop = 202.01 ft;
    // 202.01 / 2740 = 7.37 %. The lower bound ceil(2537.99 / 20) = 127 bars,
    // and every bar longer than 20 ft carries a splice (26 on this schedule).
    expect(find(/^#3 stock bars/)?.quantity).toBe(137);
    expect(find(/^#3 stock bars/)?.basis).toBe("cut plan, 7.4% drop");
  });

  it("the old mixed count is the sum of the per-size counts: 137 + 22 = 159", () => {
    const total = shell
      .filter((l) => /stock bars/.test(l.item))
      .reduce((sum, l) => sum + l.quantity, 0);
    expect(total).toBe(159);
  });

  it("when shell and bond beam are the same size they share one plan and one line pair", () => {
    const same = {
      ...APEX_STANDARD_DETAIL,
      id: "TEST-SAME-SIZE",
      bondBeamBarSize: APEX_STANDARD_DETAIL.barSize,
    };
    const sameBom = buildBom(
      STANDARD_MODEL,
      runTakeoff(STANDARD_MODEL, [same]),
    );
    const lines = sameBom.groups.find((g) => g.title === "Shell")!.lines;
    expect(lines.filter((l) => /rebar$/.test(l.item))).toHaveLength(1);
    expect(lines.filter((l) => /stock bars/.test(l.item))).toHaveLength(1);
    // Footage is shell 2537.99 + bond beam 432 = 2970 ft.
    expect(lines.find((l) => /rebar$/.test(l.item))?.quantity).toBe(2970);
  });
});
