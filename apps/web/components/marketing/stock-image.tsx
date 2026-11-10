import stockImages from "../../assets/image-manifest.json";
import suppliedImages from "../../assets/supplied-image-manifest.json";
import generatedImages from "../../assets/generated-image-manifest.json";
const images = { ...stockImages, ...suppliedImages, "pool-sketch": generatedImages["pool-sketch"] };
import type { CSSProperties } from "react";
export type ImageKey = keyof typeof images;
export function StockImage({
  image,
  className,
  sizes = "100vw",
  priority = false,
  decorative = false,
  portrait = false,
}: {
  image: ImageKey;
  className?: string;
  sizes?: string;
  priority?: boolean;
  decorative?: boolean;
  portrait?: boolean;
}) {
  const asset = images[image];
  const entries = Object.entries(asset.variants);
  const mobile =
    "mobileVariants" in asset ? Object.entries(asset.mobileVariants) : [];
  return (
    <picture
      className={className}
      style={
        {
          // Portrait derivatives already bake in the manifest's focal crop.
          "--stock-mobile-position":
            portrait && mobile.length > 0 ? "center center" : asset.position,
        } as CSSProperties
      }
    >
      {portrait && mobile.length > 0 && (
        <>
          <source
            media="(max-width: 760px)"
            type="image/avif"
            srcSet={mobile
              .map(([width, value]) => `${value.avif} ${width}w`)
              .join(", ")}
            sizes={sizes}
          />
          <source
            media="(max-width: 760px)"
            type="image/webp"
            srcSet={mobile
              .map(([width, value]) => `${value.webp} ${width}w`)
              .join(", ")}
            sizes={sizes}
          />
        </>
      )}
      <source
        type="image/avif"
        srcSet={entries
          .map(([width, value]) => `${value.avif} ${width}w`)
          .join(", ")}
        sizes={sizes}
      />
      <source
        type="image/webp"
        srcSet={entries
          .map(([width, value]) => `${value.webp} ${width}w`)
          .join(", ")}
        sizes={sizes}
      />
      <img
        src={asset.src}
        alt={decorative ? "" : asset.alt}
        width={asset.width}
        height={asset.height}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        decoding="async"
        style={{ objectPosition: asset.position }}
      />
    </picture>
  );
}
