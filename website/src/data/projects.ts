/**
 * Project portfolio content.
 * All projects are PROTOTYPE case studies: real-feeling narratives with
 * placeholder names, ranges, and timelines. Replace with photographed,
 * completed Apex projects before launch. Investment figures are illustrative
 * bands, not quotes.
 */

export type PoolType = "Concrete" | "Fiberglass" | "Renovation";
export type YardSize = "Compact" | "Standard" | "Estate";
export type InvestmentBand = "Essential" | "Outdoor Living" | "Signature";

export interface Project {
  slug: string;
  title: string;
  location: string;
  locationSlug: string;
  poolType: PoolType;
  style: string;
  yardSize: YardSize;
  band: InvestmentBand;
  features: string[];
  hero: string;
  heroAlt: string;
  gallery: { src: string; alt: string }[];
  excerpt: string;
  brief: string;
  challenge: string;
  solution: string;
  dimensions: string;
  materials: { label: string; value: string }[];
  scope: string[];
  investment: string; // prototype band text or "Investment available on request"
  timeline: string;
  beforeAfter?: { before: string; after: string; beforeAlt: string; afterAlt: string };
  planNote: string;
  relatedInsights: string[]; // article slugs
}

export const projects: Project[] = [
  {
    slug: "courtyard-retreat",
    title: "The Courtyard Retreat",
    location: "Lubbock",
    locationSlug: "lubbock",
    poolType: "Concrete",
    style: "Modern",
    yardSize: "Compact",
    band: "Signature",
    features: ["Integrated spa", "Water wall", "Shade structure", "Automated controls"],
    hero: "/media/projects/courtyard-hero.jpg",
    heroAlt:
      "Compact modern courtyard pool at dusk, flush with limestone paving and a cedar-shaded dining terrace",
    gallery: [
      {
        src: "/media/projects/courtyard-hero.jpg",
        alt: "Courtyard pool glowing at dusk between the house and a cedar pergola",
      },
      {
        src: "/media/projects/courtyard-detail.jpg",
        alt: "Close view of the water wall spilling into the pool over charcoal tile",
      },
      {
        src: "/media/detail-coping.jpg",
        alt: "Limestone coping edge meeting still water",
      },
    ],
    excerpt:
      "A 32-foot lot line, a west-facing wall of afternoon sun, and a wish list that refused to shrink. The answer was a courtyard, not a compromise.",
    brief:
      "The owners of a garden home near Lakeridge wanted a pool that felt like a private courtyard hotel — somewhere to cool off at 5 pm in July and somewhere to sit with coffee in October. The yard measured barely 40 feet across, and every neighbor's second story looked directly into it.",
    challenge:
      "Three constraints shaped everything: a compact footprint with no room for wasted decking, brutal late-afternoon western sun, and zero privacy from the surrounding two-story homes. A conventional pool-and-patio layout would have baked in the sun and felt like a fishbowl.",
    solution:
      "We pulled the pool tight to the house and treated the whole yard as one room. A sheer-descent water wall on the property line does double duty — white noise for privacy and a backdrop for the dining terrace. A steel-and-cedar shade structure sits exactly where the sun path demanded it, dropping perceived temperature without closing in the sky. Every control — heat, lights, spa, water feature — runs from a single automation panel inside the back door.",
    dimensions: "24′ × 12′ geometric pool, 3′6″–5′ depth · 7′ × 7′ integrated spa",
    materials: [
      { label: "Finish", value: "Midnight blue pebble aggregate" },
      { label: "Coping", value: "Sawn limestone, eased edge" },
      { label: "Decking", value: "Large-format limestone pavers on pedestals" },
      { label: "Shade", value: "Powder-coated steel frame, western red cedar slats" },
      { label: "Tile", value: "Charcoal glass waterline tile" },
    ],
    scope: [
      "Concrete pool and raised spa",
      "Sheer-descent water wall",
      "Steel and cedar shade structure",
      "Full yard drainage and regrading",
      "Landscape lighting and automation",
    ],
    investment: "Prototype range: $185,000 – $240,000",
    timeline: "14 weeks from excavation to first swim",
    planNote:
      "The original concept sketch placed the water wall on the east fence. The site study moved it west — the sound matters most where the evening seating is.",
    relatedInsights: ["concrete-vs-fiberglass", "pool-cost-lubbock"],
  },
  {
    slug: "caprock-horizon",
    title: "Caprock Horizon",
    location: "Wolfforth",
    locationSlug: "wolfforth",
    poolType: "Concrete",
    style: "Organic contemporary",
    yardSize: "Estate",
    band: "Signature",
    features: ["Infinity edge", "Fire features", "Outdoor kitchen", "Tanning ledge"],
    hero: "/media/projects/caprock-hero.jpg",
    heroAlt:
      "Infinity-edge pool on an open Wolfforth lot at sunset, water line running to the horizon past a fire feature",
    gallery: [
      {
        src: "/media/projects/caprock-hero.jpg",
        alt: "Infinity edge dissolving into the South Plains horizon at sunset",
      },
      {
        src: "/media/projects/caprock-kitchen.jpg",
        alt: "Outdoor kitchen under a deep roof overhang beside the pool terrace",
      },
      {
        src: "/media/detail-fire.jpg",
        alt: "Linear fire feature reflecting on the water surface at dusk",
      },
    ],
    excerpt:
      "An acreage lot with a horizon worth framing — and a west wind that had to be designed around, not ignored.",
    brief:
      "Building on open acreage outside Wolfforth, the family wanted the pool to be the reason people walk out the back door — a place for their teenagers now and for grandchildren eventually. The site has a spectacular western view and, with it, the South Plains' constant companion: wind.",
    challenge:
      "Exposed sites amplify everything. Wind strips heat from the water, drives evaporation, pushes dust onto the surface, and makes a poolside dinner miserable in April. The lot also sloped away from the house — an opportunity for an infinity edge, but a serious drainage and engineering question.",
    solution:
      "The infinity edge follows the natural fall of the land, so the water line sits exactly on the horizon from the kitchen window. A masonry wind wall with a linear fire feature shelters the main terrace without blocking the view, and the outdoor kitchen tucks under a deep overhang that also shades the tanning ledge in the late afternoon. A surge tank and automated leveler keep the vanishing edge honest through West Texas evaporation, and drainage swales route storm runoff around — never across — the pool deck.",
    dimensions: "46′ × 20′ infinity-edge pool · 12′ tanning ledge · 8′ swim depth",
    materials: [
      { label: "Finish", value: "French grey pebble aggregate" },
      { label: "Coping", value: "Honed Lueders limestone" },
      { label: "Decking", value: "Brushed concrete with saw-cut joints" },
      { label: "Wind wall", value: "Split-face CMU with stucco finish, gas fire trough" },
      { label: "Kitchen", value: "Steel-frame grill island, porcelain counters" },
    ],
    scope: [
      "Infinity-edge concrete pool with surge tank",
      "Tanning ledge with in-water loungers",
      "Fire and wind wall",
      "Covered outdoor kitchen",
      "Site drainage, grading, and retaining",
    ],
    investment: "Prototype range: $260,000 – $340,000",
    timeline: "20 weeks from excavation to first swim",
    beforeAfter: {
      before: "/media/projects/caprock-before.jpg",
      after: "/media/projects/caprock-hero.jpg",
      beforeAlt: "Open graded lot before construction, bare soil and survey stakes",
      afterAlt: "Finished infinity pool on the same lot at sunset",
    },
    planNote:
      "The plan shows what the render promised: edge, wall, and kitchen locked to the sun angles and the prevailing southwest wind.",
    relatedInsights: ["pool-timeline", "pool-cost-lubbock"],
  },
  {
    slug: "family-pavilion",
    title: "The Family Pavilion",
    location: "Lubbock",
    locationSlug: "lubbock",
    poolType: "Concrete",
    style: "Classic",
    yardSize: "Standard",
    band: "Outdoor Living",
    features: ["Outdoor kitchen", "Shade structure", "Tanning ledge", "Fire features"],
    hero: "/media/projects/pavilion-hero.jpg",
    heroAlt:
      "Family pool in an established Lubbock neighborhood with a deep covered pavilion, evening lights on",
    gallery: [
      {
        src: "/media/projects/pavilion-hero.jpg",
        alt: "Covered pavilion and pool terrace at dusk in an established neighborhood",
      },
      {
        src: "/media/projects/pavilion-lifestyle.jpg",
        alt: "Family gathering under the pavilion while kids play in the shallow ledge",
      },
      {
        src: "/media/detail-tile.jpg",
        alt: "Waterline tile detail where the tanning ledge meets the pool wall",
      },
    ],
    excerpt:
      "Three kids, one slab of west-facing concrete, and a backyard nobody used after 2 pm. Now it's where the neighborhood ends up.",
    brief:
      "In an established Lubbock neighborhood, this family had a classic problem: a perfectly good backyard that was simply too hot and too exposed to enjoy for half the year. They wanted room to entertain fifteen people, a pool the kids could grow into, and shade that didn't feel like an afterthought.",
    challenge:
      "The existing patio was a bare slab in full afternoon sun. Mature trees on the south fence were worth keeping — they drop leaves into any pool, but their shade and privacy are irreplaceable. The design had to work with the trees, not despite them.",
    solution:
      "A deep-pitched pavilion covers an outdoor kitchen and a full seating area, sized so the whole family — plus a few extra families — fits in the shade by 4 pm. The pool sits where the trees can't drop directly into it, with a wide tanning ledge that serves as the little-kid zone now and the lounge zone later. Skimmer placement and an oversized leaf canister acknowledge the trees honestly instead of pretending they aren't there.",
    dimensions: "36′ × 16′ pool, 3′6″–6′ depth · 10′ tanning ledge · 22′ × 18′ pavilion",
    materials: [
      { label: "Finish", value: "Stonewashed azure quartz aggregate" },
      { label: "Coping", value: "Tumbled travertine" },
      { label: "Decking", value: "Salt-finish concrete" },
      { label: "Pavilion", value: "Cedar posts, standing-seam metal roof" },
      { label: "Tile", value: "Hand-glazed ceramic waterline" },
    ],
    scope: [
      "Concrete pool with tanning ledge",
      "Covered pavilion with outdoor kitchen",
      "Gas fire bowl",
      "Landscape refresh and lighting",
      "Electrical, gas, and drainage runs",
    ],
    investment: "Prototype range: $150,000 – $210,000",
    timeline: "16 weeks from excavation to first swim",
    planNote:
      "The concept plan rotated the pavilion fifteen degrees off the house axis — enough to catch the evening breeze down the side yard.",
    relatedInsights: ["pool-cost-lubbock", "pool-timeline"],
  },
  {
    slug: "limestone-and-light",
    title: "Limestone & Light",
    location: "Shallowater",
    locationSlug: "shallowater",
    poolType: "Concrete",
    style: "Modern",
    yardSize: "Estate",
    band: "Signature",
    features: ["Water wall", "Integrated spa", "Automated controls", "Fire features"],
    hero: "/media/projects/limestone-hero.jpg",
    heroAlt:
      "Minimal modern pool beside a limestone-clad home near Shallowater, underwater lights on at blue hour",
    gallery: [
      {
        src: "/media/projects/limestone-hero.jpg",
        alt: "Minimal pool and limestone architecture photographed at blue hour",
      },
      {
        src: "/media/detail-coping.jpg",
        alt: "Precision-cut limestone coping casting a shadow line over the water",
      },
      {
        src: "/media/detail-light.jpg",
        alt: "Underwater light washing across a pebble finish at night",
      },
    ],
    excerpt:
      "A new build by a regional architect needed a pool that answered the architecture, not decorated it.",
    brief:
      "The owners worked with an architect on a limestone-and-glass home northwest of Shallowater, and they brought us in before the slab was poured. The brief was unusually clear: the pool should read as a continuation of the house — same stone, same datum lines, same restraint.",
    challenge:
      "Architectural projects fail on the details: a coping line that drifts a half-inch off the cladding module, a light temperature that fights the interior lighting, equipment visible from the main living space. Precision was the whole job.",
    solution:
      "We set the coping module to the house's stone coursing so every line carries through the water. The spa is flush — no raised bond beam interrupting the plane — and the water wall runs along the pool's long axis as a single quiet sheet. All equipment sits in a screened yard forty feet away, plumbed oversized so nothing is ever heard from the terrace. The lighting plan was mocked up at night before a single fixture was purchased.",
    dimensions: "40′ × 15′ pool, uniform 5′ depth · flush 8′ × 8′ spa",
    materials: [
      { label: "Finish", value: "Pewter micro-pebble" },
      { label: "Coping", value: "Lueders limestone, matched to house cladding" },
      { label: "Decking", value: "Architectural concrete pavers, 24″ × 48″" },
      { label: "Water feature", value: "Continuous 30′ sheer descent" },
      { label: "Lighting", value: "2700K LED, dimmable zones" },
    ],
    scope: [
      "Concrete pool and flush spa",
      "Sheer-descent water wall",
      "Architectural paver decking",
      "Remote equipment yard",
      "Full landscape lighting design",
    ],
    investment: "Prototype range: $290,000 – $380,000",
    timeline: "22 weeks from excavation to first swim",
    planNote:
      "Drawn as one drawing with the architect's site plan — the pool was detailed like a room of the house because that's what it is.",
    relatedInsights: ["concrete-vs-fiberglass", "pool-timeline"],
  },
  {
    slug: "compact-resort",
    title: "The Compact Resort",
    location: "Lubbock",
    locationSlug: "lubbock",
    poolType: "Fiberglass",
    style: "Organic contemporary",
    yardSize: "Compact",
    band: "Essential",
    features: ["Tanning ledge", "Automated controls", "Shade structure"],
    hero: "/media/projects/compact-hero.jpg",
    heroAlt:
      "Small fiberglass pool in a new Lubbock subdivision yard, tanning ledge and two loungers in shallow water",
    gallery: [
      {
        src: "/media/projects/compact-hero.jpg",
        alt: "Compact pool with tanning ledge in a new subdivision backyard",
      },
      {
        src: "/media/projects/compact-detail.jpg",
        alt: "In-water loungers on the tanning ledge with a shade sail beyond",
      },
      {
        src: "/media/detail-water.jpg",
        alt: "Clear water over a light gelcoat finish at midday",
      },
    ],
    excerpt:
      "Proof that a standard subdivision lot doesn't limit the experience — only the square footage.",
    brief:
      "A young family in a newer south Lubbock subdivision wanted in on pool ownership without pretending they had an acre. The HOA had rules, the lot had a utility easement, and the budget had a ceiling. What they wanted most was the feeling of the boutique hotel pools they'd loved on trips — shallow water, a place to sit in it, and clean lines.",
    challenge:
      "A 28-foot buildable width once the easement and setbacks came off the plat. Access through a single side gate. And an HOA submittal that needed to pass the first time.",
    solution:
      "A pre-engineered fiberglass shell with a full-width tanning ledge answered the hotel brief exactly, and the crane set it over the fence in one morning — no weeks of excavation chaos in a tight neighborhood. We handled the HOA package with the manufacturer's drawings and a simple landscape plan. Shade sails on steel posts give relief without the cost of a structure, and the equipment pad hides behind a cedar screen that doubles as the yard's one design flourish.",
    dimensions: "26′ × 11′ fiberglass shell · 9″ tanning ledge · 4′10″ max depth",
    materials: [
      { label: "Shell", value: "Fiberglass, silver-grey gelcoat" },
      { label: "Coping", value: "Poured concrete cantilever edge" },
      { label: "Decking", value: "Broom-finish concrete, integral color" },
      { label: "Shade", value: "Dual shade sails on powder-coated steel posts" },
    ],
    scope: [
      "Fiberglass pool, crane-set",
      "Cantilevered concrete coping",
      "Shade sails and cedar equipment screen",
      "HOA submittal package",
      "Startup, orientation, and first-season care plan",
    ],
    investment: "Prototype range: $85,000 – $115,000",
    timeline: "6 weeks from excavation to first swim",
    planNote:
      "The whole design fit on one sheet — shell, easement line, crane path. Simple jobs deserve the same drawing discipline as big ones.",
    relatedInsights: ["concrete-vs-fiberglass", "pool-cost-lubbock"],
  },
  {
    slug: "garden-lap-pool",
    title: "The Garden Lap Pool",
    location: "Lubbock",
    locationSlug: "lubbock",
    poolType: "Renovation",
    style: "Natural",
    yardSize: "Standard",
    band: "Outdoor Living",
    features: ["Lap swimming", "Renovation", "Fire features", "Automated controls"],
    hero: "/media/projects/lappool-hero.jpg",
    heroAlt:
      "Renovated linear lap pool running alongside a mature garden in Lubbock, early morning light",
    gallery: [
      {
        src: "/media/projects/lappool-hero.jpg",
        alt: "Long lap pool beside layered garden planting in morning light",
      },
      {
        src: "/media/projects/lappool-before.jpg",
        alt: "The same yard before renovation: dated kidney pool and cracking deck",
      },
      {
        src: "/media/detail-stone.jpg",
        alt: "Stacked stone veneer on the renewed raised bond beam",
      },
    ],
    excerpt:
      "A 1980s kidney pool, a retired swim coach, and a garden that deserved better. We kept the hole, changed everything else.",
    brief:
      "The owners had lived with a dated kidney-shaped pool for twenty years. She swims every morning; he gardens every evening. The pool didn't serve either of them — too shallow to swim, too awkward to look at, and shedding plaster onto a cracking deck.",
    challenge:
      "Renovation is surgery: you discover the truth of the original construction only after demolition starts. This shell was structurally sound — worth saving — but the plumbing was undersized, the equipment was at end of life, and the shape fought every modern use.",
    solution:
      "We kept the excavation and re-formed the interior: squared the geometry into a true 40-foot lap lane, added a proper shallow-end entry, and rebuilt the raised bond beam in stacked stone that belongs to the garden. All-new plumbing, a variable-speed pump, and a heater-chiller mean she swims from March into November. The deck became low pavers that step down into his planting beds, and a small fire bowl marks the end of the lane like a finish line.",
    dimensions: "40′ × 10′ lap lane, 4′–5′6″ depth · re-formed within existing excavation",
    materials: [
      { label: "Finish", value: "Graphite quartz aggregate (replaster)" },
      { label: "Coping", value: "Honed bluestone" },
      { label: "Decking", value: "Concrete pavers on compacted base" },
      { label: "Bond beam", value: "Stacked limestone veneer" },
      { label: "Equipment", value: "Variable-speed pump, heater/chiller, automation" },
    ],
    scope: [
      "Interior demolition and re-forming",
      "Replaster and new waterline tile",
      "All-new plumbing and equipment",
      "Stacked-stone bond beam rebuild",
      "Deck replacement and garden integration",
    ],
    investment: "Prototype range: $95,000 – $140,000",
    timeline: "10 weeks from demolition to first swim",
    beforeAfter: {
      before: "/media/projects/lappool-before.jpg",
      after: "/media/projects/lappool-hero.jpg",
      beforeAlt: "Dated kidney-shaped pool with cracked concrete deck before renovation",
      afterAlt: "Renovated linear lap pool with garden planting after renovation",
    },
    planNote:
      "The overlay drawing shows what changed and what stayed: same excavation, new geometry, new life.",
    relatedInsights: ["pool-timeline", "concrete-vs-fiberglass"],
  },
];

export const poolTypes: PoolType[] = ["Concrete", "Fiberglass", "Renovation"];
export const styles = [...new Set(projects.map((p) => p.style))];
export const yardSizes: YardSize[] = ["Compact", "Standard", "Estate"];
export const bands: InvestmentBand[] = ["Essential", "Outdoor Living", "Signature"];
export const allFeatures = [...new Set(projects.flatMap((p) => p.features))].sort();

export function getProject(slug: string) {
  return projects.find((p) => p.slug === slug);
}
