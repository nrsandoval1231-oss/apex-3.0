import { describe, expect, it } from "vitest";
import {
  createProposalDocument,
  renderProposalHtml,
  validateProposalDocument,
} from "./proposal-document";

import { logo } from "./proposal-assets";
import {
  isProposalDate,
  PROPOSAL_LIMITS,
} from "../../../packages/domain/src/proposal";
import { documentFixture } from "./proposal-test-fixture";

describe("customer-safe architectural proposal document", () => {
  it("pins the original Designer Pools lockup and preserves its ratio on charcoal framing", async () => {
    expect(logo.width).toBe(800);
    expect(logo.height).toBe(228);
    expect(logo.sha256).toBe(
      "2da2dcea33383e81e00ba10b413615fe9022cf7d4a73a08c4a9b9c47864c6646",
    );
    const bytes = Uint8Array.from(atob(logo.base64), (c) => c.charCodeAt(0));
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (value) => value.toString(16).padStart(2, "0"),
    ).join("");
    expect(hash).toBe(logo.sha256);
    const html = renderProposalHtml(documentFixture());
    expect(html).toContain('class="proposal-brand"');
    expect(html).toContain('width="800" height="228"');
    expect(html).toContain(
      ".proposal-brand{display:inline-flex;background:#2b2b2b;",
    );
  });

  it("renders seven editorial sections with escaped customer data and agreed money", () => {
    const doc = documentFixture();
    doc.customerName = '<script>alert("private")</script>';
    const html = renderProposalHtml(doc);
    for (const heading of [
      "The Invitation",
      "The Vision",
      "The Design",
      "The Material Atelier",
      "The Craft",
      "The Investment",
      "The Next Chapter",
    ])
      expect(html).toContain(heading);
    expect(html).toContain("USD 1,150.01");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("APEX Designer Pools");
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain("data:font/woff;base64,");
    expect(html).toContain('width="600" height="300"');
  });
  it("validates and allowlists projection rather than exposing internal fields", () => {
    const raw = {
      ...documentFixture(),
      supplierMargin: 42000,
      internalSupplierCosts: ["SECRET-SKU"],
    };
    const projected = createProposalDocument(raw);
    expect(projected).not.toHaveProperty("supplierMargin");
    expect(JSON.stringify(projected)).not.toContain("SECRET-SKU");
    expect(() =>
      validateProposalDocument({
        ...documentFixture(),
        investment: { ...documentFixture().investment, totalMinor: 1.25 },
      }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({
        ...documentFixture(),
        investment: { currency: "USD", rows: [], totalMinor: 0 },
      }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({ ...documentFixture(), customerName: "" }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({
        ...documentFixture(),
        design: {
          ...documentFixture().design,
          geometry: { length: 20, width: 10 },
        },
      }),
    ).toThrow();
  });
  it("does not replace unavailable data with fictional products, artwork or totals", () => {
    const doc = {
      ...documentFixture(),
      design: null,
      materials: [],
      investment: null,
    };
    const html = renderProposalHtml(doc);
    expect(html).toContain("Design revision unavailable");
    expect(html).toContain("Material selections unavailable");
    expect(html).toContain("Investment unavailable");
    expect(html).not.toContain("Anderson");
    expect(html).not.toContain("122,751");
    expect(html).not.toContain("supplierMargin");
  });
  it("reconciles signed change-order credits while refusing negative customer totals", () => {
    const doc = documentFixture();
    doc.investment = {
      currency: "USD",
      rows: [
        { label: "Estimated cost", amountMinor: 10000 },
        { label: "Approved change-order credit", amountMinor: -1000 },
      ],
      totalMinor: 9000,
    };
    const html = renderProposalHtml(doc);
    expect(html).toContain("Approved change-order credit");
    expect(html).toContain("USD -10.00");
    expect(html).toContain("USD 90.00");
    expect(() =>
      validateProposalDocument({
        ...doc,
        investment: { ...doc.investment, totalMinor: 10000 },
      }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({
        ...doc,
        investment: {
          currency: "USD",
          rows: [{ label: "Credit", amountMinor: -1000 }],
          totalMinor: -1000,
        },
      }),
    ).toThrow();
    expect(() =>
      validateProposalDocument({
        ...doc,
        investment: {
          ...doc.investment,
          rows: [
            {
              label: "Unsafe credit",
              amountMinor: -Number.MAX_SAFE_INTEGER - 1,
            },
          ],
        },
      }),
    ).toThrow();
  });
  it("accepts every bound the domain accepts and shares its date and geometry rules", () => {
    const doc = documentFixture();
    doc.customerName = "N".repeat(PROPOSAL_LIMITS.text);
    doc.scope.inclusions = Array.from(
      { length: PROPOSAL_LIMITS.list },
      (_, i) => `Inclusion ${i + 1}`,
    );
    doc.scope.allowances = [
      `${"D".repeat(PROPOSAL_LIMITS.text)} — ${"Q".repeat(PROPOSAL_LIMITS.text)}`,
    ];
    doc.materials = Array.from({ length: 60 }, (_, i) => ({
      name: `Finish ${i + 1} ${"x".repeat(300)}`,
      description: "d".repeat(5000),
    }));
    // Depth continuity uses the domain's relative tolerance, not a stricter absolute one.
    doc.design!.geometry!.profile = [
      { length: 10, startDepth: 9000, endDepth: 9000 },
      { length: 10, startDepth: 9000.0000005, endDepth: 9000 },
    ];
    // A date-only expiration lasts through that UTC day, even the day it was created.
    doc.expiresAt = doc.createdAt.slice(0, 10);
    expect(() => createProposalDocument(doc)).not.toThrow();
    expect(
      isProposalDate("2026-11-11T12:00:00.1234Z"),
      "the domain allows at most millisecond precision",
    ).toBe(false);
    for (const invalid of [
      { ...doc, createdAt: "2026-11-11T12:00:00.1234Z" },
      { ...doc, customerName: "N".repeat(PROPOSAL_LIMITS.text + 1) },
      {
        ...doc,
        scope: {
          ...doc.scope,
          inclusions: [...doc.scope.inclusions, "One too many"],
        },
      },
      {
        ...doc,
        design: {
          ...doc.design!,
          geometry: {
            ...doc.design!.geometry!,
            profile: [
              { length: 10, startDepth: 9000, endDepth: 9000 },
              { length: 10, startDepth: 9000.01, endDepth: 9000 },
            ],
          },
        },
      },
    ])
      expect(() => createProposalDocument(invalid)).toThrow();
  });
});
