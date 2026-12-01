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
