import { PLAN_PAINTED_NOTE, planCaveat } from "./proposal-art";
import type { ProposalPages } from "./proposal-document";

/**
 * The page plan shared by the browser document and the PDF, so both split into the same
 * pages. After the cover (the headline, the plan, the dimension pill and the vision) the
 * remaining blocks flow, in order, into as few pages as an estimate of their heights allows.
 * The estimate is in PDF points and counts characters, not glyph widths, so it can be run
 * anywhere; it is deliberately a little conservative: a borderline document gets one more
 * page rather than a crowded one. Each renderer still flows any overflow onto a continued
 * page, so nothing is ever dropped or drawn under the footer band.
 */
export type ProposalBlock =
  "details" | "investment" | "design" | "terms" | "nextSteps" | "fine";
const lines = (text: string, perLine: number) =>
  Math.max(1, Math.ceil(text.length / perLine));
const total = <T>(items: readonly T[], height: (item: T) => number) =>
  items.reduce((sum, item) => sum + height(item), 0);

/** Height of the cover text above the plan: headline, subtitle, rule, project and site. */
export function estimateCoverText(v: ProposalPages["vision"]): number {
  return (
    42 * 0.62 +
    22 +
    11 +
    22 +
    lines(v.title, 70) * 17 +
    lines(v.site, 105) * 12 +
    2
  );
}
/** Height of everything on the cover that sits below the plan, apart from The Details. */
export function estimateBelowPlan(v: ProposalPages["vision"]): number {
  const plan = v.plan;
  const caption = plan
    ? (plan.preliminary ? 12 : 0) +
      lines(planCaveat(plan.geometry), 118) * 10.5 +
      (plan.raster ? lines(PLAN_PAINTED_NOTE, 118) * 10.5 : 0) +
      6
    : 0;
  return caption + (plan?.raster ? 38 : 0) + lines(v.vision, 78) * 19.5 + 14;
}
/** Height of The Details block (heading, notices, selections and the scope columns). */
export function estimateDetails(d: ProposalPages["details"]): number {
  const cols = Math.max(1, Math.min(d.entries.length, 5)),
    width = 499 / cols - 24;
  let entries = 0;
  for (let i = 0; i < d.entries.length; i += cols)
    entries += Math.max(
      ...d.entries
        .slice(i, i + cols)
        .map(
          (e) =>
            24 +
            lines(e.name, Math.max(6, width / 6)) * 15 +
            lines(e.spec, Math.max(8, width / 3.7)) * 11.5 +
            8,
        ),
    );
  const columns = d.lists.length,
    listWidth = (499 - 22 * (columns - 1)) / columns - 17,
    perList = d.lists.map((l) =>
      total(l.items, (t) => lines(t, Math.max(10, listWidth / 4.3))),
    ),
    listsHeight =
      columns > 1
        ? 30 + Math.max(...perList) * 8.6 * 1.45
        : total(d.lists, (l) => 22 + l.items.length * 13);
  return (
    50 +
    total(d.intro, (t) => lines(t, 100) * 12) +
    (entries ? entries + 10 : 0) +
    listsHeight +
    6
  );
}
const PAGE = 670;
function blockHeight(
  block: ProposalBlock,
  p: ProposalPages,
  first: boolean,
): number {
  const inv = p.investment;
  switch (block) {
    case "details":
      return estimateDetails(p.details) + 24;
    case "investment":
      return (
        100 +
        total(inv.paragraphs, (t) => lines(t, 88) * 16.3 + 6) +
        (inv.investment
          ? 34 +
            total(
              inv.investment.rows,
              (r) => 43 + (lines(r.label, 58) - 1) * 15.75,
            ) +
            58
          : 0)
      );
    case "design":
      return 30 + total(p.vision.design, (t) => lines(t, 96) * 14.7 + 3);
    case "terms":
      return 30 + total(inv.terms, (t) => lines(t, 92) * 15.5 + 5);
    case "nextSteps":
      return (
        (first ? 100 : 30) +
        total(inv.nextSteps, (t) => lines(t, 90) * 15.5 + 3)
      );
    case "fine":
      return 36 + total(inv.disclosures, (t) => lines(t, 102) * 12 + 12);
  }
}
/**
 * Pages after the cover are `result.slice(1)`; `result[0]` holds the blocks that sit on the
 * cover itself (The Details, when the cover has room for it next to the plan).
 */
export function proposalLayout(p: ProposalPages): ProposalBlock[][] {
  // The cover keeps The Details only if a decent plan still fits above it: at least 156pt of
  // the painted plan's height (a 200pt picture), or 150pt of the drawn one.
  const cover = 650,
    plan = p.vision.plan ? (p.vision.plan.raster ? 156 : 150) : 0,
    fits =
      estimateCoverText(p.vision) +
        plan +
        estimateBelowPlan(p.vision) +
        estimateDetails(p.details) <=
      cover;
  const order: ProposalBlock[] = [
    ...(fits ? [] : (["details"] as const)),
    "investment",
    "design",
    "terms",
    "nextSteps",
    "fine",
  ];
  const result: ProposalBlock[][] = [fits ? ["details"] : []];
  let page: ProposalBlock[] = [],
    used = 0;
  for (const block of order) {
    const height = blockHeight(block, p, page.length === 0);
    if (page.length && used + height > PAGE) {
      result.push(page);
      page = [];
      used = 0;
    }
    page.push(block);
    used += blockHeight(block, p, page.length === 1);
  }
  result.push(page);
  return result;
}
