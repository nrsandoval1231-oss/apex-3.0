import { describe, expect, it } from "vitest";
import { checkEngineSvg } from "./svg-safety";
import { renderPlanView } from "../../../../packages/designer-engine/src/planView";
import { renderSectionView } from "../../../../packages/designer-engine/src/sectionView";
import { STANDARD_MODEL } from "../../../../packages/designer-engine/src/standardModel";
import type { Job } from "../../../../packages/designer-engine/src/types";

const HOSTILE = `x" onload="alert(1)"><script>alert(2)</script>&<b>`;

/** The standard model with hostile text in every free-text field a user can enter. */
function hostileJob(): Job {
  const hydraulics = STANDARD_MODEL.hydraulics!;
  return {
    ...STANDARD_MODEL,
    name: HOSTILE,
    pool: {
      ...STANDARD_MODEL.pool,
      steps: STANDARD_MODEL.pool.steps.map((s) => ({ ...s, id: HOSTILE })),
      seats: STANDARD_MODEL.pool.seats.map((s) => ({ ...s, id: HOSTILE })),
    },
    site: {
      ...STANDARD_MODEL.site,
      foundationDescription: HOSTILE,
      propertyLines: STANDARD_MODEL.site.propertyLines?.map((line) => ({
        ...line,
        label: HOSTILE,
      })),
    },
    hydraulics: {
      ...hydraulics,
      runs: hydraulics.runs.map((run, index) => ({
        ...run,
        id: `${HOSTILE}${index}`,
        label: HOSTILE,
      })),
    },
    equipment: STANDARD_MODEL.equipment
      ? {
          ...STANDARD_MODEL.equipment,
          padItems: STANDARD_MODEL.equipment.padItems.map((item) => ({
            ...item,
            label: HOSTILE,
          })),
        }
      : undefined,
    deck: STANDARD_MODEL.deck
      ? { ...STANDARD_MODEL.deck, deckMaterial: HOSTILE }
      : undefined,
  };
}

describe("engine SVG is safe to inject", () => {
  it("accepts the plan and section of the standard model", () => {
    for (const options of [{}, { interactive: true }]) {
      expect(
        checkEngineSvg(renderPlanView(STANDARD_MODEL, 1040, options).svg),
      ).toEqual({ safe: true });
    }
    expect(
      checkEngineSvg(
        renderSectionView(STANDARD_MODEL, 1040, {
          interactive: true,
          stationHandles: true,
        }).svg,
      ),
    ).toEqual({ safe: true });
  });

  it("every interpolated free-text field is escaped, in the plan and in the section", () => {
    const job = hostileJob();
    const plan = renderPlanView(job, 1040, { interactive: true }).svg;
    const section = renderSectionView(job, 1040, {
      interactive: true,
      stationHandles: true,
    }).svg;
    for (const svg of [plan, section]) {
      expect(checkEngineSvg(svg)).toEqual({ safe: true });
      expect(svg).not.toContain("<script");
    }
  });

  it("refuses markup that escaped an attribute or carries script", () => {
    const base = renderPlanView(STANDARD_MODEL).svg;
    const injected = base.replace(
      'aria-label="',
      'onload="alert(1)" aria-label="',
    );
    expect(checkEngineSvg(injected).safe).toBe(false);
    expect(
      checkEngineSvg(base.replace("</svg>", "<script>1</script></svg>")).safe,
    ).toBe(false);
    expect(checkEngineSvg(base.replace("</svg>", "<a>x</a></svg>")).safe).toBe(
      false,
    );
    expect(
      checkEngineSvg(
        base.replace("</svg>", '<use href="https://evil.test/x.svg#a"/></svg>'),
      ).safe,
    ).toBe(false);
    expect(checkEngineSvg("<div></div>").safe).toBe(false);
  });
});
