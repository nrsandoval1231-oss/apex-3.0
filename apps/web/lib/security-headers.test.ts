import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  contentSecurityPolicy,
  privateArtifactCsp,
  securityHeaderRules,
} from "./security-headers";

// Next compiles `source` patterns with its own path-to-regexp.
const { pathToRegexp } = createRequire(import.meta.url)(
  "next/dist/compiled/path-to-regexp",
) as { pathToRegexp: (source: string) => RegExp };

// Mirrors how Next applies header rules: every matching rule, in order, a later
// value replacing an earlier one for the same key.
function headersFor(path: string, development = false) {
  const merged = new Map<string, string>();
  for (const rule of securityHeaderRules({ development }))
    if (pathToRegexp(rule.source).test(path))
      for (const { key, value } of rule.headers) merged.set(key, value);
  return merged;
}
const directive = (csp: string, name: string) =>
  csp
    .split("; ")
    .find((part) => part.startsWith(`${name} `))
    ?.slice(name.length + 1);

describe("security headers", () => {
  it("sends the baseline headers on pages, marketing pages and general API routes", () => {
    for (const path of ["/", "/contact", "/designer-pools", "/api/operations", "/api/inquiries", "/_next/static/a.js"]) {
      const h = headersFor(path);
      expect(h.get("Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
      expect(h.get("X-Content-Type-Options")).toBe("nosniff");
      expect(h.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(h.get("X-Frame-Options")).toBe("SAMEORIGIN");
      expect(h.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
      expect(h.get("Content-Security-Policy")).toBe(contentSecurityPolicy());
    }
  });
  it("never lets the review token leak through Referer: the more specific rule wins", () => {
    for (const path of ["/proposal-review/abc", "/proposal-review/abc/extra"])
      expect(headersFor(path).get("Referrer-Policy")).toBe("no-referrer");
    expect(headersFor("/proposal-review").get("Referrer-Policy")).toBe("no-referrer");
  });
  it("leaves proposal API routes with their strict artifact policy instead of the page CSP", () => {
    for (const path of ["/api/proposals", "/api/proposals/id/preview", "/api/proposals/id/pdf", "/api/proposal-review/tok", "/api/proposal-review/tok/preview"]) {
      const h = headersFor(path);
      expect(h.get("Content-Security-Policy")).toBe(privateArtifactCsp);
      expect(h.get("Referrer-Policy")).toBe("no-referrer");
      expect(h.get("X-Frame-Options")).toBe("SAMEORIGIN");
      expect(h.get("Strict-Transport-Security")).toBeTruthy();
    }
    expect(headersFor("/api/proposalsX").get("Content-Security-Policy")).toBe(contentSecurityPolicy());
  });
  it("gives every path exactly one of the general or proposal API rules, trailing slashes included", () => {
    const [general, , api] = securityHeaderRules();
    const cases: [string, "general" | "api"][] = [
      ["/", "general"],
      ["/contact", "general"],
      ["/proposal-review/x", "general"],
      ["/api/operations", "general"],
      ["/api/proposals-other", "general"],
      ["/api/proposals-other/x", "general"],
      ["/api/proposal-reviewer", "general"],
      ["/api/proposals", "api"],
      ["/api/proposals/", "api"],
      ["/api/proposals/id/preview", "api"],
      ["/api/proposal-review", "api"],
      ["/api/proposal-review/", "api"],
      ["/api/proposal-review/tok/pdf", "api"],
    ];
    for (const [path, expected] of cases) {
      const inGeneral = pathToRegexp(general.source).test(path);
      const inApi = pathToRegexp(api.source).test(path);
      expect([path, inGeneral, inApi]).toEqual([path, expected === "general", expected === "api"]);
      // Whichever rule applies, the baseline security headers are present.
      const h = headersFor(path);
      for (const key of ["Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Permissions-Policy", "Referrer-Policy", "Content-Security-Policy"])
        expect([path, key, h.has(key)]).toEqual([path, key, true]);
    }
    expect(headersFor("/api/proposals/").get("Content-Security-Policy")).toBe(privateArtifactCsp);
    expect(headersFor("/api/proposal-review/").get("Referrer-Policy")).toBe("no-referrer");
    expect(headersFor("/api/proposals-other").get("Content-Security-Policy")).toBe(contentSecurityPolicy());
    expect(headersFor("/proposal-review/x").get("Referrer-Policy")).toBe("no-referrer");
  });
  it("allows same-origin framing only, matching the same-origin proposal iframes", () => {
    const csp = contentSecurityPolicy();
    expect(directive(csp, "frame-ancestors")).toBe("'self'");
    expect(directive(csp, "frame-src")).toBe("'self' https://challenges.cloudflare.com");
    expect(directive(privateArtifactCsp, "frame-ancestors")).toBe("'self'");
  });
  it("builds a CSP compatible with Next.js, Tailwind and Turnstile and nothing broader", () => {
    const csp = contentSecurityPolicy();
    expect(directive(csp, "default-src")).toBe("'self'");
    expect(directive(csp, "script-src")).toBe("'self' 'unsafe-inline' https://challenges.cloudflare.com");
    expect(directive(csp, "style-src")).toBe("'self' 'unsafe-inline'");
    expect(directive(csp, "img-src")).toBe("'self' data: blob:");
    expect(directive(csp, "font-src")).toBe("'self' data:");
    expect(directive(csp, "connect-src")).toBe("'self' https://challenges.cloudflare.com");
    expect(directive(csp, "object-src")).toBe("'none'");
    expect(directive(csp, "base-uri")).toBe("'self'");
    expect(directive(csp, "form-action")).toBe("'self'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("*");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });
  it("adds unsafe-eval only for development", () => {
    expect(headersFor("/", true).get("Content-Security-Policy")).toContain("'unsafe-eval'");
    expect(headersFor("/", false).get("Content-Security-Policy")).not.toContain("'unsafe-eval'");
  });
  it("keeps the artifact policy used by proposals.ts locked down", () => {
    expect(directive(privateArtifactCsp, "default-src")).toBe("'none'");
    expect(privateArtifactCsp).not.toContain("script-src");
  });
});
