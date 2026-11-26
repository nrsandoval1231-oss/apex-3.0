/**
 * The engine draws plan and section views as SVG strings. The editor injects
 * them into the page, so before it does it checks that the string is nothing but
 * well-formed SVG: allow-listed elements, quoted attributes, no event handlers,
 * no script, no external references, and no stray angle bracket in text. Anything
 * else (for example a job name that escaped its attribute) is refused and the
 * drawing is not rendered.
 */

const ALLOWED_ELEMENTS = new Set([
  "svg",
  "g",
  "defs",
  "marker",
  "pattern",
  "clipPath",
  "linearGradient",
  "radialGradient",
  "stop",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "path",
  "text",
  "tspan",
  "title",
  "desc",
  "style",
  "use",
]);

const TAG =
  /<(\/?)([A-Za-z][A-Za-z0-9:-]*)((?:\s+[A-Za-z_:][\w:.-]*(?:="[^"<]*")?)*)\s*(\/?)>/y;
const ATTRIBUTE = /([A-Za-z_:][\w:.-]*)(?:="([^"<]*)")?/g;

export interface SvgSafety {
  readonly safe: boolean;
  readonly reason?: string;
}

export function checkEngineSvg(svg: string): SvgSafety {
  if (!svg.startsWith("<svg ") || !svg.endsWith("</svg>"))
    return { safe: false, reason: "Not an SVG document." };
  let position = 0;
  const stack: string[] = [];
  while (position < svg.length) {
    if (svg[position] !== "<") {
      const next = svg.indexOf("<", position);
      const text = svg.slice(position, next === -1 ? svg.length : next);
      // Text content: an ampersand must start an entity, and ">" never stands alone.
      if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(text))
        return { safe: false, reason: "Unescaped ampersand in text." };
      if (text.includes(">"))
        return { safe: false, reason: "Unescaped angle bracket in text." };
      position = next === -1 ? svg.length : next;
      continue;
    }
    TAG.lastIndex = position;
    const match = TAG.exec(svg);
    if (!match) return { safe: false, reason: "Malformed markup." };
    const [whole, closing, name, attributes, selfClosing] = match;
    if (!ALLOWED_ELEMENTS.has(name!))
      return { safe: false, reason: `Element <${name}> is not allowed.` };
    if (closing) {
      if (stack.pop() !== name)
        return { safe: false, reason: "Mismatched closing tag." };
    } else {
      ATTRIBUTE.lastIndex = 0;
      for (const attribute of (attributes ?? "").matchAll(ATTRIBUTE)) {
        const attributeName = attribute[1]!;
        const value = attribute[2] ?? "";
        if (/^on/i.test(attributeName))
          return {
            safe: false,
            reason: `Event handler ${attributeName} is not allowed.`,
          };
        if (/^(?:xlink:)?href$/i.test(attributeName) && !value.startsWith("#"))
          return {
            safe: false,
            reason: "External references are not allowed.",
          };
        if (/javascript:|data:text\/html/i.test(value))
          return { safe: false, reason: "Script URLs are not allowed." };
      }
      if (!selfClosing) stack.push(name!);
    }
    position += whole.length;
  }
  if (stack.length > 0) return { safe: false, reason: "Unclosed element." };
  return { safe: true };
}
