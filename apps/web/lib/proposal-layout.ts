import { planCaption } from "./proposal-art";
import type { ProposalPages } from "./proposal-document";

/**
 * The page plan shared by the browser document and the PDF, so both split into the same
 * pages. After the cover (the headline, the plan, the dimension pill and the vision) the
 * remaining blocks flow, in order, into as few pages as an estimate of their heights allows.
 * The estimate is in PDF points and counts characters, not glyph widths, so it can be run
 * anywhere. It is deliberately conservative: it reads every line as wide as the widest
 * typical text, so a borderline document gets one more page rather than a crowded one, and
 * the PDF never has to spill a planned page. The renderers obey two decisions made here (the
 * pages, and whether The Details lists sit in columns or stacked); each still flows any
 * overflow onto a continued page, so nothing is ever dropped or drawn under the footer band.
 */
export type ProposalBlock =
  | "details"
  | "scope"
  | "investment"
  | "design"
  | "terms"
  | "nextSteps"
  | "fine";
/**
 * Lines a text takes when wrapped greedily to `perLine` characters, so a word that does not
 * fit costs a line the way it does on the page.
 */
const lines = (text: string, perLine: number) => {
  let count = 0;
  for (const paragraph of text.split(/\r?\n/)) {
    let used = 0,
      n = 1;
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (used && used + 1 + word.length <= perLine) used += 1 + word.length;
      else {
        if (used) n++;
        used = word.length;
      }
      while (used > perLine) {
        n++;
        used -= perLine;
      }
    }
    count += n;
  }
  return Math.max(1, count);
};
const total = <T>(items: readonly T[], height: (item: T) => number) =>
  items.reduce((sum, item) => sum + height(item), 0);

/** Height of the cover text above the plan: headline, subtitle, rule, project and site. */
export function estimateCoverText(v: ProposalPages["vision"]): number {
  return (
    42 * 0.62 +
    22 +
    11 +
    22 +
    lines(v.title, 68) * 17 +
    lines(v.site, 94) * 12 +
    2
  );
}
/** Height of everything on the cover that sits below the plan, apart from The Details. */
export function estimateBelowPlan(v: ProposalPages["vision"]): number {
  const plan = v.plan;
  const caption = plan
    ? (plan.preliminary ? 12 : 0) + lines(planCaption(plan), 98) * 10.5 + 6
    : 0;
  return caption + (plan?.raster ? 38 : 0) + lines(v.vision, 68) * 19.5 + 14;
}
const LIST_SIZE = 8.6;
/** Stacked lists: a heading and bulleted paragraphs across the full width. */
function stackedHeight(d: ProposalPages["details"]): number {
  return total(
    d.lists,
    (l) => 28 + total(l.items, (t) => lines(`• ${t}`, 96) * 13.4 + 2),
  );
}
/** Side-by-side lists, as tall as the longest column. */
function columnsHeight(d: ProposalPages["details"]): number {
  const columns = d.lists.length,
    width = (499 - 22 * (columns - 1)) / columns - 17,
    perList = d.lists.map((l) =>
      total(l.items, (t) => lines(t, Math.max(8, Math.floor(width / 4.9)))),
    );
  return 30 + Math.max(0, ...perList) * LIST_SIZE * 1.45 + 2;
}
/**
 * Whether The Details lists sit side by side (the shorter way, when there are several) or
 * stacked. Both renderers follow this, so the estimate and the page agree.
 */
export function detailsAsColumns(d: ProposalPages["details"]): boolean {
  return d.lists.length > 1 && columnsHeight(d) <= stackedHeight(d);
}
/** Height of the scope lists (included, not included, allowances). */
export function estimateLists(d: ProposalPages["details"]): number {
  return !d.lists.length
    ? 0
    : detailsAsColumns(d)
      ? columnsHeight(d)
      : stackedHeight(d);
}
/** Height of The Details heading, notices and selections. */
export function estimateSelections(d: ProposalPages["details"]): number {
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
            lines(e.name, Math.max(6, Math.floor(width / 6.6))) * 15 +
            lines(e.spec, Math.max(8, Math.floor(width / 4.3))) * 11.5 +
            8,
        ),
    );
  return (
    50 +
    total(d.intro, (t) => lines(t, 94) * 12) +
    (entries ? entries + 10 : 0) +
    6
  );
}
/** Height of The Details with its lists. */
export const estimateDetails = (d: ProposalPages["details"]) =>
  estimateSelections(d) + estimateLists(d);
const PAGE = 670;
function blockHeight(
  block: ProposalBlock,
  p: ProposalPages,
  first: boolean,
): number {
  const inv = p.investment;
  switch (block) {
    case "details":
      return estimateSelections(p.details) + 24;
    case "scope":
      return estimateLists(p.details) + 24;
    case "investment":
      return (
        100 +
        total(inv.paragraphs, (t) => lines(t, 82) * 16.3 + 6) +
        (inv.investment
          ? 34 +
            total(
              inv.investment.rows,
              (r) => 43 + (lines(r.label, 54) - 1) * 15.75,
            ) +
            58
          : 0)
      );
    case "design":
      return 30 + total(p.vision.design, (t) => lines(t, 90) * 14.7 + 3);
    case "terms":
      return 30 + total(inv.terms, (t) => lines(t, 86) * 15.5 + 5);
    case "nextSteps":
      return (
        (first ? 100 : 30) +
        total(inv.nextSteps, (t) => lines(t, 82) * 15.5 + 3)
      );
    case "fine":
      return 36 + total(inv.disclosures, (t) => lines(t, 94) * 12 + 12);
  }
}
/** Content height of the cover, in the same points as the estimates. */
const COVER = 650;
/** The painted plan's width on the cover when The Details have left it: wider than the page body. */
export const PLAN_GROW = 1.2;
/**
 * Pages after the cover are `result.slice(1)`; `result[0]` holds the blocks that sit on the
 * cover itself (The Details, when the cover has room for it next to the plan).
 */
export const proposalLayout = (p: ProposalPages): ProposalBlock[][] =>
  planPages(p).pages;
/**
 * Whether every planned page is estimated to hold its content. A page that cannot (a vision or
 * a list long enough to spill) flows onto a continued page in each renderer in its own way, so
 * the browser document only prints "n / N" when this is true.
 */
export const proposalLayoutIsExact = (p: ProposalPages): boolean =>
  planPages(p).exact;
function planPages(p: ProposalPages): {
  pages: ProposalBlock[][];
  exact: boolean;
} {
  // The cover keeps The Details only if a decent plan still fits above it: at least 156pt of
  // the painted plan's height (a 200pt picture), or 150pt of the drawn one.
  const plan = p.vision.plan ? (p.vision.plan.raster ? 156 : 150) : 0,
    fits =
      estimateCoverText(p.vision) +
        plan +
        estimateBelowPlan(p.vision) +
        estimateDetails(p.details) <=
      COVER;
  const order: ProposalBlock[] = [
    ...(fits ? [] : (["details", "scope"] as const)),
    "investment",
    "design",
    "terms",
    "nextSteps",
    "fine",
  ];
  const result: ProposalBlock[][] = [fits ? ["details", "scope"] : []];
  let exact =
    estimateCoverText(p.vision) +
      plan +
      estimateBelowPlan(p.vision) +
      (fits ? estimateDetails(p.details) : 0) <=
    COVER;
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
    if (used > PAGE) exact = false;
  }
  result.push(page);
  return { pages: result, exact };
}
/**
 * Whether the painted plan is drawn wider than the page body: only when The Details have
 * left the cover and the larger picture still fits with the text around it.
 */
export function planGrows(p: ProposalPages, layout: ProposalBlock[][]) {
  const plan = p.vision.plan;
  if (!plan?.raster || layout[0].length) return false;
  const grown = 595.28 * PLAN_GROW * (727 / 1200) * 0.94;
  return (
    estimateCoverText(p.vision) + grown + estimateBelowPlan(p.vision) <=
    COVER + 40
  );
}
