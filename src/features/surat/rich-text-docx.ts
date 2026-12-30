import "server-only";
import {
  AlignmentType,
  BorderStyle,
  HeadingLevel,
  PageBreak,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
  type ITableCellBorders,
} from "docx";
import type { PageConfig } from "@/lib/documents/types";

export type DocxBlock = Paragraph | Table;

interface HtmlNode {
  tag: string | null;
  attrs: Record<string, string>;
  children: HtmlNode[];
  text?: string;
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const INLINE_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "i",
  "ins",
  "kbd",
  "mark",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
]);

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

const HEADING_LEVELS: Record<string, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  h1: HeadingLevel.HEADING_1,
  h2: HeadingLevel.HEADING_2,
  h3: HeadingLevel.HEADING_3,
  h4: HeadingLevel.HEADING_3,
  h5: HeadingLevel.HEADING_3,
  h6: HeadingLevel.HEADING_3,
};

const ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, code: string) => {
    if (code.startsWith("#")) {
      const numeric =
        code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (Number.isFinite(numeric) && numeric > 0) return String.fromCodePoint(numeric);
      return match;
    }
    return ENTITY_MAP[code.toLowerCase()] ?? match;
  });
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(source))) {
    const name = match[1]?.toLowerCase();
    if (!name) continue;
    const raw = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[name] = decodeEntities(raw);
  }
  return attrs;
}

/** Lightweight tolerant HTML parser (no DOM dependency, safe for server). */
function parseHtml(html: string): HtmlNode {
  const root: HtmlNode = { tag: null, attrs: {}, children: [] };
  const stack: HtmlNode[] = [root];
  const tokenRegex = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*>|[^<]+|</g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(html))) {
    const token = match[0];
    if (!token) continue;
    if (token.startsWith("<!--") || token.startsWith("<!")) continue;
    if (token.startsWith("</")) {
      const name = token.slice(2, -1).trim().toLowerCase();
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index].tag === name) {
          stack.length = index;
          break;
        }
      }
      continue;
    }
    if (token.startsWith("<") && token.length > 1 && /[a-zA-Z]/.test(token[1])) {
      const selfClosing = token.endsWith("/>");
      const inner = token.slice(1, selfClosing ? -2 : -1).trim();
      const nameMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)/.exec(inner);
      if (!nameMatch) continue;
      const name = nameMatch[1].toLowerCase();
      const attrs = parseAttrs(inner.slice(nameMatch[0].length));
      const node: HtmlNode = { tag: name, attrs, children: [] };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing && !VOID_TAGS.has(name)) stack.push(node);
      continue;
    }
    const text = decodeEntities(token).replace(/\s+/g, " ");
    if (text) stack[stack.length - 1].children.push({ tag: null, attrs: {}, children: [], text });
  }
  return root;
}

function parseStyle(style: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!style) return result;
  for (const part of style.split(";")) {
    const index = part.indexOf(":");
    if (index < 0) continue;
    const key = part.slice(0, index).trim().toLowerCase();
    const value = part.slice(index + 1).trim();
    if (key && value) result[key] = value;
  }
  return result;
}

function normalizeColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(trimmed);
  if (hex) {
    return hex[1].length === 3
      ? hex[1]
          .split("")
          .map((char) => `${char}${char}`)
          .join("")
      : hex[1];
  }
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(trimmed);
  if (rgb) {
    return [rgb[1], rgb[2], rgb[3]]
      .map((part) => Math.max(0, Math.min(255, Number(part))).toString(16).padStart(2, "0"))
      .join("");
  }
  const named: Record<string, string> = {
    black: "000000",
    white: "ffffff",
    red: "ff0000",
    blue: "0000ff",
    green: "008000",
    gray: "808080",
    grey: "808080",
  };
  return named[trimmed];
}

const BORDER_SIDE_KEYS = ["top", "right", "bottom", "left"] as const;
type BorderSideKey = (typeof BORDER_SIDE_KEYS)[number];

function splitCssBoxValues(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of value.trim()) {
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    if (/\s/.test(char) && depth === 0) {
      if (current) {
        parts.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (current) parts.push(current);
  return parts;
}

function expandBoxSides(value: string | undefined): Partial<Record<BorderSideKey, string>> {
  if (!value) return {};
  const parts = splitCssBoxValues(value);
  if (parts.length === 0) return {};
  const top = parts[0];
  const right = parts[1] ?? top;
  const bottom = parts[2] ?? top;
  const left = parts[3] ?? right;
  return { top, right, bottom, left };
}

function borderShorthandState(value: string | undefined): boolean | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase();
  if (!lower) return undefined;
  if (lower === "none" || lower === "hidden" || /^0(?:px)?/.test(lower)) return false;
  if (/(?:none|hidden)/.test(lower)) return false;
  if (/(?:solid|dashed|dotted|double|groove|ridge|inset|outset)/.test(lower)) return true;
  return undefined;
}

function cellBordersFromStyle(style: Record<string, string>): ITableCellBorders | undefined {
  if (Object.keys(style).length === 0) return undefined;
  const styles = expandBoxSides(style["border-style"]);
  const widths = expandBoxSides(style["border-width"]);
  const colors = expandBoxSides(style["border-color"]);
  const shorthand = borderShorthandState(style.border);
  const result: Partial<
    Record<BorderSideKey, { style: (typeof BorderStyle)[keyof typeof BorderStyle]; size: number; color: string }>
  > = {};

  for (const side of BORDER_SIDE_KEYS) {
    const sideShorthand =
      style[`border-${side}`] !== undefined
        ? borderShorthandState(style[`border-${side}`])
        : undefined;
    const sideStyle = (style[`border-${side}-style`] ?? styles[side])?.toLowerCase();
    const sideWidth = style[`border-${side}-width`] ?? widths[side];
    let on: boolean | undefined = sideShorthand ?? shorthand;
    if (on === undefined && sideStyle) {
      on = sideStyle !== "none" && sideStyle !== "hidden";
      if (on && sideWidth && /^0(?:px)?$/.test(sideWidth.trim().toLowerCase())) on = false;
    }
    if (on === undefined) continue;
    if (on) {
      const colorValue = style[`border-${side}-color`] ?? colors[side];
      const color = colorValue ? normalizeColor(colorValue) : undefined;
      result[side] = {
        style: BorderStyle.SINGLE,
        size: 4,
        color: color ?? "3F3F3F",
      };
    } else {
      result[side] = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function cellBordersFor(node: HtmlNode): ITableCellBorders | undefined {
  return cellBordersFromStyle(parseStyle(node.attrs.style));
}

function lengthToTwips(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^(-?[\d.]+)\s*(pt|px|mm|cm|in)?$/i.exec(value.trim());
  if (!match) return undefined;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return undefined;
  const unit = match[2]?.toLowerCase();
  const pt =
    unit === "px"
      ? numeric * 0.75
      : unit === "mm"
        ? (numeric * 72) / 25.4
        : unit === "cm"
          ? (numeric * 72) / 2.54
          : unit === "in"
            ? numeric * 72
            : numeric;
  return Math.round(pt * 20);
}

function marginSideFromStyle(
  style: Record<string, string>,
  side: "top" | "bottom",
): string | undefined {
  const direct = style[`margin-${side}`];
  if (direct) return direct;
  const shorthand = style.margin;
  if (!shorthand) return undefined;
  const parts = shorthand.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return undefined;
  if (side === "top") return parts[0];
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0];
  if (parts.length === 3) return parts[2];
  return parts[2];
}

function lineHeightToTwips(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const raw = value.trim().toLowerCase();
  if (raw.endsWith("%")) {
    const numeric = Number.parseFloat(raw);
    return Number.isFinite(numeric) && numeric > 0 ? Math.round((numeric / 100) * 240) : undefined;
  }
  if (/^\d*\.?\d+$/.test(raw)) {
    const numeric = Number(raw);
    return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric * 240) : undefined;
  }
  return undefined;
}

function paragraphTypography(node: HtmlNode): {
  line?: number;
  spacingBefore?: number;
  spacingAfter?: number;
} {
  const style = parseStyle(node.attrs.style);
  const result: { line?: number; spacingBefore?: number; spacingAfter?: number } = {};
  const line = lineHeightToTwips(style["line-height"]);
  if (line !== undefined) result.line = line;
  const before = lengthToTwips(marginSideFromStyle(style, "top"));
  if (before !== undefined) result.spacingBefore = before;
  const after = lengthToTwips(marginSideFromStyle(style, "bottom"));
  if (after !== undefined) result.spacingAfter = after;
  return result;
}

function fontSizePt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^([\d.]+)\s*(pt|px|mm|cm)?$/i.exec(value.trim());
  if (!match) return undefined;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  const unit = match[2]?.toLowerCase();
  if (unit === "px") return Math.max(6, numeric * 0.75);
  if (unit === "mm") return Math.max(6, (numeric * 96) / 25.4 * 0.75);
  if (unit === "cm") return Math.max(6, ((numeric * 96) / 2.54) * 0.75);
  return numeric;
}

function normalizeFont(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/["']/g, "").split(",")[0]?.trim();
  return cleaned || undefined;
}

function alignmentOf(node: HtmlNode): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const style = parseStyle(node.attrs.style);
  const raw = (style["text-align"] ?? node.attrs.align ?? "").toLowerCase();
  if (raw === "center") return AlignmentType.CENTER;
  if (raw === "right" || raw === "end") return AlignmentType.RIGHT;
  if (raw === "justify") return AlignmentType.JUSTIFIED;
  if (raw === "left" || raw === "start") return AlignmentType.LEFT;
  return undefined;
}

function isPageBreak(node: HtmlNode): boolean {
  if (!node.tag) return false;
  if (node.attrs["data-rte-page-break"] !== undefined) return true;
  if (node.attrs["data-page-break"] !== undefined) return true;
  return (node.attrs.class ?? "").split(/\s+/).includes("rte-page-break");
}

function isBlockTag(tag: string | null): boolean {
  return Boolean(tag && BLOCK_TAGS.has(tag));
}

interface InlineState {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  size?: number;
  font?: string;
}

export interface RichTextDocxOptions {
  fields?: Record<string, "page" | "totalPages" | "sectionPages">;
}

function pushTextRuns(
  text: string,
  state: InlineState,
  page: PageConfig,
  output: TextRun[],
  options?: RichTextDocxOptions,
): void {
  const runStyle = {
    bold: state.bold,
    italics: state.italics,
    underline: state.underline ? { type: UnderlineType.SINGLE } : undefined,
    strike: state.strike,
    color: state.color,
    font: state.font ?? page.fontFamily,
    size: Math.round((state.size ?? page.fontSize) * 2),
  };
  const fields = options?.fields;
  if (!fields) {
    output.push(new TextRun({ ...runStyle, text }));
    return;
  }
  const pattern = new RegExp(`\\{(${Object.keys(fields).join("|")})\\}`, "g");
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor) {
      output.push(new TextRun({ ...runStyle, text: text.slice(cursor, match.index) }));
    }
    const kind = fields[match[1] ?? ""];
    if (kind) {
      const child =
        kind === "page"
          ? PageNumber.CURRENT
          : kind === "sectionPages"
            ? PageNumber.TOTAL_PAGES_IN_SECTION
            : PageNumber.TOTAL_PAGES;
      output.push(new TextRun({ ...runStyle, children: [child] }));
    } else {
      output.push(new TextRun({ ...runStyle, text: match[0] }));
    }
    cursor = pattern.lastIndex;
  }
  if (cursor < text.length) {
    output.push(new TextRun({ ...runStyle, text: text.slice(cursor) }));
  }
}

function collectInline(
  node: HtmlNode,
  page: PageConfig,
  state: InlineState,
  output: TextRun[],
  options?: RichTextDocxOptions,
): void {
  if (node.tag === null) {
    const text = node.text ?? "";
    if (!text) return;
    pushTextRuns(text, state, page, output, options);
    return;
  }
  if (node.tag === "br") {
    output.push(new TextRun({ text: "", break: 1 }));
    return;
  }
  if (node.tag === "img") {
    const alt = node.attrs.alt?.trim();
    if (alt) collectInline({ tag: null, attrs: {}, children: [], text: alt }, page, state, output, options);
    return;
  }
  if (VOID_TAGS.has(node.tag)) return;
  if (node.tag === "script" || node.tag === "style") return;

  let next: InlineState = state;
  const styles = parseStyle(node.attrs.style);
  const patch: InlineState = {};
  if (node.tag === "strong" || node.tag === "b") patch.bold = true;
  if (node.tag === "em" || node.tag === "i") patch.italics = true;
  if (node.tag === "u") patch.underline = true;
  if (node.tag === "s" || node.tag === "strike" || node.tag === "del") patch.strike = true;
  if (node.tag === "code" || node.tag === "kbd" || node.tag === "samp") {
    patch.font = "Consolas";
    patch.size = (state.size ?? page.fontSize) - 0.5;
  }
  if (node.tag === "mark") {
    patch.bold = state.bold;
  }
  if (node.tag === "a") {
    patch.underline = true;
    patch.color = patch.color ?? "0563C1";
  }
  const styleColor = normalizeColor(styles.color);
  if (styleColor) patch.color = styleColor;
  const styleSize = fontSizePt(styles["font-size"]);
  if (styleSize) patch.size = styleSize;
  const styleFont = normalizeFont(styles["font-family"]);
  if (styleFont) patch.font = styleFont;
  if (styles["font-weight"]) {
    const weight = styles["font-weight"].toLowerCase();
    patch.bold = weight === "bold" || Number(weight) >= 600;
  }
  if (styles["font-style"]?.toLowerCase() === "italic") patch.italics = true;
  const decoration = styles["text-decoration"]?.toLowerCase() ?? "";
  if (decoration.includes("underline")) patch.underline = true;
  if (decoration.includes("line-through")) patch.strike = true;
  if (Object.keys(patch).length > 0) next = { ...state, ...patch };
  for (const child of node.children) collectInline(child, page, next, output, options);
}

function inlineRuns(
  nodes: HtmlNode[],
  page: PageConfig,
  options?: RichTextDocxOptions,
): TextRun[] {
  const runs: TextRun[] = [];
  for (const node of nodes) collectInline(node, page, {}, runs, options);
  return runs;
}

function hasInlineContent(nodes: HtmlNode[]): boolean {
  return nodes.some((node) => {
    if (node.tag === null) return Boolean(node.text?.trim());
    if (node.tag === "br" || node.tag === "img") return true;
    if (INLINE_TAGS.has(node.tag)) return hasInlineContent(node.children);
    return false;
  });
}

function baseParagraph(
  page: PageConfig,
  options: {
    children?: TextRun[];
    alignment?: (typeof AlignmentType)[keyof typeof AlignmentType];
    heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel];
    indentLeft?: number;
    hanging?: number;
    spacingBefore?: number;
    spacingAfter?: number;
    line?: number;
  } = {},
): Paragraph {
  return new Paragraph({
    children: options.children ?? [],
    heading: options.heading,
    alignment: options.alignment,
    indent: options.indentLeft
      ? { left: options.indentLeft, hanging: options.hanging }
      : options.hanging
        ? { hanging: options.hanging }
        : undefined,
    spacing: {
      before: options.spacingBefore,
      after: options.spacingAfter ?? 80,
      line: options.line ?? Math.round(page.lineHeight * 240),
      lineRule: "auto",
    },
  });
}

function pageBreakParagraph(): Paragraph {
  return new Paragraph({ children: [new PageBreak()] });
}

function convertList(
  node: HtmlNode,
  page: PageConfig,
  indentLeft: number,
  output: DocxBlock[],
  options?: RichTextDocxOptions,
): void {
  const ordered = node.tag === "ol";
  const items = node.children.filter((child) => child.tag === "li");
  let index = 0;
  for (const item of items) {
    index += 1;
    const nested: HtmlNode[] = [];
    const contentNodes: HtmlNode[] = [];
    for (const child of item.children) {
      if (child.tag === "ul" || child.tag === "ol") nested.push(child);
      else contentNodes.push(child);
    }
    const paragraphChildren: HtmlNode[][] = [];
    let current: HtmlNode[] = [];
    for (const child of contentNodes) {
      if (isBlockTag(child.tag) && child.tag !== "span") {
        if (current.length > 0) {
          paragraphChildren.push(current);
          current = [];
        }
        paragraphChildren.push([child]);
      } else {
        current.push(child);
      }
    }
    if (current.length > 0) paragraphChildren.push(current);
    if (paragraphChildren.length === 0) paragraphChildren.push([]);

    paragraphChildren.forEach((chunk, chunkIndex) => {
      const runs: TextRun[] = [];
      if (chunkIndex === 0) {
        runs.push(
          new TextRun({
            text: ordered ? `${index}. ` : "• ",
            font: page.fontFamily,
            size: Math.round(page.fontSize * 2),
          }),
        );
      }
      const styledChild = chunk.find(
        (child) => child.tag === "p" || Boolean(child.tag && HEADING_LEVELS[child.tag]),
      );
      for (const child of chunk) {
        if (isBlockTag(child.tag)) {
          const inner = inlineRuns(child.children, page, options);
          if (inner.length > 0) runs.push(...inner);
        } else {
          collectInline(child, page, {}, runs, options);
        }
      }
      output.push(
        baseParagraph(page, {
          children: runs,
          alignment: alignmentOf(styledChild ?? item),
          indentLeft: indentLeft + (ordered ? 360 : 300),
          hanging: ordered ? 360 : 300,
          ...paragraphTypography(styledChild ?? item),
        }),
      );
    });

    for (const child of nested) {
      convertList(child, page, indentLeft + 360, output, options);
    }
  }
}

function convertTable(node: HtmlNode, page: PageConfig, options?: RichTextDocxOptions): Table {
  const rows: HtmlNode[] = [];
  const collectRows = (current: HtmlNode) => {
    for (const child of current.children) {
      if (child.tag === "tr") rows.push(child);
      else if (child.tag === "thead" || child.tag === "tbody" || child.tag === "tfoot") {
        collectRows(child);
      }
    }
  };
  collectRows(node);
  const headerRow = rows[0]?.children.some((cell) => cell.tag === "th") ?? false;
  const docxRows = rows.map((row, rowIndex) => {
    const isHeader = headerRow && rowIndex === 0;
    const cells = row.children.filter((cell) => cell.tag === "th" || cell.tag === "td");
    return new TableRow({
      tableHeader: isHeader,
      cantSplit: true,
      children: cells.map((cell) => {
        const children = convertBlocks(cell.children, page, 0, options);
        if (children.length === 0) {
          children.push(baseParagraph(page, { children: [] }));
        }
        const borders = cellBordersFor(cell);
        return new TableCell({
          children,
          shading: isHeader || cell.tag === "th" ? { fill: "F2F2F2" } : undefined,
          ...(borders ? { borders } : {}),
        });
      }),
    });
  });

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      left: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      right: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
    },
    rows: docxRows.length > 0 ? docxRows : [new TableRow({ children: [new TableCell({ children: [baseParagraph(page)] })] })],
  });
}

function convertBlocks(
  nodes: HtmlNode[],
  page: PageConfig,
  indentLeft = 0,
  options?: RichTextDocxOptions,
): DocxBlock[] {
  const output: DocxBlock[] = [];
  let inlineBuffer: HtmlNode[] = [];

  const flushInline = () => {
    if (inlineBuffer.length === 0) return;
    if (hasInlineContent(inlineBuffer)) {
      output.push(
        baseParagraph(page, { children: inlineRuns(inlineBuffer, page, options), indentLeft }),
      );
    }
    inlineBuffer = [];
  };

  for (const node of nodes) {
    if (node.tag === null) {
      inlineBuffer.push(node);
      continue;
    }
    if (node.tag === "script" || node.tag === "style") continue;
    if (isPageBreak(node)) {
      flushInline();
      output.push(pageBreakParagraph());
      continue;
    }
    if (!isBlockTag(node.tag) || node.tag === "hr") {
      if (node.tag === "hr") {
        flushInline();
        output.push(
          new Paragraph({
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "AAAAAA" } },
            spacing: { before: 80, after: 160 },
          }),
        );
      } else {
        inlineBuffer.push(node);
      }
      continue;
    }

    flushInline();
    const heading = HEADING_LEVELS[node.tag];
    if (node.tag === "p" || heading) {
      const children = inlineRuns(node.children, page, options);
      output.push(
        baseParagraph(page, {
          children,
          heading,
          alignment: alignmentOf(node),
          indentLeft,
          spacingBefore: heading ? 160 : undefined,
          spacingAfter: heading ? 80 : 80,
          ...paragraphTypography(node),
        }),
      );
      continue;
    }
    if (node.tag === "ul" || node.tag === "ol") {
      convertList(node, page, indentLeft, output, options);
      continue;
    }
    if (node.tag === "table") {
      output.push(convertTable(node, page, options));
      continue;
    }
    if (node.tag === "blockquote") {
      const inner = convertBlocks(node.children, page, indentLeft + 360, options);
      output.push(...inner);
      continue;
    }
    if (node.tag === "pre") {
      const plainText = (items: HtmlNode[]): string =>
        items
          .map((item) => (item.tag === null ? (item.text ?? "") : plainText(item.children)))
          .join("");
      const text = plainText(node.children);
      const runs = text
        ? [
            new TextRun({
              text,
              font: "Consolas",
              size: Math.round((page.fontSize - 0.5) * 2),
            }),
          ]
        : [];
      output.push(baseParagraph(page, { children: runs, indentLeft }));
      continue;
    }
    if (node.tag === "li") {
      const runs = inlineRuns(node.children, page, options);
      output.push(
        baseParagraph(page, {
          children: runs,
          alignment: alignmentOf(node),
          indentLeft,
          ...paragraphTypography(node),
        }),
      );
      continue;
    }
    // Generic containers (div, section, article, ...): recurse when they
    // contain block children, otherwise treat as a paragraph of inline text.
    if (node.children.some((child) => isBlockTag(child.tag))) {
      output.push(...convertBlocks(node.children, page, indentLeft, options));
    } else if (hasInlineContent(node.children)) {
      const runs = inlineRuns(node.children, page, options);
      output.push(baseParagraph(page, { children: runs, alignment: alignmentOf(node), indentLeft }));
    }
  }
  flushInline();
  return output;
}

/** Converts resolved rich text HTML into DOCX paragraphs/tables, including page breaks. */
export function richTextHtmlToDocx(
  html: string,
  page: PageConfig,
  options?: RichTextDocxOptions,
): DocxBlock[] {
  if (!html.trim()) return [];
  const parsed = parseHtml(html);
  const blocks = convertBlocks(parsed.children, page, 0, options);
  return blocks.length > 0 ? blocks : [baseParagraph(page, { children: [] })];
}
