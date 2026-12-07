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
  serifFont,
  serifItalicFont,
} from "./proposal-assets";
import {
  buildPoolScene,
  DEFAULT_PROPOSAL_PALETTE,
  detectPoolFeatures,
  formatDimensions,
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
/**
 * One shared three-page content model drives browser and PDF; no re-computed financial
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
          }
        : null,
    },
    details: {
      eyebrow: "Materials and scope",
      title: "The details",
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
const GRAIN = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='g'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .42 0 0 0 0 .34 0 0 0 0 .22 0 0 0 .09 0'/></filter><rect width='100%25' height='100%25' filter='url(%23g)'/></svg>")`;
const SERIF = `'Cormorant Garamond',Georgia,'Times New Roman',serif`;
const CAPS = `font-family:Montserrat,sans-serif;font-weight:500;text-transform:uppercase;letter-spacing:.16em`;
const CSS = `*{box-sizing:border-box}html{background:#e6e2d8;color:#2b2b2b}body{margin:0;font:15px/1.7 'Open Sans',sans-serif}.proposal-book{max-width:1050px;margin:24px auto;padding:0 18px}
.proposal-page{--px:56px;position:relative;display:flex;flex-direction:column;background-color:#fbf8f0;background-image:${GRAIN};border:1px solid #e3dccb;box-shadow:0 12px 35px #28282814;margin:24px 0;padding:38px var(--px) 0;min-height:720px;overflow-wrap:anywhere}
.page-body{flex:1;padding-bottom:30px}
header{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:28px;padding-bottom:20px;border-bottom:1px solid #b08d57}
.proposal-brand{display:inline-flex;background:#2b2b2b;padding:8px;line-height:0}header img{width:168px;height:auto}
.kicker,.head-status,.kicker-line,.label-heading,.cat,footer,.subtitle,.investment caption,.plan-prelim,.total-label{${CAPS}}
.kicker{display:block;font-size:10.5px;line-height:1.5;color:#1f3443}
.prep{display:block;font:italic 500 20px/1.3 ${SERIF};color:#5a5142;margin-top:1px}
.head-status{font-size:10px;line-height:1.8;text-align:right;color:#6b6256;letter-spacing:.14em}
h1,h2,h3{font-family:${SERIF};font-weight:500;color:#1f3443;margin:0}
h1{font-size:42px;line-height:1.08}h1 em{font-style:italic;color:#8a6a3a}
.kicker-line{margin:30px 0 6px;font-size:10.5px;color:#8a6a3a}
.gold-rule{display:block;width:72px;height:1px;background:#b08d57;margin:16px 0 8px}
.cover{padding-top:30px}.cover h1{font-size:54px;margin:0 0 14px}
.subtitle{margin:0;font-size:11px;line-height:1.5;letter-spacing:.3em;color:#1f3443}.cover .gold-rule{margin:14px 0 0;width:64px;height:2px}
.site{margin:14px 0 0;color:#5a5142;font-size:13.5px}
.plan{margin:6px 0 0}.vision-plan{display:block;width:100%;height:auto;max-height:620px;margin:0 auto}
.plan figcaption{text-align:center;font-size:12.5px;line-height:1.5;color:#5a5142;margin:2px 0 0}.plan figcaption span{display:block}.plan .plan-prelim{font-size:11.5px;color:#1f3443;letter-spacing:.14em}
.label-heading{display:flex;align-items:center;gap:16px;margin:0 0 12px;font-size:11px;line-height:1.4;color:#1f3443}.label-heading::before,.label-heading::after{content:"";flex:1;height:1px;background:#b08d57}.label-heading.left::before{display:none}
.vision-copy{max-width:66ch;margin:18px auto 0;text-align:center}.vision-copy .lead{font:italic 500 25px/1.42 ${SERIF};color:#1f3443;margin:0 0 14px}.vision-copy .design p{font-size:13px;line-height:1.6;color:#5a5142;margin:4px 0}
p{margin:12px 0}li{margin:7px 0}.intro{max-width:78ch;color:#4a4339}
.entries{display:grid;grid-template-columns:1fr 1fr;margin:8px 0 26px;border-bottom:1px solid #d9cfba}
.entry{display:flex;gap:16px;padding:18px 28px 18px 0;border-top:1px solid #d9cfba}.entry:nth-child(even){padding:18px 0 18px 28px;border-left:1px solid #d9cfba}
.entry-photo{flex:none;width:92px;height:92px;margin:0;overflow:hidden}.entry-photo img{display:block;width:100%;height:100%;object-fit:cover}
.entry .cat{margin:0 0 4px;font-size:9.5px;line-height:1.5;color:#8a6a3a}.entry h3{font-size:25px;line-height:1.15}.entry .spec{margin:6px 0 0;font:italic 500 17px/1.4 ${SERIF};color:#5a5142}
.lists{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);margin-top:22px}
.scope{padding:0 22px;border-left:1px solid #d9cfba}.scope:first-child{padding-left:0;border-left:0}.scope:last-child{padding-right:0}
.scope h2{font:italic 500 28px/1.2 ${SERIF};color:#1f3443}
.scope ul{list-style:none;margin:12px 0 0;padding:0}.scope li{position:relative;margin:8px 0;padding-left:26px;font-size:13.5px;line-height:1.5}.scope li svg{position:absolute;left:0;top:.18em;width:16px;height:16px;color:#b08d57}.scope li.pending{padding-left:0;color:#5a5142}
.investment{width:100%;border-collapse:collapse;margin-top:20px}.investment caption{text-align:left;font-size:10.5px;line-height:1.5;color:#8a6a3a;padding-bottom:6px}
.investment td{padding:14px 0;border-bottom:1px solid #d9cfba;vertical-align:baseline}.investment td:last-child{text-align:right;font:500 20px/1.3 ${SERIF};color:#1f3443;white-space:nowrap}
.investment .total td{padding:22px 0 18px;border-bottom:1px solid #b08d57;border-top:1px solid #b08d57}.investment .total td:first-child{font:italic 500 26px/1.2 ${SERIF};color:#1f3443}.investment .total td:last-child{font-size:46px;line-height:1.1}
.selections{margin-top:22px}.investment{margin-top:26px}.terms-grid{margin-top:30px;display:grid;grid-template-columns:1fr 1fr;gap:0 40px}.terms p,.terms li{font-size:13px;line-height:1.6}.terms ul{padding-left:18px;margin:8px 0}
.fine{margin-top:26px;padding-top:14px;border-top:1px solid #b08d57;font-size:12px;line-height:1.55;color:#4a4339}.fine p{margin:6px 0}
.foot{margin:0 calc(-1*var(--px));background:#1f3443;color:#f4efe3;padding:14px var(--px) 12px}
footer{display:flex;align-items:center;justify-content:space-between;gap:20px;font-size:10px;line-height:1.5;color:#f4efe3}footer span:last-child{text-align:right;color:#d8c398}
.receipt{display:flex;justify-content:space-between;gap:20px;margin-top:6px;font-size:10px;line-height:1.5;color:#c9d0d6;word-break:break-all}.receipt span:last-child{white-space:nowrap;flex:none}
.proposal-page :is(h1,h2,h3,.prep,.lead,.spec,.investment td:last-child,.investment .total td:first-child){font-variant-numeric:lining-nums;font-feature-settings:"lnum"}
@media(max-width:600px){.proposal-book{padding:0 8px;margin:8px auto}.proposal-page{--px:18px;padding-top:22px;min-height:0}header{grid-template-columns:1fr auto;gap:12px 14px}.head-title{grid-column:1/-1;order:3}header img{width:132px}.head-status{font-size:8.5px}h1{font-size:34px}.cover h1{font-size:38px}.subtitle{font-size:9.5px;letter-spacing:.2em}.vision-copy .lead{font-size:21px}.entries{grid-template-columns:1fr}.entry,.entry:nth-child(even){padding:16px 0;border-left:0}.lists{grid-auto-flow:row;grid-auto-columns:auto;margin-top:12px}.scope,.scope:last-child{padding:18px 0 0;margin-top:18px;border-left:0;border-top:1px solid #d9cfba}.scope:first-child{padding-top:0;margin-top:0;border-top:0}.terms-grid{grid-template-columns:1fr}.investment td:last-child{font-size:18px}.investment .total td:last-child{font-size:32px}footer,.receipt{font-size:9px}}
@page{size:A4;margin:0}
@media print{html{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}.proposal-book{max-width:none;margin:0;padding:0}.proposal-page{--px:14mm;page-break-after:always;break-after:page;box-shadow:none;border:0;margin:0;min-height:296.5mm;height:auto;padding:9mm var(--px) 0}.proposal-page:last-child{page-break-after:auto;break-after:auto}.page-body{padding-bottom:6mm}
body{font-size:13px;line-height:1.5}header{padding-bottom:12px}header img{width:140px}.prep{font-size:17px}.head-status{font-size:10px;letter-spacing:.06em}h1{font-size:36px}.cover{padding-top:16px}.cover h1{font-size:44px;margin-bottom:10px}.site{margin-top:6px}.vision-plan{max-height:112mm}.plan figcaption{margin:0}.vision-copy{margin-top:16px}.vision-copy .lead{font-size:25px;line-height:1.35;margin-bottom:10px}.vision-copy .design p{font-size:12.5px;line-height:1.55;margin:3px 0}.label-heading{margin-bottom:8px}
.kicker-line{margin-top:16px}.gold-rule{margin:10px 0 4px}p{margin:8px 0}li{margin:5px 0}.entries{margin-bottom:16px}.entry{padding-top:12px;padding-bottom:12px}.entry:nth-child(even){padding-top:12px;padding-bottom:12px}.entry h3{font-size:22px}.entry .spec{font-size:15px}.lists{margin-top:12px}.scope li{font-size:12.5px;margin:4px 0}.scope h2{font-size:23px}
.investment{margin-top:18px}.selections{margin-top:14px}.terms-grid{margin-top:20px}.investment .total td:first-child{font-size:22px}.investment td{padding:9px 0}.investment .total td{padding:14px 0 12px}.investment .total td:last-child{font-size:40px}.fine{margin-top:14px;padding-top:10px}.entry,.vision-plan,.scope{break-inside:avoid}.foot{padding:10px var(--px) 9px}}`;
/** A line icon for one scope item: a check, or a circle-slash for what is not included. */
const itemIcon = (title: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/>${title === "Not included" ? '<path d="M5 19L19 5"/>' : title === "Included" ? '<path d="M7.5 12.5l3 3 6-7"/>' : '<circle cx="12" cy="12" r="1.8"/>'}</svg>`;
/** The title with its last word set in italic, a styling cue only: the words are the customer's. */
const accentTitle = (title: string) => {
  const match = /^([\s\S]*\s)(\S+)$/.exec(title);
  return match
    ? `${escape(match[1])}<em>${escape(match[2])}</em>`
    : escape(title);
};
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
    total = 3;
  const v = pages.vision,
    dt = pages.details,
    iv = pages.investment;
  const frame = (i: number, body: string) =>
    `<article class="proposal-page" aria-labelledby="section-${i}"><header><span class="proposal-brand"><img src="${dataLogo}" alt="APEX Designer Pools" width="${logo.width}" height="${logo.height}"></span><div class="head-title"><span class="kicker">Custom pool design proposal</span><em class="prep">${escape(v.preparedFor)}</em></div><span class="head-status">${escape(status.line1)}<br>${escape(status.line2)}</span></header><div class="page-body">${body}</div><div class="foot"><footer><span>APEX Designer Pools</span><span>${escape(v.status)}</span></footer><div class="receipt"><span>${escape(footerLabel)}</span><span>${i + 1} / ${total}</span></div></div></article>`;
  const ul = (items: string[]) =>
    `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;
  const scopeUl = (title: string, items: string[]) =>
    `<ul>${items.map((item) => (item === PROPOSAL_TO_BE_CONFIRMED ? `<li class="pending">${escape(item)}</li>` : `<li>${itemIcon(title)}${escape(item)}</li>`)).join("")}</ul>`;
  const page1 = `<div class="cover"><h1 id="section-0">${accentTitle(v.title)}</h1><p class="subtitle">${escape(v.subtitle)}</p><span class="gold-rule"></span><p class="site">${escape(v.site)}</p></div>${v.plan ? `<figure class="plan">${renderProposalPlanSvg(v.plan.geometry, v.plan.preliminary, v.plan.features, palette)}<figcaption>${v.plan.preliminary ? `<span class="plan-prelim">${PROPOSAL_PRELIMINARY_PLAN_LABEL}</span>` : ""}<span>${escape(planCaveat(v.plan.geometry))}</span></figcaption></figure>` : ""}<div class="vision-copy"><h2 class="label-heading">Your vision</h2><p class="lead">${escape(v.vision)}</p><div class="design">${v.design.map((t) => `<p>${escape(t)}</p>`).join("")}</div></div>`;
  const page2 = `<p class="kicker-line">${escape(dt.eyebrow)}</p><h1 id="section-1">${escape(dt.title)}</h1><span class="gold-rule"></span>${dt.intro.map((t) => `<p class="intro">${escape(t)}</p>`).join("")}${dt.entries.length ? `<section class="selections"><h2 class="label-heading left">Your selections</h2><div class="entries">${dt.entries.map(renderProposalEntry).join("")}</div></section>` : ""}<div class="lists">${dt.lists.map((list) => `<section class="scope"><h2>${escape(list.title)}</h2>${scopeUl(list.title, list.items)}</section>`).join("")}</div>`;
  const inv = iv.investment;
  const page3 = `<p class="kicker-line">${escape(iv.eyebrow)}</p><h1 id="section-2">${escape(iv.title)}</h1><span class="gold-rule"></span>${iv.paragraphs.map((t) => `<p class="intro">${escape(t)}</p>`).join("")}${inv ? `<table class="investment"><caption>Your estimate</caption><tbody>${inv.rows.map((row) => `<tr><td>${escape(row.label)}</td><td>${formatProposalMoney(row.amountMinor, inv.currency)}</td></tr>`).join("")}<tr class="total"><td>${PROPOSAL_TOTAL_LABEL}</td><td>${formatProposalMoney(inv.totalMinor, inv.currency)}</td></tr></tbody></table>` : ""}<div class="terms-grid"><section class="terms"><h2 class="label-heading left">Terms</h2>${iv.terms.map((t) => `<p>${escape(t)}</p>`).join("")}</section><section class="terms"><h2 class="label-heading left">Next steps</h2>${ul(iv.nextSteps)}</section></div><div class="fine">${iv.disclosures.map((t) => `<p>${escape(t)}</p>`).join("")}</div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(d.title)} · APEX Designer Pools</title><style>
@font-face{font-family:Montserrat;src:url(data:${headingFont.mimeType};base64,${headingFont.base64}) format('woff');font-weight:500;font-display:block}@font-face{font-family:'Open Sans';src:url(data:${bodyFont.mimeType};base64,${bodyFont.base64}) format('woff');font-weight:400;font-display:block}@font-face{font-family:'Cormorant Garamond';src:url(data:${serifFont.mimeType};base64,${serifFont.base64}) format('woff');font-weight:500;font-style:normal;font-display:block}@font-face{font-family:'Cormorant Garamond';src:url(data:${serifItalicFont.mimeType};base64,${serifItalicFont.base64}) format('woff');font-weight:500;font-style:italic;font-display:block}
${CSS}
</style></head><body><main class="proposal-book">${frame(0, page1)}${frame(1, page2)}${frame(2, page3)}</main></body></html>`;
}
