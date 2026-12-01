// Test-only helpers for asserting what a homeowner can read in a proposal.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  type PDFObject,
} from "pdf-lib";
import {
  assessProposalReadiness,
  PROPOSAL_ACKNOWLEDGMENT_NOTICE,
  ProposalInputError,
  validateProposalGeometry,
  type ProposalSnapshot,
} from "../../../packages/domain/src/proposal";
import {
  emptyEstimateDraft,
  estimateToProposalInputs,
} from "../../../packages/domain/src/estimate-draft";

/** Internal workflow, validation, provenance and technical wording a homeowner must never read. */
export const FORBIDDEN_CUSTOMER_PHRASES = [
  "READY FOR AUTHORIZED REVIEW",
  "Authorized customer estimate",
  "Provenance",
  "retained with",
  "retained in this",
  "source information",
  "source dimensions",
  "qualification date",
  "architectural proposal",
  "customer reimbursable",
  "Customer reimbursable",
  "Snapshot",
  "renderer",
  "apex-proposal-vector",
  "Generated 20",
  "invented",
  "unverified",
  "not construction-ready",
  "construction-ready",
  "not yet verified",
  "No verified",
  "unavailable",
  "Measured geometry",
  "validation",
  "Link the project property",
  "Missing information and assumptions",
  "Review expires",
  "contractual qualifications",
  "contentHash",
  "Estimated reimbursable cost",
  "Builder fee",
  "has not been entered yet",
  "estimator",
  "Not applicable",
];

/**
 * The whole markup a homeowner's browser or screen reader receives, attributes, aria labels
 * and SVG text included; only styles, scripts and embedded data (fonts, logo) are removed.
 */
export function customerMarkup(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/data:[a-z/+-]+;base64,[A-Za-z0-9+/=]+/g, "data:");
}

/** The text a person reads in a browser: no markup, styles, scripts or attributes. */
export function visibleHtmlText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Every phrase and 64-character hex string a homeowner should not see in `text`. */
export function customerTextProblems(text: string): string[] {
  const flat = text.replace(/\s+/g, " ");
  return [
    ...[...FORBIDDEN_CUSTOMER_PHRASES, ...INTERNAL_MESSAGES].filter((phrase) =>
      flat.toLowerCase().includes(phrase.toLowerCase()),
    ),
    ...(/[a-f0-9]{64}/i.test(flat) ? ["64-character hex string"] : []),
  ];
}

function cmapOf(source: string): Map<number, string> {
  const map = new Map<number, string>();
  const text = (hex: string) =>
    String.fromCodePoint(
      ...(hex.match(/.{4}/g) ?? []).map((unit) => parseInt(unit, 16)),
    );
  for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g))
      map.set(parseInt(m[1], 16), text(m[2]));
  for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const m of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g,
    )) {
      const first = parseInt(m[1], 16),
        last = parseInt(m[2], 16),
        base = parseInt(m[3], 16);
      for (let code = first; code <= last; code++)
        map.set(code, String.fromCodePoint(base + code - first));
    }
  return map;
}

/** Readable text of each PDF page, decoded through the embedded fonts' own glyph maps. */
export async function extractPdfPages(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes);
  const decode = (object: PDFObject | undefined) => {
    if (!(object instanceof PDFRawStream))
      throw new TypeError("Expected a stream");
    return new TextDecoder().decode(decodePDFRawStream(object).decode());
  };
  return pdf.getPages().map((page) => {
    const fonts = new Map<string, Map<number, string>>();
    const resources = page.node.Resources()!;
    const fontDict = resources.lookup(PDFName.of("Font"), PDFDict);
    for (const [name, ref] of fontDict.entries()) {
      const font = pdf.context.lookup(ref, PDFDict);
      const unicode = font.get(PDFName.of("ToUnicode"));
      if (unicode)
        fonts.set(name.asString(), cmapOf(decode(pdf.context.lookup(unicode))));
    }
    const contents = page.node.Contents();
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((ref) => decode(pdf.context.lookup(ref)))
        : [decode(contents)];
    let current = new Map<number, string>();
    const lines: string[] = [];
    for (const match of streams
      .join("\n")
      .matchAll(/(\/[^\s]+) [\d.]+ Tf|<([0-9a-fA-F]+)> Tj/g)) {
      if (match[1]) current = fonts.get(match[1]) ?? new Map();
      else
        lines.push(
          (match[2].match(/.{4}/g) ?? [])
            .map((code) => current.get(parseInt(code, 16)) ?? "")
            .join(""),
        );
    }
    return lines.join("\n");
  });
}

const ref = {
  module: "manual-verified",
  recordId: "quote-1",
  revision: "1",
  provenance: "Fictional independent test quote",
  effectiveFrom: "2026-01-01",
  effectiveTo: "2026-12-31",
};
const usd = (amountMinor: number) => ({
  currency: "USD" as const,
  amountMinor,
});
const available = <T>(value: T, verified = true) => ({
  status: "available" as const,
  value,
  reference: ref,
  verified,
});
/** A complete, valid snapshot: the starting point that bad inputs are derived from. */
export function validSnapshot(): ProposalSnapshot {
  const line = (
    id: string,
    kind: "direct" | "allowance" | "tax",
    amount: number,
  ) => ({
    id,
    scopeId: id,
    description: `Fictional ${id}`,
    kind,
    amount: usd(amount),
    reimbursable: true,
    source: ref,
  });
  return {
    schemaVersion: 1,
    createdAt: "2026-06-01T00:00:00.000Z",
    customer: { id: "customer-1", name: "Fictional homeowner" },
    opportunity: { id: "opportunity-1", title: "Fictional pool" },
    site: { propertyId: "property-1", label: "", address: "1 Fictional Way" },
    design: available({
      id: "design-1",
      revision: "1",
      title: "Measured design",
      description: "Customer supplied narrative",
      sourceReference: "Fixture plan",
      measurementsVerified: true,
      geometry: {
        schemaVersion: 1,
        unit: "ft",
        length: 20,
        width: 10,
        profile: [{ length: 20, startDepth: 4, endDepth: 4 }],
      },
    }),
    takeoff: available({
      revision: "1",
      quantities: [
        {
          code: "water-volume",
          quantity: 800,
          unit: "ft3",
          formula: "20x10x4",
          sourceRevision: "1",
          validationStatus: "validated",
        },
      ],
    }),
    bom: available({
      revision: "1",
      lines: [
        {
          id: "shell",
          description: "Specified shell",
          quantity: 1,
          unit: "assembly",
          assemblyVersion: "shell-v1",
          sourceRevision: "1",
        },
      ],
    }),
    materials: available([
      {
        id: "finish",
        name: "Finish",
        category: "interior",
        manufacturer: "Maker",
        sku: "SKU",
        description: "Texture",
        assemblyReference: "finish-v1",
      },
    ]),
    pricing: available({
      records: [{ id: "price", amount: usd(100000), source: ref }],
    }),
    financial: available({
      currency: "USD" as const,
      lines: [
        line("direct", "direct", 100000),
        line("allowance", "allowance", 20000),
        line("tax", "tax", 6000),
      ],
      terms: {
        id: "terms",
        revision: "1",
        sourceReference: "Fictional agreement",
        fee: {
          kind: "percentage" as const,
          basisCategories: ["direct" as const, "allowance" as const],
          rateBps: 1250,
        },
        disclosure: "summary" as const,
      },
      committed: null,
      actual: null,
      forecast: null,
    }),
    scope: {
      inclusions: ["Specified shell"],
      exclusions: ["Landscaping"],
      allowances: [
        {
          id: "finish",
          description: "Finish allowance",
          financialLineId: "allowance",
          qualification: "Reconciled to actual selection",
        },
      ],
    },
    assets: {
      rendererVersion: "proposal-v1",
      logo: { path: "/brand/logo", sha256: "a".repeat(64) },
      fonts: [{ path: "/fonts/montserrat", sha256: "b".repeat(64) }],
    },
    expiresAt: "2026-12-01T00:00:00.000Z",
  };
}

type Mutable = {
  [key: string]: any; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const badSnapshots: ((s: Mutable) => void)[] = [
  (s) => (s.design = { status: "unavailable", reason: "design unavailable" }),
  (s) => (s.takeoff = { status: "unavailable", reason: "takeoff unavailable" }),
  (s) => (s.bom = { status: "unavailable", reason: "bom unavailable" }),
  (s) =>
    (s.materials = { status: "unavailable", reason: "materials unavailable" }),
  (s) => (s.pricing = { status: "unavailable", reason: "pricing unavailable" }),
  (s) =>
    (s.financial = { status: "unavailable", reason: "financial unavailable" }),
  (s) => (s.design.verified = false),
  (s) => (s.takeoff.verified = false),
  (s) => (s.bom.verified = false),
  (s) => (s.materials.verified = false),
  (s) => (s.pricing.verified = false),
  (s) => (s.financial.verified = false),
  (s) => (s.design.value.measurementsVerified = false),
  (s) => (s.design.value.geometry = null),
  (s) => (s.site = null),
  (s) => (s.scope.inclusions = []),
  (s) => (s.assets.fonts = []),
  (s) => (s.materials.value = []),
  (s) =>
    (s.scope.allowances[0].qualification =
      "The qualification for this allowance has not been entered yet."),
  (s) => (s.scope.allowances[0].qualification = " "),
  (s) => (s.financial.value.lines[1].reimbursable = false),
  (s) => (s.financial.value.lines[2].reimbursable = false),
  (s) =>
    s.financial.value.lines.forEach((l: Mutable) => (l.reimbursable = false)),
  (s) => (s.scope.allowances = []),
  (s) => (s.scope.allowances[0].financialLineId = null),
  (s) => (s.takeoff.value.quantities = []),
  (s) => (s.takeoff.value.quantities[0].validationStatus = "draft"),
  (s) => (s.takeoff.value.quantities[0].sourceRevision = "2"),
  (s) => (s.takeoff.value.quantities[0].quantity = -1),
  (s) => (s.bom.value.lines = []),
  (s) => (s.bom.value.lines[0].sourceRevision = "9"),
  (s) => (s.design.reference.revision = "2"),
  (s) => (s.pricing.value.records = []),
  (s) => (s.pricing.value.records[0].source.effectiveFrom = undefined),
  (s) => (s.pricing.value.records[0].source.effectiveTo = "2026-01-02"),
  (s) => (s.financial.value.lines[0].source.effectiveTo = "2026-01-02"),
  (s) => (s.financial.reference.effectiveTo = "2026-01-02"),
  (s) => (s.design.reference.effectiveFrom = "2027-01-01"),
  (s) =>
    (s.design.value.geometry.profile = [
      { length: 5, startDepth: 4, endDepth: 4 },
    ]),
  (s) =>
    (s.financial.value.lines = [
      { ...s.financial.value.lines[0], amount: usd(0) },
    ]),
];
const badGeometries: Record<string, unknown>[] = [
  { schemaVersion: 2 },
  { schemaVersion: 1, unit: "ft", length: 20, width: -1, profile: [] },
  {
    schemaVersion: 1,
    unit: "ft",
    length: 20,
    width: 10,
    profile: [
      { length: 10, startDepth: 3, endDepth: 4 },
      { length: 10, startDepth: 9, endDepth: 9 },
    ],
  },
  {
    schemaVersion: 1,
    unit: "ft",
    length: 20,
    width: 10,
    profile: [{ length: 5, startDepth: 3, endDepth: 4 }],
  },
  {
    schemaVersion: 1,
    unit: "ft",
    length: 20,
    width: 10,
    profile: [{ length: 20, startDepth: -3, endDepth: 4 }],
  },
];

function domainSourceFile(name: string): string {
  for (const root of [".", "apps/web", "../.."]) {
    const path = join(process.cwd(), root, name);
    if (existsSync(path)) return path;
  }
  throw new Error(`Cannot find ${name} from ${process.cwd()}`);
}

/** Message-shaped string literals in the modules that produce staff-facing messages. */
function messageLiterals(): string[] {
  const found: string[] = [];
  for (const file of [
    "packages/domain/src/proposal.ts",
    "packages/domain/src/estimate-draft.ts",
    "apps/web/lib/server/proposal-sources.ts",
    "apps/web/lib/server/proposal-pricing.ts",
  ])
    for (const line of readFileSync(domainSourceFile(file), "utf8").split(
      "\n",
    )) {
      const trimmed = line.trim();
      if (/^(\/\/|\/\*|\*)/.test(trimmed)) continue;
      for (const match of trimmed.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) {
        const text = match[1].replace(/\\"/g, '"');
        if (text.length >= 30 && text.includes(" ") && /^[A-Z]/.test(text))
          found.push(text);
      }
    }
  return found;
}

/** Runs the real readiness, estimate and geometry code on bad inputs and returns every message. */
export function generatedInternalMessages(): string[] {
  const messages = new Set<string>();
  for (const bad of badSnapshots) {
    const snapshot = structuredClone(validSnapshot()) as Mutable;
    try {
      bad(snapshot);
    } catch {
      continue;
    }
    for (const requested of ["preliminary", "contract-ready"] as const)
      for (const authorized of [true, false])
        for (const issue of assessProposalReadiness(
          snapshot as ProposalSnapshot,
          requested,
          authorized,
        ).issues)
          messages.add(issue.message);
  }
  for (const geometry of badGeometries)
    try {
      validateProposalGeometry(geometry);
    } catch (error) {
      if (error instanceof ProposalInputError) messages.add(error.message);
    }
  const proposalInputs = estimateToProposalInputs(emptyEstimateDraft(), {
    estimateId: "estimate-1",
    version: 1,
    now: new Date("2026-06-01T00:00:00.000Z"),
    evidence: {},
  });
  for (const state of [
    proposalInputs.design,
    proposalInputs.takeoff,
    proposalInputs.bom,
    proposalInputs.materials,
    proposalInputs.pricing,
    proposalInputs.financial,
  ])
    if (state.status === "unavailable") messages.add(state.reason);
  for (const detail of proposalInputs.financialDetails) messages.add(detail);
  return [...messages];
}

function collectInternalMessages(): string[] {
  return [
    ...new Set([...generatedInternalMessages(), ...messageLiterals()]),
  ].filter((message) => message !== PROPOSAL_ACKNOWLEDGMENT_NOTICE);
}

/**
 * Every internal validation, notice and source-reason message the system can produce,
 * found by running the real code on bad inputs and by reading the message literals in the
 * modules that produce them. Nothing here is copied by hand: a message the domain adds is
 * picked up on the next run, and any homeowner output containing it fails.
 */
export const INTERNAL_MESSAGES: string[] = collectInternalMessages();
