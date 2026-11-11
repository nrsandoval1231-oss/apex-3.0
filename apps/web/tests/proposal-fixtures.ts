import type { ProposalFinancialInput } from "../../../packages/domain/src/proposal";
const source = { module: "manual-verified", recordId: "CONFIDENTIAL-QUOTE-FIXTURE", revision: "1", provenance: "Independent fictional acceptance quote", effectiveFrom: "2020-01-01", effectiveTo: "2099-01-01" };
const money = (amountMinor: number) => ({ currency: "USD" as const, amountMinor });
export function verifiedManual() {
  const financial: ProposalFinancialInput = {
    currency: "USD", lines: [
      { id: "direct", scopeId: "shell", description: "CONFIDENTIAL-SUPPLIER-NAME", kind: "direct", amount: money(100000), reimbursable: true, source },
      { id: "allowance", scopeId: "finish", description: "Finish allowance", kind: "allowance", amount: money(20000), reimbursable: true, source },
      { id: "tax", scopeId: "tax", description: "Verified tax allowance", kind: "tax", amount: money(5000), reimbursable: true, source },
    ],
    terms: { id: "fixture-contract-terms", revision: "1", sourceReference: "Fictional verified fee agreement", fee: { kind: "percentage", basisCategories: ["direct", "allowance"], rateBps: 1500 }, disclosure: "summary" },
    committed: money(80000), actual: money(70000), forecast: money(125000),
  };
  return {
    sourceReference: "Independent fictional verified source packet", verified: true as const,
    scope: { inclusions: ["Scope supplied in independent fixture"], exclusions: ["No permit approval or construction contract"], allowances: [{ id: "finish-allowance", description: "Finish allowance", financialLineId: "allowance", qualification: "Subject to verified selection" }] },
    financial,
    materials: [{ id: "fixture-material", name: "Fictional test finish", category: "interior", manufacturer: "Fictional supplier", sku: "TEST-ONLY", description: "Explicit nonproduction acceptance fixture", assemblyReference: "fixture-assembly-v1" }],
    design: { id: "fixture-design", revision: "1", title: "Independent rectangle", description: "Fictional measured rectangle", sourceReference: "Independent dimension fixture", measurementsVerified: true, geometry: { schemaVersion: 1, unit: "ft", length: 20, width: 10, profile: [{ length: 20, startDepth: 4, endDepth: 4 }] } },
    takeoff: { revision: "fixture-takeoff-v1", quantities: [{ code: "water-volume", quantity: 800, unit: "ft3", formula: "20 x 10 x 4", sourceRevision: "1", validationStatus: "validated" }] },
    bom: { revision: "fixture-bom-v1", lines: [{ id: "fixture-material", description: "Fixture specified material", quantity: 1, unit: "specified", assemblyVersion: "fixture-assembly-v1", sourceRevision: "fixture-takeoff-v1" }] },
    pricing: { revision: "fixture-price-book-v1", records: [{ id: "private-price", amount: money(100000), source }] },
    expiresAt: "2099-01-01T00:00:00.000Z",
  };
}
