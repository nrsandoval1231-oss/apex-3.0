/**
 * Planner configuration — every option, label, and range in one place.
 * Ranges are PROTOTYPE planning figures. Submission is local-only:
 * nothing leaves the browser (see README).
 */

export interface PlannerState {
  projectType: string;
  setting: string;
  style: string;
  priorities: string[];
  size: string;
  features: string[];
  budget: string;
  zip: string;
  timing: string;
  name: string;
  email: string;
  phone: string;
  contactPref: string;
  consent: boolean;
}

export const initialPlannerState: PlannerState = {
  projectType: "",
  setting: "",
  style: "",
  priorities: [],
  size: "",
  features: [],
  budget: "",
  zip: "",
  timing: "",
  name: "",
  email: "",
  phone: "",
  contactPref: "Email",
  consent: false,
};

export const plannerOptions = {
  projectType: [
    { id: "new-pool", label: "New custom pool", desc: "A pool designed from a blank slate." },
    { id: "pool-living", label: "Pool & outdoor living", desc: "Pool plus shade, kitchen, fire, and landscape." },
    { id: "renovation", label: "Renovation", desc: "New life for an existing pool." },
    { id: "not-sure", label: "Not sure yet", desc: "We'll help you decide with real numbers." },
  ],
  setting: [
    { id: "courtyard", label: "Urban / courtyard", desc: "Compact footprint, privacy matters." },
    { id: "established", label: "Established Lubbock neighborhood", desc: "Mature trees, existing landscape." },
    { id: "subdivision", label: "Newer subdivision", desc: "HOA guidelines, open exposure." },
    { id: "open-lot", label: "Open or exposed lot", desc: "Wind, sun, and big sky." },
    { id: "acreage", label: "Acreage", desc: "Room for a complete environment." },
    { id: "other", label: "Other / unique", desc: "Tell us at the consultation." },
  ],
  style: [
    { id: "modern", label: "Modern", desc: "Clean geometry, restraint, aligned lines." },
    { id: "organic", label: "Organic contemporary", desc: "Soft edges, natural materials, relaxed." },
    { id: "classic", label: "Classic", desc: "Timeless proportions, familiar materials." },
    { id: "mediterranean", label: "Mediterranean", desc: "Warm stone, arches, courtyard feel." },
    { id: "natural", label: "Natural", desc: "Garden-integrated, stone and planting led." },
    { id: "help", label: "Help me choose", desc: "We'll show you directions at the consult." },
  ],
  priorities: [
    "Entertaining",
    "Family recreation",
    "Exercise",
    "Relaxation",
    "Visual focal point",
    "Small-yard optimization",
    "Shade & outdoor comfort",
  ],
  size: [
    { id: "compact", label: "Compact", desc: "Cocktail or plunge scale — under ~300 sq ft of water." },
    { id: "family", label: "Family", desc: "The classic backyard pool — room to play and float." },
    { id: "entertaining", label: "Entertaining", desc: "Larger water, ledges, and gathering zones." },
    { id: "lap", label: "Lap / fitness", desc: "Length over width — a true swim lane." },
    { id: "guidance", label: "I need guidance", desc: "We'll size it to the yard at the site study." },
  ],
  features: [
    "Integrated spa",
    "Tanning ledge",
    "Heating / cooling",
    "Water features",
    "Fire features",
    "Lighting design",
    "Automation",
    "Outdoor kitchen",
    "Shade structure",
    "Privacy features",
    "Landscaping",
  ],
  budget: [
    { id: "b1", label: "$85k – $140k", desc: "Essential custom pool scope." },
    { id: "b2", label: "$140k – $260k", desc: "Pool & outdoor living scope." },
    { id: "b3", label: "$260k – $400k+", desc: "Signature architectural environment." },
    { id: "guidance", label: "I need guidance", desc: "We'll build the range together." },
  ],
  timing: [
    "As soon as possible",
    "Within 3–6 months",
    "6–12 months",
    "Planning for next year",
    "Just exploring",
  ],
};

/** Deterministic prototype range derived from selections. */
export function computeRange(s: PlannerState): { low: number; high: number } {
  let low = 85, high = 140;
  if (s.projectType === "pool-living") { low = 150; high = 260; }
  if (s.projectType === "renovation") { low = 45; high = 140; }
  if (s.projectType === "not-sure") { low = 85; high = 260; }

  if (s.size === "entertaining") { low += 30; high += 50; }
  if (s.size === "lap") { low += 15; high += 30; }
  if (s.setting === "acreage") { low += 15; high += 40; }

  const heavyFeatures = ["Integrated spa", "Outdoor kitchen", "Shade structure"].filter((f) =>
    s.features.includes(f)
  ).length;
  low += heavyFeatures * 8;
  high += heavyFeatures * 15;

  return { low, high };
}

export function formatRange(low: number, high: number) {
  return `$${low}k – $${high}k`;
}

export function styleLabel(id: string) {
  return plannerOptions.style.find((s) => s.id === id)?.label ?? "To be explored";
}

export function projectTypeLabel(id: string) {
  return plannerOptions.projectType.find((p) => p.id === id)?.label ?? "Custom pool project";
}

export function recommendedDirection(s: PlannerState): string {
  if (s.projectType === "renovation") return "A renovation-first assessment: structural review, then a re-formed design within your existing footprint.";
  if (s.size === "compact" || s.setting === "courtyard" || s.priorities.includes("Small-yard optimization"))
    return "A compact, design-dense pool — likely a fiberglass shell or small-form concrete — where every square foot earns its place.";
  if (s.size === "lap" || s.priorities.includes("Exercise"))
    return "A lap-oriented concrete design with honest dimensions for real swimming, plus heating for shoulder seasons.";
  if (s.projectType === "pool-living" || s.features.some((f) => ["Outdoor kitchen", "Shade structure", "Fire features"].includes(f)))
    return "A complete outdoor environment: concrete pool, engineered shade, and the features you selected — designed as one room.";
  if (s.setting === "acreage" || s.setting === "open-lot")
    return "A wind- and sun-aware concrete design that uses your openness as an asset and shelters the space where it matters.";
  return "A custom concrete pool shaped to your yard and your priorities, with materials chosen for West Texas conditions.";
}

export function siteConsiderations(s: PlannerState): string[] {
  const out: string[] = [];
  if (s.setting === "courtyard") out.push("Privacy and afternoon shade will drive the layout on a compact site.");
  if (s.setting === "established") out.push("Mature trees affect placement, debris load, and skimmer design — worth protecting where possible.");
  if (s.setting === "subdivision") out.push("HOA submittal and easement verification come first; we prepare the package for you.");
  if (s.setting === "open-lot") out.push("Wind exposure shapes comfort, evaporation, and heating — shelter becomes a design element.");
  if (s.setting === "acreage") out.push("Utility runs, septic coordination, and equipment siting need planning on larger properties.");
  if (s.priorities.includes("Shade & outdoor comfort")) out.push("Sun-path study recommended; shade placement is decided by July at 4 pm, not by the rendering.");
  if (s.features.includes("Heating / cooling")) out.push("Heater/chiller sizing depends on wind exposure and desired season length.");
  if (s.features.includes("Integrated spa")) out.push("A spa adds the most usable months per dollar in our climate — worth its footprint.");
  if (out.length === 0) out.push("A site study will surface the specific constraints — access, drainage, sun, and wind — that shape the design.");
  return out.slice(0, 4);
}
