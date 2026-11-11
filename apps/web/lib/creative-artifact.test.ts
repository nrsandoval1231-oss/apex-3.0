import { describe, expect, it } from "vitest";
import { buildCreativeArtifact } from "./creative-artifact";

const input = { division: "designer-pools", format: "static", title: "A sourced design concept", headline: "Space for everyday memories", caption: "Explore your next backyard concept with APEX." } as const;
describe("immutable creative artifacts", () => {
  it("keeps the exact artwork stable when other concepts are produced", () => {
    const approved = buildCreativeArtifact(input);
    expect(approved.available).toBe(true);
    buildCreativeArtifact({ ...input, title: "Another concept", headline: "A different story" });
    expect(buildCreativeArtifact(input)).toEqual(approved);
    expect(buildCreativeArtifact({ ...input, headline: "A different story" }).svgs).not.toEqual(approved.svgs);
  });
  it("reports unsupported API-length copy without throwing or dropping the draft", () => {
    const long = { ...input, title: "T".repeat(200), headline: "H".repeat(300), caption: "C".repeat(5000) };
    expect(() => buildCreativeArtifact(long)).not.toThrow();
    expect(buildCreativeArtifact(long)).toMatchObject({ available: false, svgs: [] });
    expect(buildCreativeArtifact(long).issues.length).toBeGreaterThan(0);
    expect(long.caption).toHaveLength(5000);
  });
  it("escapes supplied copy and labels every exported concept", () => {
    const artifact = buildCreativeArtifact({ ...input, headline: '<script>alert("x")</script>' });
    expect(artifact.available).toBe(true);
    expect(artifact.svgs[0]).not.toContain("<script>");
    expect(artifact.svgs[0]).toContain("Concept illustration");
  });
  it("stores a carousel or a truthful storyboard rather than inventing encoded video", () => {
    expect(buildCreativeArtifact({ ...input, format: "carousel" }).svgs).toHaveLength(3);
    const reel = buildCreativeArtifact({ ...input, format: "reel" });
    expect(reel.storyboard).toHaveLength(3);
    expect(reel.svgs).toHaveLength(1);
  });
});
