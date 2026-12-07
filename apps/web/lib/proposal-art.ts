// Self-contained, deterministic proposal artwork: the pencil-and-watercolour top-down pool plan,
// drawn in the house style of the painted design sketch (warm parchment ground, faint pencil
// grid, fine brown outlines, cut-block coping, hatched paver joints, a blue wash with a white
// crackle of caustics, and muted sage, olive and ochre planting with lavender accents). It is
// described once as a list of vector shapes ("prims") and drawn by the HTML renderer (inline
// SVG, with painterly filters) and the PDF renderer (pdf-lib paths, layered translucent
// washes), so the two agree.
// No images, no network, no randomness at render time (a seeded generator only).
// Every number is formatted here; no customer text is ever interpolated into a shape.

export type SwatchCategory =
  "interior" | "waterline" | "coping" | "decking" | "accents";
export const SWATCH_CATEGORIES: readonly SwatchCategory[] = [
  "interior",
  "waterline",
  "coping",
  "decking",
  "accents",
];
export const SWATCH_CATEGORY_LABELS: Record<SwatchCategory, string> = {
  interior: "Interior finish",
  waterline: "Waterline tile",
  coping: "Coping",
  decking: "Decking",
  accents: "Accents",
};

type Texture = "speckle" | "tile" | "stone" | "pavers" | "glow";
export type PaletteSwatch = {
  /** Sample label for the category in this palette. */
  label: string;
  base: string;
  accent: string;
  texture: Texture;
};
export type ProposalPalette = {
  id: string;
  name: string;
  water: { shallow: string; deep: string };
  coping: { base: string; joint: string };
  deck: { base: string; alt: string; joint: string };
  swatches: Record<SwatchCategory, PaletteSwatch>;
};

/** The owner's four sample palettes. Internal for now: a later catalog picks one per proposal. */
export const PROPOSAL_PALETTES: readonly ProposalPalette[] = [
  {
    id: "coastal-white",
    name: "Crisp Coastal White & Sky Blue",
    water: { shallow: "#86e6dc", deep: "#19a4bd" },
    coping: { base: "#f1e8d2", joint: "#cdbf9c" },
    deck: { base: "#e7dcc6", alt: "#f3ead8", joint: "#b9ab8b" },
    swatches: {
      interior: {
        label: "Bright white or sky-blue plaster",
        base: "#9fe0e6",
        accent: "#ffffff",
        texture: "speckle",
      },
      waterline: {
        label: "Glossy white or ice-blue porcelain",
        base: "#d8eef3",
        accent: "#ffffff",
        texture: "tile",
      },
      coping: {
        label: "Ivory travertine",
        base: "#f1e8d2",
        accent: "#cdbf9c",
        texture: "stone",
      },
      decking: {
        label: "Cream travertine pavers",
        base: "#e7dcc6",
        accent: "#b9ab8b",
        texture: "pavers",
      },
      accents: {
        label: "Brushed stainless sheer descents",
        base: "#aeb7bd",
        accent: "#eef2f4",
        texture: "glow",
      },
    },
  },
  {
    id: "desert-earth",
    name: "West Texas Desert Earth & Lagoon",
    water: { shallow: "#6fd9b4", deep: "#0f8f86" },
    coping: { base: "#d9b48a", joint: "#a9835c" },
    deck: { base: "#d8b68f", alt: "#e4c6a0", joint: "#a98764" },
    swatches: {
      interior: {
        label: "Warm tan or sandy beige plaster",
        base: "#d9bf94",
        accent: "#f3e3c4",
        texture: "speckle",
      },
      waterline: {
        label: "Speckled taupe, rust and slate-brown porcelain",
        base: "#8a6f5e",
        accent: "#c78a5d",
        texture: "tile",
      },
      coping: {
        label: "Autumn Blend flagstone",
        base: "#c59a72",
        accent: "#8c6a4c",
        texture: "stone",
      },
      decking: {
        label: "Warm buff or terracotta concrete",
        base: "#d8b68f",
        accent: "#a98764",
        texture: "pavers",
      },
      accents: {
        label: "Dark bronze fire bowls, moss-rock boulders",
        base: "#3b2f27",
        accent: "#f2b968",
        texture: "glow",
      },
    },
  },
  {
    id: "desert-monochrome",
    name: "Modern Desert Monochrome",
    water: { shallow: "#4a8fd8", deep: "#123f8e" },
    coping: { base: "#c9ccd0", joint: "#9aa0a8" },
    deck: { base: "#bfc3c8", alt: "#d1d4d8", joint: "#8f959c" },
    swatches: {
      interior: {
        label: "Medium-to-dark charcoal plaster",
        base: "#4b525a",
        accent: "#7b838c",
        texture: "speckle",
      },
      waterline: {
        label: "Matte slate or iridescent silver-grey glass",
        base: "#8c969e",
        accent: "#d3dadf",
        texture: "tile",
      },
      coping: {
        label: "Silver-grey travertine",
        base: "#c9ccd0",
        accent: "#9aa0a8",
        texture: "stone",
      },
      decking: {
        label: "Honed charcoal Lueders limestone",
        base: "#7c8187",
        accent: "#565b61",
        texture: "pavers",
      },
      accents: {
        label: "Black aluminum pergola, matte black spillways",
        base: "#1f2428",
        accent: "#cfd6dc",
        texture: "glow",
      },
    },
  },
  {
    id: "limestone-cobalt",
    name: "South Plains Limestone & Cobalt",
    water: { shallow: "#5ec2ee", deep: "#1665c7" },
    coping: { base: "#ead9b4", joint: "#bfa97b" },
    deck: { base: "#e3d2ab", alt: "#efe1c0", joint: "#b9a479" },
    swatches: {
      interior: {
        label: "Medium ocean-blue quartz with white and black flecks",
        base: "#3f86c9",
        accent: "#ffffff",
        texture: "speckle",
      },
      waterline: {
        label: "Cobalt and iridescent teal mosaic",
        base: "#1f56b3",
        accent: "#35c2c0",
        texture: "tile",
      },
      coping: {
        label: "Cream Lueders limestone",
        base: "#ead9b4",
        accent: "#bfa97b",
        texture: "stone",
      },
      decking: {
        label: "Buff Lueders limestone",
        base: "#e3d2ab",
        accent: "#b9a479",
        texture: "pavers",
      },
      accents: {
        label: "Warm LED lighting, cedar pergola posts",
        base: "#3a3028",
        accent: "#ffd37a",
        texture: "glow",
      },
    },
  },
];
export const DEFAULT_PROPOSAL_PALETTE = PROPOSAL_PALETTES[0];
export type Prim = {
  d: string;
  fill?: string;
  /** SVG-only paint (a gradient reference) used instead of `fill` in the browser. */
  svgFill?: string;
  op?: number;
  stroke?: string;
  sw?: number;
  sop?: number;
  dash?: string;
  /** Consecutive prims with the same effect share one filtered SVG group. */
  fx?: "ripple" | "wc" | "edge" | "soft";
  only?: "svg" | "pdf";
  /** Raw SVG markup (built from numbers only), browser only. */
  raw?: string;
};
export type ArtLabel = {
  text: string;
  x: number;
  y: number;
  size: number;
  fill: string;
  anchor: "middle";
};

const n = (v: number) => String(Math.round(v * 100) / 100);
const rand = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const rectD = (x: number, y: number, w: number, h: number, r = 0) =>
  r > 0
    ? `M${n(x + r)} ${n(y)}H${n(x + w - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + w)} ${n(y + r)}V${n(y + h - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + w - r)} ${n(y + h)}H${n(x + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y + h - r)}V${n(y + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}Z`
    : `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;
const ellD = (cx: number, cy: number, rx: number, ry: number, rot = 0) => {
  const c = Math.cos((rot * Math.PI) / 180),
    s = Math.sin((rot * Math.PI) / 180),
    ax = cx - rx * c,
    ay = cy - rx * s,
    bx = cx + rx * c,
    by = cy + rx * s;
  return `M${n(ax)} ${n(ay)}A${n(rx)} ${n(ry)} ${n(rot)} 1 1 ${n(bx)} ${n(by)}A${n(rx)} ${n(ry)} ${n(rot)} 1 1 ${n(ax)} ${n(ay)}Z`;
};
const arcD = (cx: number, cy: number, rx: number, ry: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  return `M${n(cx + rx * Math.cos(-a))} ${n(cy + ry * Math.sin(-a))}A${n(rx)} ${n(ry)} 0 0 1 ${n(cx + rx * Math.cos(a))} ${n(cy + ry * Math.sin(a))}`;
};
const hex = (value: string) => [
  parseInt(value.slice(1, 3), 16),
  parseInt(value.slice(3, 5), 16),
  parseInt(value.slice(5, 7), 16),
];
const mix = (a: string, b: string, t: number) => {
  const x = hex(a),
    y = hex(b);
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(x[i] + (y[i] - x[i]) * t)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};

/** What the proposal's own words say about the pool. No signal means no feature drawn. */
export type PoolFeatures = { spa: boolean; shelf: boolean; bubblers: boolean };
const FEATURE_PATTERNS: Record<keyof PoolFeatures, RegExp> = {
  spa: /\b(?:spa|hot tub|jacuzzi)\b/gi,
  shelf: /\b(?:sun shelf|tanning ledge|tanning shelf|baja shelf|sun ledge)\b/gi,
  bubblers: /\b(?:bubblers?|deck jets?)\b/gi,
};
// A feature a scope item removes or rules out is not a feature the pool has.
// "existing" is deliberately here: an existing spa is not part of the new work, and drawing
// nothing is the safe error for an illustration.
const NEGATED_BEFORE =
  /\b(?:no|without|remove|removal|demolish|demolition|demo|existing|optional|future|stub|exclude|excludes|excluding|excluded|prep|rough-in|rough in|pre-?plumb(?:ed)?|alternate|separate|allowance|owner[- ](?:supplied|provided)|by owner)\b/i;
// Words after the feature that rule it out, defer it or hand it to someone else.
const NEGATED_AFTER =
  /\b(?:not|excluded|omitted|removed|by others|by owner|owner[- ]supplied|owner[- ]provided|separate(?:ly)?|alternate|allowance only|optional|future|ready|stub|later|phase|prep|rough-in|rough in)\b/i;
/**
 * Features come only from the items given (scope inclusions and selected material names).
 * Within an item a match is ignored when a hyphen follows ("spa-like") or when it is
 * negated or being removed in the same clause just before it, or when the rest of the
 * item says it is excluded, optional, future, by others or left to a later phase.
 */
export function detectPoolFeatures(items: readonly string[]): PoolFeatures {
  const found = { spa: false, shelf: false, bubblers: false };
  for (const item of items)
    for (const feature of Object.keys(
      FEATURE_PATTERNS,
    ) as (keyof PoolFeatures)[]) {
      if (found[feature]) continue;
      for (const match of item.matchAll(FEATURE_PATTERNS[feature])) {
        const end = match.index + match[0].length;
        if (item[end] === "-") continue;
        const clause =
          item
            .slice(0, match.index)
            .split(/[,;:.()]/)
            .pop() ?? "";
        // "Add alternate: spa" names the feature after a colon, so the whole item is read.
        if (/\balternates?\b/i.test(item)) continue;
        const after = item.slice(end).split(/[;.\n]/)[0];
        if (NEGATED_AFTER.test(after)) continue;
        if (NEGATED_BEFORE.test(clause.trim().split(/\s+/).slice(-3).join(" ")))
          continue;
        found[feature] = true;
      }
    }
  return found;
}

export const PLAN_ILLUSTRATION_CAVEAT =
  "Representative illustration — furnishings, planting, steps and finishes are illustrative; the scope and selections pages govern.";
/** Always shown with the painted illustration, which is a generic design and not this pool. */
export const PLAN_PAINTED_NOTE =
  "Representative illustration, not to scale and not your pool's layout. Furnishings, planting, steps and finishes are illustrative; structures, furniture and water features are not included unless listed in your scope. The scope and selections pages govern.";
export const PLAN_NOT_TO_SCALE = "Not to scale.";
/** The pool's drawn aspect ratio is held to a drawable range; outside it the plan is not to scale. */
export const planRatio = (plan: { length: number; width: number }) =>
  Math.min(4, Math.max(0.6, plan.length / plan.width));
export const planIsClamped = (plan: { length: number; width: number }) =>
  planRatio(plan) !== plan.length / plan.width;
/** The caption under every plan, whatever the proposal's readiness. */
export const planCaveat = (plan: { length: number; width: number }) =>
  planIsClamped(plan)
    ? `${PLAN_ILLUSTRATION_CAVEAT} ${PLAN_NOT_TO_SCALE}`
    : PLAN_ILLUSTRATION_CAVEAT;
/** The one caption under a plan: the painted picture's own note, or the drawn plan's caveat. */
export const planCaption = (plan: {
  geometry: { length: number; width: number };
  raster: boolean;
}) => (plan.raster ? PLAN_PAINTED_NOTE : planCaveat(plan.geometry));
/** One formatter for the plan label and the design text. */
export const formatDimensions = (plan: {
  length: number;
  width: number;
  unit: string;
}) => `${plan.length} × ${plan.width} ${plan.unit}`;

export type PlanGeometry = {
  unit: string;
  length: number;
  width: number;
  profile: { length: number; startDepth: number; endDepth: number }[];
};
export type PoolScene = {
  width: number;
  height: number;
  prims: Prim[];
  labels: ArtLabel[];
  defs: string;
  /** True when the drawn aspect ratio was held to a drawable range (not to scale). */
  clamped: boolean;
};

const depthAt = (profile: PlanGeometry["profile"], t: number) => {
  const total = profile.reduce((s, p) => s + p.length, 0) || 1;
  let at = t * total;
  for (const p of profile) {
    if (at <= p.length)
      return p.startDepth + (p.endDepth - p.startDepth) * (at / p.length);
    at -= p.length;
  }
  return profile[profile.length - 1].endDepth;
};

/** Top-down plan of the pool, in a canvas sized to the pool's own aspect ratio. */
export function buildPoolScene(
  plan: PlanGeometry,
  options: {
    features: PoolFeatures;
    palette?: ProposalPalette;
  },
): PoolScene {
  const palette = options.palette ?? DEFAULT_PROPOSAL_PALETTE,
    { features } = options,
    ratio = planRatio(plan),
    poolW = Math.min(560, 340 * ratio),
    poolH = poolW / ratio,
    M = 84,
    Mt = 84,
    Mb = 84,
    Wc = poolW + 2 * M,
    Hc = poolH + Mt + Mb,
    random = rand(Math.round(plan.length * 131 + plan.width * 7 + 17)),
    prims: Prim[] = [],
    labels: ArtLabel[] = [],
    px = M,
    py = Mt,
    s = Math.min(1, poolH / 170);
  const add = (p: Prim) => prims.push(p);
  const spaS = features.spa ? Math.min(96, poolH * 0.38, poolW * 0.25) : 0,
    stepW = Math.min(78, poolW * 0.2),
    stepH = Math.min(64, poolH * 0.3),
    shelfW = features.shelf
      ? Math.min(118, Math.max(64, poolW * 0.23), poolW * 0.35)
      : 0;
  // Depth colour: the shallow end of the design reads lighter than the deep end.
  const depths = Array.from({ length: 9 }, (_, i) =>
      depthAt(plan.profile, i / 8),
    ),
    lo = Math.min(...depths),
    hi = Math.max(...depths),
    waterAt = (t: number) => {
      const d = depthAt(plan.profile, t);
      return mix(
        palette.water.shallow,
        palette.water.deep,
        hi > lo ? 0.15 + 0.7 * ((d - lo) / (hi - lo)) : 0.4,
      );
    };
  const stops = depths
    .map(
      (_, i) => `<stop offset="${n(i / 8)}" stop-color="${waterAt(i / 8)}"/>`,
    )
    .join("");
  const PARCH = "#f3dcb6",
    PENCIL = "#7a5c3a",
    warm = (colour: string, t = 0.3) => mix(colour, PARCH, t),
    deckBase = warm(palette.deck.base),
    deckAlt = warm(palette.deck.alt),
    copingBase = warm(palette.coping.base, 0.22),
    deckTone = mix(deckBase, palette.deck.joint, 0.25),
    defs = `<linearGradient id="pp-water" x1="0" x2="1" y1="0" y2="0">${stops}</linearGradient><linearGradient id="pp-deck" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${deckAlt}"/><stop offset="0.55" stop-color="${deckTone}"/><stop offset="1" stop-color="${mix(deckBase, palette.deck.joint, 0.5)}"/></linearGradient><radialGradient id="pp-spa" cx=".5" cy=".5" r=".7"><stop offset="0" stop-color="${mix(palette.water.shallow, "#ffffff", 0.35)}"/><stop offset="1" stop-color="${palette.water.shallow}"/></radialGradient><clipPath id="pp-clip"><path d="${rectD(px, py, poolW, poolH, 5)}"/></clipPath><filter id="pp-ripple" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.012 0.03" numOctaves="2" seed="5" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="9" xChannelSelector="R" yChannelSelector="G"/></filter><filter id="pp-wc" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.022" numOctaves="3" seed="7" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="7" xChannelSelector="R" yChannelSelector="G" result="d"/><feGaussianBlur in="d" stdDeviation="0.9"/></filter><filter id="pp-edge" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.016" numOctaves="3" seed="11" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="36" xChannelSelector="R" yChannelSelector="G" result="d"/><feGaussianBlur in="d" stdDeviation="8"/></filter><filter id="pp-soft" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="0.9"/></filter>`;

  // 1. Deck: a soft watercolour wash of paving whose edges feather into the paper margin.
  const I = 22,
    washD = rectD(I, I, Wc - 2 * I, Hc - 2 * I, 34);
  add({
    d: washD,
    fill: deckBase,
    svgFill: "url(#pp-deck)",
    only: "svg",
    fx: "edge",
  });
  // The PDF stacks translucent insets, strongest at the centre, for the same feathered edge.
  for (let layer = 0; layer < 8; layer++) {
    const k = layer * 5;
    add({
      d: rectD(I + k, I + k, Wc - 2 * (I + k), Hc - 2 * (I + k), 34),
      fill: deckTone,
      op: layer === 7 ? 0.5 : 0.24,
      only: "pdf",
    });
  }
  // Pigment pooling: a few larger, softer patches of the alternate and joint colours.
  for (let i = 0; i < 12; i++)
    add({
      d: ellD(
        I + 30 + random() * (Wc - 2 * I - 60),
        I + 30 + random() * (Hc - 2 * I - 60),
        30 + random() * 70,
        18 + random() * 40,
        random() * 180,
      ),
      fill: i % 2 ? deckAlt : palette.deck.joint,
      op: i % 2 ? 0.3 : 0.16,
      fx: "wc",
    });
  // Faint pencil grid across the whole sheet, like the drafting lines of the sketch.
  let grid = "";
  for (let gx = 36; gx < Wc - 10; gx += 64) grid += `M${n(gx)} 6V${n(Hc - 6)}`;
  for (let gy = 36; gy < Hc - 10; gy += 64) grid += `M6 ${n(gy)}H${n(Wc - 6)}`;
  add({ d: grid, stroke: PENCIL, sw: 0.6, sop: 0.16 });
  const rowH = 26,
    paverW = 56,
    P = I + 16;
  let joints = "",
    hatch = "";
  for (let row = 0; P + row * rowH + rowH <= Hc - P; row++) {
    const y = P + row * rowH,
      off = (row % 2) * (paverW / 2);
    joints += `M${n(P)} ${n(y)}H${n(Wc - P)}`;
    for (let x = P - off; x < Wc - P; x += paverW) {
      const inside = x >= P && x + paverW <= Wc - P;
      if (x > P) joints += `M${n(x)} ${n(y)}V${n(y + rowH)}`;
      if (random() < 0.4 && inside)
        add({
          d: rectD(x + 0.8, y + 0.8, paverW - 1.6, rowH - 1.6),
          fill: random() < 0.5 ? deckAlt : palette.deck.joint,
          op: 0.12,
          fx: "soft",
        });
      // Hatching tucked into the corner of some pavers, as a pencil would shade a joint.
      if (inside && random() < 0.55)
        hatch += `M${n(x + 3)} ${n(y + rowH - 3)}L${n(x + 9)} ${n(y + rowH - 9)}M${n(x + 6)} ${n(y + rowH - 3)}L${n(x + 12)} ${n(y + rowH - 9)}M${n(x + paverW - 10)} ${n(y + 9)}L${n(x + paverW - 4)} ${n(y + 3)}`;
    }
  }
  add({
    d: joints,
    stroke: PENCIL,
    sw: 0.6,
    sop: 0.34,
  });
  add({ d: hatch, stroke: PENCIL, sw: 0.5, sop: 0.3 });

  // 2. Pool: soft shadow, coping band, water.
  add({
    d: rectD(px - 8, py - 7, poolW + 22, poolH + 22, 14),
    fill: "#3b3226",
    op: 0.13,
  });
  add({
    d: rectD(px - 11, py - 11, poolW + 22, poolH + 22, 12),
    fill: copingBase,
    stroke: PENCIL,
    sw: 1,
  });
  // The coping is a band of cut stone blocks: a joint every block, all the way round.
  let blocks = "";
  for (let bx = px - 4; bx < px + poolW + 6; bx += 27)
    blocks += `M${n(bx)} ${n(py - 11)}V${n(py - 1)}M${n(bx)} ${n(py + poolH + 1)}V${n(py + poolH + 11)}`;
  for (let by = py - 4; by < py + poolH + 6; by += 27)
    blocks += `M${n(px - 11)} ${n(by)}H${n(px - 1)}M${n(px + poolW + 1)} ${n(by)}H${n(px + poolW + 11)}`;
  add({ d: blocks, stroke: PENCIL, sw: 0.7, sop: 0.55 });
  add({
    d: rectD(px - 1, py - 1, poolW + 2, poolH + 2, 5),
    stroke: PENCIL,
    sw: 0.8,
    sop: 0.7,
  });
  add({
    d: rectD(px - 10, py - 10, poolW + 20, poolH + 20, 11),
    stroke: "#ffffff",
    sw: 1,
    sop: 0.45,
  });
  add({
    d: rectD(px, py, poolW, poolH, 5),
    fill: waterAt(0.5),
    svgFill: "url(#pp-water)",
    fx: "wc",
  });
  // Browser gets a real gradient; the PDF steps the same colours in thin strips.
  const strips = 28;
  for (let i = 0; i < strips; i++)
    add({
      d: rectD(px + (poolW * i) / strips, py, poolW / strips + 0.6, poolH),
      fill: waterAt((i + 0.5) / strips),
      only: "pdf",
    });
  // The white crackle of caustics: a jittered net of fine, slightly bent lines.
  const cell = 34,
    cols = Math.ceil(poolW / cell) + 1,
    rows = Math.ceil(poolH / cell) + 1,
    pts = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => ({
        x:
          px +
          c * cell +
          (r % 2 ? cell / 2 : 0) +
          (random() - 0.5) * cell * 0.7,
        y: py + r * cell + (random() - 0.5) * cell * 0.7,
      })),
    );
  let crackle = "";
  const inPool = (q: { x: number; y: number }) =>
    q.x > px + 3 &&
    q.x < px + poolW - 3 &&
    q.y > py + 3 &&
    q.y < py + poolH - 3;
  const link = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    if (!inPool(a) || !inPool(b)) return;
    const mx = (a.x + b.x) / 2 + (random() - 0.5) * 9,
      my = (a.y + b.y) / 2 + (random() - 0.5) * 9;
    crackle += `M${n(a.x)} ${n(a.y)}Q${n(mx)} ${n(my)} ${n(b.x)} ${n(b.y)}`;
  };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) link(pts[r][c], pts[r][c + 1]);
      if (r + 1 < rows) link(pts[r][c], pts[r + 1][c]);
      if (r + 1 < rows && c + (r % 2) < cols && random() < 0.6)
        link(pts[r][c], pts[r + 1][c + (r % 2)]);
    }
  add({ d: crackle, stroke: "#ffffff", sw: 3.2, sop: 0.13, fx: "wc" });
  add({ d: crackle, stroke: "#ffffff", sw: 1.1, sop: 0.55 });
  // Painted washes: overlapping translucent pools of deep and light water colour.
  for (let i = 0; i < 6; i++) {
    const deep = i % 2 === 0;
    add({
      d: ellD(
        px + poolW * (0.12 + random() * 0.76),
        py + poolH * (0.15 + random() * 0.7),
        Math.min(poolW * 0.3, 40 + random() * 90),
        Math.min(poolH * 0.32, 22 + random() * 46),
        random() * 40 - 20,
      ),
      fill: deep
        ? palette.water.deep
        : mix(palette.water.shallow, "#ffffff", 0.45),
      op: deep ? 0.2 : 0.3,
      fx: "wc",
    });
  }
  // Painted caustic highlights: loose white brush strokes and soft pools of light.
  const strokes = Math.round((poolW * poolH) / 4200);
  for (let i = 0; i < strokes; i++) {
    const x = px + 12 + random() * (poolW - 40),
      y = py + 10 + random() * (poolH - 20),
      len = 12 + random() * 26,
      bend = (random() - 0.5) * 12;
    add({
      d: `M${n(x)} ${n(y)}Q${n(x + len / 2)} ${n(y + bend)} ${n(x + len)} ${n(y + bend / 3)}`,
      stroke: "#ffffff",
      sw: 1.2 + random() * 1.8,
      sop: 0.22 + random() * 0.2,
      fx: "wc",
    });
  }
  const blobs = Math.round((poolW * poolH) / 2600);
  for (let i = 0; i < blobs; i++)
    add({
      d: ellD(
        px + 8 + random() * (poolW - 16),
        py + 8 + random() * (poolH - 16),
        4 + random() * 11,
        2 + random() * 5,
        random() * 180,
      ),
      fill: "#ffffff",
      op: 0.08 + random() * 0.14,
      fx: "wc",
    });
  add({
    d: rectD(px + 2, py + 2, poolW - 4, poolH - 4, 4),
    stroke: "#0b5f78",
    sw: 4,
    sop: 0.2,
  });

  // 3. Entry steps (bottom-left corner of the pool).
  const tread = ["#f4eddb", "#e8efdc", "#d1ebe0", "#b9e3e0"];
  tread.forEach((fill, i) => {
    const w = stepW * (1 - 0.22 * i),
      h = stepH * (1 - 0.22 * i);
    add({
      d: rectD(px, py + poolH - h, w, h, 2),
      fill,
      op: 0.92 - i * 0.05,
      stroke: "#5eb1bd",
      sw: 0.8,
      sop: 0.5,
    });
  });

  // 4. Sun shelf with two loungers, and the umbrella table on the deck beside it.
  if (features.shelf) {
    const x0 = px + poolW - shelfW;
    add({ d: rectD(x0, py, shelfW, poolH, 4), fill: "#b4f0e3", op: 0.62 });
    add({
      d: `M${n(x0)} ${n(py)}V${n(py + poolH)}`,
      stroke: "#effaf5",
      sw: 2.4,
      sop: 0.85,
    });
    for (const dy of [-0.22, 0.22]) {
      const len = Math.min(shelfW - 18, 58 * s),
        wid = 21 * s,
        cx = x0 + shelfW / 2,
        cy = py + poolH / 2 + poolH * dy;
      add({
        d: rectD(cx - len / 2 + 3, cy - wid / 2 + 3, len, wid, 5 * s),
        fill: "#0b4f63",
        op: 0.2,
      });
      add({
        d: rectD(cx - len / 2, cy - wid / 2, len, wid, 5 * s),
        fill: "#f7f1e3",
        stroke: PENCIL,
        sw: 0.9,
        sop: 0.8,
      });
      add({
        d: rectD(cx - len / 2, cy - wid / 2, 15 * s, wid, 5 * s),
        fill: "#e6dcc3",
        stroke: PENCIL,
        sw: 0.7,
        sop: 0.7,
      });
      add({
        d: `M${n(cx - len / 2 + 22 * s)} ${n(cy - wid / 2 + 3)}H${n(cx + len / 2 - 4)}M${n(cx - len / 2 + 22 * s)} ${n(cy + wid / 2 - 3)}H${n(cx + len / 2 - 4)}`,
        stroke: palette.water.deep,
        sw: 1.4,
        sop: 0.55,
      });
    }
    const ux = px + poolW + 11 + 33,
      uy = py + poolH / 2,
      ur = 28 * Math.max(0.7, s);
    add({ d: ellD(ux + 5, uy + 6, ur, ur), fill: "#3b3226", op: 0.16 });
    add({ d: ellD(ux, uy, 11, 11), fill: "#8f7f68" });
    for (let i = 0; i < 8; i++) {
      const a0 = (i * Math.PI) / 4,
        a1 = ((i + 1) * Math.PI) / 4;
      add({
        d: `M${n(ux)} ${n(uy)}L${n(ux + ur * Math.cos(a0))} ${n(uy + ur * Math.sin(a0))}A${n(ur)} ${n(ur)} 0 0 1 ${n(ux + ur * Math.cos(a1))} ${n(uy + ur * Math.sin(a1))}Z`,
        fill: i % 2 ? "#e9b79c" : "#f6efdd",
        op: 0.96,
        stroke: "#c9b693",
        sw: 0.6,
      });
    }
    add({ d: ellD(ux, uy, 2.6, 2.6), fill: "#7a6a54" });
  }

  // 5. Raised spa in the top-left corner, spilling into the pool.
  if (features.spa) {
    const S = spaS;
    add({
      d: rectD(px + 3, py + 4, S + 9, S + 9, 5),
      fill: "#06394a",
      op: 0.22,
    });
    add({
      d: rectD(px, py, S + 8, S + 8, 4),
      fill: copingBase,
      stroke: PENCIL,
      sw: 1,
    });
    add({
      d: rectD(px + 6, py + 6, S - 4, S - 4, 3),
      fill: palette.water.shallow,
      svgFill: "url(#pp-spa)",
      stroke: "#ffffff",
      sw: 1,
      sop: 0.5,
    });
    for (let i = 0; i < 14; i++)
      add({
        d: ellD(
          px + 12 + random() * (S - 16),
          py + 12 + random() * (S - 16),
          0.8 + random() * 1.8,
          0.8 + random() * 1.8,
        ),
        fill: "#ffffff",
        op: 0.5,
      });
    add({
      d: rectD(px + S + 6, py + S * 0.25, 4, S * 0.5, 1),
      fill: palette.coping.joint,
    });
    add({
      d: rectD(px + S + 10, py + S * 0.25, 12, S * 0.5, 2),
      fill: "#ffffff",
      op: 0.7,
    });
    [14, 26, 40].forEach((r, i) =>
      add({
        d: arcD(px + S + 12, py + S / 2, r, r * 0.8, 70),
        stroke: "#ffffff",
        sw: 1.3,
        sop: 0.55 - i * 0.15,
      }),
    );
  }

  // 6. Bubblers along the top deck edge.
  if (features.bubblers) {
    const xa = px + (features.spa ? spaS + 34 : 36),
      xb = px + poolW - (features.shelf ? shelfW + 24 : 36),
      count = Math.max(0, Math.min(9, Math.floor((xb - xa) / 46) + 1)),
      jy = py - 25;
    for (let i = 0; i < count; i++) {
      const x = count > 1 ? xa + ((xb - xa) * i) / (count - 1) : (xa + xb) / 2;
      add({
        d: `M${n(x)} ${n(jy + 5)}Q${n(x + 7)} ${n(py - 4)} ${n(x + 3)} ${n(py + 22)}`,
        stroke: "#0f7f98",
        sw: 3.2,
        sop: 0.22,
      });
      add({
        d: `M${n(x)} ${n(jy + 5)}Q${n(x + 7)} ${n(py - 4)} ${n(x + 3)} ${n(py + 22)}`,
        stroke: "#ffffff",
        sw: 1.6,
        sop: 0.85,
      });
      add({
        d: ellD(x + 3, py + 24, 7, 3.4),
        stroke: "#ffffff",
        sw: 1,
        sop: 0.6,
      });
      add({ d: ellD(x, jy, 5, 5), fill: "#dfe3e6", stroke: "#8d969b", sw: 1 });
      add({ d: ellD(x, jy, 1.9, 1.9), fill: "#6a7378" });
    }
  }

  // 7. Planting: watercolour foliage, with darker accents and light touches.
  const shrub = (cx: number, cy: number, r: number) => {
    add({
      d: ellD(cx + 3, cy + 5, r * 1.3, r * 1.05),
      fill: "#2c3a22",
      op: 0.14,
      fx: "wc",
    });
    add({
      d: ellD(cx, cy, r * 1.08, r * 0.95, random() * 180),
      fill: "#7d8f5a",
      op: 0.5,
      fx: "wc",
    });
    const greens = ["#5f7048", "#7d8f5a", "#9aa56c", "#c2b77c"];
    for (let i = 0; i < 7; i++) {
      const a = random() * Math.PI * 2,
        d = random() * r * 0.7;
      add({
        d: ellD(
          cx + Math.cos(a) * d,
          cy + Math.sin(a) * d,
          r * (0.45 + random() * 0.35),
          r * (0.4 + random() * 0.3),
          random() * 180,
        ),
        fill: greens[Math.min(3, Math.floor(i / 2))],
        op: 0.72,
        fx: "wc",
      });
    }
    for (let i = 0; i < 3; i++)
      add({
        d: ellD(
          cx + (random() - 0.4) * r * 0.9,
          cy + (random() - 0.2) * r * 0.9,
          r * (0.18 + random() * 0.14),
          r * (0.14 + random() * 0.1),
          random() * 180,
        ),
        fill: "#4a5a36",
        op: 0.5,
        fx: "wc",
      });
    // Loose pencil leaf-strokes round the clump, and a touch of ochre.
    let leaves = "";
    for (let i = 0; i < 9; i++) {
      const a = random() * Math.PI * 2,
        d0 = r * (0.5 + random() * 0.55);
      leaves += `M${n(cx + Math.cos(a) * d0)} ${n(cy + Math.sin(a) * d0)}q${n(Math.cos(a + 1.2) * 5)} ${n(Math.sin(a + 1.2) * 5)} ${n(Math.cos(a) * 7)} ${n(Math.sin(a) * 7)}`;
    }
    add({ d: leaves, stroke: "#4a5a36", sw: 0.8, sop: 0.6 });
    add({
      d: ellD(cx + r * 0.2, cy - r * 0.15, r * 0.3, r * 0.22, random() * 180),
      fill: "#c79a4a",
      op: 0.32,
      fx: "wc",
    });
    for (let i = 0; i < 4; i++)
      add({
        d: ellD(cx + (random() - 0.5) * r, cy + (random() - 0.5) * r, 2.2, 2.2),
        fill: ["#9a86c4", "#b3a2d6", "#9a86c4", "#f3ecd6"][
          Math.floor(random() * 4)
        ],
        op: 0.85,
        fx: "soft",
      });
  };
  const palm = (cx: number, cy: number, r: number) => {
    add({
      d: ellD(cx + 4, cy + 6, r * 1.05, r * 0.9),
      fill: "#22301b",
      op: 0.14,
      fx: "wc",
    });
    const rot = random() * 40;
    for (let i = 0; i < 10; i++) {
      const a = ((rot + i * 36) * Math.PI) / 180,
        len = r * (0.78 + random() * 0.2);
      add({
        d: ellD(
          cx + Math.cos(a) * len * 0.52,
          cy + Math.sin(a) * len * 0.52,
          len * 0.5,
          r * 0.15,
          (a * 180) / Math.PI,
        ),
        fill: i % 2 ? "#6b7d4a" : "#879a5c",
        op: 0.8,
        stroke: "#4a5a36",
        sw: 0.6,
        sop: 0.5,
        fx: "wc",
      });
      add({
        d: `M${n(cx)} ${n(cy)}L${n(cx + Math.cos(a) * len)} ${n(cy + Math.sin(a) * len)}`,
        stroke: "#c9d3a2",
        sw: 0.8,
        sop: 0.6,
        fx: "wc",
      });
    }
    add({ d: ellD(cx, cy, r * 0.13, r * 0.13), fill: "#7a5a3a", fx: "wc" });
  };
  for (let x = 120; x < Wc - 100; x += 74 + random() * 18)
    shrub(x, 28 + random() * 6, 17 + random() * 6);
  for (let x = 90; x < Wc - 60; x += 78 + random() * 18)
    if (Math.abs(x - Wc / 2) > 190)
      shrub(x, Hc - 26 - random() * 4, 17 + random() * 6);
  for (let y = 140; y < Hc - 150; y += 92) {
    shrub(22, y, 16);
    if (!features.shelf) shrub(Wc - 22, y, 16);
  }
  palm(46, 46, 38);
  palm(Wc - 46, 46, 35);
  shrub(40, Hc - 42, 24);
  palm(Wc - 46, Hc - 46, 36);
  const boulder = (cx: number, cy: number, r: number) => {
    const sides = 8,
      shape = (scale: number, dx = 0, dy = 0) =>
        Array.from({ length: sides }, (_, i) => {
          const a = (i / sides) * Math.PI * 2 + 0.3,
            rr = r * scale * (0.82 + random() * 0.3);
          return `${i ? "L" : "M"}${n(cx + dx + Math.cos(a) * rr)} ${n(cy + dy + Math.sin(a) * rr * 0.85)}`;
        }).join("") + "Z";
    add({
      d: ellD(cx + 4, cy + 5, r * 1.1, r * 0.8),
      fill: "#3b3226",
      op: 0.18,
      fx: "soft",
    });
    add({ d: shape(1), fill: "#d6b78a", stroke: PENCIL, sw: 1, sop: 0.85 });
    add({
      d: shape(0.55, -r * 0.12, -r * 0.14),
      fill: "#ead3a8",
      op: 0.8,
      fx: "soft",
    });
  };
  boulder(Wc - 96, Hc - 40, 15);
  boulder(Wc - 70, Hc - 52, 11);
  boulder(Wc - 112, Hc - 58, 9);

  // 8. Light dimension label.
  const dims = formatDimensions(plan),
    pillW = dims.length * 12.5 + 36,
    pillY = py + poolH + 11 + 14,
    cx = Wc / 2;
  add({
    d: `M${n(px)} ${n(pillY + 17)}H${n(cx - pillW / 2)}M${n(cx + pillW / 2)} ${n(pillY + 17)}H${n(px + poolW)}M${n(px)} ${n(pillY + 11)}V${n(pillY + 23)}M${n(px + poolW)} ${n(pillY + 11)}V${n(pillY + 23)}`,
    stroke: "#b08d57",
    sw: 1,
    sop: 0.8,
  });
  add({
    d: rectD(cx - pillW / 2, pillY, pillW, 34, 17),
    fill: "#f1ede6",
    op: 0.96,
    stroke: "#b08d57",
    sw: 0.8,
    sop: 0.55,
  });
  labels.push({
    text: dims,
    x: cx,
    y: pillY + 23,
    size: 20,
    fill: "#2b2b2b",
    anchor: "middle",
  });
  return {
    clamped: planIsClamped(plan),
    width: Wc,
    height: Hc,
    prims,
    labels,
    defs,
  };
}

const attr = (p: Prim, svgPaint: boolean) => {
  const fill = p.fill ? (svgPaint && p.svgFill ? p.svgFill : p.fill) : "none";
  return `<path d="${p.d}" fill="${fill}"${p.fill && p.op !== undefined ? ` fill-opacity="${n(p.op)}"` : ""}${p.stroke ? ` stroke="${p.stroke}" stroke-width="${n(p.sw ?? 1)}" stroke-opacity="${n(p.sop ?? p.op ?? 1)}"${p.dash ? ` stroke-dasharray="${p.dash}"` : ""}` : ""}/>`;
};
const FILTER_ID = {
  ripple: "pp-ripple",
  wc: "pp-wc",
  edge: "pp-edge",
  soft: "pp-soft",
} as const;
/** Inline SVG markup for a list of prims (browser draw path). */
export function primsToSvg(prims: Prim[]): string {
  let out = "",
    open: Prim["fx"];
  for (const p of prims) {
    if (p.only === "pdf") continue;
    if (open && p.fx !== open) {
      out += "</g>";
      open = undefined;
    }
    if (p.fx && !open) {
      out += `<g filter="url(#${FILTER_ID[p.fx]})">`;
      open = p.fx;
    }
    out += p.raw ?? attr(p, true);
  }
  return out + (open ? "</g>" : "");
}
