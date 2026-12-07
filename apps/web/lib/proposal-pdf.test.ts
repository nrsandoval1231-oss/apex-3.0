import { describe, expect, it } from "vitest";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFObject,
  PDFRawStream,
} from "pdf-lib";
import { investmentTableRows, renderProposalPdf } from "./proposal-pdf";
import { documentFixture } from "./proposal-test-fixture";
import { PROPOSAL_PALETTES } from "./proposal-art";
import { proposalCustomerDisclosures } from "./proposal-document";
import { customerTextProblems, extractPdfPages } from "./proposal-test-support";

describe("deterministic proposal PDF", () => {
  it("embeds actual brand/fonts, three pages and exact-version artifact metadata", async () => {
    const doc = documentFixture();
    const first = await renderProposalPdf(doc),
      second = await renderProposalPdf(doc);
    expect(first.bytes).toEqual(second.bytes);
    expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
    const pdf = await PDFDocument.load(first.bytes);
    expect(pdf.getPageCount()).toBe(3);
    expect(pdf.getTitle()).toBe(doc.title);
    expect(pdf.getSubject()).toContain(doc.contentHash);
    expect(first.rendererVersion).toBe("apex-proposal-vector-v8-three-page");
    expect(first.assetManifest.logo.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.assetManifest.fonts).toHaveLength(2);
  });
  it("paginates long scope without silently discarding it", async () => {
    const doc = documentFixture();
    doc.scope.inclusions = Array.from(
      { length: 25 },
      (_, i) =>
        `${i + 1}. ${"Full specified construction scope with retained evidence. ".repeat(6)}`,
    );
    const output = await renderProposalPdf(doc);
    const pdf = await PDFDocument.load(output.bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(3);
  });
  it("renders a reconciled signed credit through the shared customer money model", async () => {
    const doc = documentFixture();
    doc.investment = {
      currency: "USD",
      rows: [
        { label: "Estimated cost", amountMinor: 10000 },
        { label: "Approved change-order credit", amountMinor: -1000 },
      ],
      totalMinor: 9000,
    };
    const output = await renderProposalPdf(doc);
    const pdf = await PDFDocument.load(output.bytes);
    expect(pdf.getPageCount()).toBe(3);
    expect(output.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it("styles only the computed total row as the total, whatever a row's label says", () => {
    const rows = investmentTableRows({
      rows: [
        { label: "Estimated cost", amountMinor: 100000 },
        // A line item whose label imitates the total must still render as a line item.
        { label: "Estimated total", amountMinor: 15001 },
      ],
      totalMinor: 115001,
    });
    expect(rows).toHaveLength(3);
    const [cost, imitation, total] = rows;
    for (const row of [cost, imitation]) {
      expect(row).toMatchObject({
        total: false,
        size: 10.5,
        labelFont: "body",
        highlight: false,
      });
    }
    expect(total).toEqual({
      label: "Estimated total",
      amountMinor: 115001,
      total: true,
      size: 11,
      labelFont: "heading",
      highlight: true,
    });
  });
  it("keeps investment dividers clear of every row text glyph", async () => {
    const doc = documentFixture();
    doc.investment = {
      currency: "USD",
      rows: [
        { label: "Construction estimate", amountMinor: 100000 },
        { label: "Design fee", amountMinor: 43000 },
      ],
      totalMinor: 143000,
    };
    const output = await renderProposalPdf(doc);
    const pdf = await PDFDocument.load(output.bytes);
    const page = pdf.getPages()[2];
    const contents = page.node.Contents();
    const decodeStream = (reference: PDFObject) => {
      const stream = pdf.context.lookup(reference);
      if (!(stream instanceof PDFRawStream))
        throw new TypeError("Expected a raw PDF content stream");
      return new TextDecoder().decode(decodePDFRawStream(stream).decode());
    };
    const contentStreams =
      contents instanceof PDFArray
        ? contents.asArray().map(decodeStream)
        : [decodeStream(contents!)];
    const operators = contentStreams.join("\n");

    const textBaselines: { x: number; y: number; size: number }[] = [];
    let currentFontSize = 0;
    const textOps = /\/[^\s]+ ([\d.]+) Tf|1 0 0 1 ([\d.-]+) ([\d.-]+) Tm/g;
    for (const match of operators.matchAll(textOps)) {
      if (match[1]) currentFontSize = Number(match[1]);
      else
        textBaselines.push({
          x: Number(match[2]),
          y: Number(match[3]),
          size: currentFontSize,
        });
    }
    const horizontalLines = Array.from(
      operators.matchAll(/([\d.-]+) ([\d.-]+) m\s+([\d.-]+) ([\d.-]+) l\s+S/g),
      (match) => ({
        x1: Number(match[1]),
        y1: Number(match[2]),
        x2: Number(match[3]),
        y2: Number(match[4]),
      }),
    ).filter(
      (line) =>
        Math.abs(line.y1 - line.y2) < 0.01 &&
        line.x1 <= 48.01 &&
        line.x2 >= 547.27 &&
        line.y1 > 84 &&
        line.y1 < 700,
    );

    expect(textBaselines.length).toBeGreaterThan(10);
    expect(horizontalLines).toHaveLength(3);
    for (const line of horizontalLines) {
      for (const text of textBaselines.filter(
        ({ x }) => x >= line.x1 && x <= line.x2,
      )) {
        const intersectsGlyphBounds =
          line.y1 >= text.y - 3 && line.y1 <= text.y + text.size * 0.95;
        expect(
          intersectsGlyphBounds,
          `divider at y=${line.y1} overlaps text baseline y=${text.y}`,
        ).toBe(false);
      }
    }
  });
  it("reads as plain English on every page, with a short reference and correct page numbers", async () => {
    const ready = {
      ...documentFixture(),
      readiness: "ready" as const,
      disclosures: proposalCustomerDisclosures("ready"),
      design: { ...documentFixture().design!, dimensionsVerified: true },
    };
    const empty = {
      ...documentFixture(),
      design: null,
      materials: [],
      scope: { inclusions: [], exclusions: [], allowances: [] },
      investment: null,
      expiresAt: null,
    };
    const long = documentFixture();
    long.scope.inclusions = Array.from(
      { length: 25 },
      (_, i) =>
        `${i + 1}. ${"A full scope item that runs across several lines. ".repeat(6)}`,
    );
    for (const doc of [documentFixture(), ready, empty, long]) {
      const output = await renderProposalPdf(doc);
      const pages = await extractPdfPages(output.bytes);
      expect(pages.length).toBeGreaterThanOrEqual(3);
      if (doc !== long) expect(pages.length).toBe(3);
      const text = pages.join("\n");
      expect(customerTextProblems(text)).toEqual([]);
      pages.forEach((page, index) => {
        expect(page).toContain(`${index + 1} / ${pages.length}`);
        expect(page).toContain(
          "Version 2 · Ref aaaaaaaa · Prepared November 11, 2026 (UTC)",
        );
      });
      // The full fingerprint stays in the file's metadata for staff, not on a page.
      const pdf = await PDFDocument.load(output.bytes);
      expect(pdf.getSubject()).toContain(doc.contentHash);
    }
    const preliminary = (
      await extractPdfPages((await renderProposalPdf(documentFixture())).bytes)
    ).join(" ");
    expect(preliminary.replace(/\s+/g, " ")).toContain(
      "This is a preliminary, nonbinding proposal. Some information may be missing, and details and assumptions are still being confirmed with your APEX team.",
    );
    expect(preliminary.replace(/\s+/g, " ")).toContain(
      "Preliminary dimensions, not for construction: 20 × 10 ft. Depth: 4 ft throughout.",
    );
    // The unverified plan figure is labelled once, on the vision page, never when verified.
    expect(
      preliminary.split("Preliminary plan, not for construction").length - 1,
    ).toBe(1);
    const readyText = (
      await extractPdfPages((await renderProposalPdf(ready)).bytes)
    ).join(" ");
    expect(readyText).not.toContain("Preliminary plan");
    expect(readyText.replace(/\s+/g, " ")).toContain(
      "Acknowledgment records review of this exact proposal version. It is not a legally binding signature, contract execution, or authorization to begin construction.",
    );
    expect(readyText.replace(/\s+/g, " ")).toContain(
      "This is a cost-plus estimate, subject to the terms and qualifications of any agreement you sign with APEX.",
    );
    const emptyText = (
      await extractPdfPages((await renderProposalPdf(empty)).bytes)
    ).join(" ");
    expect(
      emptyText.split("To be confirmed with your APEX team.").length - 1,
    ).toBe(7);
  });
  it("still renders a document stored by the previous renderer", async () => {
    const stored = {
      ...documentFixture(),
      disclosures: [
        "Link the project property so the proposal names the site.",
      ],
      investment: {
        currency: "USD" as const,
        rows: [{ label: "Customer reimbursable cost", amountMinor: 100000 }],
        totalMinor: 100000,
      },
    };
    const output = await renderProposalPdf(stored);
    expect(output.rendererVersion).toBe("apex-proposal-vector-v8-three-page");
    expect((await PDFDocument.load(output.bytes)).getPageCount()).toBe(3);
  });
  it("lays the same three pages out as the browser: vision, details, investment", async () => {
    const doc = documentFixture();
    doc.vision = "A retreat with a raised spa, a sun shelf and deck bubblers.";
    const pages = (
      await extractPdfPages((await renderProposalPdf(doc)).bytes)
    ).map((page) => page.replace(/\s+/g, " "));
    expect(pages).toHaveLength(3);
    expect(pages[0]).toContain("Prepared for Fictional Test Homeowner");
    expect(pages[0]).toContain("Fictional measured pool");
    expect(pages[0]).toContain("20 ft × 10 ft");
    expect(pages[1]).toContain(
      "Sample palette — final selections confirmed with your designer",
    );
    expect(pages[2]).toContain("Estimated total");
    expect(pages[2]).toContain("USD 1,150.01");
    for (const wording of doc.disclosures) {
      expect(pages[0]).not.toContain(wording);
      expect(pages[2]).toContain(wording);
    }
    // A different internal palette still renders three deterministic pages.
    const monochrome = await renderProposalPdf(doc, PROPOSAL_PALETTES[2]);
    expect((await PDFDocument.load(monochrome.bytes)).getPageCount()).toBe(3);
    expect(monochrome.sha256).not.toBe((await renderProposalPdf(doc)).sha256);
  });
});
