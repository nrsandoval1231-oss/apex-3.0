/**
 * Pricing content — investment tiers, cost factors, financing, FAQs.
 * All figures are PROTOTYPE planning ranges, not quotes. The disclaimer
 * below renders wherever pricing appears.
 */

export const pricingDisclaimer =
  "Prototype planning ranges only — not a quote. Actual cost depends on site conditions, access, engineering, dimensions, materials, utilities, drainage, and selected features. Every Apex proposal is itemized and site-specific.";

export interface InvestmentTier {
  name: string;
  range: string;
  monthlyHint: string; // illustrative framing only
  description: string;
  includes: string[];
  image: string;
  imageAlt: string;
}

export const investmentTiers: InvestmentTier[] = [
  {
    name: "Essential Custom Pool",
    range: "$85,000 – $140,000",
    monthlyHint: "Financing commonly reframes this as a monthly payment in the low-to-mid hundreds.",
    description:
      "A well-built pool, honestly specified: quality finish, efficient variable-speed equipment, clean decking, and the engineering done right. The pool first; the environment can grow in phases.",
    includes: [
      "Concrete or fiberglass pool",
      "Engineered structure and plumbing",
      "Variable-speed pump and automation basics",
      "Broom-finish or paver decking",
      "Permits, orientation, and 7-year warranty",
    ],
    image: "/media/projects/compact-hero.jpg",
    imageAlt: "Compact fiberglass pool with tanning ledge in a subdivision backyard",
  },
  {
    name: "Pool & Outdoor Living",
    range: "$150,000 – $260,000",
    monthlyHint: "The most common scope for family homes in Lubbock-area neighborhoods.",
    description:
      "The pool plus the room around it: real shade, an outdoor kitchen or fire feature, lighting, and landscaping that ties the space to the house. Designed as one environment, built as one project.",
    includes: [
      "Custom concrete pool with spa or ledge",
      "Shade structure or pavilion",
      "Outdoor kitchen or fire feature",
      "Landscape lighting design",
      "Drainage and full site integration",
    ],
    image: "/media/projects/pavilion-hero.jpg",
    imageAlt: "Covered pavilion and family pool terrace at dusk",
  },
  {
    name: "Signature Architectural Environment",
    range: "$260,000 – $400,000+",
    monthlyHint: "Architect-coordinated design; typically phased with the home's design team.",
    description:
      "A complete outdoor environment designed to architectural standards — infinity edges, flush spas, matched stonework, outdoor rooms, and lighting designed at night. For homes where the outdoor space carries the same weight as the interior.",
    includes: [
      "Architect-coordinated pool design",
      "Infinity edge, water walls, flush spas",
      "Full outdoor kitchen and structures",
      "Masonry, wind shelter, and privacy design",
      "Complete lighting, landscaping, and drainage",
    ],
    image: "/media/projects/caprock-hero.jpg",
    imageAlt: "Infinity-edge pool meeting the horizon on an open South Plains lot",
  },
];

export const costFactors = [
  {
    title: "Site access",
    text: "Open tractor access versus a 36-inch side gate changes excavation and material handling costs dramatically.",
  },
  {
    title: "Soil & caliche",
    text: "South Plains soils range from sandy loam to hardpan caliche. Excavation difficulty and engineered structure are real line items.",
  },
  {
    title: "Size & depth",
    text: "Material and labor scale with volume. Depth costs more than surface area — a deeper pool is more steel, more gunite, more everything.",
  },
  {
    title: "Features",
    text: "Spas, heaters, chillers, automation, water and fire features each add real cost and real value. We price them separately so you decide knowingly.",
  },
  {
    title: "Materials & finishes",
    text: "Pebble versus plaster, limestone versus concrete pavers — finish selections move budgets by five figures on larger projects.",
  },
  {
    title: "The environment",
    text: "Decking, shade, kitchens, fencing, landscaping, and lighting commonly equal or exceed the pool's cost. Budget for the room, not just the water.",
  },
  {
    title: "Utilities & drainage",
    text: "Gas and electrical runs, equipment placement, stormwater management, and any retaining work are site-specific and priced after the site study.",
  },
  {
    title: "Permits & HOA",
    text: "Permit fees, engineering letters, and HOA resubmittals are manageable when planned — and expensive when discovered late.",
  },
];

export const financing = {
  headline: "Financing, explained plainly",
  text: "Many Lubbock homeowners finance outdoor projects through home-equity loans or lines of credit, cash-out refinancing, or specialty home-improvement lenders. Terms, rates, and qualification are between you and your lender — Apex is not a lender and doesn't make lending decisions. What we do provide: itemized proposals lenders can underwrite, phased construction options that spread cost across stages, and honest total numbers before you borrow anything.",
  note: "Bring your budget questions to the consultation. We'd rather design to a real number than surprise you with one.",
};

export const pricingFaqs = [
  {
    q: "Why won't most pool builders publish prices?",
    a: "Because every site is different — but also because vague pricing makes sales conversations easier for the builder. We publish honest planning ranges because informed clients make better decisions, and because the alternative wastes both of our time.",
  },
  {
    q: "Are these ranges a quote?",
    a: "No. They're planning ranges for prototype scopes. Your itemized proposal comes after a site study — it's the only number we stand behind, and it's the only kind worth comparing between builders.",
  },
  {
    q: "What's typically not included in a pool quote?",
    a: "At some builders: decking, drainage, electrical runs, fencing, landscaping, and site restoration. Our proposals itemize everything, including the unglamorous parts, so nothing is discovered later.",
  },
  {
    q: "Can a project be phased over time?",
    a: "Yes — when the master plan anticipates it. Pool this year, pavilion and kitchen next year works well if the design, plumbing, and electrical rough-ins plan for the full picture from day one.",
  },
  {
    q: "Do you offer financing?",
    a: "We're not a lender, but we regularly work with clients using home-equity products and specialty lenders, and our itemized proposals are built to make that underwriting straightforward.",
  },
];
