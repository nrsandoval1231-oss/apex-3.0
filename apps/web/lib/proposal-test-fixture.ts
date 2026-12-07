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
