import { ProposalInputError } from "../../../packages/domain/src/proposal";
import fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument,
  rgb,
  setCharacterSpacing,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import {
  bodyFont,
  headingFont,
  logo,
  PROPOSAL_ASSET_MANIFEST,
  PROPOSAL_RENDERER_VERSION,
  serifFont,
  serifItalicFont,
} from "./proposal-assets";
import {
  buildPoolScene,
  DEFAULT_PROPOSAL_PALETTE,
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
  PROPOSAL_TO_BE_CONFIRMED,
  proposalStatusLabel,
  validateProposalDocument,
  type ProposalDocument,
} from "./proposal-document";

const bytes = (base64: string) =>
  Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
/**
 * The pinned fonts never change, so decode each once and parse each WOFF once per isolate:
 * inflating four fonts on every render was most of the render's CPU time. pdf-lib asks
 * fontkit to parse the exact byte array it is given, so the array identity is the cache key.
 */
const decoded = new Map<string, Uint8Array>();
const fontBytes = (base64: string) => {
  let value = decoded.get(base64);
  if (!value) decoded.set(base64, (value = bytes(base64)));
  return value;
};
type TableStream = {
  buffer: unknown;
  constructor: new (buffer: unknown) => TableStream;
};
type ParsedFont = {
  stream: unknown;
  _getTableStream(tag: string): TableStream | null;
};
/**
 * fontkit inflates a WOFF table again every time a glyph asks for it (the whole glyf table
 * per glyph). Keep each inflated table so a render inflates it once, not once per glyph.
 */
const keepInflatedTables = (font: ParsedFont) => {
  const original = font._getTableStream.bind(font),
    inflated = new Map<string, TableStream>();
  font._getTableStream = (tag) => {
    const hit = inflated.get(tag);
    if (hit) return new hit.constructor(hit.buffer);
    const stream = original(tag);
    if (stream && (stream as unknown) !== font.stream)
      inflated.set(tag, stream);
    return stream;
  };
  return font;
};
const parsedFonts = new WeakMap<Uint8Array, unknown>();
const cachedFontkit = {
  create: (data: Uint8Array, postscriptName?: string) => {
    let font = parsedFonts.get(data);
    if (!font)
      parsedFonts.set(
        data,
        (font = keepInflatedTables(
          fontkit.create(data, postscriptName) as unknown as ParsedFont,
        )),
      );
    return font;
  },
} as unknown as typeof fontkit;
const hexColor = (value: string) =>
  rgb(
    parseInt(value.slice(1, 3), 16) / 255,
    parseInt(value.slice(3, 5), 16) / 255,
    parseInt(value.slice(5, 7), 16) / 255,
  );
const ink = hexColor("#2b2b2b"),
  navy = hexColor("#1f3443"),
  gold = hexColor("#b08d57"),
  goldDark = hexColor("#8a6a3a"),
  hairline = hexColor("#d9cfba"),
  paper = hexColor("#fbf8f0"),
  mute = hexColor("#5a5142"),
  bandText = hexColor("#f4efe3"),
  bandMuted = hexColor("#c9d0d6"),
  bandGold = hexColor("#d8c398");
/** Characters that never print: a soft hyphen is dropped and an en space becomes a space. */
const clean = (text: string) =>
  text.replace(/\u00AD/g, "").replace(/\u2002/g, " ");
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
  pdf.registerFontkit(cachedFontkit);
  const heading = await pdf.embedFont(fontBytes(headingFont.base64), {
    subset: true,
    customName: "APEXMontserrat",
  });
  const body = await pdf.embedFont(fontBytes(bodyFont.base64), {
    subset: true,
    customName: "APEXOpenSans",
  });
  const serif = await pdf.embedFont(fontBytes(serifFont.base64), {
    subset: true,
    customName: "APEXCormorant",
    features: { lnum: true },
  });
  const serifItalic = await pdf.embedFont(fontBytes(serifItalicFont.base64), {
    subset: true,
    customName: "APEXCormorantItalic",
    features: { lnum: true },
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
  const characterSets = new Map<PDFFont, Set<number>>(
    [heading, body, serif, serifItalic].map((font) => [
      font,
      new Set(font.getCharacterSet()),
    ]),
  );
  const covers = (font: PDFFont, text: string) => {
    const set = characterSets.get(font)!;
    for (const character of clean(text))
      if (!set.has(character.codePointAt(0)!)) return false;
    return true;
  };
  /** The display serif for a string it can draw; otherwise the (fully checked) heading font. */
  const display = (text: string, preferred: PDFFont = serif) =>
    covers(preferred, text)
      ? preferred
      : covers(heading, text)
        ? heading
        : body;
  const bodyCharacters = characterSets.get(body)!,
    headingCharacters = characterSets.get(heading)!;
  for (const character of clean(JSON.stringify(document))) {
    const point = character.codePointAt(0)!;
    if (point >= 32 && !bodyCharacters.has(point))
      throw new ProposalInputError(
        `PDF font does not support U+${point.toString(16).toUpperCase()}; supply a supported name or approved font asset`,
      );
  }
  // The heading font is the fallback for the customer's name, the title and each material's name.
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
    contentWidth = pageWidth - 2 * margin,
    bandHeight = 66,
    floor = 84;
  let page!: PDFPage,
    y = 0,
    currentPage = 0;
  const titles = [
    { eyebrow: "", title: pages.vision.title },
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
    if (!covers(font, text))
      throw new ProposalInputError(
        "Pinned proposal font does not cover the supplied content",
      );
    page.drawText(text, { x, y: atY, size, font, color });
  };
  const widthOf = (text: string, size: number, font: PDFFont) =>
    font.widthOfTextAtSize(clean(text), size);
  /** Letter-spaced small capitals. `at` is the left edge, the centre or the right edge. */
  const caps = (
    text: string,
    at: number,
    atY: number,
    size: number,
    color = navy,
    align: "left" | "center" | "right" = "left",
    spacing = 1.1,
    font: PDFFont = heading,
    // The required plan caveat keeps its exact wording and case.
    upper = true,
  ) => {
    const label = upper ? clean(text).toUpperCase() : clean(text),
      full = widthOf(label, size, font) + spacing * [...label].length,
      x =
        align === "left" ? at : align === "center" ? at - full / 2 : at - full;
    page.pushOperators(setCharacterSpacing(spacing));
    drawText(label, x, atY, size, font, color);
    page.pushOperators(setCharacterSpacing(0));
    return full;
  };
  const centred = (
    text: string,
    atY: number,
    size: number,
    font: PDFFont = body,
    color = ink,
  ) =>
    drawText(
      text,
      margin + (contentWidth - widthOf(text, size, font)) / 2,
      atY,
      size,
      font,
      color,
    );
  /** A hairline as a thin filled bar, so only the table's own dividers are stroked lines. */
  const rule = (
    x: number,
    atY: number,
    width: number,
    color = gold,
    thickness = 0.6,
  ) => page.drawRectangle({ x, y: atY, width, height: thickness, color });
  const vrule = (x: number, top: number, height: number, color = hairline) =>
    page.drawRectangle({
      x,
      y: top - height,
      width: 0.6,
      height,
      color,
    });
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
  const addPage = (continued = false) => {
    page = pdf.addPage([pageWidth, pageHeight]);
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
      color: paper,
    });
    // Header: logo, kicker with the customer, status. Thin gold rule beneath.
    const logoH = (153 * logo.height) / logo.width;
    page.drawRectangle({
      x: margin - 6,
      y: pageHeight - 94,
      width: 165,
      height: logoH + 12,
      color: ink,
    });
    page.drawImage(logoImage, {
      x: margin,
      y: pageHeight - 88,
      width: 153,
      height: logoH,
    });
    const middle = margin + 178,
      middleWidth = pageWidth - margin - middle;
    caps(
      "Custom pool design proposal",
      middle,
      pageHeight - 74,
      7,
      navy,
      "left",
      1.2,
    );
    // The status sits above, at the right, so the name has the whole width to the margin and
    // stays on one line: it is shrunk a little before it is ever wrapped.
    const preparedFont = display(pages.vision.preparedFor, serifItalic);
    let preparedSize = 13;
    while (
      preparedSize > 10.5 &&
      widthOf(pages.vision.preparedFor, preparedSize, preparedFont) >
        middleWidth
    )
      preparedSize -= 0.5;
    const prepared = wrap(
      pages.vision.preparedFor,
      preparedFont,
      preparedSize,
      middleWidth,
    );
    prepared.slice(0, 2).forEach((line, i) => {
      let text = line;
      if (i === 1 && prepared.length > 2) {
        while (
          text.length > 3 &&
          widthOf(`${text}...`, preparedSize, preparedFont) > middleWidth
        )
          text = text.slice(0, -1);
        text = `${text}...`;
      }
      drawText(
        text,
        middle,
        pageHeight - 89 - i * 11.5,
        preparedSize,
        preparedFont,
        mute,
      );
    });
    caps(
      status.line1,
      pageWidth - margin,
      pageHeight - 52,
      8,
      mute,
      "right",
      0.6,
    );
    caps(
      status.line2,
      pageWidth - margin,
      pageHeight - 64,
      8,
      mute,
      "right",
      0.6,
    );
    rule(margin, pageHeight - 108, contentWidth, gold, 0.7);
    y = pageHeight - 136;
    if (continued || currentPage > 0) {
      if (titles[currentPage].eyebrow)
        caps(titles[currentPage].eyebrow, margin, y, 7.3, goldDark);
      y -= 34;
      const size = continued ? 22 : 31,
        text = titles[currentPage].title + (continued ? " (continued)" : ""),
        font = display(text),
        lines = wrap(text, font, size, contentWidth);
      if (lines.length > 2 && continued) {
        lines.length = 2;
        let last = lines[1];
        while (
          last.length > 3 &&
          widthOf(`${last}...`, size, font) > contentWidth
        )
          last = last.slice(0, -1);
        lines[1] = `${last}...`;
      }
      for (const line of lines) {
        drawText(line, margin, y, size, font, navy);
        y -= size * 1.15;
      }
      rule(margin, y + 2, 54, gold, 0.8);
      y -= 20;
    }
  };
  const ensure = (height: number) => {
    if (y - height < floor) addPage(true);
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
  /** A small-caps label with a gold hairline running to the right margin. */
  const sectionHeading = (text: string) => {
    ensure(44);
    y -= 8;
    const label = text.toUpperCase(),
      used = caps(label, margin, y, 7.5, navy, "left", 1.2);
    rule(margin + used + 12, y + 2.6, contentWidth - used - 12, gold, 0.6);
    y -= 20;
  };
  /** Lines of a bulleted list at a given width, so columns can be measured before drawing. */
  const indent = 17,
    listLines = (items: string[], width: number, size: number) =>
      items.flatMap((item) =>
        wrap(item, body, size, width - indent).map((line, i) => ({
          line,
          bullet: i === 0,
          pending: item === PROPOSAL_TO_BE_CONFIRMED,
        })),
      );
  const icon = (title: string, x: number, top: number) => {
    const shape =
      title === "Not included"
        ? "M5 19L19 5"
        : title === "Included"
          ? "M7.5 12.5L10.5 15.5L16.5 8.5"
          : "M10.2 12A1.8 1.8 0 1 1 13.8 12A1.8 1.8 0 1 1 10.2 12Z";
    for (const d of ["M2 12A10 10 0 1 1 22 12A10 10 0 1 1 2 12Z", shape])
      page.drawSvgPath(d, {
        x,
        y: top,
        scale: 0.42,
        borderColor: gold,
        borderWidth: 1.3,
      });
  };

  // Page 1: the vision.
  const v = pages.vision;
  currentPage = 0;
  addPage();
  // A very long title is cut to three lines here; the full title stays in the HTML and the metadata.
  const titleFont = display(v.title),
    titleSize = 38,
    titleLines = wrap(v.title, titleFont, titleSize, contentWidth);
  if (titleLines.length > 3) {
    titleLines.length = 3;
    let last = titleLines[2];
    while (
      last.length > 3 &&
      widthOf(`${last}...`, titleSize, titleFont) > contentWidth
    )
      last = last.slice(0, -1);
    titleLines[2] = `${last}...`;
  }
  const cut = titleLines.length === 3 && titleLines[2].endsWith("...");
  titleLines.forEach((line, i) => {
    ensure(titleSize * 1.1);
    y -= titleSize * 1.05;
    const lastLine = i === titleLines.length - 1,
      match = /^(.*\s)(\S+)$/.exec(line);
    if (
      lastLine &&
      !cut &&
      match &&
      titleFont === serif &&
      covers(serifItalic, match[2])
    ) {
      const before = widthOf(match[1], titleSize, serif);
      drawText(match[1], margin, y, titleSize, serif, navy);
      drawText(match[2], margin + before, y, titleSize, serifItalic, goldDark);
    } else drawText(line, margin, y, titleSize, titleFont, navy);
  });
  y -= 20;
  caps(v.subtitle.toUpperCase(), margin, y, 7.6, navy, "left", 3);
  y -= 12;
  rule(margin, y, 56, gold, 1.6);
  y -= 22;
  for (const line of wrap(v.site, body, 9.5, contentWidth)) {
    ensure(14);
    drawText(line, margin, y, 9.5, body, mute);
    y -= 13;
  }
  y -= 4;
  const leadFont = display(v.vision, serifItalic),
    leadSize = 15,
    leadWidth = contentWidth - 50,
    leadLines = wrap(v.vision, leadFont, leadSize, leadWidth),
    designLines = v.design.flatMap((text) => wrap(text, body, 9, contentWidth)),
    captionLines = v.plan
      ? wrap(planCaveat(v.plan.geometry), body, 8.5, contentWidth)
      : [],
    captionHeight = v.plan
      ? (v.plan.preliminary ? 14 : 0) + captionLines.length * 11 + 10
      : 0,
    textHeight =
      30 +
      leadLines.length * 21 +
      10 +
      designLines.length * 13.5 +
      v.design.length * 3 +
      captionHeight;
  if (v.plan) {
    const scene = buildPoolScene(v.plan.geometry, {
        features: v.plan.features,
        palette,
      }),
      available = Math.max(150, y - floor - textHeight),
      k = Math.min(contentWidth / scene.width, available / scene.height),
      left = margin + (contentWidth - scene.width * k) / 2,
      top = y;
    drawPrims(scene.prims, left, top, k);
    for (const label of scene.labels) {
      const size = label.size * k,
        w = widthOf(label.text, size, heading);
      drawText(
        label.text,
        left + label.x * k - w / 2,
        top - label.y * k,
        size,
        heading,
        hexColor(label.fill),
      );
    }
    y = top - scene.height * k - 4;
    if (v.plan.preliminary) {
      caps(
        PROPOSAL_PRELIMINARY_PLAN_LABEL,
        pageWidth / 2,
        y,
        8.5,
        navy,
        "center",
        0.8,
        heading,
        false,
      );
      y -= 14;
    }
    for (const line of captionLines) {
      centred(line, y, 8.5, body, mute);
      y -= 11;
    }
    y -= 10;
  }
  // "Your vision": a small-caps label between gold rules, then the vision in centred italic serif.
  ensure(40);
  y -= 4;
  const visionLabel = "YOUR VISION",
    visionWidth = widthOf(visionLabel, 7.5, heading) + 1.4 * visionLabel.length;
  caps(visionLabel, pageWidth / 2, y, 7.5, navy, "center", 1.4);
  rule(
    margin,
    y + 2.6,
    pageWidth / 2 - visionWidth / 2 - 14 - margin,
    gold,
    0.6,
  );
  rule(
    pageWidth / 2 + visionWidth / 2 + 14,
    y + 2.6,
    pageWidth / 2 - visionWidth / 2 - 14 - margin,
    gold,
    0.6,
  );
  y -= 26;
  for (const line of leadLines) {
    ensure(22);
    drawText(
      line,
      margin + (contentWidth - widthOf(line, leadSize, leadFont)) / 2,
      y,
      leadSize,
      leadFont,
      navy,
    );
    y -= 21;
  }
  y -= 6;
  for (const text of v.design)
    for (const line of wrap(text, body, 9, contentWidth)) {
      ensure(14);
      centred(line, y, 9, body, mute);
      y -= 13.5;
    }

  // Page 2: the details.
  const d2 = pages.details;
  currentPage = 1;
  addPage();
  for (const text of d2.intro) paragraph(text, 10.5, body, 0, 6, mute);
  if (d2.entries.length) {
    sectionHeading("Your selections");
    const colWidth = contentWidth / 2,
      pad = 22,
      measure = (entry: (typeof d2.entries)[number], column: number) => {
        const width = colWidth - pad - 2,
          nameFont = display(entry.name),
          specFont = display(entry.spec, serifItalic);
        const nameLines = wrap(entry.name, nameFont, 17, width),
          specLines = wrap(entry.spec, specFont, 11.5, width);
        return {
          nameFont,
          specFont,
          nameLines,
          specLines,
          x: margin + column * colWidth + (column ? pad : 0),
          height:
            14 + 12 + nameLines.length * 19 + 4 + specLines.length * 14.5 + 12,
        };
      };
    for (let i = 0; i < d2.entries.length; i += 2) {
      const cells = d2.entries
        .slice(i, i + 2)
        .map((entry, column) => ({ entry, ...measure(entry, column) }));
      const height = Math.max(...cells.map((c) => c.height));
      ensure(height + 4);
      rule(margin, y, contentWidth, hairline, 0.6);
      if (cells.length > 1) vrule(margin + colWidth, y, height);
      for (const cell of cells) {
        let at = y - 14 - 7;
        caps(
          cell.entry.category.toUpperCase(),
          cell.x,
          at,
          6.6,
          goldDark,
          "left",
          1,
        );
        at -= 20;
        for (const line of cell.nameLines) {
          drawText(line, cell.x, at, 17, cell.nameFont, navy);
          at -= 19;
        }
        at -= 1;
        for (const line of cell.specLines) {
          drawText(line, cell.x, at, 11.5, cell.specFont, mute);
          at -= 14.5;
        }
      }
      y -= height;
    }
    rule(margin, y, contentWidth, hairline, 0.6);
    y -= 24;
  }
  const lists = d2.lists,
    gap = 26,
    colWidth = (contentWidth - gap * (lists.length - 1)) / lists.length,
    size = 9;
  if (lists.length) {
    const measured = lists.map((list) => listLines(list.items, colWidth, size)),
      height = 34 + Math.max(...measured.map((m) => m.length)) * size * 1.5;
    if (lists.length > 1 && y - height - 6 >= floor) {
      y -= 4;
      const top = y;
      lists.forEach((list, i) => {
        const x = margin + i * (colWidth + gap);
        if (i > 0) vrule(x - gap / 2, top + 4, height);
        const titleFont = display(list.title, serifItalic);
        drawText(list.title, x, top - 12, 18, titleFont, navy);
        let at = top - 36;
        for (const { line, bullet, pending } of measured[i]) {
          if (bullet && !pending) icon(list.title, x, at + 8);
          drawText(line, x + (pending ? 0 : indent), at, size);
          at -= size * 1.5;
        }
      });
      y = top - height;
    } else
      for (const list of lists) {
        sectionHeading(list.title);
        for (const item of list.items) paragraph(`• ${item}`, size, body, 8, 2);
      }
  }

  // Page 3: your investment.
  const p3 = pages.investment;
  currentPage = 2;
  addPage();
  for (const text of p3.paragraphs) paragraph(text, 10.5, body, 0, 6, mute);
  if (p3.investment) {
    const investment = p3.investment,
      rows = investmentTableRows(investment);
    y -= 6;
    caps("YOUR ESTIMATE", margin, y, 7, goldDark, "left", 1.2);
    y -= 8;
    rows.forEach((row, index) => {
      const amount = formatProposalMoney(row.amountMinor, investment.currency),
        amountSize = row.total ? 28 : 15,
        amountFont = display(amount),
        amountWidth = widthOf(amount, amountSize, amountFont),
        labelSize = row.total ? 15 : row.size,
        font = row.total ? display(row.label, serifItalic) : body,
        labelLines = wrap(
          row.label,
          font,
          labelSize,
          contentWidth - amountWidth - 24,
        ),
        glyph = Math.max(amountSize, labelSize) * 0.95,
        extra = (labelLines.length - 1) * labelSize * 1.5,
        height = glyph + 12 + extra + 16;
      ensure(height + 6);
      const baseline = y - glyph - 12;
      labelLines.forEach((line, i) =>
        drawText(
          line,
          margin,
          baseline - i * labelSize * 1.5,
          labelSize,
          font,
          row.total ? navy : ink,
        ),
      );
      drawText(
        amount,
        pageWidth - margin - amountWidth,
        baseline,
        amountSize,
        amountFont,
        navy,
      );
      y = baseline - extra - 16;
      // The row's closing divider; the last two (around the total) are gold.
      page.drawLine({
        start: { x: margin, y },
        end: { x: pageWidth - margin, y },
        color: index >= rows.length - 2 ? gold : hairline,
        thickness: index >= rows.length - 2 ? 0.7 : 0.5,
      });
    });
    y -= 12;
  }
  sectionHeading("Terms");
  for (const text of p3.terms) paragraph(text, 10, body, 0, 5, mute);
  sectionHeading("Next steps");
  for (const item of p3.nextSteps) paragraph(`• ${item}`, 10, body, 8, 3, mute);
  const fine = p3.disclosures.flatMap((text) => [
      ...wrap(text, body, 9, contentWidth),
      "",
    ]),
    fineHeight = fine.length * 12 + 10;
  ensure(fineHeight + 24);
  y -= 6;
  rule(margin, y, contentWidth, gold, 0.7);
  y -= 16;
  for (const line of fine) {
    if (line) drawText(line, margin, y, 9, body, mute);
    y -= 12;
  }

  // The dark navy band on every page: the brand, the status, the reference and the page.
  const allPages = pdf.getPages();
  allPages.forEach((footerPage, index) => {
    page = footerPage;
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageWidth,
      height: bandHeight,
      color: navy,
    });
    caps("APEX DESIGNER POOLS", margin, 48, 7.5, bandText, "left", 1.3);
    caps(v.status, pageWidth - margin, 48, 7.5, bandGold, "right", 1.1);
    drawText(proposalFooterLabel(document), margin, 30, 7.5, body, bandMuted);
    const label = `${index + 1} / ${allPages.length}`;
    drawText(
      label,
      pageWidth - margin - widthOf(label, 7.5, body),
      30,
      7.5,
      body,
      bandMuted,
    );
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
