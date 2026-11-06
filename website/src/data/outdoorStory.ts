export interface OutdoorChapter {
  id: "water" | "shade" | "gathering";
  label: string;
  title: string;
  copy: string;
  image: string;
  imageAlt: string;
  position: string;
  cta?: { label: string; to: string };
}

/** Owner-approved concept imagery. These are separate studies, not one project's stages. */
export const outdoorChapters: readonly OutdoorChapter[] = [
  {
    id: "water",
    label: "Water",
    title: "Water gives the backyard its center.",
    copy: "A clear pool geometry anchors the space. Its edges shape where you swim, sit, and move through the yard.",
    image: "/media/projects/caprock-hero.jpg",
    imageAlt: "Separate concept study: a linear pool extending toward the South Plains horizon at sunset",
    position: "55% 65%",
  },
  {
    id: "shade",
    label: "Shade",
    title: "Shade makes room to stay.",
    copy: "A covered outdoor room gives the pool an everyday companion: a place to cool down, cook, and linger beyond the water.",
    image: "/media/projects/pavilion-hero.jpg",
    imageAlt: "Separate concept study: the corrected timber pavilion, kitchen, and shaded terrace beside a pool",
    position: "75% 50%",
  },
  {
    id: "gathering",
    label: "Gathering",
    title: "Bring the whole backyard together.",
    copy: "Water, shelter, and a place at the table work best as one design. Start with how you want to live outside.",
    image: "/media/living-backyard-hero.webp",
    imageAlt: "Separate approved concept study: a complete twilight backyard with a rectangular pool and warmly lit outdoor kitchen and dining pavilion",
    position: "70% 55%",
    cta: { label: "Design My Backyard", to: "/planner" },
  },
];
