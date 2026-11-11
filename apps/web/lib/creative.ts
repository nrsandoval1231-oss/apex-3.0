/** Deterministic, offline creative tools for the Apex marketing studio. */

export const CREATIVE_DIVISIONS = ["designer-pools", "concrete-coating", "design-renovation"] as const;
export type CreativeDivision = (typeof CREATIVE_DIVISIONS)[number];
export type CreativeFormat = "post" | "carousel" | "reel";
export type CreativeHistoryItem = { rotation?: number; headline?: string; topic?: string; date?: string; scheduledFor?: string; storyCategory?: string; lighting?: string };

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

const STORIES = [
  { category: "everyday", angle: "Make room for everyday moments", prompt: "Design around the routines and small moments that make a place feel like yours." },
  { category: "gathering", angle: "Bring people together", prompt: "Think about the people you want to welcome and how the space can bring them together." },
  { category: "craft", angle: "Let thoughtful details lead", prompt: "Material, finish, and proportion work together to shape the feeling of a space." },
  { category: "setting", angle: "Start with the setting", prompt: "Every home and property has its own character. Let it guide the design." },
  { category: "possibility", angle: "Explore a new possibility", prompt: "An early idea can become a clear direction through a thoughtful conversation." },
  { category: "comfort", angle: "Create a place to unwind", prompt: "Consider the textures, shade, and quiet corners that help a space feel restful." },
  { category: "flow", angle: "Make the transition feel natural", prompt: "A considered connection between spaces can make the whole home feel more cohesive." },
  { category: "planning", angle: "Plan around how you live", prompt: "Start with how you use the space, then shape the details around it." },
  { category: "materials", angle: "Find the right material story", prompt: "Explore a palette of finishes that feels at home in its surroundings." },
  { category: "welcome", angle: "Make coming home feel special", prompt: "The spaces we return to each day deserve care and intention." },
  { category: "transformation", angle: "See the space with fresh eyes", prompt: "A new point of view can reveal possibilities in the place you already call home." },
  { category: "craftsmanship", angle: "Celebrate considered craftsmanship", prompt: "Careful planning and skilled work help bring a design idea to life." },
];
const LIGHTING = ["bright natural daylight", "soft overcast daylight", "warm late afternoon", "clear morning light", "gentle interior light", "dusk"] as const;
const MATERIALS = ["limestone and warm wood", "textured concrete and brushed metal", "pale stone with natural greenery", "matte finishes and warm timber", "subtle tile and tonal stone", "smooth surfaces with crafted details"] as const;
const EMOTIONS = ["welcoming", "calm", "thoughtful", "open", "restful", "gathering"] as const;

const SERVICE: Record<CreativeDivision, string[]> = {
  "designer-pools": ["pool design and outdoor living", "a custom pool and gathering space", "spas, water features, and finishing details"],
  "concrete-coating": ["durable finishes for garages and patios", "a coating selected for your space", "surface preparation, texture, and color"],
  "design-renovation": ["a thoughtful home renovation", "an addition that fits the whole home", "an outdoor transformation designed for gathering"],
};

export type CreativeResult = {
  division: CreativeDivision; format: CreativeFormat; topic: string; scheduledFor?: string;
  headline: string; caption: string; brief: string; rotation: number;
  visualDirection: string; storyCategory: string; lighting: string; material: string; emotion: string;
  storyboard?: string[]; conceptLabel: "Concept illustration";
};

function boundedText(value: unknown, max: number, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} must be text`);
  const clean = value.trim();
  if (!clean || clean.length > max) throw new Error(`${label} must contain 1–${max} characters`);
  return clean;
}

export function generateCreative(input: { division: CreativeDivision; format: CreativeFormat; topic: string; history?: CreativeHistoryItem[]; scheduledFor?: string }): CreativeResult {
  if (!CREATIVE_DIVISIONS.includes(input.division)) throw new Error("Unknown division");
  if (!( ["post", "carousel", "reel"] as const).includes(input.format)) throw new Error("Unknown format");
  const topic = boundedText(input.topic, 180, "Topic");
  if ((input.history?.length ?? 0) > 500) throw new Error("History is too large");
  const history = input.history ?? [];
  const asOf = input.scheduledFor ?? history.map((item) => item.scheduledFor ?? item.date).filter((date): date is string => Boolean(date)).sort().at(-1) ?? "1970-01-01";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(`${asOf}T00:00:00Z`))) throw new Error("scheduledFor must be a YYYY-MM-DD date");
  const cutoff = Date.parse(`${asOf}T00:00:00Z`) - 90 * 86400000;
  const recentHistory = history.filter((item) => { const date = item.scheduledFor ?? item.date; return !date || (Date.parse(`${date}T00:00:00Z`) >= cutoff && Date.parse(`${date}T00:00:00Z`) <= Date.parse(`${asOf}T00:00:00Z`)); });
  const lastStory = recentHistory.at(-1)?.storyCategory;
  let rotation = recentHistory.length % STORIES.length;
  for (let offset = 0; offset < STORIES.length; offset++) { const candidate = (rotation + offset) % STORIES.length; if (STORIES[candidate].category !== lastStory) { rotation = candidate; break; } }
  const strategy = STORIES[rotation];
  const division = BRAND.divisions[input.division];
  const service = SERVICE[input.division][rotation % SERVICE[input.division].length];
  const material = MATERIALS[(rotation + CREATIVE_DIVISIONS.indexOf(input.division)) % MATERIALS.length];
  const emotion = EMOTIONS[(rotation + CREATIVE_DIVISIONS.indexOf(input.division)) % EMOTIONS.length];
  const usedHeadlines = new Set(recentHistory.map((item) => item.headline?.toLocaleLowerCase()).filter(Boolean));
  const headlineBase = `${strategy.angle}: ${service}`;
  let headline = headlineBase;
  for (let suffix = 2; usedHeadlines.has(headline.toLocaleLowerCase()); suffix++) headline = `${headlineBase}, considered for your home ${suffix}`;
  const prompt = strategy.category === lastStory ? STORIES[(rotation + 1) % STORIES.length].prompt : strategy.prompt;
  const caption = `${prompt} Explore ${service} with ${division.name}. ${BRAND.tagline}`;
  const duskCount = recentHistory.filter((item) => item.lighting === "dusk").length;
  const lighting = (rotation + recentHistory.length) % LIGHTING.length === LIGHTING.length - 1 && duskCount < 2 ? "dusk" : LIGHTING[(rotation + recentHistory.length) % (LIGHTING.length - 1)];
  const visualDirection = `Abstract architectural linework and geometric forms using ${material}, with ${lighting} and a ${emotion} mood, in ${division.accent} on deep charcoal; no photography or customer project claims.`;
  const result: CreativeResult = {
    division: input.division, format: input.format, topic, scheduledFor: input.scheduledFor, headline, caption,
    brief: `${input.format === "reel" ? "Storyboard for a short reel" : `Create a ${input.format}`} about “${topic}” for ${division.name}. Focus: ${strategy.angle.toLowerCase()}. Use an abstract architectural concept graphic and the approved division accent. Do not imply a completed customer project or measured result.`,
    rotation, visualDirection, storyCategory: strategy.category, lighting, material, emotion, conceptLabel: "Concept illustration",
  };
  if (input.format === "reel") result.storyboard = [`Opening: ${topic} as a quiet title card.`, `Middle: abstract design lines reveal ${service}.`, `Close: invite the viewer to explore ${division.name}; show “${BRAND.tagline}”.`];
  return result;
}

export type StaticCreativeInput = { division: CreativeDivision; headline: string; caption: string; width?: number; height?: number; label?: string; rotation?: number; lighting?: string; material?: string; emotion?: string };
function xml(value: string): string { return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!); }
function wrap(text: string, max: number, lines: number): string[] {
  const words = text.split(/\s+/).flatMap((word) => {
    const chars = Array.from(word); const chunks: string[] = [];
    while (chars.length > max) chunks.push(chars.splice(0, max).join(""));
    if (chars.length) chunks.push(chars.join(""));
    return chunks;
  }); const output: string[] = []; let line = "";
  for (const word of words) { const next = line ? `${line} ${word}` : word; if (next.length > max && line) { output.push(line); line = word; } else line = next; if (output.length === lines) break; }
  if (line && output.length < lines) output.push(line);
  return output;
}
function fitTextAttribute(text: string, fontSize: number, averageGlyphWidth: number): string {
  return Array.from(text).length * fontSize * averageGlyphWidth > 920 ? ' textLength="920" lengthAdjust="spacingAndGlyphs"' : "";
}
export function renderStaticCreative(input: StaticCreativeInput): string {
  if (!CREATIVE_DIVISIONS.includes(input.division)) throw new Error("Unknown division");
  const headline = boundedText(input.headline, 220, "Headline"); const caption = boundedText(input.caption, 1200, "Caption");
  const width = input.width ?? 1080; const height = input.height ?? 1080;
  if (!Number.isInteger(width) || width < 320 || width > 2160 || !Number.isInteger(height) || height < 320 || height > 2160) throw new Error("Canvas dimensions must be 320–2160 pixels");
  const rotation = input.rotation ?? 0;
  if (!Number.isInteger(rotation) || rotation < 0 || rotation > 11) throw new Error("Rotation must be an integer from 0 to 11");
  const accent = BRAND.divisions[input.division].accent;
  // Draw on a 1080px design grid so every viewport scales typography and spacing together.
  const headlineLines = wrap(headline, 34, 10);
  const captionLines = wrap(caption, 76, 20);
  const titleSize = Math.min(54, Math.floor(300 / Math.max(1, headlineLines.length) / 1.25));
  const titleStep = Math.floor(titleSize * 1.25);
  const titleStart = 450;
  const captionSize = Math.min(22, Math.floor(190 / Math.max(1, captionLines.length) / 1.2));
  const captionStep = Math.floor(captionSize * 1.2);
  const title = headlineLines.map((line, i) => `<text x="80" y="${titleStart + i * titleStep}"${fitTextAttribute(line, titleSize, 0.62)} font-family="Montserrat, sans-serif" font-size="${titleSize}" font-weight="600" fill="#f5f5f5">${xml(line)}</text>`).join("");
  const copy = captionLines.map((line, i) => `<text x="80" y="${760 + i * captionStep}"${fitTextAttribute(line, captionSize, 0.56)} font-family="Open Sans, sans-serif" font-size="${captionSize}" fill="#dce1e2">${xml(line)}</text>`).join("");
  const motif = rotation % 4;
  const shape = [
    `<path d="M0 324 L496 0 H1080 L680 367 Z" fill="${accent}" opacity=".13"/><path d="M734 0 L1080 0 L1080 583 Z" fill="none" stroke="${accent}" stroke-width="3" opacity=".75"/><circle cx="853" cy="281" r="140" fill="none" stroke="${accent}" stroke-width="2" opacity=".6"/>`,
    `<path d="M0 110 L1080 390 L1080 560 L0 278 Z" fill="${accent}" opacity=".12"/><path d="M650 0 L1080 0 L780 420 Z" fill="none" stroke="${accent}" stroke-width="3" opacity=".8"/><circle cx="855" cy="225" r="110" fill="${accent}" opacity=".13"/>`,
    `<path d="M0 430 L1080 70 L1080 250 L0 610 Z" fill="${accent}" opacity=".12"/><path d="M700 0 L1080 320 L1080 0 Z" fill="none" stroke="${accent}" stroke-width="3" opacity=".8"/><circle cx="850" cy="300" r="150" fill="none" stroke="${accent}" stroke-width="2" opacity=".6"/>`,
    `<path d="M0 0 H440 L820 400 H540 Z" fill="${accent}" opacity=".12"/><path d="M680 0 L1080 0 L1080 440 Z" fill="none" stroke="${accent}" stroke-width="3" opacity=".8"/><circle cx="825" cy="260" r="95" fill="${accent}" opacity=".13"/>`,
  ][motif];
  const variedShape = `<g transform="rotate(${rotation * 30} 540 260)">${shape}</g>`;
  const light = input.lighting === "dusk" ? `<circle cx="850" cy="245" r="190" fill="${accent}" opacity=".08"/>` : "";
  const meta = [input.material, input.lighting, input.emotion].filter(Boolean).join(" · ");
  const descriptor = meta ? `<text x="80" y="130" font-family="Open Sans, sans-serif" font-size="13" fill="#c1c8ca">${xml(meta.slice(0, 90))}</text>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1080 1080" role="img" aria-label="${xml(headline)}"><rect width="1080" height="1080" fill="#080e11"/>${variedShape}${light}<text x="80" y="95" font-family="Montserrat, sans-serif" font-size="19" letter-spacing="4" fill="${accent}">APEX · ${xml(BRAND.divisions[input.division].name.toUpperCase())}</text>${descriptor}${title}${copy}<text x="80" y="992" font-family="Montserrat, sans-serif" font-size="18" fill="#f5f5f5">${xml(BRAND.tagline)}</text><text x="1000" y="1032" text-anchor="end" font-family="Open Sans, sans-serif" font-size="13" fill="#c1c8ca">Concept illustration</text></svg>`;
}

export function composeCarousel(input: { division: CreativeDivision; headline: string; caption: string; slides?: string[] }): string[] {
  const slides = input.slides ?? [input.headline, "Explore the details that bring the design together.", "A considered direction, shaped around your home."];
  if (slides.length < 2 || slides.length > 8) throw new Error("Carousel must have 2–8 slides");
  return slides.map((text, index) => renderStaticCreative({ division: input.division, headline: boundedText(text, 220, "Slide text"), caption: index === slides.length - 1 ? input.caption : `A considered approach to ${input.headline.toLocaleLowerCase()}.`, rotation: index, label: `Concept illustration · ${index + 1}/${slides.length}` }));
}

/** Monday/Wednesday/Friday cadence for each ISO week; UTC and deterministic. */
export function planWeeklyCadence(weekStarting: string): string[] {
  const date = new Date(`${weekStarting}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStarting) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== weekStarting || date.getUTCDay() !== 1) throw new Error("Provide a valid Monday date in YYYY-MM-DD format");
  return [0, 2, 4].map((offset) => { const day = new Date(date); day.setUTCDate(date.getUTCDate() + offset); return day.toISOString().slice(0, 10); });
}

/** Build a four-week Monday/Wednesday/Friday calendar across the three divisions. */
export function generateMonthlyPlan(input: { month: string; history?: CreativeHistoryItem[] }): CreativeResult[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw new Error("month must use YYYY-MM format");
  if ((input.history?.length ?? 0) > 500) throw new Error("History is too large");
  const [year, month] = input.month.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const firstMonday = new Date(first);
  firstMonday.setUTCDate(1 + ((8 - first.getUTCDay()) % 7));
  const history = [...(input.history ?? [])];
  const output: CreativeResult[] = [];
  const formats: CreativeFormat[] = ["post", "carousel", "reel"];
  for (let index = 0; index < 12; index++) {
    const date = new Date(firstMonday);
    date.setUTCDate(firstMonday.getUTCDate() + Math.floor(index / 3) * 7 + [0, 2, 4][index % 3]);
    const scheduledFor = date.toISOString().slice(0, 10);
    const division = CREATIVE_DIVISIONS[index % CREATIVE_DIVISIONS.length];
    const topic = SERVICE[division][Math.floor(index / CREATIVE_DIVISIONS.length) % SERVICE[division].length];
    const creative = generateCreative({ division, format: formats[index % formats.length], topic, scheduledFor, history });
    output.push(creative);
    history.push({ rotation: creative.rotation, headline: creative.headline, topic, scheduledFor, storyCategory: creative.storyCategory, lighting: creative.lighting });
  }
  return output;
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
