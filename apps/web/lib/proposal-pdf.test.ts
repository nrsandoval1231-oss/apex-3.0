import { describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { renderProposalPdf } from "./proposal-pdf";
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
    expect(first.rendererVersion).toBe("apex-proposal-vector-v3-accessible");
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
  it("styles only the computed total row as the total, whatever a row's label says", async () => {
    // Count drawing operators in the page content streams: label glyphs differ, operators do not.
    const operators = async (label: string) => {
      const doc = documentFixture();
      doc.investment = {
        currency: "USD",
        rows: [{ label, amountMinor: 115001 }],
        totalMinor: 115001,
      };
      const pdf = await PDFDocument.load((await renderProposalPdf(doc)).bytes);
      let count = 0;
      for (const [, object] of pdf.context.enumerateIndirectObjects()) {
        if (!(object instanceof PDFRawStream)) continue;
        const flate =
          object.dict.get(PDFName.of("Filter")) === PDFName.of("FlateDecode");
        const content = Buffer.from(
          flate ? inflateSync(object.contents) : object.contents,
        ).toString("latin1");
        if (/\bBT\b/.test(content) && /\bET\b/.test(content))
          count += content.split("\n").length;
      }
      return count;
    };
    expect(await operators("Estimated customer total")).toBe(
      await operators("Authorized customer estimate"),
    );
  });
});
