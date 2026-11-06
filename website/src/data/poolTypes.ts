/**
 * Pool design approaches — content for /pools and /pools/[type].
 * Prototype copy; honest about trade-offs.
 */

export interface PoolApproach {
  slug: string;
  name: string;
  short: string;
  hero: string;
  heroAlt: string;
  intro: string;
  bestFor: string[];
  tradeoffs: { title: string; text: string }[];
  timeline: string;
  range: string;
}

export const poolApproaches: PoolApproach[] = [
  {
    slug: "concrete",
    name: "Concrete Pools",
    short: "Formed on-site to any shape, depth, or detail — the only material without a catalog.",
    hero: "/media/pools/concrete-hero.jpg",
    heroAlt: "Geometric concrete pool with raised spa and limestone coping at dusk",
    intro:
      "Concrete (gunite/shotcrete) is formed in place, which means the design is limited only by the site and the budget. Vanishing edges, flush spas, tanning ledges of any dimension, benches exactly where you want them — if it can be drawn, it can be built. It's the material we choose when the design leads.",
    bestFor: [
      "Architecturally specific designs tied to the house",
      "Sloped or unusual sites, infinity edges, raised features",
      "Integrated spas, water walls, custom benches and ledges",
      "Homeowners planning to stay long-term",
    ],
    tradeoffs: [
      {
        title: "Timeline",
        text: "Typically 10–20 weeks of on-site construction. Custom work takes custom time — we schedule honestly and report weekly.",
      },
      {
        title: "Investment",
        text: "Higher than fiberglass for comparable size, because everything is built rather than set. The design freedom is what you're buying.",
      },
      {
        title: "Long-term care",
        text: "Quality aggregate finishes last 15–25 years with good chemistry. Concrete asks a little more of your water care; we teach you exactly how during orientation.",
      },
      {
        title: "Soil engineering",
        text: "On expansive South Plains soils, engineered steel schedules are non-negotiable. We engineer every shell — no rule-of-thumb construction.",
      },
    ],
    timeline: "10–20 weeks on site",
    range: "Prototype range: $110,000 – $400,000+",
  },
  {
    slug: "fiberglass",
    name: "Fiberglass Pools",
    short: "Factory-molded shells, crane-set in a day — speed, simplicity, and a surface that's kind to skin.",
    hero: "/media/pools/fiberglass-hero.jpg",
    heroAlt: "Fiberglass pool shell being lowered by crane into a prepared excavation",
    intro:
      "A fiberglass shell arrives as one engineered piece and can be swimming in weeks, not months. The gelcoat surface is smooth, non-porous, and algae-resistant, and modern shell designs include tanning ledges and benches that would have been impossible a decade ago. For many families, it's the honest best answer.",
    bestFor: [
      "Families who want to swim this season",
      "Compact lots and HOA-governed neighborhoods",
      "Buyers prioritizing lower maintenance and gentler surfaces",
      "Projects with firm budget ceilings",
    ],
    tradeoffs: [
      {
        title: "Catalog, not custom",
        text: "You choose from proven shapes and sizes, with widths limited by highway transport (roughly 16 feet). If your vision is specific, we'll tell you to look at concrete instead.",
      },
      {
        title: "Access requirements",
        text: "The shell arrives by wide-load truck and sets by crane. We verify the crane path at the site study — before you commit.",
      },
      {
        title: "Backfill discipline",
        text: "On caliche and clay soils, proper backfill material and compaction decide whether a shell stays true for decades. This is where cheap fiberglass installs fail — and where we don't cut.",
      },
      {
        title: "Depth limits",
        text: "Most shells max out around 5–6 feet. Diving pools and deep-end designs point back to concrete.",
      },
    ],
    timeline: "4–8 weeks on site",
    range: "Prototype range: $85,000 – $150,000",
  },
  {
    slug: "renovations",
    name: "Pool Renovations",
    short: "Re-formed interiors, new hydraulics, new finishes — an aging pool's second life, engineered honestly.",
    hero: "/media/pools/renovation-hero.jpg",
    heroAlt: "Renovated pool with new stacked-stone bond beam and fresh plaster finish",
    intro:
      "Renovation is surgery: we assess what's structurally sound, replace what isn't, and tell you which is which before you spend a dollar. A sound shell can be re-shaped, re-plumbed, and re-finished into something unrecognizable — often for substantially less than starting over.",
    bestFor: [
      "Pools with dated shapes but sound structures",
      "Failing plaster, tile, coping, or decking",
      "Inefficient single-speed equipment at end of life",
      "Owners who want modern features — ledges, automation, heaters",
    ],
    tradeoffs: [
      {
        title: "Discovery risk",
        text: "Demolition reveals the truth of the original build. We budget contingency honestly and report findings the day we find them.",
      },
      {
        title: "Renovate vs. replace",
        text: "Sometimes replacement is the smarter money. If your shell is compromised, we'll say so and show the comparison — even when renovation would be easier for us to sell.",
      },
      {
        title: "Hidden systems",
        text: "Plumbing and equipment are usually the real problems, not the surface. Our proposals address the whole system, not just cosmetics.",
      },
      {
        title: "Timeline",
        text: "Typically 6–12 weeks depending on scope — shorter than new construction, longer than a replaster-only refresh.",
      },
    ],
    timeline: "6–12 weeks on site",
    range: "Prototype range: $45,000 – $140,000",
  },
  {
    slug: "outdoor-living",
    name: "Outdoor Living",
    short: "Pavilions, kitchens, fire, shade, and landscape — the environment that makes the pool worth having.",
    hero: "/media/pools/outdoor-hero.jpg",
    heroAlt: "Covered outdoor kitchen and lounge beside a pool at evening, string lights off, architectural lighting on",
    intro:
      "In West Texas, the space around the pool determines how much of the year you'll actually use it. Shade for July, shelter for March wind, fire for November, a kitchen that keeps the cook in the conversation. We design outdoor rooms with the same discipline as the pool — as one environment, not a collection of add-ons.",
    bestFor: [
      "Families who entertain and cook outdoors",
      "West-facing yards that need engineered shade",
      "Exposed lots needing wind shelter and privacy",
      "Four-season use — spa, fire, and covered rooms",
    ],
    tradeoffs: [
      {
        title: "Budget balance",
        text: "The environment commonly equals or exceeds the pool's cost. We design the whole picture first so the allocation is deliberate, not accidental.",
      },
      {
        title: "Utilities",
        text: "Kitchens and structures need gas, electrical, water, and drainage runs — planned at design stage, trenched once, done right.",
      },
      {
        title: "HOA & permitting",
        text: "Structures often trigger additional review. We prepare complete submittal packages so approvals don't stall the calendar.",
      },
      {
        title: "Phasing",
        text: "Outdoor environments phase beautifully when master-planned — pool now, pavilion next year, with rough-ins already in place.",
      },
    ],
    timeline: "Varies with scope",
    range: "Prototype range: $40,000 – $200,000+ added to pool scope",
  },
];

export function getApproach(slug: string) {
  return poolApproaches.find((a) => a.slug === slug);
}
