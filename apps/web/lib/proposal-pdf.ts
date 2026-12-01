import { ProposalInputError } from "../../../packages/domain/src/proposal";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  bodyFont,
  headingFont,
  logo,
  PROPOSAL_ASSET_MANIFEST,
  PROPOSAL_RENDERER_VERSION,
} from "./proposal-assets";
import {
  formatProposalMoney,
  PROPOSAL_PRELIMINARY_PLAN_LABEL,
  PROPOSAL_TOTAL_LABEL,
  proposalFooterLabel,
  proposalSections,
  proposalStatusLabel,
  validateProposalDocument,
  type ProposalDocument,
  type ProposalGeometry,
} from "./proposal-document";

const bytes = (base64: string) =>
  Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
const ink = rgb(43 / 255, 43 / 255, 43 / 255),
  blue = rgb(7 / 255, 140 / 255, 204 / 255),
  aqua = rgb(166 / 255, 208 / 255, 208 / 255),
  ivory = rgb(250 / 255, 247 / 255, 239 / 255),
  stone = rgb(0.42, 0.42, 0.42);
/**
 * Rows of the customer investment table with their styling. Only the appended,
 * computed total is styled as the total; a row's label text never decides it.
 */
export function investmentTableRows(investment: {
  rows: { label: string; amountMinor: number }[];
  totalMinor: number;
}) {
  const row = (label: string, amountMinor: number, total: boolean) => ({
    label,
    amountMinor,
    total,
    size: total ? 11 : 10.5,
    labelFont: total ? ("heading" as const) : ("body" as const),
    highlight: total,
  });
  return [
    ...investment.rows.map((entry) =>
      row(entry.label, entry.amountMinor, false),
    ),
    row(PROPOSAL_TOTAL_LABEL, investment.totalMinor, true),
  ];
}

export type ProposalPdfArtifact = {
  bytes: Uint8Array;
  sha256: string;
  rendererVersion: string;
  assetManifest: typeof PROPOSAL_ASSET_MANIFEST;
};
/** Pure JS/vector PDF path: no Chromium, filesystem, remote fonts or external document SaaS. */
export async function renderProposalPdf(
  value: ProposalDocument,
): Promise<ProposalPdfArtifact> {
  const document = validateProposalDocument(value),
    sections = proposalSections(document),
    status = proposalStatusLabel(document);
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.registerFontkit(fontkit);
  const heading = await pdf.embedFont(bytes(headingFont.base64), {
    subset: true,
    customName: "APEXMontserrat",
  });
  const body = await pdf.embedFont(bytes(bodyFont.base64), {
    subset: true,
    customName: "APEXOpenSans",
  });
  const logoImage = await pdf.embedPng(bytes(logo.base64));
  const created = new Date(document.createdAt);
  pdf.setCreationDate(created);
  pdf.setModificationDate(created);
  pdf.setTitle(document.title);
  pdf.setAuthor("APEX Designer Pools");
  pdf.setCreator(PROPOSAL_RENDERER_VERSION);
  pdf.setProducer(PROPOSAL_RENDERER_VERSION);
  pdf.setSubject(
    `Proposal ${document.id} version ${document.version}; snapshot ${document.contentHash}`,
  );
  const bodyCharacters = new Set(body.getCharacterSet()),
    headingCharacters = new Set(heading.getCharacterSet());
  for (const character of JSON.stringify(document)) {
    const point = character.codePointAt(0)!;
    if (point >= 32 && !bodyCharacters.has(point))
      throw new ProposalInputError(
        `PDF font does not support U+${point.toString(16).toUpperCase()}; supply a supported name or approved font asset`,
      );
  }
  const pageWidth = 595.28,
    pageHeight = 841.89,
    margin = 48,
    contentWidth = pageWidth - 2 * margin;
  let page: PDFPage,
    y = 0,
    currentSection = 0;
  const drawText = (
    text: string,
    x: number,
    atY: number,
    size: number,
    font: PDFFont = body,
    color = ink,
  ) => {
    const characters = font === heading ? headingCharacters : bodyCharacters;
    for (const c of text)
      if (!characters.has(c.codePointAt(0)!))
        throw new ProposalInputError(
          "Pinned proposal font does not cover the supplied content",
        );
    page.drawText(text, { x, y: atY, size, font, color });
  };
  const wash = (
    x: number,
    atY: number,
    radiusX: number,
    radiusY: number,
    opacity: number,
  ) => {
    // Concentric translucent vector washes feather the decorative paint; measured outlines are drawn separately.
    for (let layer = 0; layer < 24; layer++) {
      const fraction = 1 - layer / 40;
      page.drawEllipse({
        x: x + Math.sin(layer * 0.9) * 2,
        y: atY + Math.cos(layer * 0.7) * 2,
        xScale: radiusX * fraction,
        yScale: radiusY * fraction,
        color: aqua,
        opacity: opacity / 18,
      });
    }
  };
  const addPage = (continued = false) => {
    page = pdf.addPage([pageWidth, pageHeight]);
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
      color: ivory,
    });
    wash(pageWidth - 30, pageHeight - 60, 220, 210, 0.08);
    page.drawRectangle({
      x: margin - 6,
      y: pageHeight - 94,
      width: 165,
      height: (153 * logo.height) / logo.width + 12,
      color: ink,
    });
    page.drawImage(logoImage, {
      x: margin,
      y: pageHeight - 88,
      width: 153,
      height: (153 * logo.height) / logo.width,
    });
    drawText(
      status.line1.toUpperCase(),
      pageWidth - 215,
      pageHeight - 54,
      8,
      heading,
      stone,
    );
    drawText(
      status.line2.toUpperCase(),
      pageWidth - 215,
      pageHeight - 70,
      8,
      heading,
      stone,
    );
    page.drawLine({
      start: { x: margin, y: pageHeight - 107 },
      end: { x: pageWidth - margin, y: pageHeight - 107 },
      thickness: 0.5,
      color: stone,
      opacity: 0.4,
    });
    y = pageHeight - 142;
    drawText(sections[currentSection].eyebrow, margin, y, 8, heading, stone);
    y -= 34;
    for (const line of wrap(
      sections[currentSection].title + (continued ? " (continued)" : ""),
      heading,
      29,
      contentWidth,
    )) {
      drawText(line, margin, y, 29, heading);
      y -= 39;
    }
    y -= 9;
  };
  const ensure = (height: number) => {
    if (y - height < 84) addPage(true);
  };
  const paragraph = (
    text: string,
    size = 11,
    font: PDFFont = body,
    indent = 0,
  ) => {
    for (const line of wrap(text, font, size, contentWidth - indent)) {
      ensure(size * 1.8);
      drawText(line, margin + indent, y, size, font);
      y -= size * 1.7;
    }
    y -= 10;
  };
  const plan = (geometry: ProposalGeometry, preliminary: boolean) => {
    const figureHeight = 235;
    ensure(figureHeight + 20);
    const width = Math.min(
        contentWidth - 55,
        ((figureHeight - 45) * geometry.length) / geometry.width,
      ),
      height = (width * geometry.width) / geometry.length;
    const x = margin + 30,
      bottom = y - height - 20;
    // Decorative washes stay outside the measured outline. Rect width/height preserve exact plan ratio.
    wash(
      x + width * 0.3,
      bottom + height * 0.6,
      width * 0.65,
      height * 0.85,
      0.15,
    );
    wash(
      x + width * 0.8,
      bottom + height * 0.2,
      width * 0.35,
      height * 0.5,
      0.12,
    );
    for (let i = 0; i < width; i += 20)
      page.drawLine({
        start: { x: x + i, y: bottom - 15 },
        end: { x: x + i, y: bottom + height + 15 },
        color: stone,
        opacity: 0.09,
        thickness: 0.4,
      });
    for (let i = 0; i < height; i += 20)
      page.drawLine({
        start: { x: x - 15, y: bottom + i },
        end: { x: x + width + 15, y: bottom + i },
        color: stone,
        opacity: 0.09,
        thickness: 0.4,
      });
    page.drawRectangle({
      x,
      y: bottom,
      width,
      height,
      color: aqua,
      opacity: 0.62,
      borderColor: ink,
      borderWidth: 1,
    });
    page.drawLine({
      start: { x, y: bottom + height + 12 },
      end: { x: x + width, y: bottom + height + 12 },
      color: ink,
      thickness: 0.5,
    });
    drawText(
      `${geometry.length} ${geometry.unit}`,
      x + width / 2 - 10,
      bottom + height + 21,
      9,
      heading,
    );
    drawText(
      `${geometry.width} ${geometry.unit} wide`,
      x,
      bottom - 19,
      9,
      heading,
    );
    if (preliminary)
      drawText(
        PROPOSAL_PRELIMINARY_PLAN_LABEL,
        x,
        bottom - 36,
        8,
        heading,
        stone,
      );
    y = bottom - (preliminary ? 56 : 44);
  };
  sections.forEach((section, index) => {
    currentSection = index;
    addPage();
    section.paragraphs.forEach((text, paragraphIndex) =>
      paragraph(
        text,
        index === 0 && paragraphIndex === 0 ? 21 : 11,
        index === 0 && paragraphIndex === 0 ? heading : body,
      ),
    );
    if (section.showPlan && document.design?.geometry)
      plan(document.design.geometry, !document.design.dimensionsVerified);
    for (const list of section.lists) {
      ensure(45);
      paragraph(list.title, 12, heading);
      for (const item of list.items) paragraph(`• ${item}`, 10.5, body, 10);
    }
    if (section.investment) {
      const investment = section.investment;
      for (const row of investmentTableRows(investment)) {
        const labelLines = wrap(row.label, body, row.size, contentWidth - 155),
          height = Math.max(1, labelLines.length) * 19 + 18;
        ensure(height + 12);
        if (row.highlight)
          page.drawRectangle({
            x: margin - 8,
            y: y - height + 12,
            width: contentWidth + 16,
            height,
            color: aqua,
            opacity: 0.25,
          });
        labelLines.forEach((line, i) =>
          drawText(
            line,
            margin,
            y - i * 19,
            row.size,
            row.labelFont === "heading" ? heading : body,
          ),
        );
        const amount = formatProposalMoney(
            row.amountMinor,
            investment.currency,
          ),
          amountWidth = heading.widthOfTextAtSize(amount, row.size);
        drawText(
          amount,
          pageWidth - margin - amountWidth,
          y,
          row.size,
          heading,
        );
        y -= height;
        page.drawLine({
          start: { x: margin, y: y + 12 },
          end: { x: pageWidth - margin, y: y + 12 },
          color: stone,
          opacity: 0.3,
          thickness: 0.4,
        });
      }
    }
  });
  const pages = pdf.getPages();
  pages.forEach((footerPage, index) => {
    page = footerPage;
    page.drawLine({
      start: { x: margin, y: 65 },
      end: { x: pageWidth - margin, y: 65 },
      color: blue,
      opacity: 0.5,
      thickness: 0.7,
    });
    drawText("APEX DESIGNER POOLS", margin, 48, 8, heading, stone);
    drawText(
      `${index + 1} / ${pages.length}`,
      pageWidth - margin - 30,
      48,
      8,
      heading,
      stone,
    );
    drawText(proposalFooterLabel(document), margin, 30, 7, body, stone);
  });
  const output = await pdf.save({
    useObjectStreams: false,
    addDefaultPage: false,
    objectsPerTick: Infinity,
  });
  const sha256 = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(output)),
    ),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
  return {
    bytes: output,
    sha256,
    rendererVersion: PROPOSAL_RENDERER_VERSION,
    assetManifest: PROPOSAL_ASSET_MANIFEST,
  };
}
function wrap(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (!word) continue;
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
      }
      let piece = "";
      for (const char of word) {
        if (piece && font.widthOfTextAtSize(piece + char, size) > maxWidth) {
          lines.push(piece);
          piece = char;
        } else piece += char;
      }
      line = piece;
    }
    if (line) lines.push(line);
  }
  return lines.length ? lines : [""];
}
