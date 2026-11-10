import type { ImageKey } from "./stock-image";
export const divisions = [
  {
    slug: "designer-pools",
    short: "Pools",
    name: "Designer Pools",
    theme: "pools",
    image: "architecture" as ImageKey,
    headline: "Build the Backyard. Create the Memories.",
    description:
      "Luxury pools, spas, and outdoor living spaces designed for how you live and gather.",
    cardCopy: "Luxury pools, spas, and outdoor living experiences.",
    cta: "Start Your Pool Project",
    features: [
      "Custom Pool Design",
      "Complete Outdoor Living",
      "Resort-Style Features",
      "Premium Craftsmanship",
    ],
    services: [
      {
        name: "Pool Design",
        image: "architecture" as ImageKey,
        copy: "A pool shaped around your property, your style, and the way you want to spend your days.",
      },
      {
        name: "Outdoor Living",
        image: "outdoor" as ImageKey,
        copy: "Create a place to gather with thoughtful spaces for dining, relaxing, and entertaining.",
      },
      {
        name: "Spas & Water Features",
        image: "pools" as ImageKey,
        copy: "Explore integrated spas, flowing water, and finishing details that make the everyday feel extraordinary.",
      },
    ],
  },
  {
    slug: "concrete-coating",
    short: "Coatings",
    name: "Concrete Coating",
    theme: "coatings",
    image: "garage" as ImageKey,
    headline: "Exceptional Surfaces. Built for Real Life.",
    description:
      "Durable, beautiful coatings for garages, patios, and commercial spaces.",
    cardCopy:
      "High-performance, beautiful coatings for residential and commercial spaces.",
    cta: "Start Your Coating Project",
    features: [
      "Everyday Durability",
      "Premium Finishes",
      "Residential & Commercial",
      "Easy-Care Surfaces",
    ],
    services: [
      {
        name: "Garage Coatings",
        image: "garage" as ImageKey,
        copy: "Bring a considered finish to a hardworking space. Explore surface preparation, texture, and color options.",
      },
      {
        name: "Patio & Outdoor Surfaces",
        image: "outdoor" as ImageKey,
        copy: "Connect your outdoor spaces with a finish selected for the setting, exposure, and intended use.",
      },
      {
        name: "Commercial Coatings",
        image: "commercial" as ImageKey,
        copy: "Explore clean, considered surfaces for commercial environments, with requirements assessed for your site.",
      },
    ],
  },
  {
    slug: "design-renovation",
    short: "Renovation",
    name: "Design & Renovation",
    theme: "renovation",
    image: "kitchen" as ImageKey,
    headline: "Reimagine What’s Possible.",
    description:
      "Thoughtful renovations, additions, and outdoor transformations that bring new life to your home.",
    cardCopy: "Thoughtful renovations, additions, and outdoor transformations.",
    cta: "Start Your Renovation",
    features: [
      "Whole-Home Renovations",
      "Additions & Expansions",
      "Outdoor Living & Kitchens",
      "Considered Craftsmanship",
    ],
    services: [
      {
        name: "Home Renovations",
        image: "kitchen" as ImageKey,
        copy: "Rethink the rooms you use every day with thoughtful layouts, materials, and a cohesive design.",
      },
      {
        name: "Outdoor Transformations",
        image: "stone-villa" as ImageKey,
        copy: "Make the transition from inside to outside feel natural, with places to cook, gather, and unwind.",
      },
      {
        name: "Additions & Expansions",
        image: "interior" as ImageKey,
        copy: "Explore more room for the life you want to live, with an addition considered as part of the whole home.",
      },
    ],
  },
] as const;
export type Division = (typeof divisions)[number];
export const scenes = [
  {
    name: "APEX",
    theme: "parent",
    image: "parent" as ImageKey,
    eyebrow: "ONE COMPANY. THREE SPECIALTIES.",
    headline: "Transforming Spaces. Enhancing Everyday Life.",
    description:
      "From custom pools and premium surfaces to thoughtful renovations and complete outdoor living, APEX brings your vision to life.",
    cta: "Explore Our Services",
    href: "#services",
  },
  ...divisions.map((d) => ({
    name: d.short,
    theme: d.theme,
    image: d.theme === "pools" ? ("sunset-pool" as ImageKey) : d.image,
    eyebrow: `APEX ${d.name.toUpperCase()}`,
    headline: d.headline,
    description: d.description,
    cta: `Explore ${d.name}`,
    href: `/${d.slug}`,
  })),
];
export const contact = {
  phone: "(806) 605-0502",
  phoneHref: "tel:+18066050502",
  website: "https://apexgetsitdone.com/",
};
