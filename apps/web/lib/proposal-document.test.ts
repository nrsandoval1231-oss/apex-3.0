import { describe, expect, it } from "vitest";
import {
  createProposalDocument,
  renderProposalHtml,
  validateProposalDocument,
  type ProposalDocument,
} from "./proposal-document";

import { documentFixture } from "./proposal-test-fixture";

describe("customer-safe architectural proposal document", () => {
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
});
