import { describe, expect, it, vi } from "vitest";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFObject,
  PDFPage,
  PDFRawStream,
} from "pdf-lib";
import { investmentTableRows, renderProposalPdf } from "./proposal-pdf";
import {
  documentFixture,
  layoutSweep,
  randomSweepDocument,
  sweepDocument,
} from "./proposal-test-fixture";
import { PLAN_PAINTED_NOTE, PROPOSAL_PALETTES } from "./proposal-art";
import {
  proposalCustomerDisclosures,
  proposalPages,
  PROPOSAL_NO_SUBSTITUTES,
  renderProposalHtml,
} from "./proposal-document";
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
    expect(first.rendererVersion).toBe("apex-proposal-vector-v11-concept");
    expect(first.assetManifest.logo.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.assetManifest.fonts.map((f) => f.family)).toEqual([
      "Montserrat",
      "Open Sans",
      "Cormorant Garamond",
      "Cormorant Garamond Italic",
    ]);
    for (const font of first.assetManifest.fonts)
      expect(font.sha256).toMatch(/^[a-f0-9]{64}$/);
    // The display serif is embedded, not referenced.
    const raw = new TextDecoder("latin1").decode(first.bytes);
    expect(raw).toContain("APEXCormorant");
    expect(raw).toContain("APEXCormorantItalic");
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
    const page = pdf.getPages()[1];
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
      expect(pages.length).toBeGreaterThanOrEqual(2);
      if (doc !== long) expect([2, 3]).toContain(pages.length);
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
    )
      .join(" ")
      .replace(/\s+/g, " ");
    // Site, design, Included, Not included, Allowances, Investment; the materials line has its own wording.
    expect(
      emptyText.split("To be confirmed with your APEX team.").length - 1,
    ).toBe(6);
    expect(emptyText).toContain(
      "Material selections will be confirmed with your APEX designer.",
    );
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
    expect(output.rendererVersion).toBe("apex-proposal-vector-v11-concept");
    expect((await PDFDocument.load(output.bytes)).getPageCount()).toBe(2);
  });
  it("embeds the painted illustration only for a spa with a sun shelf, deterministically", async () => {
    const painted = documentFixture();
    painted.scope.inclusions = ["Raised spa", "Sun shelf", "Deck bubblers"];
    const first = await renderProposalPdf(painted),
      second = await renderProposalPdf(painted);
    expect(first.bytes).toEqual(second.bytes);
    const raw = new TextDecoder("latin1").decode(first.bytes);
    expect(raw).toContain("/DCTDecode");
    expect(first.assetManifest.planImage.sha256).toMatch(/^[a-f0-9]{64}$/);
    const text = (await extractPdfPages(first.bytes)).join(" ");
    const flat = text.replace(/\s+/g, " ");
    // One caption, not two: the painted note replaces the drawn plan's caveat.
    expect(flat).toContain(PLAN_PAINTED_NOTE);
    expect(flat.split("Representative illustration").length - 1).toBe(1);
    expect(text).toContain("20 × 10 FT");
    const drawn = documentFixture();
    drawn.scope.inclusions = ["Raised spa"];
    const other = await renderProposalPdf(drawn);
    expect(new TextDecoder("latin1").decode(other.bytes)).not.toContain(
      "/DCTDecode",
    );
    expect((await extractPdfPages(other.bytes)).join(" ")).not.toContain(
      "not your pool's layout",
    );
  });
  it("starts the painted plan below the project site line, never over it", async () => {
    const original = PDFPage.prototype.drawImage,
      originalText = PDFPage.prototype.drawText,
      tops: number[] = [],
      siteLines: number[] = [];
    const doc = documentFixture();
    doc.scope.inclusions = ["Raised spa", "Sun shelf", "Deck bubblers"];
    const site = proposalPages(doc).vision.site.replace(/\s+/g, " ");
    const spies = [
      vi.spyOn(PDFPage.prototype, "drawImage").mockImplementation(function (
        this: PDFPage,
        image,
        options,
      ) {
        // The logo (about 120 pt wide) is drawn in the header; the plan is the large picture.
        if (options!.width! > 250) tops.push(options!.y! + options!.height!);
        return original.call(this, image, options);
      }),
      vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(function (
        this: PDFPage,
        text,
        options,
      ) {
        if (
          text.trim().length >= 12 &&
          options!.y! > 500 &&
          site.includes(text.trim())
        )
          siteLines.push(options!.y!);
        return originalText.call(this, text, options);
      }),
    ];
    try {
      await renderProposalPdf(doc);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    expect(tops).toHaveLength(1);
    expect(siteLines.length).toBeGreaterThan(0);
    expect(tops[0]).toBeLessThan(Math.min(...siteLines) - 2);
  });
  it("numbers the browser footer only when it can promise the PDF's page count", async () => {
    let exact = 0,
      checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const doc = randomSweepDocument(seed),
        html = renderProposalHtml(doc),
        articles = (html.match(/<article /g) ?? []).length,
        pdfPages = await extractPdfPages((await renderProposalPdf(doc)).bytes);
      checked++;
      if (html.includes(`1 / ${articles}`)) {
        exact++;
        expect(pdfPages.length, `seed ${seed}`).toBe(articles);
        pdfPages.forEach((page, index) =>
          expect(page, `seed ${seed}`).toContain(
            `${index + 1} / ${pdfPages.length}`,
          ),
        );
      }
    }
    // The generated proposals are realistic ones, so nearly all of them are promised exactly.
    expect(exact).toBeGreaterThanOrEqual(checked - 4);
  }, 120_000);
  it("never loses page-one content or draws it under the footer band, however much there is", async () => {
    const longVision = documentFixture();
    longVision.vision =
      "A long, detailed vision of the finished backyard and how the family will use it. "
        .repeat(30)
        .trim();
    const painted = sweepDocument("painted plan, 10 materials");
    const crowded = sweepDocument(
      "3 materials, 3 inclusions, 250-character vision",
    );
    const drawn: { text: string; y: number }[] = [];
    const original = PDFPage.prototype.drawText;
    const spy = vi
      .spyOn(PDFPage.prototype, "drawText")
      .mockImplementation(function (this: PDFPage, text, options) {
        drawn.push({ text, y: options!.y! });
        return original.call(this, text, options);
      });
    try {
      for (const doc of [longVision, painted, crowded]) {
        drawn.length = 0;
        const pages = (
          await extractPdfPages((await renderProposalPdf(doc)).bytes)
        ).map((page) => page.replace(/\s+/g, ""));
        const all = pages.join("");
        if (doc === longVision) {
          // A vision this long runs onto a continued page, so the page header sits between two
          // of its lines: every word of it must still be there, in the right number.
          for (const word of ["detailed", "finished", "backyard", "family"])
            expect(all.split(word).length - 1, word).toBe(30);
        } else expect(all).toContain(doc.vision.replace(/\s+/g, ""));
        expect(all).toContain(PROPOSAL_NO_SUBSTITUTES.replace(/\s+/g, ""));
        for (const material of doc.materials)
          expect(all).toContain(material.name.replace(/\s+/g, ""));
        for (const { text, y } of drawn) {
          // Only the footer band's own lines sit below the content floor.
          if (y < 65) expect([48, 30], `"${text}"`).toContain(y);
          else
            expect(y, `"${text}" is under the band`).toBeGreaterThanOrEqual(76);
        }
      }
    } finally {
      spy.mockRestore();
    }
  });
  it("splits into the same number of pages as the browser document, and numbers its own footers truthfully", async () => {
    for (const name of Object.keys(layoutSweep)) {
      const doc = sweepDocument(name);
      const articles = (renderProposalHtml(doc).match(/<article /g) ?? [])
        .length;
      const pdfPages = await extractPdfPages(
        (await renderProposalPdf(doc)).bytes,
      );
      expect(pdfPages.length, name).toBe(articles);
      pdfPages.forEach((page, index) =>
        expect(page, name).toContain(`${index + 1} / ${pdfPages.length}`),
      );
    }
  });
  it("lays the same pages: the concept page, investment, then next steps", async () => {
    const doc = documentFixture();
    doc.vision = "A retreat with a raised spa, a sun shelf and deck bubblers.";
    const pages = (
      await extractPdfPages((await renderProposalPdf(doc)).bytes)
    ).map((page) => page.replace(/\s+/g, " "));
    expect(pages).toHaveLength(3);
    expect(pages[0]).toContain("Prepared for Fictional Test Homeowner");
    expect(pages[0]).toContain("Fictional measured pool");
    expect(pages[0]).toContain("20 × 10 ft");
    expect(pages[0]).toContain(
      "Representative illustration — furnishings, planting, steps and finishes are illustrative; the scope and selections pages govern.",
    );
    expect(pages[0]).toContain("Your Private Retreat");
    expect(pages[0]).toContain("The Details");
    expect(pages[0]).toContain(
      "Preliminary selections. Final materials will be confirmed with your APEX team.",
    );
    expect(pages[0]).toContain("Included");
    expect(pages[0]).toContain("Not included");
    for (const gone of ["Sample palette", "SAMPLE", "Tiles show texture"])
      for (const page of pages) expect(page).not.toContain(gone);
    expect(pages[1]).toContain("Estimated total");
    expect(pages[1]).toContain("USD 1,150.01");
    for (const wording of doc.disclosures) {
      expect(pages[0]).not.toContain(wording);
      expect(pages[1]).not.toContain(wording);
      expect(pages[2]).toContain(wording);
    }
    // A different internal palette still renders three deterministic pages.
    const monochrome = await renderProposalPdf(doc, PROPOSAL_PALETTES[2]);
    expect((await PDFDocument.load(monochrome.bytes)).getPageCount()).toBe(3);
    expect(monochrome.sha256).not.toBe((await renderProposalPdf(doc)).sha256);
  });
  it("keeps every drawn string inside the margins and above the footer, however long the customer text", async () => {
    const drawn: {
      text: string;
      x: number;
      y: number;
      size: number;
      font: { widthOfTextAtSize(t: string, s: number): number };
    }[] = [];
    const original = PDFPage.prototype.drawText;
    const spy = vi
      .spyOn(PDFPage.prototype, "drawText")
      .mockImplementation(function (this: PDFPage, text, options) {
        drawn.push({
          text,
          x: options!.x!,
          y: options!.y!,
          size: options!.size!,
          font: options!.font as never,
        });
        return original.call(this, text, options);
      });
    try {
      const doc = documentFixture();
      doc.customerName = "Fictional Homeowner ".repeat(12).trim();
      doc.siteAddress = `${"1 Fictional Boulevard of the Long Names ".repeat(8)}Lubbock, TX 79401`;
      doc.title =
        `Fictional ${"extraordinarily long project title ".repeat(10)}`.trim();
      const output = await renderProposalPdf(doc);
      const pdf = await PDFDocument.load(output.bytes);
      expect(pdf.getTitle()).toBe(doc.title);
      expect(drawn.length).toBeGreaterThan(50);
      for (const { text, x, y, size, font } of drawn) {
        const width = font.widthOfTextAtSize(text, size);
        expect(
          x + width,
          `"${text}" runs past the right margin`,
        ).toBeLessThanOrEqual(595.28 - 48 + 0.01);
        expect(x, `"${text}" starts left of the margin`).toBeGreaterThanOrEqual(
          48 - 0.01,
        );
        // Body text stays above the footer rule; only the footer itself sits below it.
        if (y < 65)
          expect([48, 30], `"${text}" is below the margin`).toContain(y);
        else expect(y, `"${text}"`).toBeGreaterThanOrEqual(76);
      }
      // The long title is cut with an ellipsis on the vision page; the full one stays in the metadata.
      const [vision] = await extractPdfPages(output.bytes);
      expect(vision).toContain("...");
    } finally {
      spy.mockRestore();
    }
  });
  it("drops a soft hyphen and turns an en space into a space instead of failing", async () => {
    const doc = documentFixture();
    doc.customerName = "Fictional\u00ADHomeowner\u2002Test";
    const pages = await extractPdfPages((await renderProposalPdf(doc)).bytes);
    expect(pages[0].replace(/\s+/g, " ")).toContain(
      "Prepared for FictionalHomeowner Test",
    );
  });
  it("still renders text only the body font can draw, in the vision and in descriptions", async () => {
    const doc = documentFixture();
    doc.vision = "A quiet retreat \uFFFD with room to grow.";
    doc.materials = [
      { name: "Fictional plaster", description: "Soft \uFFFD finish" },
    ];
    const pages = await extractPdfPages((await renderProposalPdf(doc)).bytes);
    expect(pages).toHaveLength(3);
    expect(pages[0]).toContain("A quiet retreat");
    expect(pages[0]).toContain("Soft");
  });
  it("keeps a normal-length customer name on one line in every page header", async () => {
    for (const name of [
      "Fictional estimate homeowner",
      "Fictional Estimate Homeowner and Family Trust of Lubbock",
    ]) {
      const doc = { ...documentFixture(), customerName: name };
      const pages = await extractPdfPages((await renderProposalPdf(doc)).bytes);
      // Read the way the integration tests read it: no whitespace normalising.
      for (const page of pages) expect(page).toContain(`Prepared for ${name}`);
    }
  });
  it("names the field when the heading font cannot draw a character", async () => {
    const doc = documentFixture();
    doc.title = "Fictional \u4e2d pool";
    await expect(renderProposalPdf(doc)).rejects.toThrow(
      /PDF font does not support U\+4E2D|heading font does not support U\+4E2D/,
    );
  });
});
