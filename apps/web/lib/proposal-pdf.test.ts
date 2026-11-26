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

describe("deterministic proposal PDF", () => {
  it("embeds actual brand/fonts, seven pages and exact-version artifact metadata", async () => {
    const doc = documentFixture();
    const first = await renderProposalPdf(doc),
      second = await renderProposalPdf(doc);
    expect(first.bytes).toEqual(second.bytes);
    expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
    const pdf = await PDFDocument.load(first.bytes);
    expect(pdf.getPageCount()).toBe(7);
    expect(pdf.getTitle()).toBe(doc.title);
    expect(pdf.getSubject()).toContain(doc.contentHash);
    expect(first.rendererVersion).toBe("apex-proposal-vector-v4-table-spacing");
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
    expect(pdf.getPageCount()).toBeGreaterThan(7);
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
    expect(pdf.getPageCount()).toBe(7);
    expect(output.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it("styles only the computed total row as the total, whatever a row's label says", () => {
    const rows = investmentTableRows({
      rows: [
        { label: "Estimated cost", amountMinor: 100000 },
        // A line item whose label imitates the total must still render as a line item.
        { label: "Estimated customer total", amountMinor: 15001 },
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
      label: "Estimated customer total",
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
    const page = pdf.getPages()[5];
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
});
