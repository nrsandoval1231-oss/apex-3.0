/** Prints the proposal HTML to A4 in Chromium and asserts it is exactly three sheets. Local only; needs the Playwright Chromium. */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { PROPOSAL_PALETTES } from "../lib/proposal-art";
import { renderProposalHtml } from "../lib/proposal-document";
import { renderProposalPdf } from "../lib/proposal-pdf";
import {
  documentFixture,
  layoutSweep,
  randomSweepDocument,
  sweepDocument,
} from "../lib/proposal-test-fixture";
import { extractPdfPages } from "../lib/proposal-test-support";

async function main() {
  const rich = documentFixture();
  rich.scope.inclusions = ["Raised spa", "Sun shelf", "Deck bubblers"];
  rich.materials = [
    { name: "Ocean quartz interior finish", description: "Quartz plaster" },
    { name: "Cream travertine coping", description: "Bullnose travertine" },
  ];
  const ready = {
    ...documentFixture(),
    readiness: "ready" as const,
    materialsVerified: true,
  };
  const longScope = documentFixture();
  longScope.scope.inclusions = Array.from({ length: 25 }, (_, i) =>
    `${i + 1}. ${"A full scope item that runs across several lines. ".repeat(6)}`.trim(),
  );
  const longVision = documentFixture();
  longVision.vision =
    "A long, detailed vision of the finished backyard and how the family will use it. "
      .repeat(30)
      .trim();
  const out = process.env.PROPOSAL_PRINT_OUT;
  const browser = await chromium.launch();
  try {
    for (const [label, doc, palette] of [
      ["fixture", documentFixture(), PROPOSAL_PALETTES[0]],
      ["rich", rich, PROPOSAL_PALETTES[0]],
      ["ready", ready, PROPOSAL_PALETTES[3]],
    ] as const) {
      const page = await browser.newPage();
      const html = renderProposalHtml(doc, palette);
      // The browser document is the concept page and the investment page, plus a closing page
      // for next steps and disclosures when they do not fit; each is exactly one A4 sheet.
      const articles = (html.match(/<article /g) ?? []).length;
      assert.ok(
        articles === 2 || articles === 3,
        `${label}: ${articles} pages`,
      );
      await page.setContent(html);
      await page.emulateMedia({ media: "print" });
      const bytes = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
      });
      const sheets = (await PDFDocument.load(bytes)).getPageCount();
      if (out) await writeFile(join(out, `print-${label}.pdf`), bytes);
      assert.equal(
        sheets,
        articles,
        `${label} printed to ${sheets} A4 sheets, not ${articles}`,
      );
      await page.close();
    }
    // Typical, crowded and sparse documents print to exactly the pages the layout planned, and
    // the PDF has the same number, so "n / N" is true in both.
    const cases: [string, ReturnType<typeof sweepDocument>][] = [
      ...Object.keys(layoutSweep).map(
        (name): [string, ReturnType<typeof sweepDocument>] => [
          name,
          sweepDocument(name),
        ],
      ),
      ...Array.from(
        { length: 12 },
        (_, i): [string, ReturnType<typeof sweepDocument>] => [
          `seed ${i + 1}`,
          randomSweepDocument(i + 1),
        ],
      ),
    ];
    for (const [name, doc] of cases) {
      const html = renderProposalHtml(doc, PROPOSAL_PALETTES[0]);
      const articles = (html.match(/<article /g) ?? []).length;
      const page = await browser.newPage();
      await page.setContent(html);
      await page.emulateMedia({ media: "print" });
      const sheets = (
        await PDFDocument.load(
          await page.pdf({ preferCSSPageSize: true, printBackground: true }),
        )
      ).getPageCount();
      assert.equal(
        sheets,
        articles,
        `${name}: ${sheets} sheets, ${articles} pages`,
      );
      const pdfPages = (
        await PDFDocument.load((await renderProposalPdf(doc)).bytes)
      ).getPageCount();
      assert.equal(
        pdfPages,
        articles,
        `${name}: PDF has ${pdfPages} pages, HTML ${articles}`,
      );
      await page.close();
    }
    // Long content may take extra sheets, but nothing is lost or reordered.
    for (const [label, doc] of [
      ["long-scope", longScope],
      ["long-vision", longVision],
    ] as const) {
      const page = await browser.newPage();
      const html = renderProposalHtml(doc, PROPOSAL_PALETTES[0]);
      const total = (html.match(/<article /g) ?? []).length;
      await page.setContent(html);
      await page.emulateMedia({ media: "print" });
      const bytes = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
      });
      if (out) await writeFile(join(out, `print-${label}.pdf`), bytes);
      const pages = await extractPdfPages(new Uint8Array(bytes));
      assert.ok(
        pages.length >= total,
        `${label} printed to ${pages.length} sheets`,
      );
      const flat = pages.join(" ").replace(/\s+/g, "");
      const heading = flat.indexOf("Yourinvestment");
      assert.ok(heading >= 0, `${label}: "Your investment" is missing`);
      const expected =
        label === "long-scope" ? doc.scope.inclusions : [doc.vision];
      for (const text of expected) {
        const at = flat.indexOf(text.replace(/\s+/g, ""));
        assert.ok(
          at >= 0,
          `${label}: printed text is missing "${text.slice(0, 40)}"`,
        );
        assert.ok(
          at < heading,
          `${label}: content printed after "Your investment"`,
        );
      }
      // A page count is printed only when the layout can promise it.
      for (let n = 1; html.includes(` / ${total}<`) && n <= total; n++) {
        const count = flat.split(`${n}/${total}`).length - 1;
        assert.equal(
          count,
          1,
          `${label}: footer ${n} / ${total} printed ${count} times`,
        );
      }
      await page.close();
    }
    console.log(
      "PASS: proposal HTML prints to exactly one A4 sheet per page, 2 or 3 (fixture, rich, ready); long scope and long vision lose and reorder nothing",
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
