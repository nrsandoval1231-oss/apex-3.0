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
  return issue.message;
}
