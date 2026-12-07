import {
  proposalCustomerDisclosures,
  type ProposalDocument,
} from "./proposal-document";
export const documentFixture = (): ProposalDocument => ({
  schemaVersion: 1,
  id: "proposal-fixture",
  version: 2,
  createdAt: "2026-11-11T12:00:00.000Z",
  expiresAt: "2026-12-11T12:00:00.000Z",
  customerName: "Fictional Test Homeowner",
  title: "Fictional measured pool",
  readiness: "preliminary",
  disclosures: proposalCustomerDisclosures("preliminary"),
  vision: "A quiet outdoor setting based on the supplied brief.",
  design: {
    title: "Measured rectangle",
    description: "Supplied dimensional fixture",
    dimensionsVerified: false,
    geometry: {
      schemaVersion: 1,
      unit: "ft",
      length: 20,
      width: 10,
      profile: [{ length: 20, startDepth: 4, endDepth: 4 }],
    },
  },
  materials: [
    {
      name: "Customer-specified test finish",
      description: "Pending supplier verification",
      productReference: "Manual selection",
      provenance: "Fictional Test Manufacturer",
    },
  ],
  scope: {
    inclusions: ["Review supplied design"],
    exclusions: ["Permit approval not included"],
    allowances: ["Allowance remains subject to verified scope"],
  },
  investment: {
    currency: "USD",
    rows: [
      { label: "Estimated cost of the work", amountMinor: 100001 },
      { label: "Estimated APEX fee", amountMinor: 15000 },
    ],
    totalMinor: 115001,
  },
  // The same four steps, word for word, that generation writes into every proposal.
  nextSteps: [
    "Review the design, scope and material selections with your APEX team.",
    "Request any changes before a revised proposal is approved.",
    "Milestones and construction dates require a separately confirmed schedule.",
    "Acknowledgment records proposal review only. A separate authorized construction contract is required.",
  ],
  contentHash: "a".repeat(64),
});

const sweepMaterial = (i: number) => ({
  name: `Fictional selection ${i + 1}`,
  description: "A fictional selection with a short descriptive line",
  provenance: "Fictional Test Manufacturer",
});
const sweepInclusions = (count: number) =>
  Array.from(
    { length: count },
    (_, i) =>
      `Fictional scope inclusion number ${i + 1} with some descriptive words`,
  );
const sweepVision = (length: number) =>
  "A fictional vision of the finished backyard. ".repeat(8).slice(0, length);
const WORDS =
  "install finish pool plaster travertine coping water line tile spa shelf steps decking pavers equipment pad pump filter heater automation lighting permit engineering excavation steel plumbing electrical bonding drainage haul away restore landscape irrigation start up chemical balance orientation warranty cleaning".split(
    " ",
  );
/** A deterministic, readable sentence of about `length` characters. */
const realText = (seed: number, length: number) => {
  let out = "",
    n = seed * 7 + 3;
  while (out.length < length) {
    n = (n * 31 + 11) % 997;
    out += `${out ? " " : ""}${WORDS[n % WORDS.length]}`;
  }
  return `${out[0].toUpperCase()}${out.slice(1)}`;
};
const realMaterial = (i: number) => ({
  name: realText(i + 100, 28),
  description: realText(i + 200, 60),
  provenance: "Fictional Test Manufacturer",
});
/** A small seeded generator, so a randomized sweep runs the same documents every time. */
const seeded = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
};
/** A realistic proposal of random size (selections, scope lists, estimate rows, vision). */
export const randomSweepDocument = (seed: number): ProposalDocument => {
  const next = seeded(seed * 2654435761),
    pick = (min: number, max: number) =>
      min + Math.floor(next() * (max - min + 1)),
    doc = documentFixture();
  doc.materials = Array.from({ length: pick(0, 10) }, (_, i) =>
    realMaterial(seed * 13 + i),
  );
  const painted = next() < 0.4;
  doc.scope = {
    inclusions: [
      ...(painted ? ["Raised spa", "Sun shelf"] : []),
      ...Array.from({ length: pick(0, 12) }, (_, i) =>
        realText(seed + i, pick(25, 110)),
      ),
    ],
    exclusions: Array.from({ length: pick(0, 4) }, (_, i) =>
      realText(seed + 50 + i, pick(20, 90)),
    ),
    allowances: Array.from({ length: pick(0, 3) }, (_, i) =>
      realText(seed + 80 + i, pick(20, 90)),
    ),
  };
  doc.vision = realText(seed + 300, pick(60, 420));
  const rows = pick(0, 8);
  doc.investment = rows
    ? {
        currency: "USD",
        rows: Array.from({ length: rows }, (_, i) => ({
          label: realText(seed + 400 + i, pick(12, 70)),
          amountMinor: 100000,
        })),
        totalMinor: 100000 * rows,
      }
    : null;
  if (next() < 0.3) {
    doc.readiness = "ready";
    doc.design!.dimensionsVerified = true;
  }
  return doc;
};
/**
 * Documents that cover the shapes layout has to handle: how many selections, scope items and
 * estimate rows there are, whether the painted plan is used, and how long the vision is.
 */
export const layoutSweep: Record<string, (d: ProposalDocument) => void> = {
  typical: () => undefined,
  ready: (d) => {
    d.readiness = "ready";
    d.disclosures = [d.disclosures[d.disclosures.length - 1]];
    d.design!.dimensionsVerified = true;
  },
  empty: (d) => {
    d.design = null;
    d.materials = [];
    d.scope = { inclusions: [], exclusions: [], allowances: [] };
    d.investment = null;
    d.expiresAt = null;
  },
  "six rows": (d) => {
    d.investment = {
      currency: "USD",
      rows: Array.from({ length: 6 }, (_, i) => ({
        label: `Estimated line number ${i + 1}`,
        amountMinor: 100000,
      })),
      totalMinor: 600000,
    };
  },
  "ten rows": (d) => {
    d.investment = {
      currency: "USD",
      rows: Array.from({ length: 10 }, (_, i) => ({
        label: `Estimated line number ${i + 1} for the fictional work`,
        amountMinor: 100000,
      })),
      totalMinor: 1000000,
    };
  },
  "3 materials, 3 inclusions, 250-character vision": (d) => {
    d.materials = [0, 1, 2].map(sweepMaterial);
    d.scope.inclusions = sweepInclusions(3);
    d.vision = sweepVision(250);
  },
  "1 material, 8 inclusions": (d) => {
    d.materials = [sweepMaterial(0)];
    d.scope.inclusions = sweepInclusions(8);
  },
  "5 materials, 6 inclusions": (d) => {
    d.materials = [0, 1, 2, 3, 4].map(sweepMaterial);
    d.scope.inclusions = sweepInclusions(6);
  },
  "10 materials": (d) => {
    d.materials = Array.from({ length: 10 }, (_, i) => sweepMaterial(i));
  },
  "12 inclusions": (d) => {
    d.scope.inclusions = sweepInclusions(12);
  },
  rich: (d) => {
    d.scope.inclusions = [
      "Raised spa with spillway",
      "Sun shelf",
      "Deck bubblers",
      "Plaster interior",
    ];
    d.materials = [0, 1].map(sweepMaterial);
    d.design!.geometry = {
      schemaVersion: 1,
      unit: "ft",
      length: 32,
      width: 16,
      profile: [{ length: 32, startDepth: 3.5, endDepth: 6 }],
    };
  },
  "6 materials, 10 long inclusions, 3 exclusions": (d) => {
    d.materials = Array.from({ length: 6 }, (_, i) => realMaterial(i));
    d.scope.inclusions = Array.from({ length: 10 }, (_, i) => realText(i, 95));
    d.scope.exclusions = Array.from({ length: 3 }, (_, i) =>
      realText(i + 40, 70),
    );
  },
  "8 materials, 12 inclusions": (d) => {
    d.materials = Array.from({ length: 8 }, (_, i) => realMaterial(i));
    d.scope.inclusions = Array.from({ length: 12 }, (_, i) =>
      realText(i + 7, 80),
    );
  },
  "painted plan, 10 materials": (d) => {
    d.scope.inclusions = ["Raised spa", "Sun shelf", "Deck bubblers"];
    d.materials = Array.from({ length: 10 }, (_, i) => sweepMaterial(i));
  },
  "painted plan, 5 materials, long vision": (d) => {
    d.scope.inclusions = ["Raised spa", "Sun shelf", ...sweepInclusions(4)];
    d.materials = [0, 1, 2, 3, 4].map(sweepMaterial);
    d.vision = sweepVision(250);
  },
  "painted plan, 8 inclusions": (d) => {
    d.scope.inclusions = ["Raised spa", "Sun shelf", ...sweepInclusions(6)];
    d.materials = [0, 1, 2].map(sweepMaterial);
  },
};
export const sweepDocument = (name: string): ProposalDocument => {
  const doc = documentFixture();
  layoutSweep[name](doc);
  return doc;
};
