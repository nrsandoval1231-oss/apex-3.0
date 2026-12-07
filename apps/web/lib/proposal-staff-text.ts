// Plain-English wording for Proposal Studio staff. Display only: the stored validation
// receipt keeps its original messages, and nothing here changes what is recorded.

const SOURCE_NAMES: Readonly<Record<string, string>> = {
  design: "design",
  takeoff: "quantities (takeoff)",
  bom: "bill of materials",
  materials: "material selections",
  pricing: "price list",
  financial: "estimate and fee terms",
};

/** What a stored readiness label means to staff. */
export function readinessText(readiness: string): string {
  switch (readiness.toLowerCase()) {
    case "ready":
      return "Contract-ready";
    case "preliminary":
      return "Preliminary, not contract-ready";
    case "blocked":
      return "Blocked";
    default:
      return readiness;
  }
}

// Messages recorded by the source adapters (and so frozen in older versions) for a source
// nobody has supplied. Matched exactly and reworded for display only.
const RECORDED_MESSAGES: Readonly<Record<string, string>> = {
  "Select or create a sourced design revision; measured geometry is unavailable.":
    "No design is linked yet, so the measurements aren't confirmed. Link or create a design for this opportunity.",
  "Validated construction takeoff integration is unavailable; provide verified quantity evidence.":
    "Quantities aren't confirmed yet. Complete and confirm the quantities in the estimate.",
  "Versioned BOM integration is unavailable; provide a verified assembly/material schedule.":
    "The materials list isn't confirmed yet. Complete and confirm the bill of materials in the estimate.",
  "Material Atelier selections are unavailable; confirm genuine products and provenance.":
    "No materials have been chosen yet. Select and confirm the materials for this job.",
  "Effective-dated supplier pricing is unavailable; provide verified quote records.":
    "Supplier prices aren't confirmed yet. Add current, verified supplier prices.",
  "Provide verified direct costs, separate allowances, currency and project-specific contractual fee terms.":
    "The estimate isn't complete yet. Confirm the costs, allowances and fee terms.",
};

/**
 * One line for a validation issue. Known issues say what is wrong and what to do; any
 * other message is shown exactly as recorded.
 */
export function issueText(issue: { code?: string; message: string }): string {
  const source = /^(design|takeoff|bom|materials|pricing|financial)-(.+)$/.exec(
    issue.code ?? "",
  );
  if (source) {
    const name = SOURCE_NAMES[source[1]];
    if (source[2] === "unverified")
      return `Not confirmed yet: the ${name}. Complete and confirm it in the estimate, then generate a new version.`;
    if (source[2] === "expired")
      return `The ${name} is outside its effective dates. Choose a current source and generate again.`;
  }
  return RECORDED_MESSAGES[issue.message] ?? issue.message;
}
