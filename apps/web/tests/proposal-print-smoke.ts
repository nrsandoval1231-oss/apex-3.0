/** Prints the proposal HTML to A4 in Chromium and asserts it is exactly three sheets. Local only; needs the Playwright Chromium. */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { PROPOSAL_PALETTES } from "../lib/proposal-art";
import { renderProposalHtml } from "../lib/proposal-document";
import { documentFixture } from "../lib/proposal-test-fixture";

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
    console.log(
      "PASS: proposal HTML prints to exactly 3 A4 sheets (fixture, rich, ready)",
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
