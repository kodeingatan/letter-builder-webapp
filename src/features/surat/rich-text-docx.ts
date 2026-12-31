import "server-only";
import {
  AlignmentType,
  BorderStyle,
  HeadingLevel,
  HeightRule,
  HorizontalPositionAlign,
  HorizontalPositionRelativeFrom,
  ImageRun,
  LevelFormat,
  PageBreak,
  PageNumber,
  Paragraph,
  RelativeHorizontalPosition,
  RelativeVerticalPosition,
  Table,
  TableAnchorType,
  TableCell,
  TableLayoutType,
  TableRow,
  Tab,
  TabStopType,
  TextRun,
  TextWrappingSide,
  TextWrappingType,
  UnderlineType,
  VerticalPositionAlign,
  VerticalPositionRelativeFrom,
  WidthType,
  VerticalAlignTable,
  type IBordersOptions,
  type IParagraphRunOptions,
  type ITableCellBorders,
  type ITableFloatOptions,
  type NumberingDefinition,
  type TabStopDefinition,
  type ParagraphChild,
  type TableVerticalAlign,
} from "docx";
import type { PageConfig } from "@/lib/documents/types";
import { readImportedImage } from "@/features/documents-import/storage";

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
  ensp: "\u2002",
  emsp: "\u2003",
  thinsp: "\u2009",
  zwnj: "\u200c",
  zwj: "\u200d",
  shy: "\u00ad",
  bull: "•",
  middot: "·",
  deg: "°",
  times: "×",
  divide: "÷",
  plusmn: "±",
  laquo: "«",
  raquo: "»",
  lsaquo: "‹",
  rsaquo: "›",
  trade: "™",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  sect: "§",
  para: "¶",
  larr: "←",
  rarr: "→",
  uarr: "↑",
  darr: "↓",
  harr: "↔",
  prime: "′",
  Prime: "″",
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
    const text = decodeEntities(token).replace(/[ \t\r\n\f]+/g, " ");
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
  if (lower === "none" || lower === "hidden" || /^0(?:px|pt)?(?:\s|$)/.test(lower)) return false;
  if (/\b(?:none|hidden)\b/.test(lower)) return false;
  if (/\b(?:solid|dashed|dotted|double|groove|ridge|inset|outset)\b/.test(lower)) return true;
  return undefined;
}

function borderWidthSize(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^([\d.]+)\s*(px|pt)?/i.exec(value.trim());
  if (!match) return undefined;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  const pt = match[2]?.toLowerCase() === "pt" ? numeric : numeric * 0.75;
  return Math.max(2, Math.round(pt * 8));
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
    const sideShorthandRaw = style[`border-${side}`];
    const sideShorthand =
      sideShorthandRaw !== undefined ? borderShorthandState(sideShorthandRaw) : undefined;
    const sideStyle = (style[`border-${side}-style`] ?? styles[side])?.toLowerCase();
    const sideWidth = style[`border-${side}-width`] ?? widths[side];
    let on: boolean | undefined = sideShorthand ?? shorthand;
    if (on === undefined && sideStyle) {
      on = sideStyle !== "none" && sideStyle !== "hidden";
      if (on && sideWidth && /^0(?:px)?$/.test(sideWidth.trim().toLowerCase())) on = false;
    }
    if (on === undefined) continue;
    if (on) {
      const shorthandColor = /#[0-9a-f]{3,6}|rgba?\([^)]*\)|\b(?:black|white|red|blue|green|gray|grey)\b/i.exec(
        sideShorthandRaw ?? style.border ?? "",
      );
      const colorValue = style[`border-${side}-color`] ?? colors[side] ?? shorthandColor?.[0];
      const color = colorValue ? normalizeColor(colorValue) : undefined;
      const widthRaw =
        sideShorthandRaw && sideShorthandRaw.trim().split(/\s+/).find((token) => /^[\d.]+(px|pt)?$/i.test(token));
      result[side] = {
        style: BorderStyle.SINGLE,
        size: borderWidthSize(sideShorthandRaw ?? sideWidth ?? widthRaw) ?? 4,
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

function lengthToPt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^(-?[\d.]+)\s*(pt|px|mm|cm|in)?$/i.exec(value.trim());
  if (!match) return undefined;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return undefined;
  const unit = match[2]?.toLowerCase();
  if (unit === "px") return numeric * 0.75;
  if (unit === "mm") return (numeric * 72) / 25.4;
  if (unit === "cm") return (numeric * 72) / 2.54;
  if (unit === "in") return numeric * 72;
  return numeric;
}

function lengthToTwips(value: string | undefined): number | undefined {
  const pt = lengthToPt(value);
  return pt === undefined ? undefined : Math.round(pt * 20);
}

function lengthToPx(value: string | undefined): number | undefined {
  const pt = lengthToPt(value);
  return pt === undefined ? undefined : Math.max(1, Math.round((pt * 96) / 72));
}

function cellMarginsFor(node: HtmlNode): { top?: number; bottom?: number; left?: number; right?: number } | undefined {
  const style = parseStyle(node.attrs.style);
  const margins: { top?: number; bottom?: number; left?: number; right?: number } = {};
  const shorthand = style.padding ? splitCssBoxValues(style.padding) : [];
  const pick = (side: BorderSideKey): string | undefined => {
    const direct = style[`padding-${side}`];
    if (direct) return direct;
    if (shorthand.length === 0) return undefined;
    if (shorthand.length === 1) return shorthand[0];
    if (shorthand.length === 2) return side === "top" || side === "bottom" ? shorthand[0] : shorthand[1];
    if (shorthand.length === 3) return side === "left" || side === "right" ? shorthand[1] : side === "top" ? shorthand[0] : shorthand[2];
    return shorthand[BORDER_SIDE_KEYS.indexOf(side)];
  };
  for (const side of BORDER_SIDE_KEYS) {
    const twips = lengthToTwips(pick(side));
    if (twips !== undefined) margins[side] = twips;
  }
  return Object.keys(margins).length > 0 ? margins : undefined;
}

function cellVerticalAlign(node: HtmlNode): TableVerticalAlign | undefined {
  const value = parseStyle(node.attrs.style)["vertical-align"]?.toLowerCase();
  if (value === "middle") return VerticalAlignTable.CENTER;
  if (value === "bottom") return VerticalAlignTable.BOTTOM;
  if (value === "top") return VerticalAlignTable.TOP;
  return undefined;
}

function cellShading(node: HtmlNode): { fill: string } | undefined {
  const style = parseStyle(node.attrs.style);
  const color = normalizeColor(style["background-color"] ?? style.background);
  return color ? { fill: color } : undefined;
}

function cellTextAlignment(node: HtmlNode): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const style = parseStyle(node.attrs.style);
  const raw = (style["text-align"] ?? node.attrs.align ?? "").toLowerCase();
  if (raw === "center") return AlignmentType.CENTER;
  if (raw === "right" || raw === "end") return AlignmentType.RIGHT;
  if (raw === "justify") return AlignmentType.JUSTIFIED;
  if (raw === "left" || raw === "start") return AlignmentType.LEFT;
  return undefined;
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
  let css: number | undefined;
  if (raw.endsWith("%")) {
    const numeric = Number.parseFloat(raw);
    if (Number.isFinite(numeric) && numeric > 0) css = numeric / 100;
  } else if (/^\d*\.?\d+$/.test(raw)) {
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0) css = numeric;
  }
  if (css === undefined) return undefined;
  // CSS line-height of 1.15 equals Word single spacing (240 twips). Imported
  // HTML is emitted as (Word multiple * 1.15), so invert that mapping here.
  return Math.round((css / 1.15) * 240);
}

function paragraphIndent(node: HtmlNode): {
  left?: number;
  right?: number;
  hanging?: number;
  firstLine?: number;
} {
  const style = parseStyle(node.attrs.style);
  const result: { left?: number; right?: number; hanging?: number; firstLine?: number } = {};
  const left = lengthToTwips(style["margin-left"]);
  if (left !== undefined && left > 0) result.left = Math.round(left);
  const right = lengthToTwips(style["margin-right"]);
  if (right !== undefined && right > 0) result.right = Math.round(right);
  const indentPt = lengthToPt(style["text-indent"]);
  if (indentPt !== undefined) {
    if (indentPt < 0) result.hanging = Math.round(-indentPt * 20);
    else if (indentPt > 0) result.firstLine = Math.round(indentPt * 20);
  }
  return result;
}

const TAB_STOP_TYPES: Record<string, (typeof TabStopType)[keyof typeof TabStopType]> = {
  left: TabStopType.LEFT,
  right: TabStopType.RIGHT,
  center: TabStopType.CENTER,
  decimal: TabStopType.DECIMAL,
  bar: TabStopType.BAR,
  clear: TabStopType.CLEAR,
  end: TabStopType.END,
  start: TabStopType.START,
  num: TabStopType.NUM,
};

function paragraphTabStops(node: HtmlNode): TabStopDefinition[] | undefined {
  const raw = node.attrs["data-tab-stops"];
  if (!raw) return undefined;
  const stops: TabStopDefinition[] = [];
  for (const entry of raw.split(",")) {
    const [typeRaw, posRaw] = entry.split(":");
    const type = TAB_STOP_TYPES[(typeRaw ?? "").trim().toLowerCase()];
    const position = Number.parseInt((posRaw ?? "").trim(), 10);
    if (!type || !Number.isFinite(position)) continue;
    stops.push({ type, position });
  }
  return stops.length > 0 ? stops : undefined;
}

function paragraphBorders(node: HtmlNode): IBordersOptions | undefined {
  const style = parseStyle(node.attrs.style);
  const result: {
    top?: IBordersOptions["top"];
    bottom?: IBordersOptions["bottom"];
  } = {};
  for (const side of ["top", "bottom"] as const) {
    const raw = style[`border-${side}`] ?? style.border;
    if (borderShorthandState(raw) !== true) continue;
    const lower = (raw ?? "").toLowerCase();
    const colorMatch = /#[0-9a-f]{3,6}|rgba?\([^)]*\)|\b(?:black|white|red|blue|green|gray|grey)\b/.exec(lower);
    const widthMatch = /([\d.]+)\s*(px|pt)?/.exec(lower);
    const widthPt = widthMatch
      ? Number(widthMatch[1]) * (widthMatch[2] === "pt" ? 1 : 0.75)
      : 1;
    const borderStyle = lower.includes("double")
      ? BorderStyle.DOUBLE
      : lower.includes("dashed")
        ? BorderStyle.DASHED
        : lower.includes("dotted")
          ? BorderStyle.DOTTED
          : BorderStyle.SINGLE;
    result[side] = {
      style: borderStyle,
      // CSS width is the total thickness; Word "double" sz is per line.
      size:
        borderStyle === BorderStyle.DOUBLE
          ? Math.max(2, Math.round((widthPt * 8) / 3))
          : Math.max(2, Math.round(widthPt * 8)),
      color: normalizeColor(colorMatch?.[0]) ?? "000000",
      space: 1,
    };
  }
  return result.top || result.bottom ? result : undefined;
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
  if (unit === "mm") return Math.max(6, ((numeric * 96) / 25.4) * 0.75);
  if (unit === "cm") return Math.max(6, ((numeric * 96) / 2.54) * 0.75);
  return numeric;
}

function normalizeFont(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/["']/g, "").split(",")[0]?.trim();
  return cleaned || undefined;
}

function paragraphShading(node: HtmlNode): { fill: string } | undefined {
  const style = parseStyle(node.attrs.style);
  const color = normalizeColor(style["background-color"] ?? style.background);
  return color ? { fill: color } : undefined;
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
  superScript?: boolean;
  subScript?: boolean;
  shading?: string;
}

const HEADING_SCALES: Record<string, number> = {
  h1: 1.35,
  h2: 1.2,
  h3: 1.08,
  h4: 1.08,
  h5: 1.08,
  h6: 1.08,
};

function hasExplicitFontStyle(node: HtmlNode): boolean {
  return node.children.some((child) => {
    if (child.tag === null) return false;
    const style = parseStyle(child.attrs.style);
    if (style["font-size"] || style["font-family"]) return true;
    return hasExplicitFontStyle(child);
  });
}

interface ImageFloatInfo {
  kind: "wrap" | "behind" | "front";
  side: "left" | "right";
  align: "left" | "center" | "right";
  top: number;
  bottom: number;
  gap: number;
  horzAnchor?: string;
  horzOffset?: number;
  vertAnchor?: string;
  vertOffset?: number;
}

const IMAGE_HORZ_ANCHORS: Record<string, (typeof HorizontalPositionRelativeFrom)[keyof typeof HorizontalPositionRelativeFrom]> = {
  column: HorizontalPositionRelativeFrom.COLUMN,
  character: HorizontalPositionRelativeFrom.CHARACTER,
  margin: HorizontalPositionRelativeFrom.MARGIN,
  page: HorizontalPositionRelativeFrom.PAGE,
  leftmargin: HorizontalPositionRelativeFrom.LEFT_MARGIN,
  rightmargin: HorizontalPositionRelativeFrom.RIGHT_MARGIN,
  insidemargin: HorizontalPositionRelativeFrom.INSIDE_MARGIN,
  outsidemargin: HorizontalPositionRelativeFrom.OUTSIDE_MARGIN,
};

const IMAGE_VERT_ANCHORS: Record<string, (typeof VerticalPositionRelativeFrom)[keyof typeof VerticalPositionRelativeFrom]> = {
  paragraph: VerticalPositionRelativeFrom.PARAGRAPH,
  line: VerticalPositionRelativeFrom.LINE,
  margin: VerticalPositionRelativeFrom.MARGIN,
  page: VerticalPositionRelativeFrom.PAGE,
  topmargin: VerticalPositionRelativeFrom.TOP_MARGIN,
  bottommargin: VerticalPositionRelativeFrom.BOTTOM_MARGIN,
  insidemargin: VerticalPositionRelativeFrom.INSIDE_MARGIN,
  outsidemargin: VerticalPositionRelativeFrom.OUTSIDE_MARGIN,
};

/** Floating image info (text-wrapped float or behind/front of text); null for inline images. */
function imageFloat(node: HtmlNode): ImageFloatInfo | null {
  const wrapAttr = (node.attrs["data-wrap"] ?? "").toLowerCase();
  const style = parseStyle(node.attrs.style);
  const floatStyle = (style.float ?? "").toLowerCase();
  const alignAttr = (node.attrs["data-align"] ?? "").toLowerCase();
  const align: "left" | "center" | "right" =
    alignAttr === "center" || alignAttr === "right" ? alignAttr : "left";
  const zero = { top: 0, bottom: 0, gap: 0 };
  if (wrapAttr === "behind" || wrapAttr === "front") {
    const horzOffset = parseIntAttr(node.attrs, "data-float-horz-offset");
    const vertOffset = parseIntAttr(node.attrs, "data-float-vert-offset");
    const horzAnchor = node.attrs["data-float-horz-anchor"];
    const vertAnchor = node.attrs["data-float-vert-anchor"];
    return {
      kind: wrapAttr,
      side: "left",
      align,
      ...zero,
      ...(horzAnchor ? { horzAnchor } : {}),
      ...(horzOffset !== undefined ? { horzOffset } : {}),
      ...(vertAnchor ? { vertAnchor } : {}),
      ...(vertOffset !== undefined ? { vertOffset } : {}),
    };
  }
  const wraps = wrapAttr === "square" || wrapAttr === "tight" || wrapAttr === "through";
  const cssFloat = floatStyle === "left" || floatStyle === "right";
  if (!wraps && !cssFloat) return null;
  const sideAttr = (node.attrs["data-wrap-side"] ?? "").toLowerCase();
  const side: "left" | "right" =
    sideAttr === "right" || (sideAttr !== "left" && floatStyle === "right") ? "right" : "left";
  const distanceRaw = Number.parseFloat(node.attrs["data-wrap-distance"] ?? "");
  const distancePx = Number.isFinite(distanceRaw) && distanceRaw >= 0 ? distanceRaw : 12;
  const marginParts = style.margin ? splitCssBoxValues(style.margin) : [];
  const toEmu = (value: string | undefined, fallbackPt: number) => {
    const pt = lengthToPt(value);
    return Math.max(0, Math.round((pt ?? fallbackPt) * 12700));
  };
  const top = toEmu(marginParts[0], 4.5);
  const bottom = toEmu(marginParts[2] ?? marginParts[0], 4.5);
  const gap = Math.round(distancePx * 0.75 * 12700);
  return { kind: "wrap", side, align: "left", top, bottom, gap };
}

export interface RichTextDocxOptions {
  fields?: Record<string, "page" | "totalPages" | "sectionPages">;
}

interface RenderContext {
  imageCache: Map<string, LoadedImage | null>;
  orderedListInstance: number;
}

interface LoadedImage {
  data: Uint8Array;
  type: "png" | "jpg" | "gif" | "bmp";
  width: number;
  height: number;
}

const SUPPORTED_IMAGE_TYPES: Record<string, LoadedImage["type"]> = {
  png: "png",
  jpg: "jpg",
  jpeg: "jpg",
  jpe: "jpg",
  gif: "gif",
  bmp: "bmp",
};

function imageDimensionsFromBytes(data: Uint8Array): { width: number; height: number } | null {
  try {
    if (data.length >= 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (data.length >= 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    }
    if (data.length >= 26 && data[0] === 0x42 && data[1] === 0x4d) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      return { width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) };
    }
    if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < data.length) {
        if (data[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = data[offset + 1]!;
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        const length = (data[offset + 2]! << 8) | data[offset + 3]!;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          const height = (data[offset + 5]! << 8) | data[offset + 6]!;
          const width = (data[offset + 7]! << 8) | data[offset + 8]!;
          return { width, height };
        }
        if (length < 2) break;
        offset += 2 + length;
      }
    }
  } catch {
    // Ignore malformed image headers.
  }
  return null;
}

async function loadImage(src: string, cache: Map<string, LoadedImage | null>): Promise<LoadedImage | null> {
  const key = src.trim();
  if (!key) return null;
  if (cache.has(key)) return cache.get(key) ?? null;

  let loaded: LoadedImage | null = null;
  try {
    const dataUrl = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/is.exec(key);
    if (dataUrl) {
      const type = SUPPORTED_IMAGE_TYPES[dataUrl[1]!.toLowerCase().replace("image/", "")];
      if (type) {
        const data = new Uint8Array(Buffer.from(dataUrl[2]!, "base64"));
        const dims = imageDimensionsFromBytes(data);
        if (data.length > 0 && dims) loaded = { data, type, ...dims };
      }
    } else if (key.startsWith("/api/files/")) {
      const name = decodeURIComponent(key.slice("/api/files/".length).split(/[?#]/)[0] ?? "");
      const ext = name.split(".").pop()?.toLowerCase() ?? "";
      const type = SUPPORTED_IMAGE_TYPES[ext];
      if (type) {
        const file = await readImportedImage(name);
        if (file && file.length > 0) {
          const data = new Uint8Array(file);
          const dims = imageDimensionsFromBytes(data);
          if (dims) loaded = { data, type, ...dims };
        }
      }
    } else if (/^https?:\/\//i.test(key)) {
      const response = await fetch(key, { signal: AbortSignal.timeout(8000) });
      if (response.ok) {
        const buffer = new Uint8Array(await response.arrayBuffer());
        if (buffer.length > 0 && buffer.length <= 15 * 1024 * 1024) {
          const mime = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
          const ext = key.split(/[?#]/)[0]?.split(".").pop()?.toLowerCase() ?? "";
          const type = SUPPORTED_IMAGE_TYPES[mime.replace("image/", "")] ?? SUPPORTED_IMAGE_TYPES[ext];
          const dims = imageDimensionsFromBytes(buffer);
          if (type && dims) loaded = { data: buffer, type, ...dims };
        }
      }
    }
  } catch {
    loaded = null;
  }
  cache.set(key, loaded);
  return loaded;
}

function pageContentWidthPx(page: PageConfig): number {
  const landscape = page.orientation === "landscape";
  const paperWidth = { A4: 210, F4: 215, Letter: 215.9 }[page.paper] ?? 215;
  const paperHeight = { A4: 297, F4: 330, Letter: 279.4 }[page.paper] ?? 330;
  const widthMm = landscape ? paperHeight : paperWidth;
  return Math.max(80, ((widthMm - page.margins.left - page.margins.right) * 96) / 25.4);
}

function imageSizeFromNode(
  node: HtmlNode,
  loaded: LoadedImage,
  page: PageConfig,
): { width: number; height: number } {
  const style = parseStyle(node.attrs.style);
  const attrWidth = node.attrs.width ? Number.parseFloat(node.attrs.width) : undefined;
  const attrHeight = node.attrs.height ? Number.parseFloat(node.attrs.height) : undefined;
  let width = lengthToPx(style.width) ?? (Number.isFinite(attrWidth) ? attrWidth : undefined);
  let height = lengthToPx(style.height) ?? (Number.isFinite(attrHeight) ? attrHeight : undefined);
  const ratio = loaded.width / Math.max(1, loaded.height);
  const maxWidth = pageContentWidthPx(page);
  if (!width && !height) {
    width = loaded.width;
    height = loaded.height;
  } else if (width && !height) {
    height = width / ratio;
  } else if (!width && height) {
    width = height * ratio;
  }
  if ((width ?? 0) > maxWidth) {
    const scale = maxWidth / width!;
    width = maxWidth;
    height = height! * scale;
  }
  return {
    width: Math.max(8, Math.round(width ?? loaded.width)),
    height: Math.max(8, Math.round(height ?? loaded.height)),
  };
}

function imageAlignment(node: HtmlNode): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const explicit = alignmentOf(node);
  if (explicit) return explicit;
  const style = parseStyle(node.attrs.style);
  const margin = style.margin ?? "";
  if (style["margin-left"] === "auto" && style["margin-right"] === "auto") return AlignmentType.CENTER;
  if (style["margin-left"] === "auto") return AlignmentType.RIGHT;
  if (/\bauto\b/.test(margin)) {
    const parts = margin.trim().split(/\s+/);
    if (parts.length === 2 && parts[1] === "auto") return AlignmentType.CENTER;
    if (parts.length >= 3 && parts[3] === "auto") return AlignmentType.RIGHT;
    if (parts.length === 4 && parts[1] === "auto" && parts[3] === "auto") return AlignmentType.CENTER;
  }
  return undefined;
}

function pushTextRuns(
  text: string,
  state: InlineState,
  page: PageConfig,
  output: ParagraphChild[],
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
    superScript: state.superScript,
    subScript: state.subScript,
    shading: state.shading ? { fill: state.shading } : undefined,
  };
  if (text.includes("\t")) {
    const parts = text.split("\t");
    parts.forEach((part, index) => {
      if (part) pushTextRuns(part, state, page, output, options);
      if (index < parts.length - 1) {
        output.push(new TextRun({ ...runStyle, children: [new Tab()] }));
      }
    });
    return;
  }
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

async function collectInline(
  node: HtmlNode,
  page: PageConfig,
  state: InlineState,
  output: ParagraphChild[],
  ctx: RenderContext,
  options?: RichTextDocxOptions,
): Promise<void> {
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
  if (node.tag === "span" && node.attrs["data-rte-tab"] !== undefined) {
    pushTextRuns("\t", state, page, output, options);
    return;
  }
  if (node.tag === "img") {
    const loaded = await loadImage(node.attrs.src ?? "", ctx.imageCache);
    if (loaded) {
      const size = imageSizeFromNode(node, loaded, page);
      const alt = node.attrs.alt?.trim() ?? "";
      const float = imageFloat(node);
      output.push(
        new ImageRun({
          type: loaded.type,
          data: loaded.data,
          transformation: { width: size.width, height: size.height },
          altText: { name: alt || "Gambar", description: alt, title: alt },
          ...(float
            ? {
                floating:
                  float.kind === "wrap"
                    ? {
                        horizontalPosition: {
                          relative: HorizontalPositionRelativeFrom.COLUMN,
                          align:
                            float.side === "right"
                              ? HorizontalPositionAlign.RIGHT
                              : HorizontalPositionAlign.LEFT,
                        },
                        verticalPosition: {
                          relative: VerticalPositionRelativeFrom.PARAGRAPH,
                          align: VerticalPositionAlign.TOP,
                        },
                        wrap: { type: TextWrappingType.SQUARE, side: TextWrappingSide.BOTH_SIDES },
                        margins: {
                          top: float.top,
                          bottom: float.bottom,
                          left: float.side === "right" ? float.gap : 0,
                          right: float.side === "left" ? float.gap : 0,
                        },
                      }
                    : {
                        horizontalPosition:
                          float.horzOffset !== undefined
                            ? {
                                relative:
                                  IMAGE_HORZ_ANCHORS[
                                    (float.horzAnchor ?? "column").toLowerCase()
                                  ] ?? HorizontalPositionRelativeFrom.COLUMN,
                                offset: float.horzOffset,
                              }
                            : {
                                relative: HorizontalPositionRelativeFrom.COLUMN,
                                align:
                                  float.align === "center"
                                    ? HorizontalPositionAlign.CENTER
                                    : float.align === "right"
                                      ? HorizontalPositionAlign.RIGHT
                                      : HorizontalPositionAlign.LEFT,
                              },
                        verticalPosition:
                          float.vertOffset !== undefined
                            ? {
                                relative:
                                  IMAGE_VERT_ANCHORS[
                                    (float.vertAnchor ?? "paragraph").toLowerCase()
                                  ] ?? VerticalPositionRelativeFrom.PARAGRAPH,
                                offset: float.vertOffset,
                              }
                            : {
                                relative: VerticalPositionRelativeFrom.PARAGRAPH,
                                align: VerticalPositionAlign.TOP,
                              },
                        wrap: { type: TextWrappingType.NONE },
                        behindDocument: float.kind === "behind",
                      },
              }
            : {}),
        }),
      );
    } else {
      const alt = node.attrs.alt?.trim();
      if (alt) pushTextRuns(alt, state, page, output, options);
    }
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
  if (node.tag === "sup") patch.superScript = true;
  if (node.tag === "sub") patch.subScript = true;
  if (node.tag === "code" || node.tag === "kbd" || node.tag === "samp") {
    patch.font = "Consolas";
    patch.size = (state.size ?? page.fontSize) - 0.5;
  }
  if (node.tag === "mark") {
    patch.bold = state.bold;
    const markColor = normalizeColor(styles["background-color"] ?? node.attrs["data-color"]);
    if (markColor) patch.shading = markColor;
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
    if (weight === "normal" || weight === "400") patch.bold = false;
  }
  if (styles["font-style"]?.toLowerCase() === "italic") patch.italics = true;
  const decoration = styles["text-decoration"]?.toLowerCase() ?? "";
  if (decoration.includes("underline")) patch.underline = true;
  if (decoration.includes("line-through")) patch.strike = true;
  if (Object.keys(patch).length > 0) next = { ...state, ...patch };
  for (const child of node.children) {
    await collectInline(child, page, next, output, ctx, options);
  }
}

async function inlineRuns(
  nodes: HtmlNode[],
  page: PageConfig,
  ctx: RenderContext,
  options?: RichTextDocxOptions,
  defaultState: InlineState = {},
): Promise<ParagraphChild[]> {
  const runs: ParagraphChild[] = [];
  for (const node of nodes) await collectInline(node, page, defaultState, runs, ctx, options);
  return runs;
}

function hasInlineContent(nodes: HtmlNode[]): boolean {
  return nodes.some((node) => {
    if (node.tag === null) return Boolean(node.text?.trim());
    if (node.tag === "br" || node.tag === "img") return true;
    if (node.attrs["data-rte-tab"] !== undefined) return true;
    if (INLINE_TAGS.has(node.tag)) return hasInlineContent(node.children);
    return false;
  });
}

interface NumberingRef {
  reference: string | NumberingDefinition;
  level: number;
  instance?: number;
  restart?: boolean;
}

function baseParagraph(
  page: PageConfig,
  options: {
    children?: ParagraphChild[];
    alignment?: (typeof AlignmentType)[keyof typeof AlignmentType];
    heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel];
    indentLeft?: number;
    indentRight?: number;
    hanging?: number;
    firstLine?: number;
    spacingBefore?: number;
    spacingAfter?: number;
    line?: number;
    bullet?: { level: number };
    numbering?: NumberingRef;
    pageBreakBefore?: boolean;
    shading?: { fill: string };
    border?: IBordersOptions;
    tabStops?: readonly TabStopDefinition[];
    run?: IParagraphRunOptions;
  } = {},
): Paragraph {
  const hasIndent =
    Boolean(options.indentLeft) ||
    Boolean(options.indentRight) ||
    Boolean(options.hanging) ||
    Boolean(options.firstLine);
  return new Paragraph({
    children: options.children ?? [],
    heading: options.heading,
    alignment: options.alignment,
    pageBreakBefore: options.pageBreakBefore,
    bullet: options.bullet,
    numbering: options.numbering,
    shading: options.shading,
    border: options.border,
    tabStops: options.tabStops,
    run: options.run,
    indent: hasIndent
      ? {
          ...(options.indentLeft ? { left: options.indentLeft } : {}),
          ...(options.indentRight ? { right: options.indentRight } : {}),
          ...(options.hanging ? { hanging: options.hanging } : {}),
          ...(options.firstLine ? { firstLine: options.firstLine } : {}),
        }
      : undefined,
    spacing: {
      before: options.spacingBefore,
      after: options.spacingAfter ?? 0,
      line: options.line ?? Math.round(page.lineHeight * 240),
      lineRule: "auto",
    },
  });
}

function pageBreakParagraph(): Paragraph {
  return new Paragraph({ children: [new PageBreak()] });
}

function orderedLevelFormatFor(type: string | undefined): (typeof LevelFormat)[keyof typeof LevelFormat] {
  switch ((type ?? "").trim()) {
    case "a":
      return LevelFormat.LOWER_LETTER;
    case "A":
      return LevelFormat.UPPER_LETTER;
    case "i":
      return LevelFormat.LOWER_ROMAN;
    case "I":
      return LevelFormat.UPPER_ROMAN;
    default:
      return LevelFormat.DECIMAL;
  }
}

function numberingLevel(
  level: number,
  format: (typeof LevelFormat)[keyof typeof LevelFormat],
  text: string,
  start: number,
) {
  return {
    level,
    format,
    text,
    alignment: AlignmentType.LEFT,
    start,
    style: {
      paragraph: { indent: { left: 720 + level * 360, hanging: 360 } },
    },
  };
}

function buildOrderedDefinition(
  reference: string,
  baseFormat: (typeof LevelFormat)[keyof typeof LevelFormat],
  start: number,
): NumberingDefinition {
  const sequence: Array<(typeof LevelFormat)[keyof typeof LevelFormat]> = [
    baseFormat,
    baseFormat === LevelFormat.DECIMAL ? LevelFormat.LOWER_LETTER : LevelFormat.DECIMAL,
    LevelFormat.LOWER_ROMAN,
  ];
  const levels = Array.from({ length: 9 }, (_, level) =>
    numberingLevel(
      level,
      sequence[level % sequence.length]!,
      `%${level + 1}.`,
      level === 0 ? Math.max(1, start) : 1,
    ),
  );
  return { reference, levels };
}

function buildBulletDefinition(reference: string, char: string): NumberingDefinition {
  const levels = Array.from({ length: 9 }, (_, level) =>
    numberingLevel(level, LevelFormat.BULLET, char, 1),
  );
  return { reference, levels };
}

async function convertList(
  node: HtmlNode,
  page: PageConfig,
  output: DocxBlock[],
  ctx: RenderContext,
  options?: RichTextDocxOptions,
  level = 0,
  defaultAlignment?: (typeof AlignmentType)[keyof typeof AlignmentType],
): Promise<void> {
  const ordered = node.tag === "ol";
  const items = node.children.filter((child) => child.tag === "li");
  const safeLevel = Math.min(8, Math.max(0, level));
  const start = ordered ? Math.max(1, Number.parseInt(node.attrs.start ?? "1", 10) || 1) : 1;
  const format = orderedLevelFormatFor(node.attrs.type);
  const listInstance = (ctx.orderedListInstance += 1);
  const bulletChar = !ordered ? node.attrs["data-bullet"] : undefined;
  const bulletReference = bulletChar ? `rt-ul-${bulletChar.codePointAt(0) ?? 0}` : undefined;
  const reference = ordered ? `rt-ol-${format}-${start}` : bulletReference;
  const definition = ordered && reference
    ? buildOrderedDefinition(reference, format, start)
    : bulletReference && bulletChar
      ? buildBulletDefinition(bulletReference, bulletChar)
      : undefined;

  for (const item of items) {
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

    for (let chunkIndex = 0; chunkIndex < paragraphChildren.length; chunkIndex += 1) {
      const chunk = paragraphChildren[chunkIndex]!;
      const runs: ParagraphChild[] = [];
      const styledChild = chunk.find(
        (child) => child.tag === "p" || Boolean(child.tag && HEADING_LEVELS[child.tag]),
      );
      for (const child of chunk) {
        if (isBlockTag(child.tag)) {
          const inner = await inlineRuns(child.children, page, ctx, options);
          if (inner.length > 0) runs.push(...inner);
        } else {
          await collectInline(child, page, {}, runs, ctx, options);
        }
      }
      const first = chunkIndex === 0;
      const markRun = styledChild ? paragraphMarkRun(styledChild) : undefined;
      const childIndent = paragraphIndent(styledChild ?? item);
      const markerIndent = {
        indentLeft: childIndent.left ?? 720 + safeLevel * 360,
        ...(childIndent.firstLine
          ? { firstLine: childIndent.firstLine }
          : first
            ? { hanging: childIndent.hanging ?? 360 }
            : childIndent.hanging
              ? { hanging: childIndent.hanging }
              : {}),
      };
      output.push(
        baseParagraph(page, {
          children: runs,
          alignment: alignmentOf(styledChild ?? item) ?? defaultAlignment,
          shading: paragraphShading(styledChild ?? item),
          ...(first
            ? definition
              ? {
                  numbering: {
                    reference: definition,
                    level: safeLevel,
                    instance: listInstance,
                  },
                  ...markerIndent,
                }
              : { bullet: { level: safeLevel }, ...markerIndent }
            : markerIndent),
          ...(markRun ? { run: markRun } : {}),
          ...paragraphTypography(styledChild ?? item),
        }),
      );
    }

    for (const child of nested) {
      await convertList(child, page, output, ctx, options, safeLevel + 1, defaultAlignment);
    }
  }
}

function parseSpan(value: string | undefined): number {
  const numeric = Number.parseInt(value ?? "", 10);
  return Number.isFinite(numeric) && numeric > 1 ? Math.min(500, numeric) : 1;
}

function parseIntAttr(attrs: Record<string, string>, key: string): number | undefined {
  const raw = attrs[key];
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  return Number.isInteger(value) ? value : undefined;
}

async function convertTable(
  node: HtmlNode,
  page: PageConfig,
  ctx: RenderContext,
  options?: RichTextDocxOptions,
): Promise<Table> {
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

  interface CellDef {
    node: HtmlNode;
    colStart: number;
    colSpan: number;
    rowSpan: number;
  }

  const covered: boolean[][] = [];
  const rowDefs: CellDef[][] = rows.map((row, rowIndex) => {
    if (!covered[rowIndex]) covered[rowIndex] = [];
    const cells = row.children.filter((cell) => cell.tag === "th" || cell.tag === "td");
    const defs: CellDef[] = [];
    let col = 0;
    for (const cell of cells) {
      while (covered[rowIndex]![col]) col += 1;
      const colSpan = parseSpan(cell.attrs.colspan);
      const rowSpan = parseSpan(cell.attrs.rowspan);
      defs.push({ node: cell, colStart: col, colSpan, rowSpan });
      for (let dr = 1; dr < rowSpan; dr += 1) {
        const targetRow = rowIndex + dr;
        if (!covered[targetRow]) covered[targetRow] = [];
        for (let dc = 0; dc < colSpan; dc += 1) covered[targetRow]![col + dc] = true;
      }
      col += colSpan;
    }
    return defs;
  });

  // Reconstruct the column grid widths from the importer's `colwidth` attributes (px).
  const gridPx: Array<number | undefined> = [];
  let maxColumns = 0;
  for (const defs of rowDefs) {
    for (const def of defs) {
      maxColumns = Math.max(maxColumns, def.colStart + def.colSpan);
      const raw = def.node.attrs.colwidth;
      if (!raw) continue;
      raw.split(",").forEach((part, offset) => {
        const px = Number.parseFloat(part);
        const index = def.colStart + offset;
        if (Number.isFinite(px) && px > 0 && gridPx[index] === undefined) gridPx[index] = px;
      });
    }
  }
  const hasColumnWidths =
    maxColumns > 0 && Array.from({ length: maxColumns }, (_, index) => gridPx[index]).every((px) => (px ?? 0) > 0);
  const columnWidthsTx = hasColumnWidths
    ? gridPx.slice(0, maxColumns).map((px) => Math.max(120, Math.round((px ?? 60) * 15)))
    : undefined;

  const rowHeight = (row: HtmlNode): { value: number; rule: (typeof HeightRule)[keyof typeof HeightRule] } | undefined => {
    const value = parseIntAttr(row.attrs, "data-row-height");
    if (value === undefined || value <= 0) return undefined;
    const rule =
      (row.attrs["data-row-height-rule"] ?? "").toLowerCase() === "exact"
        ? HeightRule.EXACT
        : HeightRule.ATLEAST;
    return { value, rule };
  };

  const firstRowHasHeader = rows[0]?.children.some((cell) => cell.tag === "th") ?? false;
  const docxRows: TableRow[] = [];
  for (let rowIndex = 0; rowIndex < rowDefs.length; rowIndex += 1) {
    const defs = rowDefs[rowIndex]!;
    const isHeaderRow =
      rowIndex === 0
        ? firstRowHasHeader
        : defs.length > 0 && defs.every((def) => def.node.tag === "th");
    const height = rowHeight(rows[rowIndex]!);
    const cells: TableCell[] = [];
    for (const def of defs) {
      const cellNode = def.node;
      const isHeaderCell = cellNode.tag === "th";
      const cellAlign = cellTextAlignment(cellNode);
      let children = await convertBlocks(
        cellNode.children,
        page,
        ctx,
        options,
        0,
        cellAlign ?? (isHeaderRow ? AlignmentType.CENTER : undefined),
      );
      if (children.length === 0) {
        children = [baseParagraph(page, { children: [], alignment: cellAlign ?? undefined })];
      }
      const borders = cellBordersFor(cellNode);
      const margins = cellMarginsFor(cellNode);
      const shading = cellShading(cellNode) ?? (isHeaderCell || isHeaderRow ? { fill: "F2F2F2" } : undefined);
      const verticalAlign = cellVerticalAlign(cellNode);
      const width = columnWidthsTx
        ? {
            size: columnWidthsTx
              .slice(def.colStart, def.colStart + def.colSpan)
              .reduce((sum, value) => sum + value, 0),
            type: WidthType.DXA,
          }
        : undefined;
      cells.push(
        new TableCell({
          children,
          shading,
          ...(borders ? { borders } : {}),
          ...(margins ? { margins } : {}),
          ...(verticalAlign ? { verticalAlign } : {}),
          ...(width ? { width } : {}),
          ...(def.colSpan > 1 ? { columnSpan: def.colSpan } : {}),
          ...(def.rowSpan > 1 ? { rowSpan: def.rowSpan } : {}),
          verticalMerge: undefined,
        }),
      );
    }
    docxRows.push(
      new TableRow({
        tableHeader: isHeaderRow,
        ...(height ? { height } : {}),
        children: cells.length > 0 ? cells : [new TableCell({ children: [baseParagraph(page)] })],
      }),
    );
  }

  const tableStyle = parseStyle(node.attrs.style);
  const tableAlignment =
    tableStyle["margin-left"] === "auto" && tableStyle["margin-right"] === "auto"
      ? AlignmentType.CENTER
      : undefined;
  const totalWidth = columnWidthsTx
    ? columnWidthsTx.reduce((sum, value) => sum + value, 0)
    : undefined;

  const tableFloat = parseTableFloat(node);
  const tableMarginLeft = tableStyle["margin-left"];
  const tableIndentTwips =
    tableMarginLeft && tableMarginLeft !== "auto" ? lengthToTwips(tableMarginLeft) : undefined;

  return new Table({
    width: totalWidth ? { size: totalWidth, type: WidthType.DXA } : { size: 100, type: WidthType.PERCENTAGE },
    ...(columnWidthsTx ? { columnWidths: columnWidthsTx } : {}),
    ...(tableIndentTwips !== undefined && tableIndentTwips > 0 && !tableFloat
      ? { indent: { size: Math.round(tableIndentTwips), type: WidthType.DXA } }
      : {}),
    ...(tableFloat
      ? { float: tableFloat }
      : tableAlignment
        ? { alignment: tableAlignment }
        : {}),
    layout: TableLayoutType.FIXED,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      left: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      right: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "3F3F3F" },
    },
    rows:
      docxRows.length > 0
        ? docxRows
        : [new TableRow({ children: [new TableCell({ children: [baseParagraph(page)] })] })],
  });
}

const TABLE_ANCHORS: Record<string, (typeof TableAnchorType)[keyof typeof TableAnchorType]> = {
  margin: TableAnchorType.MARGIN,
  page: TableAnchorType.PAGE,
  text: TableAnchorType.TEXT,
};

const TABLE_HORIZ_SPECS: Record<string, (typeof RelativeHorizontalPosition)[keyof typeof RelativeHorizontalPosition]> = {
  left: RelativeHorizontalPosition.LEFT,
  center: RelativeHorizontalPosition.CENTER,
  right: RelativeHorizontalPosition.RIGHT,
  inside: RelativeHorizontalPosition.INSIDE,
  outside: RelativeHorizontalPosition.OUTSIDE,
};

const TABLE_VERT_SPECS: Record<string, (typeof RelativeVerticalPosition)[keyof typeof RelativeVerticalPosition]> = {
  top: RelativeVerticalPosition.TOP,
  center: RelativeVerticalPosition.CENTER,
  bottom: RelativeVerticalPosition.BOTTOM,
  inside: RelativeVerticalPosition.INSIDE,
  outside: RelativeVerticalPosition.OUTSIDE,
  inline: RelativeVerticalPosition.INLINE,
};

function paragraphMarkRun(node: HtmlNode): IParagraphRunOptions | undefined {
  const explicit = Number.parseFloat(node.attrs["data-mark-font-size"] ?? "");
  const explicitFont = normalizeFont(node.attrs["data-mark-font-family"]);
  if ((Number.isFinite(explicit) && explicit > 0) || explicitFont) {
    return {
      ...(Number.isFinite(explicit) && explicit > 0 ? { size: Math.max(2, Math.round(explicit * 2)) } : {}),
      ...(explicitFont ? { font: explicitFont } : {}),
    };
  }
  const plainText = (items: HtmlNode[]): string =>
    items
      .map((item) => (item.tag === null ? (item.text ?? "") : plainText(item.children)))
      .join("");
  if (plainText(node.children).replace(/[\s\u200b\u200c\u200d]/g, "").length > 0) {
    return undefined;
  }
  let minSize: number | undefined;
  const visit = (item: HtmlNode) => {
    const style = parseStyle(item.attrs.style);
    const size = fontSizePt(style["font-size"]);
    if (size !== undefined && (minSize === undefined || size < minSize)) minSize = size;
    for (const child of item.children) visit(child);
  };
  for (const child of node.children) visit(child);
  if (minSize === undefined) return undefined;
  return { size: Math.max(2, Math.round(minSize * 2)) };
}

/** Rebuild a floating table's Word position from the importer's data-float-* attributes. */
function parseTableFloat(node: HtmlNode): ITableFloatOptions | undefined {
  const attrs = node.attrs;
  if (attrs["data-table-float"] !== "1") return undefined;
  const value = (key: string): string => (attrs[key] ?? "").toLowerCase();
  const horizontalAnchor = TABLE_ANCHORS[value("data-float-horz-anchor")];
  const verticalAnchor = TABLE_ANCHORS[value("data-float-vert-anchor")];
  const horizSpec = TABLE_HORIZ_SPECS[value("data-float-horz-spec")];
  const horiz = parseIntAttr(attrs, "data-float-horz-offset");
  const vertSpec = TABLE_VERT_SPECS[value("data-float-vert-spec")];
  const vert = parseIntAttr(attrs, "data-float-vert-offset");
  const leftFromText = parseIntAttr(attrs, "data-float-left-from-text");
  const rightFromText = parseIntAttr(attrs, "data-float-right-from-text");
  const topFromText = parseIntAttr(attrs, "data-float-top-from-text");
  const bottomFromText = parseIntAttr(attrs, "data-float-bottom-from-text");
  return {
    ...(horizontalAnchor ? { horizontalAnchor } : {}),
    ...(verticalAnchor ? { verticalAnchor } : {}),
    ...(horizSpec
      ? { relativeHorizontalPosition: horizSpec }
      : horiz !== undefined
        ? { absoluteHorizontalPosition: horiz }
        : {}),
    ...(vertSpec
      ? { relativeVerticalPosition: vertSpec }
      : vert !== undefined
        ? { absoluteVerticalPosition: vert }
        : {}),
    ...(leftFromText !== undefined ? { leftFromText } : {}),
    ...(rightFromText !== undefined ? { rightFromText } : {}),
    ...(topFromText !== undefined ? { topFromText } : {}),
    ...(bottomFromText !== undefined ? { bottomFromText } : {}),
  };
}

async function convertBlocks(
  nodes: HtmlNode[],
  page: PageConfig,
  ctx: RenderContext,
  options?: RichTextDocxOptions,
  indentLeft = 0,
  defaultAlignment?: (typeof AlignmentType)[keyof typeof AlignmentType],
): Promise<DocxBlock[]> {
  const output: DocxBlock[] = [];
  let inlineBuffer: HtmlNode[] = [];
  const pendingFloats: ParagraphChild[] = [];

  const withFloats = (children: ParagraphChild[]): ParagraphChild[] => {
    if (pendingFloats.length === 0) return children;
    return [...pendingFloats.splice(0, pendingFloats.length), ...children];
  };
  const flushFloats = () => {
    if (pendingFloats.length === 0) return;
    output.push(
      baseParagraph(page, {
        children: pendingFloats.splice(0, pendingFloats.length),
        indentLeft,
        alignment: defaultAlignment,
      }),
    );
  };

  const flushInline = async () => {
    if (inlineBuffer.length === 0) return;
    if (hasInlineContent(inlineBuffer)) {
      const runs = await inlineRuns(inlineBuffer, page, ctx, options);
      if (runs.length > 0) {
        output.push(
          baseParagraph(page, {
            children: withFloats(runs),
            indentLeft,
            alignment: defaultAlignment,
          }),
        );
      }
    }
    inlineBuffer = [];
  };

  for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
    const node = nodes[nodeIndex]!;
    if (node.tag === null) {
      inlineBuffer.push(node);
      continue;
    }
    if (node.tag === "script" || node.tag === "style") continue;
    if (isPageBreak(node)) {
      await flushInline();
      flushFloats();
      output.push(pageBreakParagraph());
      continue;
    }
    if (node.tag === "img") {
      await flushInline();
      if (imageFloat(node)) {
        // A floating image at block level (e.g. after the editor moves it out of
        // its paragraph) keeps its own anchor paragraph; consecutive images
        // from one paragraph stay together.
        const floatNodes: HtmlNode[] = [node];
        while (nodeIndex + 1 < nodes.length) {
          const next = nodes[nodeIndex + 1];
          if (!next || next.tag !== "img" || !imageFloat(next)) break;
          floatNodes.push(next);
          nodeIndex += 1;
        }
        const floatRuns = await inlineRuns(floatNodes, page, ctx, options);
        if (floatRuns.length > 0) {
          output.push(
            baseParagraph(page, {
              children: floatRuns,
              alignment: defaultAlignment,
            }),
          );
        }
        continue;
      }
      const runs = await inlineRuns([node], page, ctx, options);
      if (runs.length > 0) {
        output.push(
          baseParagraph(page, {
            children: withFloats(runs),
            alignment: imageAlignment(node) ?? defaultAlignment,
          }),
        );
      }
      continue;
    }
    if (!isBlockTag(node.tag) || node.tag === "hr") {
      if (node.tag === "hr") {
        await flushInline();
        flushFloats();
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

    await flushInline();
    const heading = HEADING_LEVELS[node.tag];
    if (node.tag === "p" || heading) {
      const headingState: InlineState = heading
        ? hasExplicitFontStyle(node)
          ? { color: "000000" }
          : {
              color: "000000",
              bold: true,
              size: page.fontSize * (HEADING_SCALES[node.tag] ?? 1.08),
            }
        : {};
      const children = await inlineRuns(node.children, page, ctx, options, headingState);
      const indent = paragraphIndent(node);
      const borders = paragraphBorders(node);
      if (children.length === 0 && !heading) {
        const firstFloat = nodes[nodeIndex + 1];
        if (firstFloat && firstFloat.tag === "img" && imageFloat(firstFloat)) {
          const floatNodes: HtmlNode[] = [];
          let cursor = nodeIndex + 1;
          while (cursor < nodes.length) {
            const candidate = nodes[cursor];
            if (!candidate || candidate.tag !== "img" || !imageFloat(candidate)) break;
            floatNodes.push(candidate);
            cursor += 1;
          }
          const floatRuns = await inlineRuns(floatNodes, page, ctx, options);
          if (floatRuns.length > 0) {
            const stops = paragraphTabStops(node);
            output.push(
              baseParagraph(page, {
                children: floatRuns,
                alignment: alignmentOf(node) ?? defaultAlignment,
                shading: paragraphShading(node),
                ...(borders ? { border: borders } : {}),
                indentLeft: indent.left ?? indentLeft,
                indentRight: indent.right,
                hanging: indent.hanging,
                firstLine: indent.firstLine,
                ...(stops ? { tabStops: stops } : {}),
                ...paragraphTypography(node),
              }),
            );
          }
          nodeIndex = cursor - 1;
          continue;
        }
      }
      const markRun = paragraphMarkRun(node);
      output.push(
        baseParagraph(page, {
          children: withFloats(children),
          heading,
          alignment: alignmentOf(node) ?? defaultAlignment,
          shading: paragraphShading(node),
          ...(borders ? { border: borders } : {}),
          indentLeft: indent.left ?? indentLeft,
          indentRight: indent.right,
          hanging: indent.hanging,
          firstLine: indent.firstLine,
          ...(paragraphTabStops(node) ? { tabStops: paragraphTabStops(node) } : {}),
          ...(heading ? { spacingBefore: 0, spacingAfter: 0 } : {}),
          ...(markRun ? { run: markRun } : {}),
          ...paragraphTypography(node),
        }),
      );
      continue;
    }
    if (node.tag === "ul" || node.tag === "ol") {
      flushFloats();
      await convertList(node, page, output, ctx, options, 0, defaultAlignment);
      continue;
    }
    if (node.tag === "table") {
      flushFloats();
      output.push(await convertTable(node, page, ctx, options));
      continue;
    }
    if (node.tag === "blockquote") {
      flushFloats();
      const inner = await convertBlocks(node.children, page, ctx, options, indentLeft + 360, defaultAlignment);
      output.push(...inner);
      continue;
    }
    if (node.tag === "pre") {
      flushFloats();
      const plainText = (items: HtmlNode[]): string =>
        items
          .map((item) => (item.tag === null ? (item.text ?? "") : plainText(item.children)))
          .join("");
      const text = plainText(node.children);
      const runs: ParagraphChild[] = text
        ? [
            new TextRun({
              text,
              font: "Consolas",
              size: Math.round((page.fontSize - 0.5) * 2),
            }),
          ]
        : [];
      output.push(baseParagraph(page, { children: runs, indentLeft, alignment: defaultAlignment }));
      continue;
    }
    if (node.tag === "li") {
      const runs = await inlineRuns(node.children, page, ctx, options);
      const indent = paragraphIndent(node);
      output.push(
        baseParagraph(page, {
          children: withFloats(runs),
          alignment: alignmentOf(node) ?? defaultAlignment,
          shading: paragraphShading(node),
          indentLeft: indent.left ?? indentLeft,
          indentRight: indent.right,
          hanging: indent.hanging,
          firstLine: indent.firstLine,
          ...paragraphTypography(node),
        }),
      );
      continue;
    }
    // Generic containers (div, section, article, ...): recurse when they
    // contain block children, otherwise treat as a paragraph of inline text.
    if (node.children.some((child) => isBlockTag(child.tag))) {
      output.push(
        ...(await convertBlocks(node.children, page, ctx, options, indentLeft, defaultAlignment)),
      );
    } else if (hasInlineContent(node.children)) {
      const runs = await inlineRuns(node.children, page, ctx, options);
      const indent = paragraphIndent(node);
      output.push(
        baseParagraph(page, {
          children: withFloats(runs),
          alignment: alignmentOf(node) ?? defaultAlignment,
          shading: paragraphShading(node),
          ...(paragraphBorders(node) ? { border: paragraphBorders(node) } : {}),
          indentLeft: indent.left ?? indentLeft,
          indentRight: indent.right,
          hanging: indent.hanging,
          firstLine: indent.firstLine,
          ...(paragraphTabStops(node) ? { tabStops: paragraphTabStops(node) } : {}),
          ...paragraphTypography(node),
        }),
      );
    }
  }
  await flushInline();
  flushFloats();
  return output;
}

/** Converts resolved rich text HTML into DOCX paragraphs/tables, including page breaks, lists, tables, and images. */
export async function richTextHtmlToDocx(
  html: string,
  page: PageConfig,
  options?: RichTextDocxOptions,
): Promise<DocxBlock[]> {
  if (!html.trim()) return [];
  const parsed = parseHtml(html);
  const ctx: RenderContext = { imageCache: new Map(), orderedListInstance: 0 };
  const blocks = await convertBlocks(parsed.children, page, ctx, options, 0);
  return blocks.length > 0 ? blocks : [baseParagraph(page, { children: [] })];
}
