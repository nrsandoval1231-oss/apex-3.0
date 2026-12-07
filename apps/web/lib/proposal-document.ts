import { formatProposalMoney } from "./proposal-money";
import {
  materialsArePreliminary,
  proposalDateLabel,
  proposalExpiryLabel,
  PROPOSAL_NO_SUBSTITUTES,
  PROPOSAL_PRELIMINARY_MATERIALS,
  proposalReferenceLabel,
  PROPOSAL_TO_BE_CONFIRMED,
} from "./proposal-labels";
import { PROPOSAL_TOTAL_LABEL } from "./proposal-investment";
import {
  detailsAsColumns,
  planGrows,
  proposalLayoutIsExact,
  proposalLayout,
  type ProposalBlock,
} from "./proposal-layout";
export { proposalDateLabel, proposalReferenceLabel };
export { formatProposalMoney } from "./proposal-money";
import { z } from "zod";
import {
  isProposalDate,
  PROPOSAL_ACKNOWLEDGMENT_NOTICE,
  proposalExpiryTime,
  PROPOSAL_LIMITS,
  ProposalInputError,
  validateProposalGeometry,
} from "../../../packages/domain/src/proposal";
import {
  bodyFont,
  headingFont,
  logo,
  planImage,
  serifFont,
  serifItalicFont,
} from "./proposal-assets";
import {
  buildPoolScene,
  DEFAULT_PROPOSAL_PALETTE,
  detectPoolFeatures,
  formatDimensions,
  PLAN_PAINTED_NOTE,
  planCaveat,
  primsToSvg,
  SWATCH_CATEGORY_LABELS,
  type PoolFeatures,
  type ProposalPalette,
  type SwatchCategory,
} from "./proposal-art";

// Bounds come from the domain so every snapshot the domain accepts can be rendered.
const text = (max: number = PROPOSAL_LIMITS.text) =>
  z.string().trim().min(1).max(max);
const list = <T extends z.ZodType>(item: T) =>
  z.array(item).max(PROPOSAL_LIMITS.list);
const date = z.string().refine(isProposalDate, "Use an ISO UTC date");
const dimension = z.number().finite().max(PROPOSAL_LIMITS.geometryDimension);
const minor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const signedMinor = z
  .number()
  .int()
  .min(Number.MIN_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
const profile = z
  .object({
    length: dimension.positive(),
    startDepth: dimension.nonnegative(),
    endDepth: dimension.nonnegative(),
  })
  .strict();
const geometry = z
  .object({
    schemaVersion: z.literal(1),
    unit: z.enum(["ft", "m"]),
    length: dimension.positive(),
    width: dimension.positive(),
    profile: z.array(profile).min(1).max(PROPOSAL_LIMITS.geometrySegments),
  })
  .strict()
  .superRefine((plan, ctx) => {
    // The domain owns continuity and length tolerances; never a second, stricter rule.
    try {
      validateProposalGeometry(plan);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        message:
          error instanceof ProposalInputError
            ? error.message
            : "Measured geometry is invalid",
      });
    }
  });
const schema = z
  .object({
    schemaVersion: z.literal(1),
    id: text(120),
    version: z.number().int().positive(),
    createdAt: date,
    expiresAt: date.nullable(),
    customerName: text(),
    title: text(),
    // Optional so documents stored before properties existed still parse.
    siteAddress: text().nullable().optional(),
    readiness: z.enum(["ready", "preliminary"]),
    // The materials source was verified, so these selections are not preliminary even when
    // something else is. Optional so documents stored before it existed render as before.
    materialsVerified: z.boolean().optional(),
    disclosures: list(text()),
    vision: text(),
    design: z
      .object({
        title: text(),
        description: text(),
        dimensionsVerified: z.boolean(),
        geometry: geometry.optional(),
      })
      .nullable(),
    materials: list(
      z.object({
        name: text(),
        description: text(),
        productReference: text().optional(),
        provenance: text().optional(),
        // True only for the estimator's confirmed "no product selections apply" record.
        noneApply: z.boolean().optional(),
      }),
    ),
    scope: z.object({
      inclusions: list(text()),
      exclusions: list(text()),
      // "description — qualification": two domain texts and a separator.
      allowances: list(text(2 * PROPOSAL_LIMITS.text + 40)),
    }),
    investment: z
      .object({
        currency: z.enum(["USD", "CAD", "EUR", "GBP"]),
        rows: z
          .array(z.object({ label: text(), amountMinor: signedMinor }))
          .min(1)
          .max(30),
        totalMinor: minor,
        // Plain-English cautions about the estimate (an uncounted tax, an unverified price).
        notes: list(text()).optional(),
      })
      .nullable(),
    nextSteps: z.array(text()).min(1).max(30),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .superRefine((document, ctx) => {
    if (document.readiness === "preliminary" && !document.disclosures.length)
      ctx.addIssue({
        code: "custom",
        message: "Preliminary proposals require a nonbinding disclosure",
      });
    if (
      document.expiresAt &&
      isProposalDate(document.expiresAt) &&
      proposalExpiryTime(document.expiresAt) < Date.parse(document.createdAt)
    )
      ctx.addIssue({
        code: "custom",
        message: "Proposal expiration precedes creation",
      });
    if (document.investment) {
      const sum = document.investment.rows.reduce(
        (total, row) => total + BigInt(row.amountMinor),
        BigInt(0),
      );
      if (sum !== BigInt(document.investment.totalMinor))
        ctx.addIssue({
          code: "custom",
          message: "Customer investment rows must reconcile with the total",
        });
    }
  });
export type ProposalDocument = z.infer<typeof schema>;
export type ProposalGeometry = z.infer<typeof geometry>;
/** Strip unknown/internal fields recursively; renderers consume only this customer allowlist. */
export function createProposalDocument(value: unknown): ProposalDocument {
  return schema.parse(value);
}
export function validateProposalDocument(value: unknown): ProposalDocument {
  return createProposalDocument(value);
}
export const PROPOSAL_PRELIMINARY_NOTICE =
  "This is a preliminary, nonbinding proposal. Some information may be missing, and details and assumptions are still being confirmed with your APEX team.";
export const PROPOSAL_PRELIMINARY_PLAN_LABEL =
  "Preliminary plan, not for construction";
export {
  PROPOSAL_ACKNOWLEDGMENT_NOTICE,
  PROPOSAL_NO_SUBSTITUTES,
  PROPOSAL_PRELIMINARY_MATERIALS,
  PROPOSAL_TO_BE_CONFIRMED,
};
/** Customer-visible notices for a readiness; the only text a homeowner sees as a disclosure. */
export function proposalCustomerDisclosures(
  readiness: ProposalDocument["readiness"],
): string[] {
  return readiness === "preliminary"
    ? [PROPOSAL_PRELIMINARY_NOTICE, PROPOSAL_ACKNOWLEDGMENT_NOTICE]
    : [PROPOSAL_ACKNOWLEDGMENT_NOTICE];
}
/** Footer line shared by the browser and PDF renderers. */
export function proposalFooterLabel(
  d: Pick<ProposalDocument, "version" | "contentHash" | "createdAt">,
): string {
  return `${proposalReferenceLabel(d)} · Prepared ${proposalDateLabel(d.createdAt)} (UTC)`;
}
/** Header label shared by the browser and PDF renderers. */
export function proposalStatusLabel(
  d: Pick<ProposalDocument, "version" | "readiness">,
): { line1: string; line2: string } {
  return {
    line1:
      d.readiness === "preliminary"
        ? "Preliminary, nonbinding proposal"
        : "Your proposal",
    line2: `Version ${d.version}`,
  };
}
const depthWords = (geometry: ProposalGeometry) => {
  const unit = geometry.unit,
    parts = geometry.profile.map((s) =>
      s.startDepth === s.endDepth
        ? `${s.length} ${unit} at ${s.startDepth} ${unit} deep`
        : `${s.length} ${unit} sloping from ${s.startDepth} ${unit} to ${s.endDepth} ${unit} deep`,
    );
  if (parts.length === 1) {
    const s = geometry.profile[0];
    return s.startDepth === s.endDepth
      ? `Depth: ${s.startDepth} ${unit} throughout.`
      : `Depth: slopes from ${s.startDepth} ${unit} to ${s.endDepth} ${unit} along the ${s.length} ${unit} length.`;
  }
  return `Depth, from one end to the other: ${parts.join(", then ")}.`;
};
export { PROPOSAL_TOTAL_LABEL };
/** Shown instead of a selection list while the proposal names no selections. */
export const PROPOSAL_MATERIALS_PENDING =
  "Material selections will be confirmed with your APEX designer.";
/** A photograph of a selection. None exist yet; the tile appears only when one is supplied. */
export type ProposalPhoto = { src: string; alt: string };
/** One real selection, set as an editorial entry. Nothing here is ever invented. */
export type ProposalEntry = {
  /** Small-caps category read from the selection's own words ("Selection" when it names none). */
  category: string;
  name: string;
  spec: string;
  photo: ProposalPhoto | null;
};
export type ProposalRenderOptions = {
  /** Photographs by selection position, aligned with the document's materials. */
  photos?: readonly (ProposalPhoto | null | undefined)[];
};
/** A photo is drawn only from an embedded raster image; anything else is dropped. */
// Photos are drawn by the browser document only (the PDF skips them) and are not part of the
// snapshot content hash, so they are capped and limited to embedded raster images.
const MAX_PHOTO_SOURCE = 400_000;
const photoSource =
  /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const safeProposalPhoto = (
  photo: ProposalPhoto | null | undefined,
): ProposalPhoto | null =>
  photo &&
  photo.src.length <= MAX_PHOTO_SOURCE &&
  photoSource.test(photo.src) &&
  photo.alt.trim()
    ? photo
    : null;
/** The cover headline. One constant so the wording is easy to change; the accent is set in italic. */
export const PROPOSAL_HEADLINE = {
  lead: "Your ",
  accent: "Private Retreat",
} as const;
export type ProposalPages = {
  vision: {
    subtitle: string;
    preparedFor: string;
    title: string;
    site: string;
    status: string;
    vision: string;
    design: string[];
    plan: {
      geometry: ProposalGeometry;
      preliminary: boolean;
      features: PoolFeatures;
      /** A pool with a spa and a shelf is shown as the painted illustration. */
      raster: boolean;
      dimensions: string;
    } | null;
  };
  details: {
    eyebrow: string;
    title: string;
    intro: string[];
    entries: ProposalEntry[];
    lists: { title: string; items: string[] }[];
  };
  investment: {
    eyebrow: string;
    title: string;
    paragraphs: string[];
    investment: ProposalDocument["investment"];
    terms: string[];
    nextSteps: string[];
    disclosures: string[];
  };
};
const CATEGORY_PATTERNS: [SwatchCategory, (text: string) => boolean][] = [
  [
    "accents",
    (t) =>
      /\b(?:pergolas?|boulders?|fire bowls?|sheer descents?|spillways?|lights?|lighting|lamps?|luminaires?)\b/i.test(
        t,
      ) || /\bLED\b/.test(t),
  ],
  ["coping", (t) => /\b(?:coping|bullnose)\b/i.test(t)],
  ["waterline", (t) => /\b(?:tiles?|mosaics?|waterline|porcelain)\b/i.test(t)],
  ["decking", (t) => /\b(?:decking|pavers?|patio|flagstone)\b/i.test(t)],
  [
    "interior",
    (t) =>
      /\b(?:plaster|pebble|finish|finishes|quartz|interior|aggregate|marcite)\b/i.test(
        t,
      ),
  ],
];
/**
 * The category a selection belongs to, read from its name first and its description only
 * when the name names none; null when neither does. "Deck jets" are not decking.
 */
export function materialCategory(m: {
  name: string;
  description: string;
}): SwatchCategory | null {
  for (const words of [m.name, m.description]) {
    const text = words.replace(/\bdeck jets?\b/gi, " ");
    const hit = CATEGORY_PATTERNS.find(([, test]) => test(text));
    if (hit) return hit[0];
  }
  return null;
}
/**
 * The pool's features come only from the scope's inclusions and the selected material
 * names, never from the vision or title, so a sentence of marketing prose draws nothing.
 */
export function proposalPoolFeatures(d: ProposalDocument): PoolFeatures {
  return detectPoolFeatures([
    ...d.scope.inclusions,
    ...d.materials.map((m) => m.name),
  ]);
}
/** The painted illustration stands in for the drawn plan when the pool has a spa and a shelf. */
export const usesPaintedPlan = (features: PoolFeatures) =>
  features.spa && features.shelf;
// The painted picture shows a pergola, sheer descents, a dining set and loungers. When the
// scope rules any of that out, only the drawn plan (which shows none of it) is honest.
const PAINTED_EXTRAS =
  /\b(?:pergolas?|sheer descents?|water features?|fountains?|(?:outdoor )?furniture|dining (?:sets?|tables?)|loungers?|shade structures?|ramadas?|cabanas?|arbors?|patio furniture)\b/i;
/** Alt text for the painted illustration, which is generic and not this pool's layout. */
export const PLAN_PAINTED_ALT =
  "Representative illustration of a pool with a spa and sun shelf; not your pool's layout.";
/**
 * One shared content model drives browser and PDF; no re-computed financial
 * values. The palette is internal for now; the coming catalog will pass the chosen one.
 */
export function proposalPages(
  value: ProposalDocument,
  // Kept so every renderer shares one call shape; the page model no longer depends on it.
  _palette: ProposalPalette = DEFAULT_PROPOSAL_PALETTE,
  options: ProposalRenderOptions = {},
): ProposalPages {
  const d = validateProposalDocument(value),
    preliminary = d.readiness === "preliminary";
  const geometry = d.design?.geometry,
    verified = d.design?.dimensionsVerified,
    geometryText = geometry
      ? `${verified ? "Dimensions" : "Preliminary dimensions, not for construction"}: ${formatDimensions(geometry)}. ${depthWords(geometry)}${verified ? "" : " Final dimensions will be confirmed with your APEX team."}`
      : `Dimensions: ${PROPOSAL_TO_BE_CONFIRMED}`;
  const tbc = (items: string[]) =>
    items.length ? items : [PROPOSAL_TO_BE_CONFIRMED];
  const lists = [
    { title: "Included", items: tbc(d.scope.inclusions) },
    ...(preliminary || d.scope.exclusions.length
      ? [{ title: "Not included", items: tbc(d.scope.exclusions) }]
      : []),
    ...(preliminary || d.scope.allowances.length
      ? [{ title: "Allowances", items: tbc(d.scope.allowances) }]
      : []),
  ];
  // The estimator's confirmed record (or its form in an earlier renderer's document).
  const noneApply = d.materials.some(
    (m) =>
      m.noneApply || m.name === "No product selections apply to this proposal",
  );
  const entries: ProposalEntry[] = d.materials.map((m, i) => {
    const category = materialCategory(m);
    return {
      category: category ? SWATCH_CATEGORY_LABELS[category] : "Selection",
      name: m.name,
      spec: [
        m.description,
        ...(m.productReference
          ? [`Product reference: ${m.productReference}`]
          : []),
        ...(m.provenance ? [`Manufacturer: ${m.provenance}`] : []),
      ].join(" · "),
      photo: safeProposalPhoto(options.photos?.[i]),
    };
  });
  return {
    vision: {
      subtitle: "A custom pool design by APEX",
      preparedFor: `Prepared for ${d.customerName}`,
      title: d.title,
      site: `Project site: ${d.siteAddress ?? PROPOSAL_TO_BE_CONFIRMED}`,
      status: preliminary
        ? "Preliminary, nonbinding proposal"
        : "Proposal for your review",
      vision: d.vision,
      design: d.design
        ? [d.design.title, d.design.description, geometryText]
        : [PROPOSAL_TO_BE_CONFIRMED],
      plan: geometry
        ? {
            geometry,
            preliminary: !verified,
            features: proposalPoolFeatures(d),
            raster:
              usesPaintedPlan(proposalPoolFeatures(d)) &&
              !d.scope.exclusions.some((item) => PAINTED_EXTRAS.test(item)),
            dimensions: formatDimensions(geometry),
          }
        : null,
    },
    details: {
      eyebrow: "A considered material palette",
      title: "The Details",
      intro: !d.materials.length
        ? [PROPOSAL_MATERIALS_PENDING, PROPOSAL_NO_SUBSTITUTES]
        : noneApply
          ? []
          : materialsArePreliminary(d)
            ? [PROPOSAL_PRELIMINARY_MATERIALS, PROPOSAL_NO_SUBSTITUTES]
            : ["Materials for your project."],
      entries,
      lists,
    },
    investment: {
      eyebrow: "Estimate and terms",
      title: "Your investment",
      paragraphs: d.investment
        ? [
            "This is a cost-plus estimate, subject to the terms and qualifications of any agreement you sign with APEX. This proposal does not replace any such agreement.",
            ...(d.investment.notes ?? []),
          ]
        : [PROPOSAL_TO_BE_CONFIRMED],
      investment: d.investment,
      terms: [
        "The scope of this proposal is limited to the items listed in this version.",
        "Acknowledgment records review of this exact proposal version. It is not a legally binding signature, contract execution, or authorization to begin construction.",
        ...(d.expiresAt ? [proposalExpiryLabel(d.expiresAt)] : []),
      ],
      nextSteps: d.nextSteps,
      disclosures: d.disclosures,
    },
  };
}
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
/** The illustrated top-down plan as a self-contained inline SVG. */
export function renderProposalPlanSvg(
  plan: ProposalGeometry,
  preliminary = false,
  features: PoolFeatures = { spa: false, shelf: false, bubblers: false },
  palette: ProposalPalette = DEFAULT_PROPOSAL_PALETTE,
): string {
  const scene = buildPoolScene(plan, { features, palette });
  return `<svg class="vision-plan" viewBox="0 0 ${scene.width} ${scene.height}" role="img" aria-label="${escape(`${preliminary ? PROPOSAL_PRELIMINARY_PLAN_LABEL : "Plan drawing of your pool showing its length and width"}. ${planCaveat(plan)}`)}" xmlns="http://www.w3.org/2000/svg"><defs>${scene.defs}</defs>${primsToSvg(scene.prims)}${scene.labels.map((l) => `<text x="${l.x}" y="${l.y}" font-size="${l.size}" text-anchor="${l.anchor}" fill="${l.fill}" font-family="Montserrat,sans-serif">${escape(l.text)}</text>`).join("")}</svg>`;
}
const SERIF = `'Cormorant Garamond',Georgia,'Times New Roman',serif`;
const CAPS = `font-family:Montserrat,sans-serif;font-weight:500;text-transform:uppercase;letter-spacing:.16em`;
const PAPER_HEX = "#ffffff";
const CSS = `*{box-sizing:border-box}html{background:#e6e2d8;color:#2b2b2b}body{margin:0;font:15px/1.7 'Open Sans',sans-serif}.proposal-book{max-width:1050px;margin:24px auto;padding:0 18px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.proposal-page{--px:56px;position:relative;display:flex;flex-direction:column;background-color:${PAPER_HEX};border:1px solid #e3d3b8;box-shadow:0 12px 35px #28282814;margin:24px 0;padding:38px var(--px) 0;min-height:720px;overflow-wrap:anywhere;overflow-x:clip}
.page-body{flex:1;padding-bottom:30px;position:relative}
header{position:relative;z-index:2;display:flex;align-items:center;gap:22px;padding-bottom:16px;border-bottom:1px solid #b08d57}
.brand{display:block;flex:none;line-height:0}header img{width:168px;height:auto}.head-rule{flex:none;width:1px;height:44px;background:#8a6a3a;opacity:.7}.head-title{flex:1;min-width:0}
.kicker,.head-status,.kicker-line,.label-heading,.cat,footer,.subtitle,.investment caption,.plan-prelim,.total-label,.dim-text{${CAPS}}
.kicker{display:block;font-size:10.5px;line-height:1.5;color:#1f3443}
.prep{display:block;font:italic 500 20px/1.3 ${SERIF};color:#5a5142;margin-top:1px}
.head-status{flex:none;font-size:10px;line-height:1.8;text-align:right;color:#6b6256;letter-spacing:.14em}
h1,h2,h3{font-family:${SERIF};font-weight:500;color:#1f3443;margin:0}
h1{font-size:42px;line-height:1.08}h1 em{font-style:italic;color:#8a6a3a}
.kicker-line{margin:30px 0 6px;font-size:10.5px;color:#8a6a3a}
.gold-rule{display:block;width:72px;height:1px;background:#b08d57;margin:16px 0 8px}
.cover{position:relative;z-index:2;padding-top:20px}.cover h1{font-size:64px;line-height:1.02;margin:0 0 10px}.cover h1 em{color:#1f3443}
.subtitle{margin:0;font-size:11px;line-height:1.5;letter-spacing:.34em;color:#1f3443}.cover .gold-rule{margin:12px 0 0;width:64px;height:2px}
.project{margin:14px 0 0;font:500 21px/1.25 ${SERIF};color:#4a4339}.site{margin:2px 0 0;color:#5a5142;font-size:13px}
.plan{position:relative;z-index:1;margin:6px 0 0}.vision-plan{display:block;width:100%;height:auto;max-height:620px;margin:0 auto}
.plan.raster{margin:-26px calc(-1*var(--px)) 0;z-index:0}.plan.raster.grow{margin:-26px calc(-1*var(--px) - 11%) 0}.plan.raster.grow figcaption{padding:0 calc(var(--px) + 9%)}.plan.raster img{display:block;width:100%;height:auto;-webkit-mask-image:linear-gradient(to right,transparent,#000 9%,#000 91%,transparent),linear-gradient(to bottom,transparent,#000 12%,#000 88%,transparent);-webkit-mask-composite:source-in;mask-image:linear-gradient(to right,transparent,#000 9%,#000 91%,transparent),linear-gradient(to bottom,transparent,#000 12%,#000 88%,transparent);mask-composite:intersect}
.plan figcaption{text-align:center;font-size:12.5px;line-height:1.5;color:#5a5142;margin:2px 0 0}.plan figcaption span{display:block}.plan .plan-prelim{font-size:11.5px;color:#1f3443;letter-spacing:.14em}
.plan.raster figcaption{position:relative;z-index:1;margin:-40px 0 0;padding:0 var(--px)}
.dim-pill{position:relative;z-index:1;display:flex;align-items:center;gap:22px;margin:12px 0 0}.dim-rule{flex:1;height:1px;background:#b08d57}.dim-text{flex:none;padding:7px 24px;background:#f1ede6;border-radius:6px;font-size:13px;line-height:1.3;letter-spacing:.2em;color:#4a4339}
.label-heading{display:flex;align-items:center;gap:16px;margin:0 0 12px;font-size:11px;line-height:1.4;color:#1f3443}.label-heading::before,.label-heading::after{content:"";flex:1;height:1px;background:#b08d57}.label-heading.left::before{display:none}
.vision-copy{position:relative;z-index:1;max-width:72ch;margin:14px auto 0;text-align:center}.vision-copy .lead{font:italic 500 24px/1.38 ${SERIF};color:#1f3443;margin:0 0 8px}.design p{font-size:13px;line-height:1.6;color:#5a5142;margin:4px 0}.design{margin-top:24px}
p{margin:12px 0}li{margin:7px 0}.intro{max-width:78ch;color:#4a4339}
.details-head{display:flex;align-items:baseline;gap:22px;flex-wrap:wrap;margin:22px 0 0}.details-head h2{font-size:40px;line-height:1.1}.details-head .kicker-line{margin:0;font-size:10.5px}
.details .gold-rule{margin:8px 0 12px;height:2px;width:52px}
.entries{display:grid;grid-template-columns:repeat(var(--n,5),minmax(0,1fr));margin:10px 0 18px}
.entry{padding:2px 14px 4px;border-left:1px solid #d9c7a8}.entry:nth-child(5n+1){padding-left:0;border-left:0}.entry:nth-child(5n){padding-right:0}
.entry-photo{margin:0 0 10px;aspect-ratio:4/3;overflow:hidden}.entry-photo img{display:block;width:100%;height:100%;object-fit:cover}
.entry .cat{margin:0 0 4px;font-size:8.5px;line-height:1.5;letter-spacing:.2em;color:#4a4339}.entry h3{font-size:19px;line-height:1.15}.entry .spec{margin:4px 0 0;font:italic 500 14px/1.35 ${SERIF};color:#5a5142}
.lists{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);margin-top:14px;padding-top:16px;border-top:1px solid #d9c7a8}
.lists.stack{grid-auto-flow:row;grid-auto-columns:auto}.lists.stack .scope,.lists.stack .scope:last-child{padding:14px 0 0;margin-top:14px;border-left:0;border-top:1px solid #d9c7a8}.lists.stack .scope:first-child{padding-top:0;margin-top:0;border-top:0}
.scope{padding:0 22px;border-left:1px solid #d9c7a8}.scope:first-child{padding-left:0;border-left:0}.scope:last-child{padding-right:0}
.scope h2{font:italic 500 28px/1.2 ${SERIF};color:#1f3443}
.scope ul{list-style:none;margin:10px 0 0;padding:0}.scope li{position:relative;margin:7px 0;padding-left:26px;font-size:13.5px;line-height:1.5}.scope li svg{position:absolute;left:0;top:.18em;width:16px;height:16px;color:#b08d57}.scope li.pending{padding-left:0;color:#5a5142}
.investment{width:100%;border-collapse:collapse;margin-top:20px}.investment caption{text-align:left;font-size:10.5px;line-height:1.5;color:#8a6a3a;padding-bottom:6px}
.investment td{padding:14px 0;border-bottom:1px solid #d9c7a8;vertical-align:baseline}.investment td:last-child{text-align:right;font:500 20px/1.3 ${SERIF};color:#1f3443;white-space:nowrap}
.investment .total td{padding:22px 0 18px;border-bottom:1px solid #b08d57;border-top:1px solid #b08d57}.investment .total td:first-child{font:italic 500 26px/1.2 ${SERIF};color:#1f3443}.investment .total td:last-child{font-size:46px;line-height:1.1}
.investment{margin-top:26px}.design,.terms,.invest+.design{margin-top:26px}.terms p,.terms li{font-size:13px;line-height:1.6}.terms ul{padding-left:18px;margin:8px 0}
.fine{margin-top:26px;padding-top:14px;border-top:1px solid #b08d57;font-size:12px;line-height:1.55;color:#4a4339}.fine p{margin:6px 0}
.foot{margin:0 calc(-1*var(--px));background:#1f3443;color:#f4efe3;padding:14px var(--px) 12px}
footer{display:flex;align-items:center;justify-content:space-between;gap:20px;font-size:10px;line-height:1.5;color:#f4efe3}footer span:last-child{text-align:right;color:#d8c398;padding-bottom:2px;border-bottom:1px solid #d8c398;letter-spacing:.2em}
.receipt{display:flex;justify-content:space-between;gap:20px;margin-top:6px;font-size:10px;line-height:1.5;color:#c9d0d6;word-break:break-all}.receipt span:last-child{white-space:nowrap;flex:none}
.proposal-page :is(h1,h2,h3,.prep,.lead,.spec,.project,.investment td:last-child,.investment .total td:first-child){font-variant-numeric:lining-nums;font-feature-settings:"lnum"}
@media(max-width:600px){.proposal-book{padding:0 8px;margin:8px auto}.proposal-page{--px:18px;padding-top:22px;min-height:0}header{flex-wrap:wrap;gap:10px 14px}.head-rule{display:none}.head-title{order:3;flex-basis:100%}header img{width:132px}.head-status{font-size:8.5px;margin-left:auto}h1{font-size:34px}.cover h1{font-size:44px}.subtitle{font-size:9.5px;letter-spacing:.2em}.project{font-size:18px}.plan.raster{margin-top:-14px}.plan.raster figcaption{margin-top:-18px}.dim-text{font-size:11px;padding:6px 12px;letter-spacing:.12em}.dim-pill{gap:10px}.vision-copy .lead{font-size:21px}.details-head h2{font-size:32px}.entries{grid-template-columns:1fr 1fr}.entry,.entry:nth-child(5n+1),.entry:nth-child(5n){padding:10px 12px 10px 0;border-left:0}.lists{grid-auto-flow:row;grid-auto-columns:auto;margin-top:12px}.scope,.scope:last-child{padding:18px 0 0;margin-top:18px;border-left:0;border-top:1px solid #d9c7a8}.scope:first-child{padding-top:0;margin-top:0;border-top:0}.investment td:last-child{font-size:18px}.investment .total td:last-child{font-size:32px}footer,.receipt{font-size:9px}}
@page{size:A4;margin:0}
@media print{html{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}.proposal-book{max-width:none;margin:0;padding:0}.proposal-page{--px:14mm;page-break-after:always;break-after:page;box-shadow:none;border:0;margin:0;min-height:296.5mm;height:auto;padding:9mm var(--px) 0}.proposal-page:last-child{page-break-after:auto;break-after:auto}.page-body{padding-bottom:2mm}
body{font-size:13px;line-height:1.5}header{padding-bottom:10px}header img{width:150px}.head-rule{height:38px}.prep{font-size:17px}.head-status{font-size:10px;letter-spacing:.06em}h1{font-size:36px}.cover{padding-top:8px}.cover h1{font-size:54px;margin-bottom:6px}.subtitle{font-size:10.5px}.cover .gold-rule{margin-top:8px}.project{margin-top:8px;font-size:18px}.site{margin-top:0;font-size:12px}.vision-plan{max-height:112mm}.plan figcaption{margin:0}.vision-copy{margin-top:8px}.vision-copy .lead{font-size:22px;line-height:1.3;margin-bottom:6px}.design{margin-top:14px}.label-heading{margin-bottom:8px}
.plan.raster{margin:-6mm 8mm 0}.plan.raster.grow{margin:-2mm -35mm 0}.plan.raster.grow figcaption{margin:-13mm 35mm 0;padding:0}.plan.raster figcaption{margin:-11mm -8mm 0;padding:0}.dim-pill{margin-top:6px}.dim-text{padding:5px 20px;font-size:12px}
.details-head{margin-top:12px}.details-head h2{font-size:34px}.details .gold-rule{margin:6px 0 8px}.entries{margin:6px 0 10px}.entry h3{font-size:17px}.entry .spec{font-size:13px}.lists{margin-top:8px;padding-top:10px}.scope li{font-size:12.5px;margin:3px 0}.scope h2{font-size:23px}.scope ul{margin-top:6px}
.kicker-line{margin-top:16px}.gold-rule{margin:10px 0 4px}p{margin:8px 0}li{margin:5px 0}
.investment{margin-top:18px}.design,.terms{margin-top:16px}.investment .total td:first-child{font-size:22px}.investment td{padding:9px 0}.investment .total td{padding:14px 0 12px}.investment .total td:last-child{font-size:40px}.fine{margin-top:14px;padding-top:10px}.entry,.vision-plan,.scope,.vision-copy{break-inside:avoid}.foot{padding:10px var(--px) 9px}}`;
/** A line icon for one scope item: a check, or a circle-slash for what is not included. */
const itemIcon = (title: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/>${title === "Not included" ? '<path d="M5 19L19 5"/>' : title === "Included" ? '<path d="M7.5 12.5l3 3 6-7"/>' : '<circle cx="12" cy="12" r="1.8"/>'}</svg>`;
/** One selection as an editorial entry. The photo tile exists only when a photo does. */
export function renderProposalEntry(entry: ProposalEntry): string {
  const photo = safeProposalPhoto(entry.photo);
  return `<div class="entry${photo ? " has-photo" : ""}">${photo ? `<figure class="entry-photo"><img src="${photo.src}" alt="${escape(photo.alt)}"></figure>` : ""}<div><p class="cat">${escape(entry.category)}</p><h3>${escape(entry.name)}</h3><p class="spec">${escape(entry.spec)}</p></div></div>`;
}
export function renderProposalHtml(
  value: ProposalDocument,
  palette: ProposalPalette = DEFAULT_PROPOSAL_PALETTE,
  options: ProposalRenderOptions = {},
): string {
  const d = validateProposalDocument(value),
    pages = proposalPages(d, palette, options),
    status = proposalStatusLabel(d),
    footerLabel = proposalFooterLabel(d),
    dataLogo = `data:${logo.mimeType};base64,${logo.base64}`,
    layout = proposalLayout(pages),
    grows = planGrows(pages, layout),
    exact = proposalLayoutIsExact(pages),
    total = layout.length;
  const v = pages.vision,
    dt = pages.details,
    iv = pages.investment;
  const frame = (i: number, body: string, labelled: boolean) =>
    `<article class="proposal-page"${labelled ? ` aria-labelledby="section-${i}"` : ""}><header><span class="brand"><img src="${dataLogo}" alt="APEX Designer Pools" width="${logo.width}" height="${logo.height}"></span><span class="head-rule" aria-hidden="true"></span><div class="head-title"><span class="kicker">Custom pool design proposal</span><em class="prep">${escape(v.preparedFor)}</em></div><span class="head-status">${escape(status.line1)}<br>${escape(status.line2)}</span></header><div class="page-body">${body}</div><div class="foot"><footer><span>APEX Designer Pools</span><span>${escape(v.status)}</span></footer><div class="receipt"><span>${escape(footerLabel)}</span><span>${i + 1}${exact ? ` / ${total}` : ""}</span></div></div></article>`;
  const ul = (items: string[]) =>
    `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;
  const scopeUl = (title: string, items: string[]) =>
    `<ul>${items.map((item) => (item === PROPOSAL_TO_BE_CONFIRMED ? `<li class="pending">${escape(item)}</li>` : `<li>${itemIcon(title)}${escape(item)}</li>`)).join("")}</ul>`;
  const planLabel = (plan: NonNullable<typeof v.plan>) =>
    plan.raster
      ? `${PLAN_PAINTED_ALT}${plan.preliminary ? ` ${PROPOSAL_PRELIMINARY_PLAN_LABEL}.` : ""}`
      : `${plan.preliminary ? PROPOSAL_PRELIMINARY_PLAN_LABEL : "Plan drawing of your pool showing its length and width"}. ${planCaveat(plan.geometry)}`;
  const planFigure = (plan: NonNullable<typeof v.plan>) =>
    plan.raster
      ? `<figure class="plan raster${grows ? " grow" : ""}"><img class="vision-plan" src="data:${planImage.mimeType};base64,${planImage.base64}" alt="${escape(planLabel(plan))}" width="${planImage.width}" height="${planImage.height}"><figcaption>${plan.preliminary ? `<span class="plan-prelim">${PROPOSAL_PRELIMINARY_PLAN_LABEL}</span>` : ""}<span>${escape(PLAN_PAINTED_NOTE)}</span></figcaption></figure><div class="dim-pill"><span class="dim-rule"></span><span class="dim-text">${escape(plan.dimensions)}</span><span class="dim-rule"></span></div>`
      : `<figure class="plan">${renderProposalPlanSvg(plan.geometry, plan.preliminary, plan.features, palette)}<figcaption>${plan.preliminary ? `<span class="plan-prelim">${PROPOSAL_PRELIMINARY_PLAN_LABEL}</span>` : ""}<span>${escape(planCaveat(plan.geometry))}</span></figcaption></figure>`;
  const idAttr = (id: string | null) => (id ? ` id="${id}"` : "");
  const blocks: Record<
    ProposalBlock,
    (id: string | null, first: boolean) => string
  > = {
    details: (id) =>
      `<section class="details"><div class="details-head"><h2${idAttr(id)}>${escape(dt.title)}</h2><p class="kicker-line">${escape(dt.eyebrow)}</p></div><span class="gold-rule"></span>${dt.intro.map((t) => `<p class="intro">${escape(t)}</p>`).join("")}${dt.entries.length ? `<div class="entries" style="--n:${Math.min(dt.entries.length, 5)}">${dt.entries.map(renderProposalEntry).join("")}</div>` : ""}</section>`,
    scope: () =>
      `<section class="details"><div class="lists${detailsAsColumns(dt) ? "" : " stack"}">${dt.lists.map((list) => `<section class="scope"><h2>${escape(list.title)}</h2>${scopeUl(list.title, list.items)}</section>`).join("")}</div></section>`,
    investment: (id) => {
      const inv = iv.investment;
      return `<section class="invest"><p class="kicker-line">${escape(iv.eyebrow)}</p><h1${idAttr(id)}>${escape(iv.title)}</h1><span class="gold-rule"></span>${iv.paragraphs.map((t) => `<p class="intro">${escape(t)}</p>`).join("")}${inv ? `<table class="investment"><caption>Your estimate</caption><tbody>${inv.rows.map((row) => `<tr><td>${escape(row.label)}</td><td>${formatProposalMoney(row.amountMinor, inv.currency)}</td></tr>`).join("")}<tr class="total"><td>${PROPOSAL_TOTAL_LABEL}</td><td>${formatProposalMoney(inv.totalMinor, inv.currency)}</td></tr></tbody></table>` : ""}</section>`;
    },
    design: (id) =>
      `<section class="design"><h2 class="label-heading left"${idAttr(id)}>The design</h2>${v.design.map((t) => `<p>${escape(t)}</p>`).join("")}</section>`,
    terms: (id) =>
      `<section class="terms"><h2 class="label-heading left"${idAttr(id)}>Terms</h2>${iv.terms.map((t) => `<p>${escape(t)}</p>`).join("")}</section>`,
    nextSteps: (id, first) =>
      first
        ? `<section class="terms"><p class="kicker-line">Before you decide</p><h1${idAttr(id)}>Next steps</h1><span class="gold-rule"></span>${ul(iv.nextSteps)}</section>`
        : `<section class="terms"><h2 class="label-heading left"${idAttr(id)}>Next steps</h2>${ul(iv.nextSteps)}</section>`,
    fine: () =>
      `<div class="fine">${iv.disclosures.map((t) => `<p>${escape(t)}</p>`).join("")}</div>`,
  };
  const articles = layout.map((page, i) => {
    // The first heading on each sheet names it for assistive technology.
    let named = i === 0,
      cover = "";
    if (i === 0)
      cover = `<div class="cover"><h1 id="section-0">${escape(PROPOSAL_HEADLINE.lead)}<em>${escape(PROPOSAL_HEADLINE.accent)}</em></h1><p class="subtitle">${escape(v.subtitle)}</p><span class="gold-rule"></span><p class="project">${escape(v.title)}</p><p class="site">${escape(v.site)}</p></div>${v.plan ? planFigure(v.plan) : ""}<div class="vision-copy"><h2 class="sr-only">Your vision</h2><p class="lead">${escape(v.vision)}</p></div>`;
    const body = page
      .map((block, at) => {
        const id =
          !named && block !== "fine" ? ((named = true), `section-${i}`) : null;
        return blocks[block](id, at === 0);
      })
      .join("");
    return frame(i, cover + body, named);
  });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(d.title)} · APEX Designer Pools</title><style>
@font-face{font-family:Montserrat;src:url(data:${headingFont.mimeType};base64,${headingFont.base64}) format('woff');font-weight:500;font-display:block}@font-face{font-family:'Open Sans';src:url(data:${bodyFont.mimeType};base64,${bodyFont.base64}) format('woff');font-weight:400;font-display:block}@font-face{font-family:'Cormorant Garamond';src:url(data:${serifFont.mimeType};base64,${serifFont.base64}) format('woff');font-weight:500;font-style:normal;font-display:block}@font-face{font-family:'Cormorant Garamond';src:url(data:${serifItalicFont.mimeType};base64,${serifItalicFont.base64}) format('woff');font-weight:500;font-style:italic;font-display:block}
${CSS}
</style></head><body><main class="proposal-book">${articles.join("")}</main></body></html>`;
}
