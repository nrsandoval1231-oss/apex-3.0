import type { ProposalDocument } from "./proposal-document";
export const documentFixture = (): ProposalDocument => ({
  schemaVersion: 1,
  id: "proposal-fixture",
  version: 2,
  createdAt: "2026-11-11T12:00:00.000Z",
  expiresAt: "2026-12-11T12:00:00.000Z",
  customerName: "Fictional Test Homeowner",
  title: "Fictional measured pool",
  readiness: "preliminary",
  disclosures: [
    "Nonbinding preliminary proposal. Engineering scope remains unavailable.",
  ],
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
      provenance: "Customer supplied reference",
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
      { label: "Estimated reimbursable cost", amountMinor: 100001 },
      { label: "Builder fee", amountMinor: 15000 },
    ],
    totalMinor: 115001,
  },
  nextSteps: ["Review the exact proposal version with your APEX project team."],
  contentHash: "a".repeat(64),
});
