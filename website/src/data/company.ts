/**
 * Company content: team, testimonials, process, craftsmanship.
 * Testimonials are PROTOTYPE content (clearly labeled in UI).
 * Team entries reference real roles; photos are placeholders until
 * Apex supplies real headshots.
 */

export interface TeamMember {
  name: string;
  role: string;
  bio: string;
  photo: string | null; // null → monogram placeholder
}

export const team: TeamMember[] = [
  {
    name: "Travis Bouffard",
    role: "Owner & CEO",
    bio: "A retired firefighter who built Apex on the same principles that ran a fire crew: show up, tell the truth, finish the job. Travis leads design direction and sits in on every first consultation.",
    photo: null,
  },
  {
    name: "Design Lead",
    role: "Design & 3D Concepts",
    bio: "Owns your concept from first sketch to final 3D rendering, and stays accountable for it through construction. [Placeholder profile — replace with team member]",
    photo: null,
  },
  {
    name: "Project Manager",
    role: "Project Management",
    bio: "Your single point of contact during the build. Weekly photo updates, schedule coordination, and the person who answers when you call. [Placeholder profile — replace with team member]",
    photo: null,
  },
  {
    name: "Construction Lead",
    role: "Construction & Quality",
    bio: "Runs the crews, the schedule, and the punch list. Responsible for what happens in your yard, every day. [Placeholder profile — replace with team member]",
    photo: null,
  },
  {
    name: "Service & Aftercare",
    role: "Service & Aftercare",
    bio: "Orientation, seasonal care, and warranty work — prioritized over new projects, with our 48-hour response commitment. [Placeholder profile — replace with team member]",
    photo: null,
  },
];

/** PROTOTYPE testimonials — labeled as such wherever rendered. */
export interface Testimonial {
  quote: string;
  name: string; // placeholder name
  context: string; // project / location reference
  projectSlug?: string;
}

export const testimonials: Testimonial[] = [
  {
    quote:
      "The design meeting is what sold us. They drew our actual yard, with the sun and the wind in it, and told us what not to spend money on.",
    name: "Homeowner, Lakeridge area",
    context: "The Courtyard Retreat",
    projectSlug: "courtyard-retreat",
  },
  {
    quote:
      "Weekly photos, a schedule that was honest, and a crew that cleaned up every single day. The infinity edge is exactly what the rendering promised.",
    name: "Homeowner, Wolfforth",
    context: "Caprock Horizon",
    projectSlug: "caprock-horizon",
  },
  {
    quote:
      "They told us our first idea was too big for the lot and showed us something better for less money. Who does that?",
    name: "Homeowner, South Lubbock",
    context: "The Compact Resort",
    projectSlug: "compact-resort",
  },
  {
    quote:
      "Twenty-year-old pool, brand-new life. They kept what was sound and rebuilt what wasn't — and told us which was which before we spent a dollar.",
    name: "Homeowner, Lubbock",
    context: "The Garden Lap Pool",
    projectSlug: "garden-lap-pool",
  },
];

export interface ProcessStep {
  n: number;
  title: string;
  duration: string;
  text: string;
}

export const processSteps: ProcessStep[] = [
  {
    n: 1,
    title: "Discovery consultation",
    duration: "60–90 minutes",
    text: "A conversation at your home or our studio about how you want to live outside — not a sales pitch. We listen, measure the ambition against the budget, and tell you honestly whether we're the right builder for it.",
  },
  {
    n: 2,
    title: "Site study",
    duration: "1–2 weeks",
    text: "We walk the property: sun angles, wind exposure, drainage patterns, access, utilities, easements, existing trees worth keeping. The constraints we find here shape the design and prevent the surprises that inflate budgets later.",
  },
  {
    n: 3,
    title: "Concept & 3D design",
    duration: "2–4 weeks",
    text: "Your backyard, before it exists: concept plans and photoreal 3D renderings you'll actually understand. We revise together until the design is right — on paper, where changes are free.",
  },
  {
    n: 4,
    title: "Detailed proposal",
    duration: "1 week",
    text: "A line-item proposal: every material, every feature, every allowance, plus the unglamorous parts — excavation, drainage, haul-off, site restoration. This is the document that makes honest comparison possible.",
  },
  {
    n: 5,
    title: "Permits & preparation",
    duration: "2–6 weeks",
    text: "We prepare and submit permits, handle HOA packages, order materials, and schedule crews. You get a written construction calendar before anything touches your yard.",
  },
  {
    n: 6,
    title: "Construction",
    duration: "6–20 weeks",
    text: "Excavation to startup, run by a dedicated project manager. Weekly photo updates, a clean site at the end of every day, and schedule changes communicated before you have to ask.",
  },
  {
    n: 7,
    title: "Orientation & ongoing care",
    duration: "Ongoing",
    text: "We commission every system, balance the water, and walk you through your equipment until you're confident. Our 7-year pool warranty starts day one — and warranty work takes priority over new projects, with a 48-hour response commitment.",
  },
];

export const craftsmanship: { title: string; text: string; visible: boolean }[] = [
  {
    title: "Structural engineering",
    text: "Steel schedules and shell thickness engineered for the site — on expansive South Plains soils, this is not a place for rule-of-thumb construction.",
    visible: false,
  },
  {
    title: "Hydraulics & circulation",
    text: "Oversized plumbing, correctly placed returns and skimmers, and variable-speed equipment sized to the pool — quiet, efficient, and forgiving of our wind-driven dust.",
    visible: false,
  },
  {
    title: "Drainage",
    text: "Every grade, swale, and deck slope moves stormwater away from your home and your pool. In a region of sudden downpours, drainage is design.",
    visible: false,
  },
  {
    title: "Waterproofing & finish",
    text: "Proper cure times, quality aggregate finishes, and waterline tile set to last — the surfaces you'll touch every day for decades.",
    visible: true,
  },
  {
    title: "Material selection",
    text: "Stone, pavers, and finishes chosen for West Texas conditions: thermal behavior, UV exposure, freeze-thaw cycles, and how they age under our sun.",
    visible: true,
  },
  {
    title: "Equipment access",
    text: "Equipment placed where it can be serviced, winterized, and replaced without demolition — invisible quality you'll appreciate in year ten.",
    visible: false,
  },
  {
    title: "Lighting",
    text: "Warm, dimmable, zoned lighting designed at night, not from a catalog. The hours after sunset are half the life of an outdoor room.",
    visible: true,
  },
  {
    title: "Shade & comfort planning",
    text: "Structures and orientation planned from sun-path studies so your space works in July afternoons and October evenings, not just in renderings.",
    visible: true,
  },
  {
    title: "Site management",
    text: "A clean site at the end of every day, weekly photo updates, and one accountable project manager. Craftsmanship includes how we treat your home while we work.",
    visible: true,
  },
];

export const regionalNote = {
  title: "Designing for the South Plains",
  text: "Lubbock's climate asks specific questions of outdoor design: afternoon sun above 95°F, persistent southwest wind, fine dust, intense storms, and winter freezes. We study sun angles and wind exposure at every site, plan shade and shelter as core elements, size circulation for dust load, and design drainage for cloudburst rain. These are planning disciplines, not guarantees — but they're why our spaces stay comfortable beyond peak summer, and why they're built to age well here rather than somewhere milder.",
};
