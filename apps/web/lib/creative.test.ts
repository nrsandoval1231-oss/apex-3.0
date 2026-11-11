import { describe, expect, it } from "vitest";
import { composeCarousel, generateCreative, planWeeklyCadence, renderStaticCreative, UnconfiguredCreativeProvider, validateCreative } from "./creative";

describe("local creative engine", () => {
  it("generates deterministic content and rotates away from prior angles", () => {
    const base = { division: "designer-pools" as const, format: "post" as const, topic: "family gathering" };
    const first = generateCreative(base);
    expect(generateCreative(base)).toEqual(first);
    const next = generateCreative({ ...base, history: [{ rotation: first.rotation, topic: base.topic }] });
    expect(next.rotation).not.toBe(first.rotation);
    expect(next.headline).not.toBe(first.headline);
    expect(next.caption).toContain("Build the Backyard. Create the Memories.");
  });

  it("produces three weekly posts on Monday, Wednesday, and Friday", () => {
    expect(planWeeklyCadence("2026-11-09")).toEqual(["2026-11-09", "2026-11-11", "2026-11-13"]);
    expect(() => planWeeklyCadence("2026-11-10")).toThrow(/Monday/);
  });

  it("renders escaped user text as inert SVG text and composes bounded carousel slides", () => {
    const svg = renderStaticCreative({ division: "concrete-coating", headline: `Hi </text><script>alert("x")</script> &`, caption: "A sample concept" });
    expect(svg).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("foreignObject");
    expect(composeCarousel({ division: "designer-pools", headline: "Design together", caption: "Explore the possibilities." })).toHaveLength(3);
    expect(() => renderStaticCreative({ division: "designer-pools", headline: "x", caption: "y", width: 9000 })).toThrow(/dimensions/);
  });

  it("validates claim safety and marks reel content as storyboard only", async () => {
    const reel = generateCreative({ division: "design-renovation", format: "reel", topic: "kitchen refresh" });
    expect(reel.storyboard).toHaveLength(3);
    expect(reel.conceptLabel).toBe("Concept illustration");
    expect(validateCreative(reel).valid).toBe(true);
    expect(validateCreative({ ...reel, caption: "Guaranteed results: 50% growth!" }).issues).toContain("Remove unsupported performance or superiority claims");
    await expect(new UnconfiguredCreativeProvider().render("test")).rejects.toThrow(/not configured/);
  });
});
