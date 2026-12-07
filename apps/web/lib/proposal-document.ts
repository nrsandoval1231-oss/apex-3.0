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
import { bodyFont, headingFont, logo } from "./proposal-assets";
import {
  buildPoolScene,
  buildSwatchPrims,
  DEFAULT_PROPOSAL_PALETTE,
  detectPoolFeatures,
  formatDimensions,
  NEUTRAL_SWATCHES,
  planCaveat,
  primsToSvg,
  SWATCH_CATEGORIES,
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
/** One sample tile on the materials board. A placeholder is never presented as a chosen product. */
export type ProposalSwatch = {
  /** Null for a chosen product that names no category: it is shown as a plain "Selection". */
  category: SwatchCategory | null;
  categoryLabel: string;
  /** The proposal's own material name, or the sample palette's label for a placeholder. */
  name: string;
  placeholder: boolean;
};
export const PROPOSAL_SAMPLE_PALETTE_NOTE =
  "Sample palette — final selections confirmed with your designer";
export const PROPOSAL_TEXTURE_NOTE =
  "Tiles show texture only, not colour. Your selections list the products.";
export type ProposalPages = {
  vision: {
    eyebrow: string;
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
    swatches: ProposalSwatch[];
    swatchNote: string | null;
    textureNote: string | null;
    selections: { title: string; items: string[] }[];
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
  palette: ProposalPalette = DEFAULT_PROPOSAL_PALETTE,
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
  // Sample tiles exist only while the selections are still preliminary; once they are
  // ready or verified, a tile is either one of the proposal's own products or absent.
  const showSamples = materialsArePreliminary(d);
  const claimed = new Map<SwatchCategory, string>(),
    extras: string[] = [];
  if (!noneApply)
    for (const m of d.materials) {
      const category = materialCategory(m);
      if (category && !claimed.has(category)) claimed.set(category, m.name);
      else extras.push(m.name);
    }
  const swatches: ProposalSwatch[] = noneApply
    ? []
    : [
        ...SWATCH_CATEGORIES.flatMap((category): ProposalSwatch[] =>
          claimed.has(category)
            ? [
                {
                  category,
                  categoryLabel: SWATCH_CATEGORY_LABELS[category],
                  name: claimed.get(category)!,
                  placeholder: false,
                },
              ]
            : showSamples
              ? [
                  {
                    category,
                    categoryLabel: SWATCH_CATEGORY_LABELS[category],
                    name: palette.swatches[category].label,
                    placeholder: true,
                  },
                ]
              : [],
        ),
        ...extras.slice(0, 3).map((name): ProposalSwatch => ({
          category: null,
          categoryLabel: "Selection",
          name,
          placeholder: false,
        })),
      ];
  return {
    vision: {
      eyebrow: "APEX DESIGNER POOLS · YOUR PROJECT PROPOSAL",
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
      eyebrow: "THE DETAILS · A CONSIDERED PALETTE",
      title: "The details",
      intro: !d.materials.length
        ? [PROPOSAL_TO_BE_CONFIRMED, PROPOSAL_NO_SUBSTITUTES]
        : noneApply
          ? []
          : materialsArePreliminary(d)
            ? [PROPOSAL_PRELIMINARY_MATERIALS, PROPOSAL_NO_SUBSTITUTES]
            : ["Materials for your project."],
      swatches,
      swatchNote: swatches.some((s) => s.placeholder)
        ? PROPOSAL_SAMPLE_PALETTE_NOTE
        : null,
      textureNote: swatches.some((s) => !s.placeholder)
        ? PROPOSAL_TEXTURE_NOTE
        : null,
      selections: d.materials.map((m) => ({
        title: m.name,
        items: [
          m.description,
          ...(m.productReference
            ? [`Product reference: ${m.productReference}`]
            : []),
          ...(m.provenance ? [`Manufacturer: ${m.provenance}`] : []),
        ],
      })),
      lists,
    },
    investment: {
      eyebrow: "YOUR INVESTMENT · YOUR ESTIMATE",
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
const tileSvg = (s: ProposalSwatch, index: number, palette: ProposalPalette) =>
  `<svg class="chip" viewBox="0 0 120 84" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">${primsToSvg(
    buildSwatchPrims(
      s.placeholder
        ? palette.swatches[s.category!]
        : NEUTRAL_SWATCHES[s.category ?? "selection"],
      31 + index * 17,
    ),
  )}</svg>`;
const CSS = `*{box-sizing:border-box}html{background:#e4e3de;color:#2b2b2b}body{margin:0;font:15px/1.7 'Open Sans',sans-serif}.proposal-book{max-width:1050px;margin:24px auto;padding:0 18px}.proposal-page{position:relative;display:flex;flex-direction:column;background:#faf7ef;border:1px solid #ded7c9;box-shadow:0 12px 35px #28282812;margin:24px 0;padding:44px 56px;min-height:720px;overflow-wrap:anywhere;background-image:radial-gradient(ellipse at 94% 1%,#a6d0d025,transparent 40%),radial-gradient(ellipse at 6% 99%,#c5b28b13,transparent 44%)}header,footer{display:flex;align-items:center;justify-content:space-between;gap:20px}header{padding-bottom:22px;border-bottom:1px solid #d7d0c3}.proposal-brand{display:inline-flex;background:#2b2b2b;padding:8px;line-height:0}header img{width:180px;height:auto}header span,footer,.eyebrow{font:500 10px/1.5 Montserrat,sans-serif;letter-spacing:.12em;text-transform:uppercase}.eyebrow{margin-top:30px;color:#6b6b6b}h1,h2,h3{font-family:Montserrat,sans-serif;font-weight:500}h1{font-size:34px;line-height:1.25;margin:10px 0 12px}h2{font-size:20px}.proposal-section-heading{font-size:13px;letter-spacing:.06em;border-top:1px solid #d7d0c3;padding-top:16px;margin-top:26px}p{max-width:78ch;margin:12px 0}li{margin:8px 0}.prepared{font:500 13px/1.5 Montserrat,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#6b6b6b;margin:6px 0 0}.site{margin:0 0 6px;color:#4a4a4a}.status{display:inline-block;align-self:flex-start;margin:6px 0 0;padding:3px 12px;border:1px solid #a6d0d0;background:#a6d0d02e;font:500 10px/1.6 Montserrat,sans-serif;letter-spacing:.12em;text-transform:uppercase}.plan{margin:0}.plan figcaption{text-align:center;font-size:12.5px;line-height:1.5;color:#5f5a4f;margin:0 0 4px}.plan figcaption span{display:block}.plan .plan-prelim{font:500 11.5px/1.5 Montserrat,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#2b2b2b}.vision-plan{display:block;width:100%;height:auto;max-height:640px;margin:22px auto 10px;border-radius:16px;box-shadow:0 10px 28px #28282822}.vision-copy p{max-width:none}.vision-copy .lead{font-size:17px;line-height:1.65;font-style:italic}.board-wrap{margin-top:18px;padding:26px 22px 20px;background:linear-gradient(135deg,#dfe6d9,#cdd7c9);border-radius:6px}.board{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;justify-content:center;gap:6px 0}.board li{margin:0 -3px;width:19%;min-width:132px;max-width:190px}.board figure{margin:0;background:#fdfbf5;padding:7px 7px 8px;box-shadow:0 6px 14px #2b2b2b30,0 1px 2px #2b2b2b30;transform:rotate(var(--r,0deg))}.board li:nth-child(1){--r:-2.4deg}.board li:nth-child(2){--r:1.8deg;margin-top:14px}.board li:nth-child(3){--r:-1.2deg}.board li:nth-child(4){--r:2.6deg;margin-top:12px}.board li:nth-child(5){--r:-2deg}.board .chip{display:block;width:100%;height:auto}.board figcaption{font-size:10.5px;line-height:1.35;padding-top:6px}.board .cat{display:block;font:500 8.5px/1.4 Montserrat,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#6b6b6b}.board .nm{display:block}.board .sample figure{outline:1px dashed #9aa393;outline-offset:-3px}.board .sample .chip{opacity:.8}.board .tag{display:inline-block;margin-left:4px;font:500 7.5px/1.6 Montserrat,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#6b6b6b;border:1px solid #b9bfb2;padding:0 4px}.board-note{margin:14px 0 0;text-align:center;font-size:12px;color:#4d5a48;max-width:none}.selections{font-size:13px}.selections li{margin:6px 0}.lists{display:grid;grid-template-columns:1fr 1fr;gap:0 32px}.lists section:nth-child(3){grid-column:1/-1}.lists ul,.terms ul{padding-left:20px;margin:8px 0}.lists li{font-size:13.5px;line-height:1.5}.investment{width:100%;border-collapse:collapse;margin-top:22px}.investment caption{text-align:left;font:500 10px/1.5 Montserrat,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#6b6b6b;padding-bottom:4px}.investment td{padding:14px 0;border-bottom:1px solid #ddd6c9}.investment td:last-child{text-align:right;font-family:Montserrat,sans-serif;white-space:nowrap}.investment .total{font-weight:600;background:#a6d0d035}.investment .total td{padding:18px 12px;font-size:17px}.fine{margin-top:30px;padding:14px 18px;border-left:3px solid #a6d0d0;background:#f3efe4;font-size:12.5px;line-height:1.55}.fine p{margin:8px 0}footer span:last-child{white-space:nowrap;flex-shrink:0}.foot{margin-top:auto}footer{margin-top:36px;padding-top:20px;border-top:1px solid #d7d0c3;letter-spacing:.04em;align-items:flex-start}.receipt{font-size:9px;color:#6b6b6b;word-break:break-all;margin-top:22px}@media(max-width:600px){.proposal-book{padding:0 8px;margin:8px auto}.proposal-page{padding:24px 18px;min-height:0}h1{font-size:26px}header img{width:140px}header span{font-size:8px}.investment{font-size:13px}.lists{grid-template-columns:1fr}.board-wrap{padding:18px 8px 14px}.board li{width:44%;min-width:0;margin:0 -4px}.vision-plan{border-radius:10px;margin:16px auto}}@page{size:A4;margin:0}@media print{html{background:white;-webkit-print-color-adjust:exact;print-color-adjust:exact}.proposal-book{max-width:none;margin:0;padding:0}.proposal-page{page-break-after:always;break-after:page;box-shadow:none;border:0;margin:0;height:297mm;min-height:0;padding:12mm 14mm;overflow:visible}.proposal-page:last-child{page-break-after:auto;break-after:auto}.vision-plan{max-height:120mm;box-shadow:none}.board li{width:18%;min-width:0}.board figure,.vision-plan{break-inside:avoid}body{font-size:13.5px;line-height:1.55}h1{font-size:28px;margin:6px 0 8px}p{margin:8px 0}li{margin:5px 0}.eyebrow{margin-top:18px}.proposal-section-heading{margin-top:16px;padding-top:12px}.investment{margin-top:12px}.investment td{padding:9px 0}.investment .total td{padding:12px}.fine{margin-top:16px;padding:10px 14px}footer{margin-top:14px;padding-top:12px}.receipt{margin-top:8px}}`;
export function renderProposalHtml(
  value: ProposalDocument,
  palette: ProposalPalette = DEFAULT_PROPOSAL_PALETTE,
): string {
  const d = validateProposalDocument(value),
    pages = proposalPages(d, palette),
    status = proposalStatusLabel(d),
    footerLabel = proposalFooterLabel(d),
    dataLogo = `data:${logo.mimeType};base64,${logo.base64}`,
    total = 3;
  const frame = (i: number, eyebrow: string, body: string) =>
    `<article class="proposal-page" aria-labelledby="section-${i}"><header><span class="proposal-brand"><img src="${dataLogo}" alt="APEX Designer Pools" width="${logo.width}" height="${logo.height}"></span><span>${escape(status.line1)}<br>${escape(status.line2)}</span></header><p class="eyebrow">${escape(eyebrow)}</p>${body}<div class="foot"><footer><span>APEX Designer Pools · ${escape(d.customerName)}</span><span>${i + 1} / ${total}</span></footer><p class="receipt">${escape(footerLabel)}</p></div></article>`;
  const ul = (items: string[]) =>
    `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;
  const v = pages.vision,
    dt = pages.details,
    iv = pages.investment;
  const page1 = `<p class="prepared">${escape(v.preparedFor)}</p><h1 id="section-0">${escape(v.title)}</h1><p class="site">${escape(v.site)}</p><span class="status">${escape(v.status)}</span>${v.plan ? `<figure class="plan">${renderProposalPlanSvg(v.plan.geometry, v.plan.preliminary, v.plan.features, palette)}<figcaption>${v.plan.preliminary ? `<span class="plan-prelim">${PROPOSAL_PRELIMINARY_PLAN_LABEL}</span>` : ""}<span>${escape(planCaveat(v.plan.geometry))}</span></figcaption></figure>` : ""}<div class="vision-copy"><h2 class="proposal-section-heading">Your vision</h2><p class="lead">${escape(v.vision)}</p>${v.design.map((p) => `<p>${escape(p)}</p>`).join("")}</div>`;
  const page2 = `<h1 id="section-1">${escape(dt.title)}</h1>${dt.intro.map((p) => `<p>${escape(p)}</p>`).join("")}${dt.swatches.length ? `<div class="board-wrap"><ul class="board">${dt.swatches.map((s, i) => `<li class="${s.placeholder ? "sample" : "chosen"}"><figure>${tileSvg(s, i, palette)}<figcaption><span class="cat">${escape(s.categoryLabel)}</span><span class="nm">${escape(s.name)}${s.placeholder ? '<span class="tag">Sample</span>' : ""}</span></figcaption></figure></li>`).join("")}</ul>${dt.swatchNote ? `<p class="board-note">${escape(dt.swatchNote)}</p>` : ""}${dt.textureNote ? `<p class="board-note">${escape(dt.textureNote)}</p>` : ""}</div>` : ""}${dt.selections.length ? `<section class="selections"><h2 class="proposal-section-heading">Your selections</h2><ul>${dt.selections.map((s) => `<li><strong>${escape(s.title)}</strong> ${escape(s.items.join(" · "))}</li>`).join("")}</ul></section>` : ""}<div class="lists">${dt.lists.map((list) => `<section><h2 class="proposal-section-heading">${escape(list.title)}</h2>${ul(list.items)}</section>`).join("")}</div>`;
  const inv = iv.investment;
  const page3 = `<h1 id="section-2">${escape(iv.title)}</h1>${iv.paragraphs.map((p) => `<p>${escape(p)}</p>`).join("")}${inv ? `<table class="investment"><caption>Your estimate</caption><tbody>${inv.rows.map((row) => `<tr><td>${escape(row.label)}</td><td>${formatProposalMoney(row.amountMinor, inv.currency)}</td></tr>`).join("")}<tr class="total"><td>${PROPOSAL_TOTAL_LABEL}</td><td>${formatProposalMoney(inv.totalMinor, inv.currency)}</td></tr></tbody></table>` : ""}<section class="terms"><h2 class="proposal-section-heading">Terms</h2>${iv.terms.map((p) => `<p>${escape(p)}</p>`).join("")}</section><section class="terms"><h2 class="proposal-section-heading">Next steps</h2>${ul(iv.nextSteps)}</section><div class="fine">${iv.disclosures.map((p) => `<p>${escape(p)}</p>`).join("")}</div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(d.title)} · APEX Designer Pools</title><style>
@font-face{font-family:Montserrat;src:url(data:${headingFont.mimeType};base64,${headingFont.base64}) format('woff');font-weight:500;font-display:block}@font-face{font-family:'Open Sans';src:url(data:${bodyFont.mimeType};base64,${bodyFont.base64}) format('woff');font-weight:400;font-display:block}
${CSS}
</style></head><body><main class="proposal-book">${frame(0, v.eyebrow, page1)}${frame(1, dt.eyebrow, page2)}${frame(2, iv.eyebrow, page3)}</main></body></html>`;
}
