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
export type ProposalSection = {
  title: string;
  eyebrow: string;
  paragraphs: string[];
  lists: { title: string; items: string[] }[];
  investment: ProposalDocument["investment"];
  showPlan: boolean;
};
/** The plain line for a preliminary proposal; validation and source messages stay in the staff receipt. */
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
/** One shared editorial content model drives browser and PDF; no re-computed financial values. */
export function proposalSections(value: ProposalDocument): ProposalSection[] {
  const d = validateProposalDocument(value),
    preliminary = d.readiness === "preliminary",
    section = (
      title: string,
      eyebrow: string,
      paragraphs: string[],
      lists: ProposalSection["lists"] = [],
      investment: ProposalSection["investment"] = null,
      showPlan = false,
    ) => ({ title, eyebrow, paragraphs, lists, investment, showPlan });
  const geometry = d.design?.geometry,
    verified = d.design?.dimensionsVerified,
    geometryText = geometry
      ? `${verified ? "Dimensions" : "Preliminary dimensions, not for construction"}: ${geometry.length} × ${geometry.width} ${geometry.unit}. ${depthWords(geometry)}${verified ? "" : " Final dimensions will be confirmed with your APEX team."}`
      : `Dimensions: ${PROPOSAL_TO_BE_CONFIRMED}`;
  const tbc = (items: string[]) =>
    items.length ? items : [PROPOSAL_TO_BE_CONFIRMED];
  const scopeLists = [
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
  return [
    section(
      "The Invitation",
      "APEX DESIGNER POOLS · YOUR PROJECT PROPOSAL",
      [
        d.customerName,
        d.title,
        `Project site: ${d.siteAddress ?? PROPOSAL_TO_BE_CONFIRMED}`,
        preliminary
          ? "Preliminary, nonbinding proposal"
          : "Proposal for your review",
        ...d.disclosures,
      ],
      [],
      null,
      true,
    ),
    section("The Vision", "01 · A PLACE TO CALL YOUR OWN", [d.vision]),
    section(
      "The Design",
      "02 · PRECISION & POSSIBILITY",
      d.design
        ? [d.design.title, d.design.description, geometryText]
        : [PROPOSAL_TO_BE_CONFIRMED],
      [],
      null,
      true,
    ),
    section(
      "The Material Atelier",
      "03 · A CONSIDERED PALETTE",
      !d.materials.length
        ? [PROPOSAL_TO_BE_CONFIRMED, PROPOSAL_NO_SUBSTITUTES]
        : noneApply
          ? []
          : materialsArePreliminary(d)
            ? [PROPOSAL_PRELIMINARY_MATERIALS, PROPOSAL_NO_SUBSTITUTES]
            : ["Materials for your project."],
      d.materials.map((m) => ({
        title: m.name,
        items: [
          m.description,
          ...(m.productReference
            ? [`Product reference: ${m.productReference}`]
            : []),
          ...(m.provenance ? [`Manufacturer: ${m.provenance}`] : []),
        ],
      })),
    ),
    section(
      "The Craft",
      "04 · SCOPE & CARE",
      [
        "The scope of this proposal is limited to the items listed in this version.",
      ],
      scopeLists,
    ),
    section(
      "The Investment",
      "05 · YOUR ESTIMATE",
      d.investment
        ? [
            "This is a cost-plus estimate, subject to the terms and qualifications of any agreement you sign with APEX. This proposal does not replace any such agreement.",
            ...(d.investment.notes ?? []),
          ]
        : [PROPOSAL_TO_BE_CONFIRMED],
      [],
      d.investment,
    ),
    section(
      "The Next Chapter",
      "06 · REVIEW & NEXT STEPS",
      [
        "Acknowledgment records review of this exact proposal version. It is not a legally binding signature, contract execution, or authorization to begin construction.",
        ...(d.expiresAt ? [proposalExpiryLabel(d.expiresAt)] : []),
      ],
      [{ title: "Next steps", items: d.nextSteps }],
    ),
  ];
}
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function renderProposalPlanSvg(
  plan: ProposalGeometry,
  preliminary = false,
): string {
  const width = 600,
    height = (600 * plan.width) / plan.length,
    fit = Math.min(1, 300 / height),
    w = width * fit,
    h = height * fit;
  return `<svg class="watercolor-plan" viewBox="0 0 760 430" role="img" aria-label="${preliminary ? PROPOSAL_PRELIMINARY_PLAN_LABEL : "Plan drawing of your pool showing its length and width"}"><defs><pattern id="plan-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#929b98" stroke-opacity=".18"/></pattern><radialGradient id="wash"><stop stop-color="#A6D0D0" stop-opacity=".46"/><stop offset="1" stop-color="#A6D0D0" stop-opacity="0"/></radialGradient></defs><rect width="760" height="430" fill="url(#plan-grid)"/><ellipse cx="250" cy="210" rx="300" ry="220" fill="url(#wash)"/><ellipse cx="580" cy="265" rx="170" ry="180" fill="url(#wash)"/><g transform="translate(80 60)"><rect width="${w}" height="${h}" fill="#A6D0D0" fill-opacity=".6" stroke="#2B2B2B" stroke-width="1.2"/><path d="M0 -14H${w} M-14 0V${h}" stroke="#2B2B2B" stroke-width=".7"/><text x="${w / 2}" y="-25" text-anchor="middle" fill="#2B2B2B">${plan.length} ${plan.unit}</text><text x="0" y="${h + 30}" fill="#2B2B2B">${plan.width} ${plan.unit} wide</text></g>${preliminary ? `<text x="380" y="418" text-anchor="middle" fill="#2B2B2B" font-size="13">${PROPOSAL_PRELIMINARY_PLAN_LABEL}</text>` : ""}</svg>`;
}
export function renderProposalHtml(value: ProposalDocument): string {
  const d = validateProposalDocument(value),
    sections = proposalSections(d),
    status = proposalStatusLabel(d),
    footerLabel = proposalFooterLabel(d),
    dataLogo = `data:${logo.mimeType};base64,${logo.base64}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(d.title)} · APEX Designer Pools</title><style>
@font-face{font-family:Montserrat;src:url(data:${headingFont.mimeType};base64,${headingFont.base64}) format('woff');font-weight:500;font-display:block}@font-face{font-family:'Open Sans';src:url(data:${bodyFont.mimeType};base64,${bodyFont.base64}) format('woff');font-weight:400;font-display:block}
*{box-sizing:border-box}html{background:#e4e3de;color:#2b2b2b}body{margin:0;font:15px/1.7 'Open Sans',sans-serif}.proposal-book{max-width:1050px;margin:24px auto;padding:0 18px}.proposal-page{position:relative;background:#faf7ef;border:1px solid #ded7c9;box-shadow:0 12px 35px #28282812;margin:24px 0;padding:48px 56px;min-height:720px;overflow-wrap:anywhere;background-image:radial-gradient(ellipse at 94% 1%,#a6d0d025,transparent 40%),radial-gradient(ellipse at 6% 99%,#c5b28b13,transparent 44%)}header,footer{display:flex;align-items:center;justify-content:space-between;gap:20px}header{padding-bottom:22px;border-bottom:1px solid #d7d0c3}.proposal-brand{display:inline-flex;background:#2b2b2b;padding:8px;line-height:0}header img{width:180px;height:auto}header span,footer,.eyebrow{font:500 10px/1.5 Montserrat,sans-serif;letter-spacing:.12em;text-transform:uppercase}.eyebrow{margin-top:36px;color:#6b6b6b}h1,h2,h3{font-family:Montserrat,sans-serif;font-weight:500}h1{font-size:37px;line-height:1.25;margin:18px 0 30px}h2{font-size:22px}.proposal-section-heading{font-size:14px;border-top:1px solid #d7d0c3;padding-top:20px}p{max-width:78ch;margin:16px 0}li{margin:10px 0}.cover h1{font-size:48px}.watercolor-plan{display:block;width:100%;height:auto;margin:28px 0;font-family:Montserrat,sans-serif;font-size:16px}.investment{width:100%;border-collapse:collapse;margin-top:26px}.investment td{padding:14px 0;border-bottom:1px solid #ddd6c9}.investment td:last-child{text-align:right;font-family:Montserrat,sans-serif}.investment .total{font-weight:600;background:#a6d0d035}.investment .total td{padding:18px 12px}footer span:last-child{white-space:nowrap;flex-shrink:0}footer{margin-top:40px;padding-top:20px;border-top:1px solid #d7d0c3;letter-spacing:.04em;align-items:flex-start}.receipt{font-size:9px;color:#6b6b6b;word-break:break-all;margin-top:22px}@media(max-width:600px){.proposal-book{padding:0 8px;margin:8px auto}.proposal-page{padding:24px 20px;min-height:0}h1,.cover h1{font-size:30px}header img{width:140px}header span{font-size:8px}.investment{font-size:12px}.watercolor-plan{min-height:160px}}@page{size:A4;margin:0}@media print{html{background:white}.proposal-book{max-width:none;margin:0;padding:0}.proposal-page{page-break-after:always;box-shadow:none;border:0;margin:0;min-height:297mm;padding:18mm}.proposal-page:last-child{page-break-after:auto}}
</style></head><body><main class="proposal-book">${sections.map((s, i) => `<article class="proposal-page ${i === 0 ? "cover" : ""}" aria-labelledby="section-${i}"><header><span class="proposal-brand"><img src="${dataLogo}" alt="APEX Designer Pools" width="${logo.width}" height="${logo.height}"></span><span>${escape(status.line1)}<br>${escape(status.line2)}</span></header><p class="eyebrow">${escape(s.eyebrow)}</p><h1 id="section-${i}">${escape(s.title)}</h1>${s.paragraphs.map((p) => `<p>${escape(p)}</p>`).join("")}${s.showPlan && d.design?.geometry ? renderProposalPlanSvg(d.design.geometry, !d.design.dimensionsVerified) : ""}${s.lists.map((list) => `<section><h2 class="proposal-section-heading">${escape(list.title)}</h2><ul>${list.items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul></section>`).join("")}${s.investment ? `<table class="investment"><caption>Your estimate</caption><tbody>${s.investment.rows.map((row) => `<tr><td>${escape(row.label)}</td><td>${formatProposalMoney(row.amountMinor, s.investment!.currency)}</td></tr>`).join("")}<tr class="total"><td>${PROPOSAL_TOTAL_LABEL}</td><td>${formatProposalMoney(s.investment.totalMinor, s.investment.currency)}</td></tr></tbody></table>` : ""}<footer><span>APEX Designer Pools · ${escape(d.customerName)}</span><span>${i + 1} / ${sections.length}</span></footer><p class="receipt">${escape(footerLabel)}</p></article>`).join("")}</main></body></html>`;
}
