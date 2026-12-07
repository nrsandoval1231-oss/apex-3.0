import { describe, expect, it } from "vitest";
import {
  attributionText,
  inquiryFacts,
  isInquiryReceipt,
  landingPagePath,
} from "./inquiry-display";

const inquiry = (payload: Record<string, unknown>) => ({
  createdAt: "2026-12-07T13:48:19.000Z",
  payload: {
    submissionId: "11111111-1111-4111-8111-111111111111",
    consent: true,
    landingPage: "https://example.test/contact?utm_source=google#form",
    attribution: {},
    ...payload,
  },
});

describe("landingPagePath", () => {
  it("keeps the path only", () => {
    expect(landingPagePath("https://example.test/contact?x=1#top")).toBe(
      "/contact",
    );
    expect(landingPagePath("/designer-pools?a=b")).toBe("/designer-pools");
    expect(landingPagePath("https://example.test")).toBe("/");
  });
  it("has no path for an empty or missing value", () => {
    expect(landingPagePath("")).toBeNull();
    expect(landingPagePath(undefined)).toBeNull();
  });
});

describe("attributionText", () => {
  it("is absent when nothing was captured", () => {
    expect(attributionText({})).toBeNull();
    expect(attributionText({ utm_source: "  " })).toBeNull();
    expect(attributionText(null)).toBeNull();
  });
  it("names each captured value", () => {
    expect(attributionText({ utm_source: "google", utm_medium: "cpc" })).toBe(
      "Campaign source: google · Medium: cpc",
    );
  });
});

describe("inquiryFacts", () => {
  it("shows labelled fields and never the submission id or a raw payload", () => {
    const facts = inquiryFacts(inquiry({}), "America/Chicago");
    expect(facts).toEqual([
      { label: "Received", value: "Dec 7, 2026, 7:48 AM CST" },
      { label: "Consent given", value: "Yes" },
      { label: "Landing page", value: "/contact" },
    ]);
    expect(JSON.stringify(facts)).not.toContain("1111");
  });
  it("shows attribution only when present", () => {
    const facts = inquiryFacts(
      inquiry({ consent: false, attribution: { utm_campaign: "spring" } }),
      "UTC",
    );
    expect(facts.map((f) => f.label)).toEqual([
      "Received",
      "Consent given",
      "Landing page",
      "Attribution",
    ]);
    expect(facts[1].value).toBe("No");
  });
});

describe("isInquiryReceipt", () => {
  it("recognises the internal submission-recorded entry", () => {
    expect(isInquiryReceipt("inquiry.received")).toBe(true);
    expect(isInquiryReceipt("lead.created")).toBe(false);
  });
});
