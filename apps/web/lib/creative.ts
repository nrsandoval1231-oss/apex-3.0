/** Deterministic, offline creative tools for the Apex marketing studio. */

export const CREATIVE_DIVISIONS = ["designer-pools", "concrete-coating", "design-renovation"] as const;
export type CreativeDivision = (typeof CREATIVE_DIVISIONS)[number];
export type CreativeFormat = "post" | "carousel" | "reel";
export type CreativeHistoryItem = { rotation?: number; headline?: string; topic?: string };

export const BRAND = {
  tagline: "Build the Backyard. Create the Memories.",
  parent: { background: "#080e11", foreground: "#f5f5f5", accent: "#e6c791" },
  divisions: {
    "designer-pools": { name: "Designer Pools", accent: "#078ccc", theme: "pools" },
    "concrete-coating": { name: "Concrete Coating", accent: "#b58c50", theme: "coatings" },
    "design-renovation": { name: "Design & Renovation", accent: "#a6d0d0", theme: "renovation" },
  },
  fonts: { headline: "Montserrat", body: "Open Sans" },
} as const;

const STRATEGIES = [
  { angle: "Start with the way you want to live", prompts: ["Picture the moments you want this space to make room for.", "A great project starts with the way you want to spend your time."] },
  { angle: "Make the details feel considered", prompts: ["The right details help a space feel like it belongs to you.", "Thoughtful choices bring the whole space together."] },
  { angle: "Shape the space around your home", prompts: ["Every property has its own character. Design can work with it.", "Let the setting guide the next design decision."] },
  { angle: "Plan for everyday use", prompts: ["Good design feels right on an ordinary Tuesday, too.", "Plan for the routines and gatherings that make a house yours."] },
  { angle: "Explore what is possible", prompts: ["A conversation can turn an early idea into a clear direction.", "Start with an idea. Explore the possibilities with our team."] },
];

const SERVICE: Record<CreativeDivision, string[]> = {
  "designer-pools": ["pool design and outdoor living", "a custom pool and gathering space", "spas, water features, and finishing details"],
  "concrete-coating": ["durable finishes for garages and patios", "a coating selected for your space", "surface preparation, texture, and color"],
  "design-renovation": ["a thoughtful home renovation", "an addition that fits the whole home", "an outdoor transformation designed for gathering"],
};

export type CreativeResult = {
  division: CreativeDivision; format: CreativeFormat; topic: string;
  headline: string; caption: string; brief: string; rotation: number;
  visualDirection: string; storyboard?: string[]; conceptLabel: "Concept illustration";
};

function boundedText(value: unknown, max: number, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} must be text`);
  const clean = value.trim();
  if (!clean || clean.length > max) throw new Error(`${label} must contain 1–${max} characters`);
  return clean;
}

export function generateCreative(input: { division: CreativeDivision; format: CreativeFormat; topic: string; history?: CreativeHistoryItem[] }): CreativeResult {
  if (!CREATIVE_DIVISIONS.includes(input.division)) throw new Error("Unknown division");
  if (!( ["post", "carousel", "reel"] as const).includes(input.format)) throw new Error("Unknown format");
  const topic = boundedText(input.topic, 180, "Topic");
  if ((input.history?.length ?? 0) > 500) throw new Error("History is too large");
  const history = input.history ?? [];
  const recent = history.slice(-STRATEGIES.length);
  const used = new Set(recent.map((item) => item.rotation).filter((n): n is number => Number.isInteger(n) && n! >= 0 && n! < STRATEGIES.length));
  const topicKey = topic.toLocaleLowerCase();
  const previousMatching = history.filter((item) => item.topic?.trim().toLocaleLowerCase() === topicKey || item.headline?.toLocaleLowerCase().includes(topicKey));
  for (const item of previousMatching) if (Number.isInteger(item.rotation) && item.rotation! >= 0 && item.rotation! < STRATEGIES.length) used.add(item.rotation!);
  let rotation = 0;
  for (; rotation < STRATEGIES.length && used.has(rotation); rotation++);
  if (rotation === STRATEGIES.length) {
    const last = [...history].reverse().find((item) => Number.isInteger(item.rotation) && item.rotation! >= 0 && item.rotation! < STRATEGIES.length)?.rotation ?? -1;
    rotation = (last + 1) % STRATEGIES.length;
  }
  const strategy = STRATEGIES[rotation];
  const division = BRAND.divisions[input.division];
  const service = SERVICE[input.division][rotation % SERVICE[input.division].length];
  const headline = `${strategy.angle} with ${service}`;
  const caption = `${strategy.prompts[rotation % strategy.prompts.length]} Explore ${service} with ${division.name}. ${BRAND.tagline}`;
  const visualDirection = `Abstract architectural linework and geometric forms in ${division.accent} on a deep charcoal ground; no photographic claims.`;
  const result: CreativeResult = {
    division: input.division, format: input.format, topic, headline, caption,
    brief: `${input.format === "reel" ? "Storyboard for a short reel" : `Create a ${input.format}`} about “${topic}” for ${division.name}. Focus: ${strategy.angle.toLowerCase()}. Use an abstract architectural concept graphic and the approved division accent. Do not imply a completed customer project or measured result.`,
    rotation, visualDirection, conceptLabel: "Concept illustration",
  };
  if (input.format === "reel") result.storyboard = [`Opening: ${topic} as a quiet title card.`, `Middle: abstract design lines reveal ${service}.`, `Close: invite the viewer to explore ${division.name}; show “${BRAND.tagline}”.`];
  return result;
}

export type StaticCreativeInput = { division: CreativeDivision; headline: string; caption: string; width?: number; height?: number; label?: string };
function xml(value: string): string { return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!); }
function wrap(text: string, max: number, lines: number): string[] {
  const words = text.split(/\s+/); const output: string[] = []; let line = "";
  for (const word of words) { const next = line ? `${line} ${word}` : word; if (next.length > max && line) { output.push(line); line = word; } else line = next; if (output.length === lines) break; }
  if (line && output.length < lines) output.push(line);
  return output;
}
export function renderStaticCreative(input: StaticCreativeInput): string {
  if (!CREATIVE_DIVISIONS.includes(input.division)) throw new Error("Unknown division");
  const headline = boundedText(input.headline, 220, "Headline"); const caption = boundedText(input.caption, 1200, "Caption");
  const width = input.width ?? 1080; const height = input.height ?? 1080;
  if (!Number.isInteger(width) || width < 320 || width > 2160 || !Number.isInteger(height) || height < 320 || height > 2160) throw new Error("Canvas dimensions must be 320–2160 pixels");
  const accent = BRAND.divisions[input.division].accent; const safeHeadline = wrap(headline, Math.max(20, Math.floor(width / 24)), 3);
  const safeCaption = wrap(caption, Math.max(28, Math.floor(width / 17)), 3);
  const title = safeHeadline.map((line, i) => `<text x="80" y="${height * 0.46 + i * 70}" font-family="Montserrat, sans-serif" font-size="54" font-weight="600" fill="#f5f5f5">${xml(line)}</text>`).join("");
  const copy = safeCaption.map((line, i) => `<text x="80" y="${height * 0.73 + i * 34}" font-family="Open Sans, sans-serif" font-size="22" fill="#dce1e2">${xml(line)}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${xml(headline)}"><rect width="100%" height="100%" fill="#080e11"/><path d="M0 ${height * 0.3} L${width * 0.46} 0 H${width} L${width * 0.63} ${height * 0.34} Z" fill="${accent}" opacity=".13"/><path d="M${width * 0.68} 0 L${width} 0 L${width} ${height * 0.54} Z" fill="none" stroke="${accent}" stroke-width="3" opacity=".75"/><circle cx="${width * 0.79}" cy="${height * 0.26}" r="${width * 0.13}" fill="none" stroke="${accent}" stroke-width="2" opacity=".6"/><text x="80" y="95" font-family="Montserrat, sans-serif" font-size="19" letter-spacing="4" fill="${accent}">APEX · ${xml(BRAND.divisions[input.division].name.toUpperCase())}</text>${title}${copy}<text x="80" y="${height - 88}" font-family="Montserrat, sans-serif" font-size="18" fill="#f5f5f5">${xml(BRAND.tagline)}</text><text x="${width - 80}" y="${height - 48}" text-anchor="end" font-family="Open Sans, sans-serif" font-size="13" fill="#c1c8ca">${xml(input.label ?? "Concept illustration")}</text></svg>`;
}

export function composeCarousel(input: { division: CreativeDivision; headline: string; caption: string; slides?: string[] }): string[] {
  const slides = input.slides ?? [input.headline, "Explore the details that bring the design together.", input.caption];
  if (slides.length < 2 || slides.length > 8) throw new Error("Carousel must have 2–8 slides");
  return slides.map((text, index) => renderStaticCreative({ division: input.division, headline: boundedText(text, 220, "Slide text"), caption: index === slides.length - 1 ? input.caption : `A considered approach to ${input.headline.toLocaleLowerCase()}.`, label: `Concept illustration · ${index + 1}/${slides.length}` }));
}

/** Monday/Wednesday/Friday cadence for each ISO week; UTC and deterministic. */
export function planWeeklyCadence(weekStarting: string): string[] {
  const date = new Date(`${weekStarting}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStarting) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== weekStarting || date.getUTCDay() !== 1) throw new Error("Provide a valid Monday date in YYYY-MM-DD format");
  return [0, 2, 4].map((offset) => { const day = new Date(date); day.setUTCDate(date.getUTCDate() + offset); return day.toISOString().slice(0, 10); });
}

export function validateCreative(item: Pick<CreativeResult, "headline" | "caption" | "brief" | "format">): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  for (const [name, value, max] of [["headline", item.headline, 220], ["caption", item.caption, 1200], ["brief", item.brief, 1200]] as const) {
    if (!value.trim()) issues.push(`${name} is required`); if (value.length > max) issues.push(`${name} exceeds ${max} characters`);
  }
  if (/(\b\d+(?:\.\d+)?%\s*(?:increase|growth|savings|return)|\b(?:#1|best in [\w ]+|guaranteed results)\b)/i.test(`${item.headline} ${item.caption} ${item.brief}`)) issues.push("Remove unsupported performance or superiority claims");
  if (item.format === "reel" && !/(storyboard|shot|scene|frame)/i.test(item.brief)) issues.push("Reel brief must describe a storyboard");
  return { valid: issues.length === 0, issues };
}

export interface CreativeProvider { readonly id: string; render(prompt: string): Promise<{ url: string }>; }
export class UnconfiguredCreativeProvider implements CreativeProvider {
  readonly id = "unconfigured";
  async render(_prompt: string): Promise<{ url: string }> { throw new Error("Creative provider is not configured; use the built-in static SVG renderer."); }
}
