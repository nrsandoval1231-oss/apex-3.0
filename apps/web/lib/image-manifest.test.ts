import { describe, expect, it } from "vitest";
import { existsSync, statSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import supplied from "../assets/supplied-image-manifest.json";
import generated from "../assets/generated-image-manifest.json";
import images from "../assets/image-manifest.json";
import evidence from "../assets/stock-license-evidence.json";
describe("stock image supply chain", () => {
  it("ships local responsive files and retained license evidence for every photograph", () => {
    expect(Object.keys(images)).toHaveLength(10);
    for (const [key, image] of Object.entries(images)) {
      expect(image.commercialUse).toBe(true);
      expect(image.licenseUrl).toBe("https://www.pexels.com/license/");
      expect(image.source).toMatch(/^https:\/\/www.pexels.com\/photo\//);
      expect(image.photographer).not.toBe("See source evidence");
      expect(image.downloadSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(
        evidence.images.find((item) => item.key === key)?.sourceEvidence,
      ).toContain("https://www.pexels.com/license/");
      const mobileVariants =
        "mobileVariants" in image
          ? Object.values(image.mobileVariants).flatMap((variant) => [
              variant.avif,
              variant.webp,
            ])
          : [];
      for (const path of [
        ...mobileVariants,
        image.src,
        ...Object.values(image.variants).flatMap((variant) => [
          variant.avif,
          variant.webp,
        ]),
      ]) {
        expect(path).toMatch(/^\/media\/stock\//);
        const file = resolve("public", path.slice(1));
        expect(existsSync(file), path).toBe(true);
        expect(statSync(file).size).toBeGreaterThan(1000);
      }
    }
  });

  it("keeps pools desktop derivatives landscape-cropped and within transfer budgets", () => {
    const pools = images.pools;
    expect(pools.desktopCrop.aspectRatio).toBe("3:2");
    expect(pools.width / pools.height).toBeCloseTo(3 / 2, 2);
    for (const [width, maxBytes] of [
      [1600, 400_000],
      [2560, 800_000],
    ] as const) {
      const file = resolve("public", pools.variants[width].avif.slice(1));
      expect(statSync(file).size).toBeLessThan(maxBytes);
    }
  });
});

describe("supplied image provenance", () => {
  it("retains the exact supplied original and local responsive derivatives", () => {
    for (const image of Object.values({ ...supplied, ...generated })) {
      const original = readFileSync(resolve(image.sourceFile));
      expect(createHash("sha256").update(original).digest("hex"))
        .toBe(image.sourceSha256);
      expect(image).not.toHaveProperty("licenseUrl");
      for (const path of [image.src, ...Object.values(image.variants).flatMap(Object.values),
        ...Object.values(image.mobileVariants).flatMap(Object.values)]) {
        expect(statSync(resolve("public", path.slice(1))).size).toBeGreaterThan(1000);
      }
    }
  });
});
