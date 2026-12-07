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
  buildPoolScene,
  buildSwatchPrims,
  DEFAULT_PROPOSAL_PALETTE,
  NEUTRAL_SWATCHES,
  planCaveat,
  type Prim,
  type ProposalPalette,
} from "./proposal-art";
import {
  formatProposalMoney,
  proposalFooterLabel,
  proposalPages,
  PROPOSAL_TOTAL_LABEL,
  PROPOSAL_PRELIMINARY_PLAN_LABEL,
  proposalStatusLabel,
  validateProposalDocument,
  type ProposalDocument,
} from "./proposal-document";

const bytes = (base64: string) =>
  Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
const ink = rgb(43 / 255, 43 / 255, 43 / 255),
  blue = rgb(7 / 255, 140 / 255, 204 / 255),
  aqua = rgb(166 / 255, 208 / 255, 208 / 255),
  ivory = rgb(250 / 255, 247 / 255, 239 / 255),
  stone = rgb(0.42, 0.42, 0.42);
const hexColor = (value: string) =>
  rgb(
    parseInt(value.slice(1, 3), 16) / 255,
    parseInt(value.slice(3, 5), 16) / 255,
    parseInt(value.slice(5, 7), 16) / 255,
  );
/** Characters that never print: a soft hyphen is dropped and an en space becomes a space. */
const clean = (text: string) =>
  text.replace(/\u00AD/g, "").replace(/\u2002/g, " ");
const roundedRect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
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
  palette: ProposalPalette = DEFAULT_PROPOSAL_PALETTE,
): Promise<ProposalPdfArtifact> {
  const document = validateProposalDocument(value),
    pages = proposalPages(document, palette),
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
  for (const character of clean(JSON.stringify(document))) {
    const point = character.codePointAt(0)!;
    if (point >= 32 && !bodyCharacters.has(point))
      throw new ProposalInputError(
        `PDF font does not support U+${point.toString(16).toUpperCase()}; supply a supported name or approved font asset`,
      );
  }
  // The heading font draws the customer's name, the title and each material's name.
  for (const [what, text] of [
    ["customer name", document.customerName],
    ["project title", document.title],
    ...document.materials.map((m) => ["material name", m.name] as const),
  ] as const)
    for (const character of clean(text)) {
      const point = character.codePointAt(0)!;
      if (!headingCharacters.has(point))
        throw new ProposalInputError(
          `The ${what} contains U+${point.toString(16).toUpperCase()}, which the PDF heading font does not support; use a supported character`,
        );
    }
  const pageWidth = 595.28,
    pageHeight = 841.89,
    margin = 48,
    contentWidth = pageWidth - 2 * margin;
  let page!: PDFPage,
    y = 0,
    currentPage = 0;
  const titles = [
    { eyebrow: pages.vision.eyebrow, title: pages.vision.title },
    { eyebrow: pages.details.eyebrow, title: pages.details.title },
    { eyebrow: pages.investment.eyebrow, title: pages.investment.title },
  ];
  const drawText = (
    text: string,
    x: number,
    atY: number,
    size: number,
    font: PDFFont = body,
    color = ink,
  ) => {
    text = clean(text);
    const characters = font === heading ? headingCharacters : bodyCharacters;
    for (const c of text)
      if (!characters.has(c.codePointAt(0)!))
        throw new ProposalInputError(
          "Pinned proposal font does not cover the supplied content",
        );
    page.drawText(text, { x, y: atY, size, font, color });
  };
  /** Draw shared artwork shapes with their top-left corner at (left, top). */
  const drawPrims = (prims: Prim[], left: number, top: number, k: number) => {
    for (const p of prims) {
      if (p.only === "svg" || p.raw !== undefined || !p.d) continue;
      page.drawSvgPath(p.d, {
        x: left,
        y: top,
        scale: k,
        ...(p.fill ? { color: hexColor(p.fill), opacity: p.op ?? 1 } : {}),
        ...(p.stroke
          ? {
              borderColor: hexColor(p.stroke),
              borderWidth: p.sw ?? 1,
              borderOpacity: p.sop ?? p.op ?? 1,
              ...(p.dash
                ? { borderDashArray: p.dash.split(" ").map(Number) }
                : {}),
            }
          : {}),
      });
    }
  };
  const wash = (
    x: number,
    atY: number,
    radiusX: number,
    radiusY: number,
    opacity: number,
  ) => {
    // Concentric translucent vector washes feather the decorative paint.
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
    y = pageHeight - 136;
    drawText(titles[currentPage].eyebrow, margin, y, 8, heading, stone);
    y -= currentPage === 0 && !continued ? 24 : 36;
    if (continued || currentPage > 0) {
      for (const line of wrap(
        titles[currentPage].title + (continued ? " (continued)" : ""),
        heading,
        26,
        contentWidth,
      )) {
        drawText(line, margin, y, 26, heading);
        y -= 34;
      }
      y -= 4;
    }
  };
  const ensure = (height: number) => {
    if (y - height < 84) addPage(true);
  };
  const paragraph = (
    text: string,
    size = 11,
    font: PDFFont = body,
    indent = 0,
    gap = 9,
    color = ink,
  ) => {
    for (const line of wrap(text, font, size, contentWidth - indent)) {
      ensure(size * 1.8);
      drawText(line, margin + indent, y, size, font, color);
      y -= size * 1.55;
    }
    y -= gap;
  };
  const sectionHeading = (text: string) => {
    ensure(40);
    y -= 6;
    drawText(text.toUpperCase(), margin, y, 8.5, heading, stone);
    y -= 17;
  };
  /** Lines of a bulleted list at a given width, so columns can be measured before drawing. */
  const listLines = (items: string[], width: number, size: number) =>
    items.flatMap((item) =>
      wrap(item, body, size, width - 10).map((line, i) => ({
        line,
        bullet: i === 0,
      })),
    );
  const drawList = (
    title: string,
    items: string[],
    x: number,
    top: number,
    width: number,
    size: number,
  ) => {
    let at = top;
    drawText(title.toUpperCase(), x, at, 8.5, heading, stone);
    at -= 15;
    for (const { line, bullet } of listLines(items, width, size)) {
      if (bullet) drawText("•", x, at, size);
      drawText(line, x + 10, at, size);
      at -= size * 1.5;
    }
    return top - at;
  };

  // Page 1: the vision.
  const v = pages.vision;
  currentPage = 0;
  addPage();
  paragraph(v.preparedFor, 11, heading, 0, 0, stone);
  // A very long title is cut to four lines here; the full title stays in the HTML and the metadata.
  const titleLines = wrap(v.title, heading, 25, contentWidth);
  if (titleLines.length > 4) {
    titleLines.length = 4;
    let last = titleLines[3];
    while (
      last.length > 3 &&
      heading.widthOfTextAtSize(`${last}...`, 25) > contentWidth
    )
      last = last.slice(0, -1);
    titleLines[3] = `${last}...`;
  }
  y -= 2;
  for (const line of titleLines) {
    ensure(34);
    y -= 29;
    drawText(line, margin, y, 25, heading);
  }
  y -= 17;
  paragraph(v.site, 10, body, 0, 4);
  ensure(30);
  const statusWidth = heading.widthOfTextAtSize(v.status.toUpperCase(), 7.5);
  page.drawRectangle({
    x: margin,
    y: y - 5,
    width: statusWidth + 18,
    height: 17,
    color: aqua,
    opacity: 0.22,
    borderColor: aqua,
    borderWidth: 0.6,
  });
  drawText(v.status.toUpperCase(), margin + 9, y, 7.5, heading);
  y -= 22;
  const visionLines = wrap(v.vision, body, 11, contentWidth),
    designLines = v.design.flatMap((text) =>
      wrap(text, body, 9.5, contentWidth),
    ),
    captionLines = v.plan
      ? wrap(planCaveat(v.plan.geometry), body, 8.5, contentWidth)
      : [],
    captionHeight = v.plan
      ? (v.plan.preliminary ? 13 : 0) + captionLines.length * 11 + 10
      : 0,
    textHeight =
      23 +
      visionLines.length * 17 +
      8 +
      designLines.length * 14.7 +
      v.design.length * 4 +
      captionHeight +
      24;
  if (v.plan) {
    const scene = buildPoolScene(v.plan.geometry, {
        features: v.plan.features,
        palette,
      }),
      available = Math.max(150, y - 84 - textHeight),
      k = Math.min(contentWidth / scene.width, available / scene.height),
      left = margin + (contentWidth - scene.width * k) / 2,
      top = y;
    drawPrims(scene.prims, left, top, k);
    for (const label of scene.labels) {
      const size = label.size * k,
        w = heading.widthOfTextAtSize(label.text, size);
      drawText(
        label.text,
        left + label.x * k - w / 2,
        top - label.y * k,
        size,
        heading,
        hexColor(label.fill),
      );
    }
    y = top - scene.height * k - 12;
    const centred = (text: string, size: number, font: PDFFont) => {
      const w = font.widthOfTextAtSize(clean(text), size);
      drawText(text, margin + (contentWidth - w) / 2, y, size, font, stone);
    };
    if (v.plan.preliminary) {
      centred(PROPOSAL_PRELIMINARY_PLAN_LABEL, 8, heading);
      y -= 13;
    }
    for (const line of captionLines) {
      centred(line, 8.5, body);
      y -= 11;
    }
    y -= 10;
  }
  sectionHeading("Your vision");
  for (const line of visionLines) {
    ensure(20);
    drawText(line, margin, y, 11);
    y -= 17;
  }
  y -= 8;
  for (const text of v.design) paragraph(text, 9.5, body, 0, 4);

  // Page 2: the details.
  const d2 = pages.details;
  currentPage = 1;
  addPage();
  for (const text of d2.intro) paragraph(text, 10.5, body, 0, 6);
  if (d2.swatches.length) {
    const cardW = 100,
      art = cardW - 10,
      artH = (art * 84) / 120,
      cardH = artH + 52,
      perRow = 5,
      rows = Math.ceil(d2.swatches.length / perRow),
      boardH = rows * (cardH + 22) + 18;
    ensure(boardH + 40);
    const top = y;
    page.drawSvgPath(roundedRect(0, 0, contentWidth, boardH, 6), {
      x: margin,
      y: top,
      color: hexColor("#d6dfd1"),
    });
    d2.swatches.forEach((swatch, i) => {
      const row = Math.floor(i / perRow),
        col = i % perRow,
        inRow = Math.min(perRow, d2.swatches.length - row * perRow),
        step = inRow > 1 ? (contentWidth - 28 - cardW) / (perRow - 1) : 0,
        left =
          margin +
          (inRow < perRow
            ? (contentWidth - (cardW + step * (inRow - 1))) / 2
            : 14) +
          col * step,
        cardTop = top - 14 - row * (cardH + 22) - [0, 12, 3, 14, 5][col];
      page.drawSvgPath(roundedRect(0, 0, cardW, cardH, 1), {
        x: left + 2.5,
        y: cardTop + 3,
        color: hexColor("#2b2b2b"),
        opacity: 0.16,
      });
      page.drawSvgPath(roundedRect(0, 0, cardW, cardH, 1), {
        x: left,
        y: cardTop,
        color: hexColor("#fdfbf5"),
        ...(swatch.placeholder
          ? {
              borderColor: hexColor("#9aa393"),
              borderWidth: 0.6,
              borderDashArray: [2, 2],
            }
          : {}),
      });
      // A chosen product is drawn in neutral texture only; sample tiles use the palette.
      drawPrims(
        buildSwatchPrims(
          swatch.placeholder
            ? palette.swatches[swatch.category!]
            : NEUTRAL_SWATCHES[swatch.category ?? "selection"],
          31 + i * 17,
        ),
        left + 5,
        cardTop - 5,
        art / 120,
      );
      let at = cardTop - 5 - artH - 11;
      drawText(
        swatch.categoryLabel.toUpperCase(),
        left + 5,
        at,
        5.8,
        heading,
        stone,
      );
      at -= 9;
      const nameLines = wrap(swatch.name, body, 7.2, art);
      nameLines.slice(0, 2).forEach((line, li) => {
        const last = li === 1 && nameLines.length > 2;
        let text = line;
        while (
          last &&
          text.length > 3 &&
          body.widthOfTextAtSize(`${text}...`, 7.2) > art
        )
          text = text.slice(0, -1);
        drawText(last ? `${text}...` : text, left + 5, at, 7.2);
        at -= 8.6;
      });
      if (swatch.placeholder) {
        page.drawRectangle({
          x: left + 5 + art - 30,
          y: cardTop - 5 - artH + 3,
          width: 27,
          height: 8.5,
          color: ivory,
          opacity: 0.9,
        });
        drawText(
          "SAMPLE",
          left + 5 + art - 28,
          cardTop - 5 - artH + 5.2,
          5,
          heading,
          stone,
        );
      }
    });
    y = top - boardH - 12;
    for (const note of [d2.swatchNote, d2.textureNote]) {
      if (!note) continue;
      const w = body.widthOfTextAtSize(note, 8.5);
      drawText(note, margin + (contentWidth - w) / 2, y, 8.5, body, stone);
      y -= 13;
    }
    y -= 3;
  }
  if (d2.selections.length) {
    sectionHeading("Your selections");
    for (const s of d2.selections) {
      ensure(30);
      drawText(s.title, margin, y, 9, heading);
      y -= 12;
      paragraph(s.items.join(" · "), 9, body, 0, 5);
    }
  }
  const [first, second, ...rest] = d2.lists,
    colWidth = (contentWidth - 24) / 2;
  if (first) {
    const size = 9.5,
      height = (items: string[]) =>
        15 + listLines(items, colWidth, size).length * size * 1.5,
      needed = Math.max(height(first.items), second ? height(second.items) : 0);
    if (second && y - needed - 8 >= 84) {
      y -= 6;
      const used = Math.max(
        drawList(first.title, first.items, margin, y, colWidth, size),
        drawList(
          second.title,
          second.items,
          margin + colWidth + 24,
          y,
          colWidth,
          size,
        ),
      );
      y -= used + 8;
    } else
      for (const list of [first, ...(second ? [second] : [])]) {
        sectionHeading(list.title);
        for (const item of list.items) paragraph(`• ${item}`, size, body, 8, 2);
      }
  }
  for (const list of rest) {
    sectionHeading(list.title);
    for (const item of list.items) paragraph(`• ${item}`, 9.5, body, 8, 2);
  }

  // Page 3: your investment.
  const p3 = pages.investment;
  currentPage = 2;
  addPage();
  for (const text of p3.paragraphs) paragraph(text, 10.5, body, 0, 6);
  if (p3.investment) {
    const investment = p3.investment;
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
      const amount = formatProposalMoney(row.amountMinor, investment.currency),
        amountWidth = heading.widthOfTextAtSize(amount, row.size);
      drawText(amount, pageWidth - margin - amountWidth, y, row.size, heading);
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
  sectionHeading("Terms");
  for (const text of p3.terms) paragraph(text, 10, body, 0, 5);
  sectionHeading("Next steps");
  for (const item of p3.nextSteps) paragraph(`• ${item}`, 10, body, 8, 3);
  const fine = p3.disclosures.flatMap((text) => [
      ...wrap(text, body, 8.5, contentWidth - 24),
      "",
    ]),
    fineHeight = fine.length * 11.5 + 8;
  ensure(fineHeight + 24);
  y -= 8;
  page.drawRectangle({
    x: margin,
    y: y - fineHeight + 14,
    width: contentWidth,
    height: fineHeight,
    color: hexColor("#f3efe4"),
  });
  page.drawRectangle({
    x: margin,
    y: y - fineHeight + 14,
    width: 3,
    height: fineHeight,
    color: aqua,
  });
  for (const line of fine) {
    if (line) drawText(line, margin + 14, y - 2, 8.5, body, ink);
    y -= 11.5;
  }

  const allPages = pdf.getPages();
  allPages.forEach((footerPage, index) => {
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
      `${index + 1} / ${allPages.length}`,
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
  for (const paragraph of clean(text).split(/\r?\n/)) {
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
