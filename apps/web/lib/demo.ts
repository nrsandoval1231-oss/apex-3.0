export const demoToday = "2026-11-05";

export type Opportunity = {
  id: string;
  name: string;
  customer: string;
  property: string;
  stage: string;
  status: string;
  valueCents: number;
  nextAction: string;
  followUp: string;
  owner: string;
  description: string;
};
export type Project = {
  id: string;
  name: string;
  customer: string;
  property: string;
  phase: string;
  status: string;
  nextMilestone: string;
  milestoneDate: string;
  owner: string;
  blockers: string[];
  description: string;
};
export type DemoEvent = {
  id: string;
  title: string;
  date: string;
  time: string;
  kind: "milestone" | "follow-up";
  recordId: string;
  description: string;
};

// Every name, property and value below is fictional demonstration data.
export const opportunities: Opportunity[] = [
  {
    id: "op-001",
    name: "Courtyard Plunge Pool",
    customer: "Mara Ellison",
    property: "1842 Juniper Lane, Austin",
    stage: "Discovery",
    status: "Follow-up due",
    valueCents: 9850000,
    nextAction: "Confirm site visit window",
    followUp: "2026-11-05",
    owner: "Leah Morgan",
    description:
      "Compact courtyard pool concept for a fictional central Austin residence.",
  },
  {
    id: "op-002",
    name: "Hill Country Lap Pool",
    customer: "Theo & June Park",
    property: "71 Mesa Ridge Road, Dripping Springs",
    stage: "Design review",
    status: "On track",
    valueCents: 14750000,
    nextAction: "Share revised layout",
    followUp: "2026-11-06",
    owner: "Leah Morgan",
    description:
      "Long-form lap pool concept with a shaded outdoor living area.",
  },
  {
    id: "op-003",
    name: "Garden Pool & Spa",
    customer: "Nina Patel",
    property: "503 Willow Bend, West Lake Hills",
    stage: "Estimate",
    status: "Needs attention",
    valueCents: 18200000,
    nextAction: "Resolve equipment allowance",
    followUp: "2026-11-07",
    owner: "Marcus Reed",
    description: "Pool and spa planning with one open equipment allowance.",
  },
  {
    id: "op-004",
    name: "Modern Courtyard Pool",
    customer: "Oliver Bennett",
    property: "26 Alder Court, Austin",
    stage: "Qualified",
    status: "On track",
    valueCents: 11250000,
    nextAction: "Book discovery call",
    followUp: "2026-11-10",
    owner: "Marcus Reed",
    description: "A clean-lined courtyard pool for a fictional new-build home.",
  },
  {
    id: "op-005",
    name: "Terrace Edge Pool",
    customer: "Sofia Ramirez",
    property: "910 Cypress Hollow, Lakeway",
    stage: "Proposal",
    status: "Awaiting response",
    valueCents: 21600000,
    nextAction: "Check proposal questions",
    followUp: "2026-11-12",
    owner: "Leah Morgan",
    description: "Terraced backyard concept with a raised waterline.",
  },
  {
    id: "op-006",
    name: "Family Garden Pool",
    customer: "Elliot Hayes",
    property: "144 Bluebonnet Rise, Cedar Park",
    stage: "Discovery",
    status: "On track",
    valueCents: 8950000,
    nextAction: "Review inspiration notes",
    followUp: "2026-12-02",
    owner: "Marcus Reed",
    description:
      "Family-focused garden pool concept with generous shallow space.",
  },
];
export const projects: Project[] = [
  {
    id: "pr-001",
    name: "Live Oak Residence",
    customer: "Avery Cole",
    property: "301 Live Oak Circle, Austin",
    phase: "Site preparation",
    status: "Blocked",
    nextMilestone: "Utility locate confirmed",
    milestoneDate: "2026-11-06",
    owner: "Dana Kim",
    blockers: ["Utility locate confirmation pending"],
    description:
      "Fictional residential pool build. Site preparation is waiting on a utility locate.",
  },
  {
    id: "pr-002",
    name: "Mesa Ridge Retreat",
    customer: "Jamie Chen",
    property: "55 Mesa Ridge Road, Dripping Springs",
    phase: "Structure",
    status: "On track",
    nextMilestone: "Pre-gunite readiness review",
    milestoneDate: "2026-11-09",
    owner: "Dana Kim",
    blockers: [],
    description:
      "Fictional build in the structure phase with a readiness review ahead.",
  },
  {
    id: "pr-003",
    name: "Willow Bend Garden",
    customer: "Riley Brooks",
    property: "702 Willow Bend, West Lake Hills",
    phase: "Finishes",
    status: "Needs attention",
    nextMilestone: "Tile selection review",
    milestoneDate: "2026-11-13",
    owner: "Sam Ortega",
    blockers: [
      "Tile selection not yet recorded",
      "Finish sample sign-off pending",
    ],
    description: "Fictional build awaiting a recorded tile selection.",
  },
  {
    id: "pr-004",
    name: "Cypress Hollow Pool",
    customer: "Morgan Price",
    property: "8 Cypress Hollow, Lakeway",
    phase: "Startup",
    status: "On track",
    nextMilestone: "Equipment orientation",
    milestoneDate: "2026-12-03",
    owner: "Sam Ortega",
    blockers: [],
    description:
      "Fictional build nearing handover, with equipment orientation scheduled.",
  },
];
export const events: DemoEvent[] = [
  ...opportunities.map((o) => ({
    id: `ev-${o.id}`,
    title: `${o.customer} · ${o.nextAction}`,
    date: o.followUp,
    time: "10:00",
    kind: "follow-up" as const,
    recordId: o.id,
    description: `${o.name}: ${o.nextAction}.`,
  })),
  ...projects.map((p) => ({
    id: `ev-${p.id}`,
    title: `${p.name} · ${p.nextMilestone}`,
    date: p.milestoneDate,
    time: "09:00",
    kind: "milestone" as const,
    recordId: p.id,
    description: `${p.phase}: ${p.nextMilestone}.`,
  })),
  {
    id: "ev-quarterly-review",
    title: "Portfolio coordination",
    date: "2026-12-15",
    time: "13:30",
    kind: "milestone",
    recordId: "pr-002",
    description: "Fictional internal coordination placeholder.",
  },
];
export const activity = [
  {
    id: "act-1",
    recordId: "op-002",
    title: "Layout revision requested",
    description: "Hill Country Lap Pool · Opportunity",
    date: "2026-11-05",
  },
  {
    id: "act-2",
    recordId: "pr-001",
    title: "Site preparation blocker recorded",
    description: "Live Oak Residence · Project",
    date: "2026-11-04",
  },
  {
    id: "act-3",
    recordId: "op-001",
    title: "Discovery notes updated",
    description: "Courtyard Plunge Pool · Opportunity",
    date: "2026-11-04",
  },
];
