/**
 * Service-area landing content.
 * Add a location by adding an entry here — the route is generated
 * automatically at /service-areas/[slug]. All copy is prototype-localized;
 * replace neighborhood specifics with Apex's real project knowledge.
 */

export interface Location {
  slug: string;
  name: string;
  title: string;
  intro: string;
  character: string; // what the local context means for design
  considerations: { title: string; text: string }[];
  projectsNote: string;
  faqs: { q: string; a: string }[];
}

export const locations: Location[] = [
  {
    slug: "lubbock",
    name: "Lubbock",
    title: "Custom Pools & Outdoor Living in Lubbock, Texas",
    intro:
      "From established neighborhoods near Tech Terrace and Lakeridge to new construction on the city's south and southwest edges, we design pools and outdoor environments that fit how Lubbock families actually live — and how West Texas actually behaves.",
    character:
      "Lubbock lots range from shaded, mature garden homes to wide-open new subdivision parcels. What they share is the climate: over 260 sunny days a year, summer afternoons above 95°F, persistent southwest wind, fine dust that finds every still surface, and winter nights that regularly drop below freezing. Good outdoor design here is about shade, shelter, and four-season usefulness — not just a pool.",
    considerations: [
      {
        title: "Shade is infrastructure",
        text: "In Lubbock, an unshaded west-facing pool area is unusable from June through September during the hours families actually want to be outside. We treat shade structures, orientation, and cover as core design elements, not accessories.",
      },
      {
        title: "Wind and dust management",
        text: "Prevailing southwest winds drive evaporation and carry dust. Wind walls, strategic landscaping, skimmer placement, and automated covers all become design decisions here — we plan for them explicitly.",
      },
      {
        title: "Soil and drainage reality",
        text: "Expansive clays and caliche layers are common across the city. Engineered steel schedules, proper excavation, and drainage that moves stormwater away from structures are non-negotiable parts of every proposal.",
      },
      {
        title: "Four-season value",
        text: "With cool spring and fall shoulder seasons, heated spas, fire features, and covered outdoor rooms often deliver more usable days per dollar than a larger pool. We'll show you the trade-offs honestly.",
      },
    ],
    projectsNote:
      "Our prototype portfolio includes Lubbock projects from compact courtyard pools in established neighborhoods to full outdoor-living environments on the city's newer edges.",
    faqs: [
      {
        q: "Do you handle City of Lubbock permits and pool barrier requirements?",
        a: "Yes. We prepare and submit permit applications and design fencing and barrier compliance into the plan from the start, so the review process never becomes a redesign.",
      },
      {
        q: "How long does a pool project take in Lubbock?",
        a: "Plan on 4–9 months from first consultation to first swim for a custom concrete project, including design and permitting. Fiberglass installations are typically 2–4 months. Weather, HOA calendars, and permitting offices all affect the schedule; we communicate changes weekly.",
      },
      {
        q: "Can you build in an established neighborhood with tight access?",
        a: "Yes — compact and constrained sites are some of our favorite design problems. Access limits affect method and cost, and we identify them at the site study rather than discovering them on excavation day.",
      },
    ],
  },
  {
    slug: "wolfforth",
    name: "Wolfforth",
    title: "Custom Pools & Outdoor Living in Wolfforth, Texas",
    intro:
      "Wolfforth's growth means newer homes, larger lots, and room to design outdoor environments with genuine ambition — along with the exposure and wind that come with open land on the southwest edge of the metro.",
    character:
      "Wolfforth properties often trade mature trees for space and sky. That openness is an asset — room for full outdoor rooms, larger pools, and horizon views — but it also means full sun exposure, unobstructed wind, and sites where drainage patterns haven't been tested by decades of landscaping. Design here starts with shelter and water management.",
    considerations: [
      {
        title: "Designing for exposure",
        text: "Open lots have no wind buffer. We use structure, masonry, and planting to create sheltered microclimates so the outdoor room is comfortable in March, not just July.",
      },
      {
        title: "Views worth framing",
        text: "Big South Plains skies are the trade. Infinity edges, low-profile coping, and orientation decisions can make the horizon part of the design instead of just the backdrop.",
      },
      {
        title: "Utilities and easements",
        text: "Newer subdivisions come with platted easements and HOA review processes. We verify both before design development so the concept you approve is the one that can actually be built.",
      },
      {
        title: "Room to phase",
        text: "Larger lots allow master-planned outdoor environments built in phases — pool now, pavilion and kitchen next year — when the design anticipates the full picture from day one.",
      },
    ],
    projectsNote:
      "Our Wolfforth prototype project, Caprock Horizon, shows how an exposed acreage lot becomes a sheltered outdoor environment with an infinity edge and full outdoor kitchen.",
    faqs: [
      {
        q: "Do you work with Wolfforth-area HOAs?",
        a: "Yes. We prepare complete submittal packages — drawings, materials, and site plans — and design to the community's architectural guidelines from the start.",
      },
      {
        q: "Is wind really that big a factor on an open lot?",
        a: "Yes. Wind affects comfort, evaporation, heating costs, and debris. It's solvable with walls, structures, orientation, and covers — but only if it's part of the design, not discovered afterward.",
      },
    ],
  },
  {
    slug: "shallowater",
    name: "Shallowater",
    title: "Custom Pools & Outdoor Living in Shallowater, Texas",
    intro:
      "Shallowater offers what dense suburbs can't: acreage, privacy, and the freedom to build outdoor environments as architecture. We design pools and outdoor rooms that belong to the land and the homes on it.",
    character:
      "Acreage properties around Shallowater allow a different kind of project — pools aligned with architectural sight lines, outdoor rooms that sit apart from the house as destinations, and landscapes that blend into pasture and sky. The considerations shift accordingly: longer utility runs, septic and well coordination, and access planning for construction equipment.",
    considerations: [
      {
        title: "Architecture-first design",
        text: "Custom homes on acreage deserve pools drawn with the same discipline as the house. We coordinate directly with architects and builders when the project calls for it.",
      },
      {
        title: "Infrastructure planning",
        text: "Distance from the house means real decisions about equipment placement, electrical runs, gas lines, and water supply. We plan infrastructure as part of design, not as a field afterthought.",
      },
      {
        title: "Septic and well coordination",
        text: "Many Shallowater properties run on septic and private wells. Pool placement, fill water, and backwash disposal all need planning around them — we verify locations and constraints at the site study.",
      },
      {
        title: "Wind breaks that belong",
        text: "On open land, shelter comes from masonry, structures, and native-adapted planting designed to look inevitable, not imported.",
      },
    ],
    projectsNote:
      "Our Shallowater prototype project, Limestone & Light, was designed alongside the home's architect — the pool's coping module matches the house's stone coursing exactly.",
    faqs: [
      {
        q: "Can you build on acreage outside Shallowater city limits?",
        a: "Yes. We work across the South Plains. Rural sites involve different logistics — access, utilities, septic coordination — which we assess at the initial site consultation.",
      },
      {
        q: "Do you coordinate with our home's architect or builder?",
        a: "Gladly — and earlier is better. Pools designed alongside the house, rather than added after, produce the strongest results and often the smoothest budgets.",
      },
    ],
  },
];

export function getLocation(slug: string) {
  return locations.find((l) => l.slug === slug);
}
