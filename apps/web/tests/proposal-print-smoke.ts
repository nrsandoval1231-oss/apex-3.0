/** Prints the proposal HTML to A4 in Chromium and asserts it is exactly three sheets. Local only; needs the Playwright Chromium. */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { PROPOSAL_PALETTES } from "../lib/proposal-art";
import { renderProposalHtml } from "../lib/proposal-document";
import { documentFixture } from "../lib/proposal-test-fixture";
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
      await page.setContent(renderProposalHtml(doc, palette));
      await page.emulateMedia({ media: "print" });
      const bytes = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
      });
      const sheets = (await PDFDocument.load(bytes)).getPageCount();
      if (out) await writeFile(join(out, `print-${label}.pdf`), bytes);
      assert.equal(sheets, 3, `${label} printed to ${sheets} A4 sheets, not 3`);
      await page.close();
    }
    // Long content may take extra sheets, but nothing is lost or reordered.
    for (const [label, doc] of [
      ["long-scope", longScope],
      ["long-vision", longVision],
    ] as const) {
      const page = await browser.newPage();
      await page.setContent(renderProposalHtml(doc, PROPOSAL_PALETTES[0]));
      await page.emulateMedia({ media: "print" });
      const bytes = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
      });
      if (out) await writeFile(join(out, `print-${label}.pdf`), bytes);
      const pages = await extractPdfPages(new Uint8Array(bytes));
      assert.ok(
        pages.length >= 3,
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
      for (const n of [1, 2, 3]) {
        const count = flat.split(`${n}/3`).length - 1;
        assert.equal(
          count,
          1,
          `${label}: footer ${n} / 3 printed ${count} times`,
        );
      }
      await page.close();
    }
    console.log(
      "PASS: proposal HTML prints to exactly 3 A4 sheets (fixture, rich, ready); long scope and long vision lose and reorder nothing",
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
