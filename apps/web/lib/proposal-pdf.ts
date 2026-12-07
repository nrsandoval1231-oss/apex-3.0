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
  planImage,
  PROPOSAL_ASSET_MANIFEST,
  PROPOSAL_RENDERER_VERSION,
  serifFont,
  serifItalicFont,
} from "./proposal-assets";
import {
  buildPoolScene,
  DEFAULT_PROPOSAL_PALETTE,
  planCaption,
  type Prim,
  type ProposalPalette,
} from "./proposal-art";
import {
  formatProposalMoney,
  proposalFooterLabel,
  proposalPages,
  PROPOSAL_HEADLINE,
  PROPOSAL_TOTAL_LABEL,
  PROPOSAL_PRELIMINARY_PLAN_LABEL,
  PROPOSAL_TO_BE_CONFIRMED,
  proposalStatusLabel,
  validateProposalDocument,
  type ProposalDocument,
} from "./proposal-document";
import {
  detailsAsColumns,
  PLAN_GROW,
  planGrows,
  proposalLayout,
  type ProposalBlock,
} from "./proposal-layout";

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
  paper = hexColor("#ffffff"),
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
  const planPicture = pages.vision.plan?.raster
    ? await pdf.embedJpg(bytes(planImage.base64))
    : undefined;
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
  let continuedTitle = pages.vision.title;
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
    // Header: the charcoal lockup straight on the paper, a hairline, then the proposal block.
    const logoW = 138,
      logoH = (logoW * logo.height) / logo.width;
    page.drawImage(logoImage, {
      x: margin,
      y: pageHeight - 46 - logoH,
      width: logoW,
      height: logoH,
    });
    const middle = margin + logoW + 26,
      middleWidth = pageWidth - margin - middle - 55;
    vrule(margin + logoW + 13, pageHeight - 44, logoH + 4, goldDark);
    caps(
      "Custom pool design proposal",
      middle,
      pageHeight - 62,
      7,
      navy,
      "left",
      1.2,
    );
    // The name stays on one line: it is shrunk a little before it is ever wrapped.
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
        pageHeight - 77 - i * 11.5,
        preparedSize,
        preparedFont,
        mute,
      );
    });
    caps(
      status.line1,
      pageWidth - margin,
      pageHeight - 50,
      7.5,
      mute,
      "right",
      0.6,
    );
    caps(
      status.line2,
      pageWidth - margin,
      pageHeight - 62,
      7.5,
      mute,
      "right",
      0.6,
    );
    rule(margin, pageHeight - 94, contentWidth, gold, 0.7);
    y = pageHeight - (currentPage === 0 && !continued ? 112 : 118);
    if (continued) {
      y -= 34;
      const size = 22,
        text = `${continuedTitle} (continued)`,
        font = display(text),
        lines = wrap(text, font, size, contentWidth);
      if (lines.length > 2) {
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

  const v = pages.vision,
    d2 = pages.details,
    p3 = pages.investment,
    layout = proposalLayout(pages);
  const pageOneFloor = floor;
  /** Everything The Details needs, measured once so it can be placed on the cover or a later page. */
  const measureDetails = () => {
    const cols = Math.max(1, Math.min(d2.entries.length, 5)),
      entryWidth = contentWidth / cols,
      entryPad = 12,
      cells = d2.entries.map((entry, i) => {
        const column = i % cols,
          width =
            entryWidth -
            (column ? entryPad : 0) -
            (column < cols - 1 ? entryPad : 0),
          nameFont = display(entry.name),
          specFont = display(entry.spec, serifItalic),
          nameLines = wrap(entry.name, nameFont, 13.5, width),
          specLines = wrap(entry.spec, specFont, 9.5, width);
        return {
          entry,
          column,
          nameFont,
          specFont,
          nameLines,
          specLines,
          x: margin + column * entryWidth + (column ? entryPad : 0),
          height: 24 + nameLines.length * 15 + specLines.length * 11.5 + 8,
        };
      });
    const rows: (typeof cells)[] = [];
    for (let i = 0; i < cells.length; i += cols)
      rows.push(cells.slice(i, i + cols));
    const entriesHeight = rows.reduce(
      (sum, row) => sum + Math.max(...row.map((c) => c.height)),
      0,
    );
    const lists = d2.lists,
      listGap = 22,
      listWidth = (contentWidth - listGap * (lists.length - 1)) / lists.length,
      listSize = 8.6,
      measuredLists = lists.map((list) =>
        listLines(list.items, listWidth, listSize),
      ),
      asColumns = detailsAsColumns(d2),
      stacked = lists.map((list) =>
        list.items.map((item) =>
          wrap(`• ${item}`, body, listSize, contentWidth - 8),
        ),
      ),
      listsHeight = !lists.length
        ? 0
        : asColumns
          ? 42 +
            Math.max(...measuredLists.map((m) => m.length)) * listSize * 1.45
          : stacked.reduce(
              (sum, items) =>
                sum +
                28 +
                items.reduce((s, l) => s + l.length * listSize * 1.55 + 2, 0),
              0,
            ),
      introLines = d2.intro.flatMap((text) =>
        wrap(text, body, 9, contentWidth),
      );
    return {
      rows,
      entryPad,
      lists,
      listGap,
      listWidth,
      listSize,
      measuredLists,
      listsHeight,
      asColumns,
      introLines,
      height:
        50 +
        introLines.length * 12 +
        (entriesHeight ? entriesHeight + 10 : 0) +
        listsHeight +
        6,
    };
  };
  const drawSelections = (m: ReturnType<typeof measureDetails>) => {
    // The Details: serif title with the small-caps kicker beside it and a short gold rule.
    ensure(60);
    y -= 8;
    const size = 25,
      font = display(d2.title);
    drawText(d2.title, margin, y - 12, size, font, navy);
    caps(
      d2.eyebrow,
      margin + widthOf(d2.title, size, font) + 18,
      y - 12,
      6.6,
      goldDark,
      "left",
      1.8,
    );
    y -= 20;
    rule(margin, y - 6, 34, gold, 1.5);
    y -= 22;
    for (const line of m.introLines) {
      ensure(14);
      drawText(line, margin, y, 9, body, mute);
      y -= 12;
    }
    // Selections in one row (up to five across): small caps, serif name, italic spec.
    for (const row of m.rows) {
      const height = Math.max(...row.map((c) => c.height));
      ensure(height + 4);
      for (const cell of row) {
        if (cell.column) vrule(cell.x - m.entryPad, y, height - 6);
        let at = y - 8;
        caps(
          cell.entry.category.toUpperCase(),
          cell.x,
          at,
          6.2,
          ink,
          "left",
          1,
        );
        at -= 16;
        for (const line of cell.nameLines) {
          drawText(line, cell.x, at, 13.5, cell.nameFont, navy);
          at -= 15;
        }
        for (const line of cell.specLines) {
          drawText(line, cell.x, at - 1, 9.5, cell.specFont, mute);
          at -= 11.5;
        }
      }
      y -= height;
    }
    if (m.rows.length) y -= 10;
  };
  const drawLists = (m: ReturnType<typeof measureDetails>) => {
    if (!m.lists.length) return;
    if (m.asColumns) {
      ensure(m.listsHeight + 6);
      rule(margin, y, contentWidth, hairline, 0.6);
      y -= 6;
      const top = y;
      m.lists.forEach((list, i) => {
        const x = margin + i * (m.listWidth + m.listGap);
        if (i > 0) vrule(x - m.listGap / 2, top, m.listsHeight - 18);
        const titleFont = display(list.title, serifItalic);
        drawText(list.title, x, top - 16, 17, titleFont, navy);
        let at = top - 34;
        for (const { line, bullet, pending } of m.measuredLists[i]) {
          if (bullet && !pending) icon(list.title, x, at + 8);
          drawText(line, x + (pending ? 0 : indent), at, m.listSize);
          at -= m.listSize * 1.45;
        }
      });
      y = top - m.listsHeight;
    } else
      for (const list of m.lists) {
        sectionHeading(list.title);
        for (const item of list.items)
          paragraph(`• ${item}`, m.listSize, body, 8, 2);
      }
  };

  // Page 1: the concept.
  currentPage = 0;
  continuedTitle = "Your Private Retreat";
  addPage();
  // The headline block is measured first (the painted plan's faded top sits under it) and drawn
  // after the picture, so the text is always on top.
  const headlineSize = 42,
    projectFont = display(v.title),
    projectLines = wrap(v.title, projectFont, 15, contentWidth);
  if (projectLines.length > 2) {
    projectLines.length = 2;
    let last = projectLines[1];
    while (
      last.length > 3 &&
      widthOf(`${last}...`, 15, projectFont) > contentWidth
    )
      last = last.slice(0, -1);
    projectLines[1] = `${last}...`;
  }
  const siteLines = wrap(v.site, body, 9, contentWidth),
    coverTop = y,
    coverBottom =
      coverTop -
      (headlineSize * 0.62 +
        22 +
        11 +
        22 +
        projectLines.length * 17 +
        siteLines.length * 12 +
        2);
  const drawCover = () => {
    let at = coverTop - headlineSize * 0.62;
    drawText(PROPOSAL_HEADLINE.lead, margin, at, headlineSize, serif, navy);
    drawText(
      PROPOSAL_HEADLINE.accent,
      margin + widthOf(PROPOSAL_HEADLINE.lead, headlineSize, serif),
      at,
      headlineSize,
      serifItalic,
      navy,
    );
    at -= 22;
    caps(v.subtitle.toUpperCase(), margin, at, 7.6, navy, "left", 3);
    at -= 11;
    rule(margin, at, 56, gold, 1.6);
    at -= 22;
    for (const line of projectLines) {
      drawText(line, margin, at, 15, projectFont, mute);
      at -= 17;
    }
    for (const line of siteLines) {
      drawText(line, margin, at, 9, body, mute);
      at -= 12;
    }
  };
  y = coverBottom;
  // Everything below the plan is measured first so the plan takes the space that is left.
  const captionLines = v.plan
      ? wrap(planCaption(v.plan), body, 8.5, contentWidth)
      : [],
    captionHeight = v.plan
      ? (v.plan.preliminary ? 12 : 0) + captionLines.length * 10.5 + 6
      : 0,
    pillHeight = v.plan?.raster ? 38 : 0,
    leadFont = display(v.vision, serifItalic),
    leadSize = 14.5,
    leadLines = wrap(v.vision, leadFont, leadSize, contentWidth - 60),
    visionHeight = leadLines.length * 19.5 + 14;
  // The layout decides what sits on the cover; the plan takes the space that is left. When The
  // Details have left the cover the painted plan is drawn wider than the page body.
  const detailsOnCover = layout[0].includes("details"),
    details = measureDetails(),
    grow = planGrows(pages, layout) ? PLAN_GROW : 1,
    planFull = v.plan?.raster
      ? (pageWidth * grow * planImage.height) / planImage.width
      : 0;
  const base = captionHeight + pillHeight + visionHeight + 6;
  const below = base + (detailsOnCover ? details.height : 0);
  // With The Details on the cover the plan's faded foot sits under the caption; without it
  // there is room to keep the caption clear of the picture.
  const fall = detailsOnCover ? 0.78 : 0.94;
  const planTop = y;
  let belowTop = y;
  let coverDrawn = false;
  if (v.plan?.raster) {
    // The painted plan has soft edges and starts below the headline block; its bottom fade sits
    // under the caption, so it consumes less than its full height.
    const imageTop = planTop - 6,
      imageHeight = Math.max(
        200,
        Math.min(planFull, (imageTop - pageOneFloor - below) / fall),
      ),
      imageWidth = (imageHeight * planImage.width) / planImage.height;
    page.drawImage(planPicture!, {
      x: (pageWidth - imageWidth) / 2,
      y: imageTop - imageHeight,
      width: imageWidth,
      height: imageHeight,
    });
    drawCover();
    coverDrawn = true;
    belowTop = imageTop - imageHeight * fall;
  } else if (v.plan) {
    const scene = buildPoolScene(v.plan.geometry, {
        features: v.plan.features,
        palette,
      }),
      available = Math.max(150, planTop - pageOneFloor - below),
      k = Math.min(contentWidth / scene.width, available / scene.height),
      left = margin + (contentWidth - scene.width * k) / 2;
    drawPrims(scene.prims, left, planTop, k);
    for (const label of scene.labels) {
      const size = label.size * k,
        w = widthOf(label.text, size, heading);
      drawText(
        label.text,
        left + label.x * k - w / 2,
        planTop - label.y * k,
        size,
        heading,
        hexColor(label.fill),
      );
    }
    belowTop = planTop - scene.height * k - 4;
  }
  if (!coverDrawn) drawCover();
  y = belowTop;
  if (v.plan) {
    if (v.plan.raster && detailsOnCover) {
      // Here the caption sits over the plan's faded foot; a soft paper backing keeps it legible.
      const bottom =
        y -
        (v.plan.preliminary ? 12 : 0) -
        (captionLines.length - 1) * 10.5 -
        5;
      page.drawRectangle({
        x: margin - 8,
        y: bottom,
        width: contentWidth + 16,
        height: y + 11 - bottom,
        color: paper,
        opacity: 0.86,
      });
    }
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
      y -= 12;
    }
    for (const line of captionLines) {
      centred(line, y, 8.5, body, mute);
      y -= 10.5;
    }
    y -= 6;
  }
  if (v.plan?.raster) {
    // The dimension pill between two gold rules.
    const label = v.plan.dimensions.toUpperCase(),
      pillFont = display(label, heading),
      labelWidth = widthOf(label, 8.5, pillFont) + 2 * [...label].length,
      boxWidth = labelWidth + 40,
      boxLeft = pageWidth / 2 - boxWidth / 2,
      boxTop = y - 4;
    page.drawSvgPath(
      `M5 0H${boxWidth - 5}A5 5 0 0 1 ${boxWidth} 5V19A5 5 0 0 1 ${boxWidth - 5} 24H5A5 5 0 0 1 0 19V5A5 5 0 0 1 5 0Z`,
      { x: boxLeft, y: boxTop, color: hexColor("#f1ede6") },
    );
    page.pushOperators(setCharacterSpacing(2));
    drawText(label, boxLeft + 20, boxTop - 16, 8.5, pillFont, ink);
    page.pushOperators(setCharacterSpacing(0));
    rule(margin, boxTop - 12, boxLeft - 14 - margin, gold, 0.6);
    rule(
      boxLeft + boxWidth + 14,
      boxTop - 12,
      pageWidth - margin - (boxLeft + boxWidth + 14),
      gold,
      0.6,
    );
    y = boxTop - 24 - 10;
  }
  // The vision, centred in italic serif; it flows onto a continued page if it is very long.
  y -= 6;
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
    y -= 19.5;
  }
  y -= 8;
  if (detailsOnCover) {
    drawSelections(details);
    drawLists(details);
  }

  const drawInvestment = () => {
    ensure(140);
    if (p3.eyebrow) caps(p3.eyebrow, margin, y, 7.3, goldDark);
    y -= 34;
    const size = 31,
      font = display(p3.title);
    drawText(p3.title, margin, y, size, font, navy);
    y -= size * 1.15;
    rule(margin, y + 2, 54, gold, 0.8);
    y -= 20;
    for (const text of p3.paragraphs) paragraph(text, 10.5, body, 0, 6, mute);
    if (!p3.investment) return;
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
  };
  const drawFine = () => {
    const fine = p3.disclosures.flatMap((text) => [
      ...wrap(text, body, 9, contentWidth),
      "",
    ]);
    ensure(40);
    y -= 6;
    rule(margin, y, contentWidth, gold, 0.7);
    y -= 16;
    for (const line of fine) {
      ensure(14);
      if (line) drawText(line, margin, y, 9, body, mute);
      y -= 12;
    }
  };
  const drawBlock = (block: ProposalBlock, first: boolean) => {
    if (block === "details") drawSelections(measureDetails());
    else if (block === "scope") drawLists(measureDetails());
    else if (block === "investment") drawInvestment();
    else if (block === "design") {
      sectionHeading("The design");
      for (const text of v.design) paragraph(text, 9.5, body, 0, 3, mute);
    } else if (block === "terms") {
      sectionHeading("Terms");
      for (const text of p3.terms) paragraph(text, 10, body, 0, 5, mute);
    } else if (block === "nextSteps") {
      if (first) {
        ensure(120);
        caps("Before you decide", margin, y, 7.3, goldDark);
        y -= 34;
        drawText("Next steps", margin, y, 31, display("Next steps"), navy);
        y -= 31 * 1.15;
        rule(margin, y + 2, 54, gold, 0.8);
        y -= 20;
      } else sectionHeading("Next steps");
      for (const item of p3.nextSteps)
        paragraph(`• ${item}`, 10, body, 8, 3, mute);
    } else drawFine();
  };
  const later = layout.slice(1);
  const pageTitles: Record<ProposalBlock, string> = {
    details: d2.title,
    scope: d2.title,
    investment: p3.title,
    nextSteps: "Next steps",
    design: "Your proposal",
    terms: "Your proposal",
    fine: "Your proposal",
  };
  later.forEach((blocks) => {
    currentPage += 1;
    continuedTitle = pageTitles[blocks[0]];
    addPage();
    blocks.forEach((block, at) => drawBlock(block, at === 0));
  });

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
    const statusWidth = caps(
      v.status,
      pageWidth - margin,
      48,
      7.5,
      bandGold,
      "right",
      1.6,
    );
    rule(pageWidth - margin - statusWidth, 43, statusWidth, bandGold, 0.6);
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
