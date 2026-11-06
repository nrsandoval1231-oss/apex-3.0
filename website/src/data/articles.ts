/**
 * Insights / learning-center articles.
 * Prototype editorial copy — honest, educational, no sales fluff.
 * Replace or extend with Apex-authored content over time.
 */

export interface Article {
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  readingTime: string;
  date: string; // display date; prototype
  hero: string;
  heroAlt: string;
  pullQuote: string;
  body: string[]; // paragraphs; lines starting with "## " render as h2, "- " group into lists
}

export const articles: Article[] = [
  {
    slug: "pool-cost-lubbock",
    title: "What Does a Custom Pool Cost in Lubbock?",
    excerpt:
      "Honest numbers, the variables that move them, and why two quotes for the same pool can differ by $40,000.",
    category: "Budget",
    readingTime: "8 min read",
    date: "Prototype article",
    hero: "/media/articles/cost-hero.jpg",
    heroAlt: "Pool construction in progress with steel rebar framework and a Lubbock skyline beyond",
    pullQuote:
      "The pool itself is often less than half the budget. The environment around it is where projects grow.",
    body: [
      "Here is the answer nobody in this industry likes to give on a website: a custom in-ground pool in the Lubbock area typically lands between $85,000 and $180,000, and complete outdoor-living environments — pool, shade, kitchen, landscaping, lighting — regularly run $150,000 to $400,000 or more. Those are honest planning ranges, not quotes. What your project actually costs depends on decisions only a site visit and a real design can settle.",
      "## Why the range is so wide",
      "Two pools with identical dimensions can differ by tens of thousands of dollars. The variables that matter most:",
      "- Site access. A yard a crane or concrete truck can reach easily costs less to build on than one where everything moves through a 36-inch gate by hand.",
      "- Soil and drainage. Parts of the South Plains sit on expansive soils and caliche layers. Excavation difficulty, engineered steel schedules, and drainage work are real costs that a responsible builder will investigate before quoting.",
      "- Size and depth. Concrete, steel, plumbing, and finish scale with volume. Depth costs more than length.",
      "- Features. An integrated spa, heater, automation, water features, and premium finishes each add thousands — and each is a legitimate choice, not an upsell, when you understand the trade-off.",
      "- The environment around the pool. Decking, shade structures, kitchens, fencing, landscaping, and lighting are commonly half or more of a complete project budget.",
      "## The quote problem",
      "If you collect three quotes and one is dramatically lower, something is missing from it. Common omissions: decking, drainage, electrical runs, equipment pads, permits, or the finish you assumed was included. A detailed, line-item proposal is the only fair way to compare builders — which is why our proposals itemize everything, including the unglamorous parts like haul-off and site restoration.",
      "## How to budget honestly",
      "Start with the environment you want to live in, not the pool shape. Decide what matters — shade for hot afternoons, a spa for cool months, a kitchen for entertaining — and let the design allocate the budget across all of it. Our planner walks you through exactly this exercise and produces a realistic range you can bring to a consultation.",
      "And a note on financing: many Lubbock homeowners finance pools through home-equity products or specialty lenders. We can walk you through the common structures and typical terms during planning, though we are not a lender and don't make lending decisions.",
    ],
  },
  {
    slug: "concrete-vs-fiberglass",
    title: "Concrete vs. Fiberglass: The Real Trade-Offs",
    excerpt:
      "Neither is 'better.' Each is honest about different priorities — design freedom versus speed, flexibility versus simplicity.",
    category: "Design",
    readingTime: "7 min read",
    date: "Prototype article",
    hero: "/media/articles/materials-hero.jpg",
    heroAlt: "Split view of a formed concrete pool shell and a fiberglass shell being set by crane",
    pullQuote:
      "Choose concrete when the design matters most. Choose fiberglass when the calendar and the budget do.",
    body: [
      "Ask ten pool builders which material is best and you'll get ten answers, usually matching whatever that builder sells. We build both, so here is the version without an agenda.",
      "## Concrete (gunite/shotcrete)",
      "Concrete is formed on-site, which means any shape, any depth, any feature — vanishing edges, integrated spas, tanning ledges of any dimension, benches where you want them. It is the only honest answer for architecturally specific designs, unusual sites, or pools that must align with a house's geometry.",
      "The trade-offs: construction takes longer (typically 10–20 weeks of on-site work), costs more, and the interior finish will need renovation someday — a quality pebble or quartz finish typically lasts 15–25 years with good water chemistry. Concrete also demands more chemical attention because the surface is slightly alkaline and textured.",
      "## Fiberglass",
      "Fiberglass shells are molded in a factory and crane-set into the excavation, often in a single day. The gelcoat surface is smooth, non-porous, and gentle on feet and swimsuits; it resists algae and typically needs less chemical adjustment. Total project timelines compress dramatically — often 4–8 weeks.",
      "The trade-offs: you choose from a catalog of shapes and sizes, transport limits widths to roughly 16 feet, and site access must accommodate a crane and a wide load. Depths are modest. If your design vision is specific, fiberglass will ask you to compromise — and honest builders will say so before you sign.",
      "## The Lubbock factor",
      "Our region adds its own considerations. Expansive soils make structural engineering non-negotiable for concrete — steel schedules and pier design should be engineered, not rule-of-thumb. For fiberglass, proper backfill material and compaction matter enormously on caliche and clay; a cheap backfill job is how shells shift. Wind-driven dust means both types benefit from good circulation design and automation, and our temperature swings make a heater or chiller a near-universal recommendation regardless of shell type.",
      "## How we advise clients",
      "In consultation, the question is never 'which is better' but 'which is better for this yard, this design, this budget, this calendar.' Compact lots with HOA constraints often point to fiberglass. Architectural homes, sloped sites, infinity edges, and integrated outdoor rooms point to concrete. Renovations are their own conversation entirely.",
    ],
  },
  {
    slug: "pool-timeline",
    title: "From First Sketch to First Swim: A Realistic Timeline",
    excerpt:
      "What actually happens between your first consultation and your first swim — including the parts that don't photograph well.",
    category: "Process",
    readingTime: "6 min read",
    date: "Prototype article",
    hero: "/media/articles/timeline-hero.jpg",
    heroAlt: "Architectural pool plan drawings beside a tablet showing a 3D concept rendering",
    pullQuote:
      "Most of a pool project's timeline is decided before excavation ever starts.",
    body: [
      "Every pool builder's website shows you the before and the after. This article is about the middle — the part that determines whether your project is a good experience or a cautionary story.",
      "## Design and planning: 4–10 weeks",
      "This phase is more flexible than people expect, and it's where good projects are made. A discovery consultation, a site study, concept design, revisions, and a detailed proposal take as long as they need to — rushed design is how budgets blow up later. Complex projects with architects, HOAs, or structural engineering sit at the longer end.",
      "Our advice: don't treat design time as delay. Every week spent resolving decisions on paper saves two weeks of change orders in the field.",
      "## Permits and preparation: 2–6 weeks",
      "The City of Lubbock and surrounding jurisdictions require permits for pool construction, with barrier and fencing requirements reviewed as part of the process. HOA architectural committees run on their own calendars — monthly meetings are common. Utility locates, easement verification, and any required engineering happen here too. None of it is glamorous; all of it is necessary. We manage this phase for you, but no builder controls a permitting office's calendar.",
      "## Construction: 6–20 weeks",
      "A fiberglass project can swim in as little as 4–8 weeks of on-site work. A concrete pool typically runs 10–16 weeks; a full outdoor-living environment with structures and kitchens runs 16–24. The sequence is excavation, steel, plumbing, shotcrete, cure time, tile and coping, decking, equipment, interior finish, fill, and startup.",
      "Expect disruption. There will be a hole in your yard, trucks on your street, dust, and days when weather or inspections pause work. A good builder communicates schedule changes before you have to ask. We send weekly photo updates and you always know what happens next and who is responsible for it.",
      "## Startup and orientation: 1–2 weeks",
      "Filling, water chemistry balancing, equipment commissioning, and a full orientation session — we walk your system with you, label everything, and make sure you can run it confidently. Our 7-year pool warranty and 48-hour warranty-response commitment apply from day one, and seasonal care continues from there.",
      "## The honest total",
      "From first consultation to first swim, plan on 4–9 months for a custom concrete environment, and 2–4 months for a fiberglass installation. Anyone promising dramatically faster on a custom build is either simplifying the truth or planning to disappoint you — usually at the design or permitting stage, quietly.",
    ],
  },
];

export function getArticle(slug: string) {
  return articles.find((a) => a.slug === slug);
}
