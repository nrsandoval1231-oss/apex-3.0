/**
 * Central business & site configuration.
 * ─────────────────────────────────────────────────────────────
 * EDIT HERE FIRST. Every piece of business information on the site
 * comes from this file. Values marked [PLACEHOLDER] are prototype
 * content that must be confirmed or replaced before launch.
 */

export const site = {
  name: "Apex Designer Pools",
  legalName: "Apex", // [PLACEHOLDER] confirm full legal entity name
  tagline: "Custom Pools. Complete Outdoor Living.",
  promise: "Your backyard, before it exists.",
  parentBrand: "Apex Gets It Done",
  parentUrl: "https://apexgetsitdone.com/",

  // Real public contact channel for the Apex brand (from apexgetsitdone.com)
  phone: "(806) 605-0502",
  phoneHref: "tel:+18066050502",
  email: "hello@apexgetsitdone.com", // [PLACEHOLDER] confirm preferred inbox

  address: {
    street: "[Placeholder] 8201 Hudson Dr",
    city: "Lubbock",
    state: "TX",
    zip: "79423",
  },

  serviceRegion: "Lubbock and the South Plains",
  hours: "Mon–Fri, 8:00 am – 5:30 pm", // [PLACEHOLDER] confirm hours

  social: {
    // [PLACEHOLDER] replace with real profiles
    facebook: "https://facebook.com/",
    instagram: "https://instagram.com/",
    youtube: "https://youtube.com/",
  },

  // Proof strip values. Any entry with placeholder: true is NOT a verified
  // claim — it is structural filler until Apex supplies real numbers.
  proof: [
    { value: "15+", label: "Years of design-and-build experience", placeholder: true },
    { value: "200+", label: "Outdoor environments completed", placeholder: true },
    { value: "100%", label: "Licensed & insured", placeholder: false },
    { value: "7-yr", label: "Pool warranty, honored in writing", placeholder: false },
    { value: "48-hr", label: "Warranty-response commitment", placeholder: false },
  ] as { value: string; label: string; placeholder: boolean }[],

  // Canonical production URL (used for Open Graph + sitemap generation)
  url: "https://pools.apexgetsitdone.com", // [PLACEHOLDER] confirm final domain
} as const;

export const nav = [
  { label: "Projects", to: "/projects" },
  { label: "Pools", to: "/pools" },
  { label: "Process", to: "/process" },
  { label: "Pricing", to: "/pricing" },
  { label: "About", to: "/about" },
  { label: "Insights", to: "/insights" },
] as const;

export const cta = {
  primary: { label: "Design My Backyard", to: "/planner" },
  secondary: { label: "Book a Consultation", to: "/contact" },
  explore: { label: "Explore Our Work", to: "/projects" },
} as const;
