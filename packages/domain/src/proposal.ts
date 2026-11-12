// Proposal Studio domain implementation follows independently verified tests.
export type Currency = "USD" | "CAD" | "EUR" | "GBP";
export interface Money {
  currency: Currency;
  amountMinor: number;
}
export interface ProposalSourceReference {
  module: string;
  recordId: string;
  revision: string;
  provenance: string;
  effectiveFrom?: string;
  effectiveTo?: string;
}
export type SourceState<T> =
  | {
      status: "available";
      value: T;
      reference: ProposalSourceReference;
      verified: boolean;
    }
  | { status: "unavailable"; reason: string };
export type ProposalCostKind =
  | "direct"
  | "allowance"
  | "tax"
  | "change-order"
  | "excluded";
export interface ProposalCostLine {
  id: string;
  scopeId: string;
  description: string;
  kind: ProposalCostKind;
  amount: Money;
  reimbursable: boolean;
  source: ProposalSourceReference;
}
export interface ProposalFinancialInput {
  currency: Currency;
  lines: ProposalCostLine[];
  terms: {
    id: string;
    revision: string;
    sourceReference: string;
    fee:
      | {
          kind: "percentage";
          basisCategories: ("direct" | "allowance" | "change-order")[];
          rateBps: number;
        }
      | { kind: "fixed"; amount: Money };
    disclosure: "total-only" | "summary";
  };
  committed: Money | null;
  actual: Money | null;
  forecast: Money | null;
}
export interface ProposalFinancialBreakdown {
  currency: Currency;
  estimatedDirectCosts: Money;
  allowances: Money;
  committed: Money | null;
  actual: Money | null;
  forecast: Money | null;
  customerReimbursables: Money;
  builderFee: Money;
  taxes: Money;
  exclusions: Money;
  changeOrders: Money;
  estimatedCustomerTotal: Money;
}
export interface ProposalDesign {
  id: string;
  revision: string;
  title: string;
  description: string;
  sourceReference: string;
  measurementsVerified: boolean;
  geometry: Record<string, unknown> | null;
  /** Saved Designer inputs and an immutable, explicitly unapproved quantity draft. */
  designerSource?: {
    envelope: { schemaVersion: 1; engineVersion: string; quantityModelVersion: string; jobFile: string };
    estimateRevision: { id: string; revision: string; status: "unapproved"; stale: boolean };
    estimateDraft: Record<string, unknown>;
  };
}
export interface ProposalMaterial {
  id: string;
  name: string;
  category: string;
  manufacturer: string;
  sku: string;
  description: string;
  image?: { url: string; provenance: string; sha256: string };
  assemblyReference: string | null;
}
export interface ProposalAllowance {
  id: string;
  description: string;
  financialLineId: string | null;
  qualification: string;
}
export interface ProposalScope {
  inclusions: string[];
  exclusions: string[];
  allowances: ProposalAllowance[];
}
export interface ProposalSnapshot {
  schemaVersion: 1;
  createdAt: string;
  customer: { id: string; name: string };
  opportunity: { id: string; title: string };
  design: SourceState<ProposalDesign>;
  takeoff: SourceState<Record<string, unknown>>;
  bom: SourceState<Record<string, unknown>>;
  materials: SourceState<ProposalMaterial[]>;
  pricing: SourceState<Record<string, unknown>>;
  financial: SourceState<ProposalFinancialInput>;
  scope: ProposalScope;
  assets: {
    rendererVersion: string;
    logo: { path: string; sha256: string };
    fonts: { path: string; sha256: string }[];
  };
  expiresAt: string | null;
}
export type ProposalRequestType = "preliminary" | "contract-ready";
export interface ProposalValidationReceipt {
  state: "Ready" | "Preliminary" | "Blocked";
  requested: ProposalRequestType;
  issues: { code: string; message: string; critical: boolean }[];
}
export type ProposalWorkflowState =
  | "draft"
  | "internal-review"
  | "approved"
  | "shared"
  | "customer-review"
  | "accepted"
  | "revision-requested"
  | "declined"
  | "expired"
  | "superseded";

export interface Proposal {
  id: string;
  opportunityId: string;
  customerId: string;
  currentVersionId: string;
}
export interface ProposalVersion {
  id: string;
  proposalId: string;
  version: number;
  snapshot: ProposalSnapshot;
  contentHash: string;
  validation: ProposalValidationReceipt;
}
export interface ProposalApproval {
  versionId: string;
  contentHash: string;
  actorId: string;
  approvedAt: string;
}
export interface ProposalArtifact {
  versionId: string;
  contentHash: string;
  mediaType: "application/pdf" | "text/html";
  storageKey: string;
  sha256: string;
  rendererVersion: string;
}
export interface ProposalAuditEvent {
  id: string;
  proposalId: string;
  versionId: string;
  actorId: string;
  action: string;
  occurredAt: string;
  contentHash: string;
}
export interface CustomerReview {
  versionId: string;
  customerId: string;
  response: "comment" | "acknowledged" | "accepted" | "declined";
  text: string;
  occurredAt: string;
}
export interface CustomerChangeRequest {
  versionId: string;
  customerId: string;
  text: string;
  occurredAt: string;
}
export interface CustomerProposalDocument {
  schemaVersion: 1;
  createdAt: string;
  customer: { id: string; name: string };
  opportunity: { id: string; title: string };
  expiresAt: string | null;
  design:
    | { status: "available"; value: Omit<ProposalDesign, "sourceReference"> }
    | { status: "unavailable"; reason: string };
  materials:
    | { status: "available"; value: Omit<ProposalMaterial, "sku">[] }
    | { status: "unavailable"; reason: string };
  scope: Omit<ProposalScope, "allowances"> & {
    allowances: Omit<ProposalAllowance, "financialLineId">[];
  };
  investment: {
    currency: Currency;
    estimatedCustomerTotal: Money;
    summary?: Pick<
      ProposalFinancialBreakdown,
      | "estimatedDirectCosts"
      | "allowances"
      | "customerReimbursables"
      | "builderFee"
      | "taxes"
      | "changeOrders"
    >;
  } | null;
  assets: ProposalSnapshot["assets"];
  notices: string[];
}
const currencies: readonly string[] = ["USD", "CAD", "EUR", "GBP"];
const costKinds: readonly string[] = [
  "direct",
  "allowance",
  "tax",
  "change-order",
  "excluded",
];
function object(
  value: unknown,
  label: string,
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RangeError(`${label} must be an object.`);
}
function text(
  value: unknown,
  label: string,
  max = 10000,
): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new RangeError(`${label} must contain documented text.`);
}
function currency(value: unknown): asserts value is Currency {
  if (typeof value !== "string" || !currencies.includes(value))
    throw new RangeError(
      "Use a supported two-decimal currency: USD, CAD, EUR or GBP.",
    );
}
function moneyValue(
  value: Money,
  expected: Currency,
  label: string,
  signed = false,
): bigint {
  object(value, label);
  if (
    value.currency !== expected ||
    !Number.isSafeInteger(value.amountMinor) ||
    (!signed && value.amountMinor < 0)
  )
    throw new RangeError(
      `${label} requires safe integer minor units in ${expected}.`,
    );
  return BigInt(value.amountMinor);
}
function resultMoney(value: bigint, unit: Currency, signed = false): Money {
  if (
    (!signed && value < BigInt(0)) ||
    value > BigInt(Number.MAX_SAFE_INTEGER) ||
    value < BigInt(Number.MIN_SAFE_INTEGER)
  )
    throw new RangeError(
      "Financial result is outside the supported safe minor-unit range.",
    );
  return { currency: unit, amountMinor: Number(value) };
}
function sourceReference(value: ProposalSourceReference): void {
  object(value, "Source reference");
  for (const field of ["module", "recordId", "revision", "provenance"] as const)
    text(value[field], `Source ${field}`);
  if (value.effectiveFrom !== undefined)
    dateValue(value.effectiveFrom, "Effective-from date");
  if (value.effectiveTo !== undefined)
    dateValue(value.effectiveTo, "Effective-to date");
  if (
    value.effectiveFrom &&
    value.effectiveTo &&
    dateValue(value.effectiveTo, "Effective-to date", true) <
      dateValue(value.effectiveFrom, "Effective-from date")
  )
    throw new RangeError("Source effective-date interval is inverted.");
}
function dateValue(
  value: unknown,
  label: string,
  inclusiveEnd = false,
): number {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z)?$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new RangeError(`${label} must be an ISO UTC date.`);
  const parsed = Date.parse(value);
  if (new Date(parsed).toISOString().slice(0, 10) !== value.slice(0, 10))
    throw new RangeError(`${label} is not a calendar date.`);
  return parsed + (inclusiveEnd && value.length === 10 ? 86399999 : 0);
}

/** Contract-specific estimated economics. Operational actual/committed/forecast costs never enter this total. */
export function calculateProposalFinancials(
  input: ProposalFinancialInput,
): ProposalFinancialBreakdown {
  object(input, "Financial input");
  currency(input.currency);
  if (
    !Array.isArray(input.lines) ||
    !input.lines.length ||
    input.lines.length > 1000
  )
    throw new RangeError("Provide 1–1000 documented cost lines.");
  object(input.terms, "Contractual terms");
  text(input.terms.id, "Terms identity");
  text(input.terms.revision, "Terms revision");
  text(input.terms.sourceReference, "Contractual source");
  if (!["total-only", "summary"].includes(input.terms.disclosure))
    throw new RangeError("Specify the contractual customer disclosure rule.");
  const ids = new Set<string>(),
    scopes = new Set<string>();
  const totals: Record<ProposalCostKind, bigint> = {
    direct: BigInt(0),
    allowance: BigInt(0),
    tax: BigInt(0),
    "change-order": BigInt(0),
    excluded: BigInt(0),
  };
  const reimbursable: Record<ProposalCostKind, bigint> = {
    direct: BigInt(0),
    allowance: BigInt(0),
    tax: BigInt(0),
    "change-order": BigInt(0),
    excluded: BigInt(0),
  };
  for (const line of input.lines) {
    object(line, "Cost line");
    text(line.id, "Cost-line identity");
    text(line.scopeId, "Scope identity");
    text(line.description, "Cost description");
    if (
      !costKinds.includes(line.kind) ||
      typeof line.reimbursable !== "boolean"
    )
      throw new RangeError(
        "Specify cost category and reimbursement eligibility.",
      );
    if (ids.has(line.id) || scopes.has(line.scopeId))
      throw new RangeError(
        "Duplicate cost/scope identity would double-count a scope or allowance.",
      );
    ids.add(line.id);
    scopes.add(line.scopeId);
    sourceReference(line.source);
    const amount = moneyValue(
      line.amount,
      input.currency,
      "Cost amount",
      line.kind === "change-order",
    );
    if (line.kind === "excluded" && line.reimbursable)
      throw new RangeError("Excluded scope cannot be reimbursable.");
    totals[line.kind] += amount;
    if (line.reimbursable) reimbursable[line.kind] += amount;
  }
  const operational = (value: Money | null, label: string) =>
    value === null
      ? null
      : resultMoney(moneyValue(value, input.currency, label), input.currency);
  const committed = operational(input.committed, "Committed cost"),
    actual = operational(input.actual, "Actual cost"),
    forecast = operational(input.forecast, "Forecast cost");
  const fee = input.terms.fee;
  object(fee, "Contractual builder fee");
  let builderFee: bigint;
  if (fee.kind === "fixed")
    builderFee = moneyValue(fee.amount, input.currency, "Fixed builder fee");
  else if (fee.kind === "percentage") {
    if (
      !Number.isSafeInteger(fee.rateBps) ||
      fee.rateBps < 0 ||
      fee.rateBps > 100000
    )
      throw new RangeError(
        "Fee rate must be integer basis points from 0 through 100000.",
      );
    if (
      !Array.isArray(fee.basisCategories) ||
      !fee.basisCategories.length ||
      new Set(fee.basisCategories).size !== fee.basisCategories.length ||
      fee.basisCategories.some(
        (kind) => !["direct", "allowance", "change-order"].includes(kind),
      )
    )
      throw new RangeError("Specify unique contractual fee-base categories.");
    const basis = fee.basisCategories.reduce(
      (sum, kind) => sum + reimbursable[kind],
      BigInt(0),
    );
    if (basis < BigInt(0))
      throw new RangeError("Contractual fee base cannot be negative.");
    builderFee = (basis * BigInt(fee.rateBps) + BigInt(5000)) / BigInt(10000);
  } else
    throw new RangeError(
      "Specify a contractual fixed or percentage builder fee.",
    );
  const customerReimbursables =
    reimbursable.direct + reimbursable.allowance + reimbursable["change-order"];
  const estimatedCustomerTotal =
    customerReimbursables + builderFee + reimbursable.tax;
  return {
    currency: input.currency,
    estimatedDirectCosts: resultMoney(totals.direct, input.currency),
    allowances: resultMoney(totals.allowance, input.currency),
    committed,
    actual,
    forecast,
    customerReimbursables: resultMoney(customerReimbursables, input.currency),
    builderFee: resultMoney(builderFee, input.currency),
    taxes: resultMoney(reimbursable.tax, input.currency),
    exclusions: resultMoney(totals.excluded, input.currency),
    changeOrders: resultMoney(totals["change-order"], input.currency, true),
    estimatedCustomerTotal: resultMoney(estimatedCustomerTotal, input.currency),
  };
}

/** Canonical JSON is the hash input; unsupported/cyclic values cannot silently disappear. */
export function canonicalProposalJson(value: unknown): string {
  const seen = new Set<object>();
  let nodes = 0;
  const serialize = (item: unknown, depth: number): string => {
    if (++nodes > 100000 || depth > 50)
      throw new RangeError("Proposal snapshot is too complex.");
    if (item === null || typeof item === "boolean" || typeof item === "string")
      return JSON.stringify(item);
    if (typeof item === "number") {
      if (!Number.isFinite(item))
        throw new RangeError("Snapshot numbers must be finite.");
      return JSON.stringify(item);
    }
    if (typeof item !== "object" || seen.has(item))
      throw new RangeError(
        "Snapshot requires finite plain JSON data without cycles or undefined values.",
      );
    seen.add(item);
    let serialized: string;
    if (Array.isArray(item)) {
      if (Object.keys(item).length !== item.length)
        throw new RangeError(
          "Snapshot arrays cannot contain holes or custom properties.",
        );
      serialized = `[${item.map((entry) => serialize(entry, depth + 1)).join(",")}]`;
    } else {
      if (
        Object.getPrototypeOf(item) !== Object.prototype &&
        Object.getPrototypeOf(item) !== null
      )
        throw new RangeError("Snapshot objects must be plain JSON records.");
      serialized = `{${Object.keys(item)
        .sort()
        .map(
          (key) =>
            `${JSON.stringify(key)}:${serialize((item as Record<string, unknown>)[key], depth + 1)}`,
        )
        .join(",")}}`;
    }
    seen.delete(item);
    return serialized;
  };
  const serialized = serialize(value, 0);
  if (serialized.length > 1000000)
    throw new RangeError("Proposal snapshot exceeds the supported size.");
  return serialized;
}
function validateSnapshotShape(snapshot: ProposalSnapshot): void {
  object(snapshot, "Proposal snapshot");
  if (snapshot.schemaVersion !== 1)
    throw new RangeError("Unsupported proposal schema version.");
  dateValue(snapshot.createdAt, "Snapshot timestamp");
  object(snapshot.customer, "Customer");
  text(snapshot.customer.id, "Customer identity");
  text(snapshot.customer.name, "Homeowner name");
  object(snapshot.opportunity, "Opportunity");
  text(snapshot.opportunity.id, "Opportunity identity");
  text(snapshot.opportunity.title, "Project title");
  object(snapshot.scope, "Scope");
  for (const [label, values] of [
    ["Inclusions", snapshot.scope.inclusions],
    ["Exclusions", snapshot.scope.exclusions],
  ] as const) {
    if (!Array.isArray(values) || values.length > 500)
      throw new RangeError(`${label} must be a bounded list.`);
    for (const value of values) text(value, label);
  }
  if (
    !Array.isArray(snapshot.scope.allowances) ||
    snapshot.scope.allowances.length > 500
  )
    throw new RangeError("Provide a bounded allowance list.");
  const allowanceIds = new Set<string>();
  for (const allowance of snapshot.scope.allowances) {
    object(allowance, "Scope allowance");
    text(allowance.id, "Allowance identity");
    text(allowance.description, "Allowance description");
    text(allowance.qualification, "Allowance qualification");
    if (allowanceIds.has(allowance.id))
      throw new RangeError("Duplicate scope allowance.");
    allowanceIds.add(allowance.id);
    if (allowance.financialLineId !== null)
      text(allowance.financialLineId, "Allowance financial-line reference");
  }
  object(snapshot.assets, "Rendering assets");
  text(snapshot.assets.rendererVersion, "Renderer version");
  const asset = (value: { path: string; sha256: string }) => {
    object(value, "Pinned rendering asset");
    text(value.path, "Rendering asset path");
    if (!/^[a-f0-9]{64}$/.test(value.sha256))
      throw new RangeError("Rendering assets require SHA-256 hashes.");
  };
  asset(snapshot.assets.logo);
  if (
    !Array.isArray(snapshot.assets.fonts) ||
    snapshot.assets.fonts.length > 20
  )
    throw new RangeError("Provide a bounded pinned font list.");
  snapshot.assets.fonts.forEach(asset);
  if (
    snapshot.expiresAt !== null &&
    dateValue(snapshot.expiresAt, "Proposal expiration") <=
      dateValue(snapshot.createdAt, "Snapshot timestamp")
  )
    throw new RangeError(
      "Proposal expiration must follow its snapshot timestamp.",
    );
  for (const key of [
    "design",
    "takeoff",
    "bom",
    "materials",
    "pricing",
    "financial",
  ] as const) {
    const source = snapshot[key];
    object(source, `${key} source`);
    if (source.status === "unavailable")
      text(source.reason, `${key} missing-information reason`);
    else if (source.status === "available") {
      sourceReference(source.reference);
      if (
        typeof source.verified !== "boolean" ||
        !Object.hasOwn(source, "value")
      )
        throw new RangeError(
          `${key} source requires explicit verification and embedded data.`,
        );
    } else throw new RangeError(`Unknown ${key} source status.`);
  }
  if (snapshot.design.status === "available") {
    const design = snapshot.design.value;
    object(design, "Design snapshot");
    for (const key of [
      "id",
      "revision",
      "title",
      "description",
      "sourceReference",
    ] as const)
      text(design[key], `Design ${key}`);
    if (typeof design.measurementsVerified !== "boolean")
      throw new RangeError("Design measurement verification must be explicit.");
    if (design.geometry !== null) validateProposalGeometry(design.geometry);
    if (design.designerSource !== undefined) {
      const source = design.designerSource;
      object(source, "Saved Designer source");
      object(source.envelope, "Saved Designer geometry envelope");
      if (
        source.envelope.schemaVersion !== 1 ||
        typeof source.envelope.engineVersion !== "string" ||
        !source.envelope.engineVersion.trim() ||
        typeof source.envelope.quantityModelVersion !== "string" ||
        !source.envelope.quantityModelVersion.trim() ||
        typeof source.envelope.jobFile !== "string" ||
        !source.envelope.jobFile.trim()
      )
        throw new RangeError("Saved Designer source requires its versioned input envelope.");
      const estimate = source.estimateDraft;
      object(source.estimateRevision, "Designer estimate revision reference");
      if (
        typeof source.estimateRevision.id !== "string" ||
        !source.estimateRevision.id.trim() ||
        typeof source.estimateRevision.revision !== "string" ||
        !source.estimateRevision.revision.trim() ||
        source.estimateRevision.status !== "unapproved" ||
        typeof source.estimateRevision.stale !== "boolean"
      )
        throw new RangeError("Designer source requires an explicit estimate revision and stale state.");
      object(estimate, "Designer estimate draft");
      if (
        estimate.status !== "unapproved" ||
        !estimate.designRevision ||
        typeof estimate.designRevision !== "object" ||
        (estimate.designRevision as Record<string, unknown>).id !== design.id ||
        (estimate.designRevision as Record<string, unknown>).revision !== design.revision ||
        typeof estimate.quantityModelVersion !== "string" ||
        !Array.isArray(estimate.quantities) ||
        !estimate.quantities.length ||
        !Array.isArray(estimate.calcLedger) ||
        !/^[a-f0-9]{64}$/.test(String(estimate.jobInputSha256)) ||
        !/^[a-f0-9]{64}$/.test(String(estimate.quantityPayloadSha256)) ||
        !/^[a-f0-9]{64}$/.test(String(estimate.calcLedgerSha256))
      )
        throw new RangeError("Designer estimate evidence must be revision-pinned and explicitly unapproved.");
      for (const quantity of estimate.quantities) {
        object(quantity, "Designer estimate quantity");
        text(quantity.code, "Designer quantity code");
        text(quantity.unit, "Designer quantity unit");
        text(quantity.calcId, "Designer quantity calculation reference");
        if (
          typeof quantity.value !== "number" ||
          !Number.isFinite(quantity.value) ||
          quantity.value < 0 ||
          !["geometry-derived", "construction-assumption"].includes(quantity.basis as string)
        )
          throw new RangeError("Designer quantities require a finite value and explicit geometry-derived or construction-assumption basis.");
      }
    }
  }
  if (snapshot.materials.status === "available") {
    if (
      !Array.isArray(snapshot.materials.value) ||
      snapshot.materials.value.length > 500
    )
      throw new RangeError("Materials must be a bounded list.");
    const materialIds = new Set<string>();
    for (const material of snapshot.materials.value) {
      object(material, "Material selection");
      for (const key of [
        "id",
        "name",
        "category",
        "manufacturer",
        "sku",
        "description",
      ] as const)
        text(material[key], `Material ${key}`);
      if (materialIds.has(material.id))
        throw new RangeError("Duplicate material selection.");
      materialIds.add(material.id);
      if (material.assemblyReference !== null)
        text(material.assemblyReference, "Material assembly reference");
      if (material.image !== undefined) {
        object(material.image, "Material image");
        text(material.image.url, "Material image URL");
        text(material.image.provenance, "Material image provenance");
        if (!/^[a-f0-9]{64}$/.test(material.image.sha256))
          throw new RangeError("Material images require a content hash.");
      }
    }
  }
  if (snapshot.takeoff.status === "available")
    object(snapshot.takeoff.value, "Takeoff snapshot");
  if (snapshot.bom.status === "available")
    object(snapshot.bom.value, "BOM snapshot");
  if (snapshot.pricing.status === "available")
    object(snapshot.pricing.value, "Pricing snapshot");
}

export function assessProposalReadiness(
  snapshot: ProposalSnapshot,
  requested: ProposalRequestType,
  authorized: boolean,
): ProposalValidationReceipt {
  const issues: ProposalValidationReceipt["issues"] = [];
  const add = (code: string, message: string, critical: boolean) =>
    issues.push({ code, message, critical });
  if (!authorized)
    add("authorization", "Authorized opportunity access is required.", true);
  if (!["preliminary", "contract-ready"].includes(requested))
    add(
      "proposal-type",
      "Choose preliminary or contract-ready generation.",
      true,
    );
  try {
    validateSnapshotShape(snapshot);
  } catch (error) {
    add(
      "snapshot-invalid",
      error instanceof Error ? error.message : "Invalid source snapshot.",
      true,
    );
    return { state: "Blocked", requested, issues };
  }
  const asOf = dateValue(snapshot.createdAt, "Snapshot timestamp");
  for (const key of [
    "design",
    "takeoff",
    "bom",
    "materials",
    "pricing",
    "financial",
  ] as const) {
    const source = snapshot[key];
    if (source.status === "unavailable")
      add(`${key}-unavailable`, source.reason, false);
    else {
      if (!source.verified)
        add(
          `${key}-unverified`,
          `${key} source requires explicit verification.`,
          false,
        );
      if (
        (source.reference.effectiveFrom &&
          asOf <
            dateValue(
              source.reference.effectiveFrom,
              "Source effective-from date",
            )) ||
        (source.reference.effectiveTo &&
          asOf >
            dateValue(
              source.reference.effectiveTo,
              "Source effective-to date",
              true,
            ))
      )
        add(
          `${key}-expired`,
          `${key} source is outside its effective dates. Resolve a current source before generation.`,
          true,
        );
    }
  }
  if (
    snapshot.design.status === "available" &&
    !snapshot.design.value.measurementsVerified
  )
    add(
      "design-measurements",
      "Verify source dimensions before contract-ready generation.",
      false,
    );
  if (
    snapshot.design.status === "available" &&
    snapshot.design.value.geometry === null
  )
    add("design-geometry", "Measured design geometry is unavailable.", false);
  if (!snapshot.scope.inclusions.length)
    add(
      "scope-missing",
      "Document construction inclusions before contract-ready generation.",
      false,
    );
  if (!snapshot.assets.fonts.length)
    add(
      "fonts-missing",
      "Pin the rendering fonts before contract-ready generation.",
      false,
    );
  if (
    snapshot.materials.status === "available" &&
    !snapshot.materials.value.length
  )
    add(
      "materials-empty",
      "Document selections or an explicitly verified not-applicable selection record.",
      false,
    );
  try {
    if (
      snapshot.design.status === "available" &&
      snapshot.design.reference.revision !== snapshot.design.value.revision
    )
      throw new RangeError(
        "The selected design revision does not match its pinned source reference.",
      );
    if (snapshot.takeoff.status === "available") {
      const evidence = snapshot.takeoff.value;
      if (
        typeof evidence.revision !== "string" ||
        !evidence.revision.trim() ||
        !Array.isArray(evidence.quantities) ||
        !evidence.quantities.length
      )
        add(
          "takeoff-evidence",
          "Provide revision-pinned calculated quantities with formula and validation evidence.",
          false,
        );
      else
        for (const item of evidence.quantities) {
          object(item, "Takeoff quantity");
          for (const key of [
            "code",
            "unit",
            "formula",
            "sourceRevision",
          ] as const)
            text(item[key], `Takeoff ${key}`);
          if (
            typeof item.quantity !== "number" ||
            !Number.isFinite(item.quantity) ||
            item.quantity < 0
          )
            throw new RangeError(
              "Takeoff quantities must be finite and non-negative.",
            );
          // Quantity sourceRevision names the selected design revision, not the takeoff run.
          if (
            snapshot.design.status === "available" &&
            item.sourceRevision !== snapshot.design.value.revision
          )
            throw new RangeError(
              "Takeoff quantity evidence does not match the selected design revision.",
            );
          if (item.validationStatus !== "validated")
            add(
              "takeoff-validation",
              "Takeoff quantity validation is incomplete.",
              false,
            );
        }
    }
    if (snapshot.bom.status === "available") {
      const evidence = snapshot.bom.value;
      if (
        typeof evidence.revision !== "string" ||
        !evidence.revision.trim() ||
        !Array.isArray(evidence.lines) ||
        !evidence.lines.length
      )
        add(
          "bom-evidence",
          "Provide a revision-pinned BOM with versioned assembly evidence.",
          false,
        );
      else
        for (const item of evidence.lines) {
          object(item, "BOM line");
          for (const key of [
            "id",
            "description",
            "unit",
            "assemblyVersion",
            "sourceRevision",
          ] as const)
            text(item[key], `BOM ${key}`);
          if (
            typeof item.quantity !== "number" ||
            !Number.isFinite(item.quantity) ||
            item.quantity < 0
          )
            throw new RangeError(
              "BOM quantities must be finite and non-negative.",
            );
          // BOM sourceRevision names the takeoff revision whose quantities produced the line.
          if (
            snapshot.takeoff.status === "available" &&
            typeof snapshot.takeoff.value.revision === "string" &&
            snapshot.takeoff.value.revision.trim() &&
            item.sourceRevision !== snapshot.takeoff.value.revision
          )
            throw new RangeError(
              "BOM quantity evidence does not match the selected takeoff revision.",
            );
        }
    }
    if (snapshot.pricing.status === "available") {
      const evidence = snapshot.pricing.value;
      if (!Array.isArray(evidence.records) || !evidence.records.length)
        add(
          "price-evidence",
          "Provide effective-dated supplier records or documented verified pricing inputs.",
          false,
        );
      else
        for (const item of evidence.records) {
          object(item, "Price record");
          text(item.id, "Price identity");
          object(item.amount, "Price amount");
          currency(item.amount.currency);
          moneyValue(
            item.amount as unknown as Money,
            item.amount.currency,
            "Price amount",
          );
          sourceReference(item.source as ProposalSourceReference);
          const source = item.source as ProposalSourceReference;
          if (!source.effectiveFrom)
            add(
              "price-effective-date",
              "Pin each price effective date before contract-ready generation.",
              false,
            );
          if (
            (source.effectiveFrom &&
              asOf < dateValue(source.effectiveFrom, "Price effective-from")) ||
            (source.effectiveTo &&
              asOf > dateValue(source.effectiveTo, "Price effective-to", true))
          )
            throw new RangeError(
              "A supplier price record is outside its effective dates.",
            );
        }
    }
  } catch (error) {
    add(
      "source-evidence-invalid",
      error instanceof Error ? error.message : "Invalid source evidence.",
      true,
    );
  }
  if (snapshot.financial.status === "available") {
    try {
      calculateProposalFinancials(snapshot.financial.value);
      const allowanceLines = snapshot.financial.value.lines.filter(
        (line) => line.kind === "allowance",
      );
      const references = snapshot.scope.allowances.map(
        (allowance) => allowance.financialLineId,
      );
      if (
        references.some(
          (id) => id === null || !allowanceLines.some((line) => line.id === id),
        ) ||
        new Set(references).size !== references.length ||
        allowanceLines.some((line) => !references.includes(line.id))
      )
        throw new RangeError(
          "Scope allowances must map one-to-one to financial allowance lines; never add an allowance twice.",
        );
      for (const line of snapshot.financial.value.lines) {
        if (
          (line.source.effectiveFrom &&
            asOf <
              dateValue(
                line.source.effectiveFrom,
                "Cost effective-from date",
              )) ||
          (line.source.effectiveTo &&
            asOf >
              dateValue(
                line.source.effectiveTo,
                "Cost effective-to date",
                true,
              ))
        )
          throw new RangeError(
            "A cost-line price is outside its effective dates.",
          );
      }
    } catch (error) {
      add(
        "financial-invalid",
        error instanceof Error ? error.message : "Invalid financial input.",
        true,
      );
    }
  }
  const state =
    issues.some((issue) => issue.critical) ||
    (requested === "contract-ready" && issues.length > 0)
      ? "Blocked"
      : issues.length
        ? "Preliminary"
        : "Ready";
  return { state, requested, issues };
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
/** Requires an explicit authorization result from the application; this function never authorizes an object itself. */
export async function createProposalSnapshot(
  input: ProposalSnapshot,
  options: { requested: ProposalRequestType; authorized: boolean },
): Promise<{
  snapshot: ProposalSnapshot;
  contentHash: string;
  validation: ProposalValidationReceipt;
}> {
  const validation = assessProposalReadiness(
    input,
    options.requested,
    options.authorized,
  );
  if (validation.state === "Blocked")
    throw new RangeError(
      validation.issues.map((issue) => issue.message).join(" "),
    );
  const canonical = canonicalProposalJson(input);
  const snapshot = deepFreeze(JSON.parse(canonical) as ProposalSnapshot);
  const platform = globalThis as unknown as {
    TextEncoder: new () => { encode(value: string): Uint8Array };
    crypto: {
      subtle: {
        digest(algorithm: string, value: Uint8Array): Promise<ArrayBuffer>;
      };
    };
  };
  const digest = await platform.crypto.subtle.digest(
    "SHA-256",
    new platform.TextEncoder().encode(canonical),
  );
  const contentHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return {
    snapshot,
    contentHash,
    validation: deepFreeze(
      JSON.parse(
        canonicalProposalJson(validation),
      ) as ProposalValidationReceipt,
    ),
  };
}

function validateProposalGeometry(
  value: unknown,
): asserts value is Record<string, unknown> {
  object(value, "Design geometry");
  if (value.schemaVersion !== 1 || !["ft", "m"].includes(value.unit as string))
    throw new RangeError("Unsupported measured geometry schema or unit.");
  const dimension = (value: unknown, positive: boolean) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    (positive ? value > 0 : value >= 0) &&
    value <= 10000;
  if (
    !dimension(value.length, true) ||
    !dimension(value.width, true) ||
    !Array.isArray(value.profile) ||
    !value.profile.length ||
    value.profile.length > 256
  )
    throw new RangeError(
      "Measured geometry requires finite dimensions and a bounded depth profile.",
    );
  let length = 0,
    previousEnd: number | null = null;
  for (const part of value.profile) {
    object(part, "Depth profile segment");
    if (
      !dimension(part.length, true) ||
      !dimension(part.startDepth, false) ||
      !dimension(part.endDepth, false)
    )
      throw new RangeError("Depth profile dimensions are invalid.");
    const start = part.startDepth as number,
      end = part.endDepth as number;
    if (
      previousEnd !== null &&
      Math.abs(start - previousEnd) > Math.max(1, start, previousEnd) * 1e-10
    )
      throw new RangeError("Depth profile must be continuous.");
    previousEnd = end;
    length += part.length as number;
  }
  if (
    Math.abs(length - (value.length as number)) >
    Math.max(1, value.length as number) * 1e-10
  )
    throw new RangeError("Depth profile lengths must equal the design length.");
}
function customerGeometry(
  input: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (
    !input ||
    !["ft", "m"].includes(input.unit as string) ||
    typeof input.length !== "number" ||
    typeof input.width !== "number" ||
    !Number.isFinite(input.length) ||
    !Number.isFinite(input.width) ||
    input.length <= 0 ||
    input.width <= 0
  )
    return null;
  const geometry: Record<string, unknown> = {
    schemaVersion: 1,
    unit: input.unit,
    length: input.length,
    width: input.width,
  };
  if (Array.isArray(input.profile))
    geometry.profile = input.profile.map((value) => {
      object(value, "Depth profile");
      return {
        length: value.length,
        startDepth: value.startDepth,
        endDepth: value.endDepth,
      };
    });
  return geometry;
}
/** Narrow customer projection: never serialize internal financial/source records directly. */
export function customerProposalView(
  snapshot: ProposalSnapshot,
): CustomerProposalDocument {
  const readiness = assessProposalReadiness(snapshot, "preliminary", true);
  if (readiness.state === "Blocked")
    throw new RangeError("Cannot project an invalid proposal snapshot.");
  const design: CustomerProposalDocument["design"] =
    snapshot.design.status === "unavailable"
      ? { status: "unavailable", reason: snapshot.design.reason }
      : {
          status: "available",
          value: {
            id: snapshot.design.value.id,
            revision: snapshot.design.value.revision,
            title: snapshot.design.value.title,
            description: snapshot.design.value.description,
            measurementsVerified: snapshot.design.value.measurementsVerified,
            geometry: customerGeometry(snapshot.design.value.geometry),
          },
        };
  const materials: CustomerProposalDocument["materials"] =
    snapshot.materials.status === "unavailable"
      ? { status: "unavailable", reason: snapshot.materials.reason }
      : {
          status: "available",
          value: snapshot.materials.value.map((material) => ({
            id: material.id,
            name: material.name,
            category: material.category,
            manufacturer: material.manufacturer,
            description: material.description,
            assemblyReference: material.assemblyReference,
            ...(material.image
              ? {
                  image: {
                    url: material.image.url,
                    provenance: material.image.provenance,
                    sha256: material.image.sha256,
                  },
                }
              : {}),
          })),
        };
  let investment: CustomerProposalDocument["investment"] = null;
  if (snapshot.financial.status === "available") {
    const amounts = calculateProposalFinancials(snapshot.financial.value);
    investment = {
      currency: amounts.currency,
      estimatedCustomerTotal: amounts.estimatedCustomerTotal,
    };
    if (snapshot.financial.value.terms.disclosure === "summary") {
      const customerCategory = (kind: ProposalCostKind, signed = false) =>
        resultMoney(
          snapshot.financial.status === "available"
            ? snapshot.financial.value.lines
                .filter((line) => line.kind === kind && line.reimbursable)
                .reduce(
                  (sum, line) => sum + BigInt(line.amount.amountMinor),
                  BigInt(0),
                )
            : BigInt(0),
          amounts.currency,
          signed,
        );
      investment.summary = {
        estimatedDirectCosts: customerCategory("direct"),
        allowances: customerCategory("allowance"),
        customerReimbursables: amounts.customerReimbursables,
        builderFee: amounts.builderFee,
        taxes: amounts.taxes,
        changeOrders: customerCategory("change-order", true),
      };
    }
  }
  const projected: CustomerProposalDocument = {
    schemaVersion: 1,
    createdAt: snapshot.createdAt,
    customer: { id: snapshot.customer.id, name: snapshot.customer.name },
    opportunity: {
      id: snapshot.opportunity.id,
      title: snapshot.opportunity.title,
    },
    expiresAt: snapshot.expiresAt,
    design,
    materials,
    scope: {
      inclusions: [...snapshot.scope.inclusions],
      exclusions: [...snapshot.scope.exclusions],
      allowances: snapshot.scope.allowances.map((allowance) => ({
        id: allowance.id,
        description: allowance.description,
        qualification: allowance.qualification,
      })),
    },
    investment,
    assets: snapshot.assets,
    notices: [
      ...(readiness.state === "Preliminary"
        ? [
            "Preliminary, nonbinding proposal. Missing information and assumptions require review.",
          ]
        : []),
      ...readiness.issues.map((issue) => issue.message),
      "Customer acknowledgment is not a signed construction contract. No schedule or contractual execution is implied.",
    ],
  };
  return deepFreeze(
    JSON.parse(canonicalProposalJson(projected)) as CustomerProposalDocument,
  );
}

export function assertProposalTransition(
  from: ProposalWorkflowState,
  to: ProposalWorkflowState,
  context: {
    role: "admin" | "manager" | "member" | "customer";
    currentVersionId: string;
    expectedVersionId: string;
    customerAuthorized: boolean;
    readiness: "Ready" | "Preliminary" | "Blocked";
    expiresAt: string | null;
    now: string;
  },
): void {
  if (
    !context.currentVersionId ||
    context.currentVersionId !== context.expectedVersionId
  )
    throw new RangeError("The exact current proposal version is required.");
  const now = dateValue(context.now, "Transition timestamp");
  const expired =
    context.expiresAt !== null &&
    now >= dateValue(context.expiresAt, "Proposal expiration", true);
  if (context.readiness === "Blocked")
    throw new RangeError("Blocked proposals cannot advance.");
  if (from === "expired" || from === "superseded")
    throw new RangeError(
      "Expired or superseded proposal versions are read-only.",
    );
  const staff = context.role === "admin" || context.role === "manager";
  // Explicit staff expiration revokes customer access, even without a preset expiry.
  if (to === "expired") {
    if (!staff || !["approved", "shared", "customer-review"].includes(from))
      throw new RangeError(
        "Only a manager or administrator can expire an approved or shared proposal.",
      );
    return;
  }
  if (expired) throw new RangeError("Proposal has expired.");
  const permitted: Partial<
    Record<ProposalWorkflowState, ProposalWorkflowState[]>
  > = {
    draft: ["internal-review"],
    "internal-review": ["draft", "approved"],
    approved: ["shared", "superseded"],
    shared: ["customer-review", "superseded"],
    "customer-review": [
      "accepted",
      "revision-requested",
      "declined",
      "superseded",
    ],
    accepted: ["superseded"],
    "revision-requested": ["superseded"],
    declined: ["superseded"],
  };
  if (!permitted[from]?.includes(to))
    throw new RangeError(
      "Proposal transition requires the preceding explicit review step.",
    );
  const customerAction =
    (from === "shared" && to === "customer-review") ||
    (from === "customer-review" &&
      ["accepted", "revision-requested", "declined"].includes(to));
  if (customerAction) {
    if (context.role !== "customer" || !context.customerAuthorized)
      throw new RangeError(
        "Authorized customer access is required for this response.",
      );
  } else if (!staff)
    throw new RangeError(
      "A manager or administrator must perform this proposal action.",
    );
}
