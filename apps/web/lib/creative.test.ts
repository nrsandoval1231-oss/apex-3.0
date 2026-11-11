import { describe, expect, it } from "vitest";
import { composeCarousel, generateCreative, generateMonthlyPlan, planWeeklyCadence, renderStaticCreative, UnconfiguredCreativeProvider, validateCreative } from "./creative";

describe("local creative engine", () => {
  it("generates deterministic content and rotates away from prior angles", () => {
    const base = { division: "designer-pools" as const, format: "post" as const, topic: "family gathering", scheduledFor: "2026-11-09" };
    const first = generateCreative(base);
    expect(generateCreative(base)).toEqual(first);
    const next = generateCreative({ ...base, scheduledFor: "2026-11-11", history: [{ rotation: first.rotation, topic: base.topic, headline: first.headline, scheduledFor: "2026-11-09", storyCategory: first.storyCategory }] });
    expect(next.rotation).not.toBe(first.rotation);
    expect(next.headline).not.toBe(first.headline);
    expect(next.caption).toContain("Build the Backyard. Create the Memories.");
  });

  it("produces three weekly posts on Monday, Wednesday, and Friday", () => {
    expect(planWeeklyCadence("2026-11-09")).toEqual(["2026-11-09", "2026-11-11", "2026-11-13"]);
    expect(() => planWeeklyCadence("2026-11-10")).toThrow(/Monday/);
  });

  it("renders escaped user text as inert SVG text and composes bounded carousel slides", () => {
    const svg = renderStaticCreative({ division: "concrete-coating", headline: `Hi </text><script>alert("x")</script> &`, caption: "A sample concept", label: "Customer photo" });
    expect(svg).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("foreignObject");
    expect(svg).toContain("Concept illustration");
    expect(svg).not.toContain("Customer photo");
    expect(renderStaticCreative({ division: "designer-pools", headline: "A calm place", caption: "Explore the details." })).not.toContain("textLength=");
    expect(composeCarousel({ division: "designer-pools", headline: "Design together", caption: "A long caption. ".repeat(40) })).toHaveLength(3);
    expect(() => renderStaticCreative({ division: "designer-pools", headline: "x", caption: "y", width: 9000 })).toThrow(/dimensions/);
    for (const width of [320, 1080]) {
      const responsive = renderStaticCreative({ division: "designer-pools", headline: "A considered custom design for your home and family", caption: "Explore a thoughtful approach to a space designed around the way you live.", width, height: width });
      expect(responsive).toContain(`width="${width}" height="${width}" viewBox="0 0 1080 1080"`);
      expect(responsive).toContain('y="450"');
      expect(responsive).toContain('y="760"');
    }
    const longHeadline = "W".repeat(34);
    const baseLayout = renderStaticCreative({ division: "designer-pools", headline: longHeadline, caption: "A considered idea.", width: 1080, rotation: 0 });
    const largeLayout = renderStaticCreative({ division: "designer-pools", headline: longHeadline, caption: "A considered idea.", width: 2160, rotation: 0 });
    const baselines = (svgText: string) => [...svgText.matchAll(/<text x="80" y="(\d+)" textLength="920"/g)].map((match) => match[1]);
    expect(baselines(largeLayout)).toEqual(baselines(baseLayout));
    expect(baseLayout).toContain(`<text x="80" y="450" textLength="920"`);
    expect(baseLayout).toContain('textLength="920"');
    const renderedLongHeadline = [...baseLayout.matchAll(/>(W+)<\/text>/g)].map((match) => match[1]).join("");
    expect(renderedLongHeadline).toBe(longHeadline);
    const alternateLayout = renderStaticCreative({ division: "designer-pools", headline: longHeadline, caption: "A considered idea.", width: 1080, rotation: 1 });
    expect(alternateLayout).toContain("rotate(30 540 260)");
    expect(alternateLayout).not.toContain("rotate(0 540 260)");
    const extendedHeadline = "W".repeat(200);
    const extendedLayout = renderStaticCreative({ division: "designer-pools", headline: extendedHeadline, caption: "A considered idea." });
    const renderedExtendedHeadline = [...extendedLayout.matchAll(/>(W+)<\/text>/g)].map((match) => match[1]).join("");
    expect(renderedExtendedHeadline).toBe(extendedHeadline);
  });

  it("validates claim safety and marks reel content as storyboard only", async () => {
    const reel = generateCreative({ division: "design-renovation", format: "reel", topic: "kitchen refresh", scheduledFor: "2026-11-09" });
    expect(reel.storyboard).toHaveLength(3);
    expect(reel.conceptLabel).toBe("Concept illustration");
    expect(validateCreative(reel).valid).toBe(true);
    expect(validateCreative({ ...reel, caption: "Guaranteed results: 50% growth!" }).issues).toContain("Remove unsupported performance or superiority claims");
    await expect(new UnconfiguredCreativeProvider().render("test")).rejects.toThrow(/not configured/);
  });

  it("builds twelve varied M/W/F concepts with dated, nonrepeating 90-day story history", () => {
    const plan = generateMonthlyPlan({ month: "2026-11" });
    expect(plan).toHaveLength(12);
    expect(new Set(plan.map((item) => item.headline)).size).toBe(12);
    expect(new Set(plan.map((item) => item.division))).toEqual(new Set(["designer-pools", "concrete-coating", "design-renovation"]));
    expect(plan.every((item) => item.conceptLabel === "Concept illustration")).toBe(true);
    expect(plan.filter((item) => item.lighting === "dusk").length).toBeLessThanOrEqual(2);
    for (let index = 1; index < plan.length; index++) expect(plan[index].storyCategory).not.toBe(plan[index - 1].storyCategory);
    expect(plan.map((item) => item.scheduledFor)).toEqual([
      "2026-11-02", "2026-11-04", "2026-11-06", "2026-11-09", "2026-11-11", "2026-11-13",
      "2026-11-16", "2026-11-18", "2026-11-20", "2026-11-23", "2026-11-25", "2026-11-27",
    ]);
    const repeat = generateCreative({ division: "designer-pools", format: "post", topic: "new angle", scheduledFor: "2026-11-20", history: plan.map((item) => ({ headline: item.headline, topic: item.topic, rotation: item.rotation, scheduledFor: "2026-10-01", storyCategory: item.storyCategory, lighting: item.lighting })) });
    expect(plan.some((item) => item.headline === repeat.headline)).toBe(false);
  });
});
