import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import {
  DEFAULT_PAGE,
  PAPER_MM,
  type PageConfig,
  type PaperSize,
} from "@/lib/documents/types";
import { newId } from "@/lib/documents/blocks";
import { saveImportedImage } from "./storage";
import type {
  ConvertedDocument,
  PdfBlockData,
  PdfImageData,
  PdfLineData,
  PdfPageData,
  PdfRuleData,
  PdfSpanData,
  PdfTableData,
} from "./types";

export interface PdfConvertOptions {
  fileName?: string;
}

interface PdfExtractResponse {
  pages: PdfPageData[];
  title?: string;
}

interface RunStyle {
  family: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  superscript: boolean;
  subscript: boolean;
}

interface PageParagraph {
  kind: "paragraph";
  bbox: [number, number, number, number];
  lines: PdfLineData[];
}

interface PdfListEntry {
  ordered: boolean;
  start: number;
  level: number;
  html: string;
}

interface PdfListItemNode {
  html: string;
  children: PdfListBlock[];
}

interface PdfListBlock {
  ordered: boolean;
  start?: number;
  items: PdfListItemNode[];
}

const STANDALONE_BULLET_PATTERN = /^[•▪◦●○■□◆◇➢➤✓✔➔→»∙·]$/u;
const LIST_MARKER_PREFIX =
  /^(\s*)([•▪◦●○■□◆◇➢➤✓✔➔→»*\-–—]|\d{1,3}[.)]|[a-zA-Z][.)])\s+/u;

interface PageImage {
  kind: "image";
  bbox: [number, number, number, number];
  block: PdfImageData;
}

interface PageTable {
  kind: "table";
  bbox: [number, number, number, number];
  block: PdfTableData;
}

interface PageRule {
  kind: "rule";
  bbox: [number, number, number, number];
  block: PdfRuleData;
}

type PageItem = PageParagraph | PageImage | PageTable | PageRule;

const FONT_ALIASES: Array<[RegExp, string]> = [
  [/^timesnewroman/i, "Times New Roman"],
  [/^times/i, "Times New Roman"],
  [/^arialnarrow/i, "Arial Narrow"],
  [/^arial.*narrow/i, "Arial Narrow"],
  [/^arial/i, "Arial"],
  [/^helvetica/i, "Arial"],
  [/^liberationsans/i, "Arial"],
  [/^courier/i, "Courier New"],
  [/^liberationmono/i, "Courier New"],
  [/^calibri/i, "Calibri"],
  [/^cambria/i, "Cambria"],
  [/^georgia/i, "Georgia"],
  [/^verdana/i, "Verdana"],
  [/^tahoma/i, "Tahoma"],
  [/^garamond/i, "Garamond"],
  [/^liberationserif/i, "Liberation Serif"],
  [/^dejavusans/i, "DejaVu Sans"],
  [/^dejavuserif/i, "DejaVu Serif"],
];

const LIST_MARKER_PATTERN =
  /^(?:[•▪◦●○■□◆◇➢➤✓✔➔→»*\-–—]|\d{1,3}[.)]|[a-zA-Z][.)])\s+/;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, step = 1): number {
  return Math.round(value / step) * step;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/'/g, "&#39;");
}

function normalizeColor(value: string | undefined): string {
  if (value && /^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  return "#000000";
}

function cleanFontFamily(rawFont: string): string {
  let name = rawFont.trim().replace(/^[A-Z]{6}\+/, "");
  name = name.replace(/,/g, "-");
  const lower = name.toLowerCase();
  for (const [pattern, mapped] of FONT_ALIASES) {
    if (pattern.test(lower)) return mapped;
  }
  name = name.split(/[-_]/)[0] ?? name;
  name = name.replace(/(PSMT|MT|PS)$/i, "");
  return name.trim() || "Arial";
}

function runStyle(span: PdfSpanData): RunStyle {
  const fontLower = span.font.toLowerCase();
  const bold = Boolean(span.flags & 16) || /bold|black|heavy|semibold|demi/.test(fontLower);
  const italic = Boolean(span.flags & 2) || /italic|oblique/.test(fontLower);
  const superscript = Boolean(span.flags & 1);
  return {
    family: cleanFontFamily(span.font),
    size: roundTo(span.size, 0.5),
    bold,
    italic,
    color: normalizeColor(span.color),
    superscript,
    subscript: false,
  };
}

function styleSignature(style: RunStyle): string {
  return [
    style.family.toLowerCase(),
    style.size.toFixed(1),
    style.bold ? "b" : "",
    style.italic ? "i" : "",
    style.color,
  ].join("|");
}

function lineText(line: PdfLineData): string {
  return line.spans.map((span) => span.text).join("");
}

function dominantSpan(line: PdfLineData): PdfSpanData {
  let best = line.spans[0];
  if (!best) {
    return {
      text: "",
      font: "Arial",
      size: 12,
      flags: 0,
      color: "#000000",
      bbox: line.bbox,
    };
  }
  let bestLength = -1;
  for (const span of line.spans) {
    if (span.text.length > bestLength) {
      best = span;
      bestLength = span.text.length;
    }
  }
  return best;
}

function dominantStyle(line: PdfLineData): RunStyle {
  return runStyle(dominantSpan(line));
}

function lineCenterX(line: PdfLineData): number {
  return (line.bbox[0] + line.bbox[2]) / 2;
}

function isCenteredLine(line: PdfLineData, pageWidth: number): boolean {
  return (
    Math.abs(lineCenterX(line) - pageWidth / 2) <= Math.max(8, pageWidth * 0.035) &&
    line.bbox[0] > pageWidth * 0.09 &&
    line.bbox[2] - line.bbox[0] < pageWidth * 0.9
  );
}

function lineTop(line: PdfLineData): number {
  return line.bbox[1];
}

function lineBottom(line: PdfLineData): number {
  return line.bbox[3];
}

function mergeBoxes(boxes: Array<[number, number, number, number]>): [number, number, number, number] {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const box of boxes) {
    x0 = Math.min(x0, box[0]);
    y0 = Math.min(y0, box[1]);
    x1 = Math.max(x1, box[2]);
    y1 = Math.max(y1, box[3]);
  }
  return [
    Number.isFinite(x0) ? x0 : 0,
    Number.isFinite(y0) ? y0 : 0,
    Number.isFinite(x1) ? x1 : 0,
    Number.isFinite(y1) ? y1 : 0,
  ];
}

function pageTextBounds(page: PdfPageData): { left: number; right: number } {
  const lines = page.blocks.filter((block): block is PdfLineData => block.kind === "line");
  if (lines.length === 0) return { left: 0, right: page.width };
  const left = Math.min(...lines.map((line) => line.bbox[0]));
  const right = Math.max(...lines.map((line) => line.bbox[2]));
  return { left, right };
}

function canJoinLines(
  current: PdfLineData[],
  nextLine: PdfLineData,
  pageWidth: number,
): boolean {
  const previous = current[current.length - 1];
  if (!previous) return true;
  const previousRaw = lineText(previous);
  const nextRaw = lineText(nextLine);
  if (/ {3,}/.test(previousRaw) || / {3,}/.test(nextRaw)) return false;
  const previousText = previousRaw.trim();
  const nextText = nextRaw.trim();
  if (
    /[:.;]$/.test(previousText) &&
    /^(?:\d{1,3}|[a-zA-Z])[.)](?!\s)/.test(nextText)
  ) {
    return false;
  }
  const previousIsList = LIST_MARKER_PATTERN.test(previousText);
  const nextIsList = LIST_MARKER_PATTERN.test(nextText);
  if (nextIsList) return false;

  const prevStyle = dominantStyle(previous);
  const nextStyle = dominantStyle(nextLine);
  if (styleSignature(prevStyle) !== styleSignature(nextStyle)) return false;

  const maxSize = Math.max(prevStyle.size, nextStyle.size, 1);
  const gap = lineTop(nextLine) - lineBottom(previous);
  if (gap < -maxSize * 0.5 || gap > maxSize * 1.35) return false;
  const previousBaseline = previous.baseline ?? previous.bbox[3];
  const nextBaseline = nextLine.baseline ?? nextLine.bbox[3];
  const baselineGap = nextBaseline - previousBaseline;
  if (baselineGap <= 0 || baselineGap > maxSize * 2.35) return false;

  const nextIndent = nextLine.bbox[0] - previous.bbox[0];
  if (previousIsList) {
    return nextIndent >= 4 && nextIndent <= maxSize * 4;
  }

  const leftDiff = Math.abs(nextLine.bbox[0] - previous.bbox[0]);
  const rightDiff = Math.abs(nextLine.bbox[2] - previous.bbox[2]);
  if (leftDiff <= Math.max(4, maxSize * 0.45)) return true;
  if (isCenteredLine(previous, pageWidth) && isCenteredLine(nextLine, pageWidth)) return true;
  if (rightDiff <= Math.max(4, maxSize * 0.45)) {
    const centerDiff = Math.abs(lineCenterX(previous) - lineCenterX(nextLine));
    if (!isCenteredLine(previous, pageWidth) && centerDiff > maxSize) return true;
  }
  return false;
}

function mergeSameBaselineLines(blocks: PdfBlockData[]): PdfBlockData[] {
  const merged: PdfBlockData[] = [];
  for (const block of blocks) {
    if (block.kind !== "line") {
      merged.push(block);
      continue;
    }
    const tolerance = Math.max(1.5, dominantStyle(block).size * 0.2);
    let target: PdfLineData | undefined;
    for (let index = merged.length - 1; index >= 0; index -= 1) {
      const candidate = merged[index];
      if (candidate.kind !== "line") break;
      if (Math.abs(candidate.baseline! - block.baseline!) <= tolerance) {
        target = candidate;
        break;
      }
      if (candidate.bbox[1] < block.bbox[1] - 30) break;
    }
    if (!target) {
      merged.push({ ...block, spans: [...block.spans] });
      continue;
    }
    const spans = [...target.spans, ...block.spans].sort(
      (left, right) => left.bbox[0] - right.bbox[0],
    );
    const withGaps: PdfSpanData[] = [];
    for (const span of spans) {
      const previous = withGaps[withGaps.length - 1];
      if (previous) {
        const gap = span.bbox[0] - previous.bbox[2];
        const baseSize = Math.max(6, Math.min(previous.size || 10, span.size || 10));
        if (gap > Math.max(1.5, baseSize * 0.28)) {
          const count = clamp(Math.round(gap / (baseSize * 0.28)), 1, 48);
          withGaps.push({
            text: " ".repeat(count),
            font: previous.font,
            size: previous.size,
            flags: 0,
            color: previous.color,
            bbox: [previous.bbox[2], previous.bbox[1], span.bbox[0], previous.bbox[3]],
          });
        }
      }
      withGaps.push(span);
    }
    target.spans = withGaps;
    target.bbox = mergeBoxes([target.bbox, block.bbox]);
  }
  return merged.sort((first, second) => {
    if (Math.abs(first.bbox[1] - second.bbox[1]) > 2) return first.bbox[1] - second.bbox[1];
    return first.bbox[0] - second.bbox[0];
  });
}

function mergeStandaloneBulletLines(blocks: PdfBlockData[]): PdfBlockData[] {
  const merged: PdfBlockData[] = [];
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block.kind === "line" && STANDALONE_BULLET_PATTERN.test(lineText(block).trim())) {
      const next = blocks[index + 1];
      if (next?.kind === "line") {
        const bulletHeight = Math.max(1, block.bbox[3] - block.bbox[1]);
        const nextHeight = Math.max(1, next.bbox[3] - next.bbox[1]);
        const overlap =
          Math.min(block.bbox[3], next.bbox[3]) - Math.max(block.bbox[1], next.bbox[1]);
        const xGap = next.bbox[0] - block.bbox[0];
        if (
          overlap >= Math.min(bulletHeight, nextHeight) * 0.35 &&
          xGap > 2 &&
          xGap <= Math.max(36, nextHeight * 3)
        ) {
          const dominant = dominantSpan(next);
          const markerSpan: PdfSpanData = {
            text: "• ",
            font: dominant.font,
            size: dominant.size,
            flags: 0,
            color: dominant.color,
            bbox: [block.bbox[0], block.bbox[1], block.bbox[2], block.bbox[3]],
          };
          merged.push({
            kind: "line",
            bbox: [
              Math.min(block.bbox[0], next.bbox[0]),
              Math.min(block.bbox[1], next.bbox[1]),
              Math.max(block.bbox[2], next.bbox[2]),
              Math.max(block.bbox[3], next.bbox[3]),
            ],
            baseline: next.baseline,
            spans: [markerSpan, ...next.spans],
          });
          index += 1;
          continue;
        }
      }
    }
    merged.push(block);
  }
  return merged;
}

function groupPageItems(
  page: PdfPageData,
  imageMap: Map<PdfImageData, PageImage>,
): PageItem[] {
  const items: PageItem[] = [];
  let currentLines: PdfLineData[] = [];

  const flushLines = () => {
    if (currentLines.length === 0) return;
    const bbox = mergeBoxes(currentLines.map((line) => line.bbox));
    items.push({ kind: "paragraph", bbox, lines: currentLines });
    currentLines = [];
  };

  for (const block of page.blocks as PdfBlockData[]) {
    if (block.kind === "line") {
      if (!currentLines.length || canJoinLines(currentLines, block, page.width)) {
        currentLines.push(block);
      } else {
        flushLines();
        currentLines.push(block);
      }
      continue;
    }
    flushLines();
    if (block.kind === "table") {
      items.push({ kind: "table", bbox: block.bbox, block });
    } else if (block.kind === "rule") {
      items.push({ kind: "rule", bbox: block.bbox, block });
    } else if (block.kind === "image") {
      const mapped = imageMap.get(block);
      if (mapped) items.push(mapped);
    }
  }
  flushLines();
  return items.sort((first, second) => {
    if (Math.abs(first.bbox[1] - second.bbox[1]) > 2) return first.bbox[1] - second.bbox[1];
    return first.bbox[0] - second.bbox[0];
  });
}

function renderSpanHtml(
  text: string,
  style: RunStyle,
  base: { family: string; size: number; color: string },
): string {
  if (!text) return "";
  let html = escapeHtml(text);
  if (style.superscript) html = `<sup>${html}</sup>`;
  if (style.subscript) html = `<sub>${html}</sub>`;
  if (style.italic) html = `<em>${html}</em>`;
  if (style.bold) html = `<strong>${html}</strong>`;
  const styles: string[] = [];
  if (style.family.toLowerCase() !== base.family.toLowerCase()) {
    styles.push(`font-family:'${escapeAttr(style.family)}'`);
  }
  if (Math.abs(style.size - base.size) > 0.2) {
    styles.push(`font-size:${style.size}pt`);
  }
  if (style.color !== base.color) {
    styles.push(`color:${style.color}`);
  }
  if (styles.length > 0) html = `<span style="${styles.join(";")}">${html}</span>`;
  return html;
}

function lineHtml(
  line: PdfLineData,
  base: { family: string; size: number; color: string },
): string {
  const lineSize = dominantSpan(line).size;
  return line.spans
    .map((span) => {
      const style = runStyle(span);
      if (!style.superscript && span.size <= lineSize * 0.74 && span.text.trim().length <= 8) {
        style.subscript = true;
      }
      return renderSpanHtml(span.text, style, base);
    })
    .join("");
}

function paragraphInlineHtml(
  paragraph: PageParagraph,
  base: { family: string; size: number; color: string },
): string {
  let html = "";
  for (let index = 0; index < paragraph.lines.length; index += 1) {
    const line = paragraph.lines[index];
    if (index > 0) {
      const previous = paragraph.lines[index - 1];
      const previousText = lineText(previous);
      const nextText = lineText(line);
      const needsSpace = !/\s$/.test(previousText) && !/^\s/.test(nextText);
      const hyphenated = /-$/.test(previousText.trimEnd());
      if (needsSpace && !hyphenated) html += " ";
    }
    html += lineHtml(line, base);
  }
  return html;
}

function trimLineStart(line: PdfLineData, count: number): PdfLineData {
  let remaining = count;
  const spans: PdfSpanData[] = [];
  for (const span of line.spans) {
    if (remaining > 0) {
      if (span.text.length <= remaining) {
        remaining -= span.text.length;
        continue;
      }
      spans.push({ ...span, text: span.text.slice(remaining) });
      remaining = 0;
    } else {
      spans.push(span);
    }
  }
  return { ...line, spans };
}

function parseListMarker(paragraph: PageParagraph): {
  ordered: boolean;
  start: number;
  prefixLength: number;
} | null {
  const raw = lineText(paragraph.lines[0]);
  if (/ {3,}/.test(raw)) return null;
  const match = LIST_MARKER_PREFIX.exec(raw);
  if (!match) return null;
  const marker = match[2];
  const ordered = /^(?:\d{1,3}|[a-zA-Z])[.)]$/.test(marker);
  const numericStart = ordered && /^\d/.test(marker) ? parseInt(marker, 10) : 1;
  return {
    ordered,
    start: Number.isFinite(numericStart) ? numericStart : 1,
    prefixLength: match[0].length,
  };
}

function listItemHtml(
  paragraph: PageParagraph,
  prefixLength: number,
  base: { family: string; size: number; color: string },
): string {
  const lines = paragraph.lines.map((line, index) =>
    index === 0 ? trimLineStart(line, prefixLength) : line,
  );
  return paragraphInlineHtml({ ...paragraph, lines }, base);
}

function renderListBlock(block: PdfListBlock): string {
  const tag = block.ordered ? "ol" : "ul";
  const start = block.ordered && block.start && block.start !== 1 ? ` start="${block.start}"` : "";
  const items = block.items
    .map((item) => `<li>${item.html}${item.children.map(renderListBlock).join("")}</li>`)
    .join("");
  return `<${tag}${start}>${items}</${tag}>`;
}

function renderListEntries(entries: PdfListEntry[]): string {
  const root: PdfListBlock[] = [];
  const stack: Array<{ level: number; block: PdfListBlock }> = [];
  const makeBlock = (entry: PdfListEntry): PdfListBlock => ({
    ordered: entry.ordered,
    start: entry.ordered ? entry.start : undefined,
    items: [],
  });

  for (const entry of entries) {
    let level = Math.max(0, entry.level);
    if (stack.length > 0) {
      level = Math.min(level, stack[stack.length - 1].level + 1);
    }
    while (stack.length > 0 && stack[stack.length - 1].level > level) {
      stack.pop();
    }
    const top = stack[stack.length - 1];
    if (!top) {
      const block = makeBlock(entry);
      root.push(block);
      stack.push({ level, block });
    } else if (top.level < level) {
      const block = makeBlock(entry);
      const last = top.block.items[top.block.items.length - 1];
      if (last) last.children.push(block);
      else root.push(block);
      stack.push({ level, block });
    } else if (top.block.ordered !== entry.ordered) {
      stack.pop();
      const parent = stack[stack.length - 1];
      const block = makeBlock(entry);
      if (!parent) {
        root.push(block);
      } else {
        const last = parent.block.items[parent.block.items.length - 1];
        if (last) last.children.push(block);
        else root.push(block);
      }
      stack.push({ level, block });
    }
    stack[stack.length - 1].block.items.push({ html: entry.html, children: [] });
  }
  return root.map(renderListBlock).join("");
}

function paragraphFontMetrics(
  paragraph: PageParagraph,
): { size: number; lineHeight: number; signature: string } {
  const weights = new Map<string, { size: number; weight: number; style: RunStyle }>();
  for (const line of paragraph.lines) {
    for (const span of line.spans) {
      const style = runStyle(span);
      const signature = styleSignature(style);
      const entry = weights.get(signature) ?? { size: style.size, weight: 0, style };
      entry.weight += span.text.trim().length || span.text.length;
      weights.set(signature, entry);
    }
  }
  let best = { size: 11, weight: -1, style: null as RunStyle | null, signature: "" };
  for (const [signature, entry] of weights) {
    if (entry.weight > best.weight) {
      best = { size: entry.size, weight: entry.weight, style: entry.style, signature };
    }
  }
  const size = best.size || 11;
  let lineHeight = 1.2;
  if (paragraph.lines.length > 1) {
    const ratios: number[] = [];
    for (let index = 1; index < paragraph.lines.length; index += 1) {
      const previous = paragraph.lines[index - 1];
      const current = paragraph.lines[index];
      const prevBase = previous.baseline ?? previous.bbox[3];
      const currBase = current.baseline ?? current.bbox[3];
      const ratio = (currBase - prevBase) / size;
      if (ratio >= 0.85 && ratio <= 3.2) ratios.push(ratio);
    }
    if (ratios.length > 0) {
      ratios.sort((a, b) => a - b);
      lineHeight = clamp(roundTo(ratios[Math.floor(ratios.length / 2)] ?? 1.2, 0.05), 1, 3);
    }
  }
  return { size, lineHeight, signature: best.signature };
}

function paragraphAlignment(
  paragraph: PageParagraph,
  page: PdfPageData,
  bounds: { left: number; right: number },
): "left" | "center" | "right" | "justify" {
  const bbox = paragraph.bbox;
  const width = bbox[2] - bbox[0];
  const contentWidth = Math.max(1, bounds.right - bounds.left);
  const centered = paragraph.lines.every((line) => isCenteredLine(line, page.width));
  if (centered && width < contentWidth * 0.88) return "center";
  if (
    paragraph.lines.length === 1 &&
    Math.abs(lineCenterX(paragraph.lines[0]) - page.width / 2) <= Math.max(6, page.width * 0.025) &&
    width < contentWidth * 0.88 &&
    bbox[0] > bounds.left + 10
  ) {
    return "center";
  }
  if (
    Math.abs(bbox[2] - bounds.right) <= 6 &&
    bbox[0] > bounds.left + Math.max(18, width * 0.25)
  ) {
    return "right";
  }
  return "left";
}

function detectHeadingLevel(
  paragraph: PageParagraph,
  baseSize: number,
  alignment: "left" | "center" | "right" | "justify",
): number | null {
  if (paragraph.lines.length > 2) return null;
  const text = paragraph.lines.map(lineText).join(" ").trim();
  if (!text || text.length > 160) return null;
  const metrics = paragraphFontMetrics(paragraph);
  const dominant = runStyle(dominantSpan(paragraph.lines[0]));
  const ratio = metrics.size / Math.max(1, baseSize);
  if (!dominant.bold && ratio < 1.35) return null;
  if (ratio < 1.12) return null;
  if (alignment === "left" && paragraph.lines.length > 1 && ratio < 1.45) return null;
  if (ratio >= 1.65) return 1;
  if (ratio >= 1.3) return 2;
  return 3;
}

function tableBlockHtml(table: PdfTableData): string {
  const rows = table.rows
    .map((row) => {
      const cells = row
        .map((cell) => {
          const content = cell
            .split(/\r?\n/)
            .map((line) => escapeHtml(line))
            .join("<br>");
          return `<td style="border:1px solid #444;padding:4px 6px;vertical-align:top"><p style="margin:0">${content || "<br>"}</p></td>`;
        })
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");
  return `<table style="width:100%;border-collapse:collapse;margin:6pt 0"><tbody>${rows}</tbody></table>`;
}

function imageBlockHtml(
  image: PdfImageData,
  url: string,
  page: PdfPageData,
  floatLeft = false,
): string {
  const pxPerPt = 96 / 72;
  const widthPx = Math.max(1, Math.round((image.bbox[2] - image.bbox[0]) * pxPerPt));
  const heightPx = Math.max(1, Math.round((image.bbox[3] - image.bbox[1]) * pxPerPt));
  const center = (image.bbox[0] + image.bbox[2]) / 2;
  const align: "left" | "center" | "right" =
    Math.abs(center - page.width / 2) <= Math.max(10, page.width * 0.06)
      ? "center"
      : image.bbox[0] > page.width * 0.25
        ? "right"
        : "left";
  const styles = [
    "display:block",
    "max-width:100%",
    `width:${widthPx}px`,
    `height:${heightPx}px`,
    "border-radius:4px",
    floatLeft
      ? "float:left;margin:10px 26px 6px 0"
      : align === "center"
        ? "margin:6px auto"
        : align === "right"
          ? "margin:6px 0 6px auto"
          : "margin:6px auto 6px 0",
  ];
  const attrs = [
    `src="${escapeAttr(url)}"`,
    `alt="${escapeAttr("Gambar impor")}"`,
    `style="${styles.join(";")}"`,
    `width="${widthPx}"`,
    `height="${heightPx}"`,
  ];
  if (floatLeft) attrs.push(`data-wrap="square"`);
  else if (align !== "left") attrs.push(`data-align="${align}"`);
  return `<img ${attrs.join(" ")}>`;
}

function ruleHtml(rule: PdfRuleData, gapAfter: number): string {
  const thickness = Math.max(1, (rule.thickness ?? 1) * (96 / 72));
  const color = normalizeColor(rule.color);
  const double = (rule.thickness ?? 1) >= 4;
  const line = `${rule.thickness && rule.thickness >= 1.5 ? 2 : 1}px solid ${color}`;
  const inner = Math.max(0, Math.round(thickness - (double ? 4 : 0)));
  const marginBottom = gapAfter > 1.5 ? clamp(roundTo(gapAfter * 0.8, 0.5), 0, 36) : 0;
  const styles = [
    `border-top:${line}`,
    double ? `border-bottom:${line}` : "",
    `height:${inner}px`,
    "line-height:0",
    "font-size:0",
    marginBottom > 0 ? `margin:0 0 ${marginBottom}pt` : "margin:0",
  ].filter(Boolean);
  return `<p style="${styles.join(";")}"></p>`;
}

function imageRowHtml(
  images: PdfImageData[],
  urls: string[],
): string | null {
  if (images.length === 0 || images.length !== urls.length) return null;
  const pxPerPt = 96 / 72;
  const cells = images.map((image, index) => {
    const width = Math.max(1, Math.round((image.bbox[2] - image.bbox[0]) * pxPerPt));
    const height = Math.max(1, Math.round((image.bbox[3] - image.bbox[1]) * pxPerPt));
    const cellWidth = Math.max(1, Math.round(100 / images.length));
    return `<td style="border:none;padding:0;width:${cellWidth}%;text-align:center;vertical-align:bottom"><img src="${escapeAttr(urls[index]!)}" alt="Gambar impor" style="display:block;max-width:100%;width:${width}px;height:${height}px;border-radius:4px;margin:0 auto" width="${width}" height="${height}"></td>`;
  });
  return `<table style="width:100%;border-collapse:collapse;margin:6px 0"><tbody><tr>${cells.join("")}</tr></tbody></table>`;
}

function mostCommon<T>(entries: Array<{ value: T; weight: number }>, fallback: T): T {
  const totals = new Map<T, number>();
  for (const entry of entries) {
    totals.set(entry.value, (totals.get(entry.value) ?? 0) + entry.weight);
  }
  let best = fallback;
  let bestWeight = -1;
  for (const [value, weight] of totals) {
    if (weight > bestWeight) {
      best = value;
      bestWeight = weight;
    }
  }
  return best;
}

function detectPageConfig(pages: PdfPageData[], lineHeight: number): PageConfig {
  const first = pages[0];
  const widthMm = first.width * (25.4 / 72);
  const heightMm = first.height * (25.4 / 72);
  const orientation: "portrait" | "landscape" = first.width > first.height ? "landscape" : "portrait";
  const shortMm = Math.min(widthMm, heightMm);
  const longMm = Math.max(widthMm, heightMm);

  let paper: PaperSize = "A4";
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [key, size] of Object.entries(PAPER_MM) as Array<
    [PaperSize, { width: number; height: number }]
  >) {
    const distance = Math.abs(size.width - shortMm) + Math.abs(size.height - longMm);
    if (distance < bestDistance) {
      bestDistance = distance;
      paper = key;
    }
  }

  const boxes: Array<[number, number, number, number]> = [];
  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.kind === "rule") continue;
      if (block.kind === "image") {
        const width = block.bbox[2] - block.bbox[0];
        const height = block.bbox[3] - block.bbox[1];
        if (width >= page.width * 0.98 && height >= page.height * 0.98) continue;
      }
      boxes.push(block.bbox);
    }
  }
  const refWidth = first.width;
  const refHeight = first.height;
  const mm = (value: number) => value * (25.4 / 72);
  let margins = { ...DEFAULT_PAGE.margins };
  if (boxes.length > 0) {
    const union = mergeBoxes(boxes);
    const left = clamp(roundTo(mm(union[0]), 0.5), 5, 60);
    const top = clamp(roundTo(mm(union[1]), 0.5), 5, 60);
    const rawRight = mm(refWidth - union[2]);
    const rawBottom = mm(refHeight - union[3]);
    const right = rawRight > 45 ? DEFAULT_PAGE.margins.right : clamp(roundTo(rawRight, 0.5), 5, 60);
    const bottom =
      rawBottom > 45 ? DEFAULT_PAGE.margins.bottom : clamp(roundTo(rawBottom, 0.5), 5, 60);
    margins = { top, left, right, bottom };
  }

  return {
    ...DEFAULT_PAGE,
    paper,
    orientation,
    margins,
    fontFamily: DEFAULT_PAGE.fontFamily,
    fontSize: DEFAULT_PAGE.fontSize,
    lineHeight,
  };
}

function validateImportedPage(page: PageConfig, base: { family: string; size: number }): PageConfig {
  return {
    ...page,
    fontFamily: base.family || DEFAULT_PAGE.fontFamily,
    fontSize: clamp(roundTo(base.size, 0.5), 7, 24),
  };
}

function estimateLineHeight(pages: PdfPageData[]): number {
  const ratios: number[] = [];
  for (const page of pages) {
    const lines = page.blocks.filter((block): block is PdfLineData => block.kind === "line");
    for (let index = 1; index < lines.length; index += 1) {
      const previous = lines[index - 1];
      const current = lines[index];
      const prevStyle = dominantStyle(previous);
      const currentStyle = dominantStyle(current);
      if (styleSignature(prevStyle) !== styleSignature(currentStyle)) continue;
      if (Math.abs(current.bbox[0] - previous.bbox[0]) > 4) continue;
      const prevBaseline = previous.baseline ?? previous.bbox[3];
      const currBaseline = current.baseline ?? current.bbox[3];
      const ratio = (currBaseline - prevBaseline) / Math.max(1, prevStyle.size, currentStyle.size);
      if (ratio >= 0.95 && ratio <= 2.4) ratios.push(ratio);
    }
  }
  if (ratios.length === 0) return 1.2;
  ratios.sort((a, b) => a - b);
  return clamp(roundTo(ratios[Math.floor(ratios.length / 2)] ?? 1.2, 0.05), 1, 3);
}

function extractWithPython(buffer: Buffer): Promise<PdfExtractResponse> {
  const scriptPath = path.join(
    process.cwd(),
    "src",
    "features",
    "documents-import",
    "pdf_extract.py",
  );
  const preferred = process.env.PDF_PYTHON?.trim();
  const candidates = preferred ? [preferred] : ["python", "python3", "py"];
  const errors: Array<NodeJS.ErrnoException | Error> = [];
  let hasNonMissingError = false;

  const runCandidate = (command: string) =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(command, [scriptPath], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      const chunks: Buffer[] = [];
      let stderr = "";
      let totalBytes = 0;
      let settled = false;
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      const timer = setTimeout(() => {
        child.kill();
        fail(new Error("Ekstraksi PDF melebihi batas waktu."));
      }, 120_000);

      child.stdout.on("data", (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > 80 * 1024 * 1024) {
          child.kill();
          fail(new Error("Ukuran hasil ekstraksi PDF terlalu besar."));
          return;
        }
        chunks.push(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < 4000) stderr += chunk.toString("utf8");
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        fail(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (settled) return;
        if (code === 0) {
          settled = true;
          resolve(Buffer.concat(chunks).toString("utf8"));
        } else {
          fail(new Error(stderr.trim() || `Ekstraksi PDF gagal (kode ${code ?? "?"}).`));
        }
      });
      child.stdin.on("error", () => {});
      child.stdin.end(buffer);
    });

  return (async () => {
    for (const candidate of candidates) {
      try {
        const output = await runCandidate(candidate);
        const parsed = JSON.parse(output) as PdfExtractResponse;
        if (!parsed || !Array.isArray(parsed.pages)) {
          throw new Error("Format hasil ekstraksi PDF tidak dikenal.");
        }
        return parsed;
      } catch (error) {
        const typed = error as NodeJS.ErrnoException;
        if (typed.code === "ENOENT") {
          errors.push(typed);
          continue;
        }
        hasNonMissingError = true;
        errors.push(error instanceof Error ? error : new Error(String(error)));
      }
    }
    if (hasNonMissingError) {
      const firstReal = errors.find((error) => (error as NodeJS.ErrnoException).code !== "ENOENT");
      throw firstReal ?? errors[errors.length - 1] ?? new Error("Ekstraksi PDF gagal.");
    }
    const unavailable = new Error("Python tidak tersedia untuk ekstraksi PDF.") as NodeJS.ErrnoException;
    unavailable.code = "PYTHON_UNAVAILABLE";
    throw unavailable;
  })();
}

// Minimal type for the pdfjs fallback without pulling DOM-heavy types into the server bundle.
interface PdfJsTextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
  fontName?: string;
  hasEOL?: boolean;
}

interface PdfJsModule {
  getDocument: (options: Record<string, unknown>) => {
    promise: Promise<{
      numPages: number;
      getPage: (pageNumber: number) => Promise<{
        getViewport: (options: { scale: number }) => { width: number; height: number };
        getTextContent: () => Promise<{
          items: PdfJsTextItem[];
          styles?: Record<string, { fontFamily?: string }>;
        }>;
      }>;
      destroy: () => Promise<void>;
    }>;
  };
}

async function extractWithPdfJs(buffer: Buffer): Promise<PdfExtractResponse> {
  const moduleName = "pdfjs-dist/legacy/build/pdf.mjs";
  const pdfjs = (await import(/* webpackIgnore: true */ moduleName)) as PdfJsModule;
  const document = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
  }).promise;

  const pages: PdfPageData[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const lines: PdfLineData[] = [];
      interface FallbackLine {
        y: number;
        spans: PdfSpanData[];
        x0: number;
        x1: number;
      }
      let current: FallbackLine | null = null;
      const flush = () => {
        if (!current || current.spans.length === 0) {
          current = null;
          return;
        }
        const y = current.y;
        lines.push({
          kind: "line",
          bbox: [current.x0, y - 10, current.x1, y + 3],
          baseline: y,
          spans: current.spans,
        });
        current = null;
      };
      for (const item of content.items) {
        const text = typeof item.str === "string" ? item.str : "";
        if (!text.trim()) {
          if (item.hasEOL) flush();
          continue;
        }
        const transform = item.transform ?? [1, 0, 0, 1, 0, 0];
        const x = transform[4] ?? 0;
        const y = viewport.height - (transform[5] ?? 0);
        const width = item.width ?? Math.max(1, text.length * 5);
        const height = item.height ?? 11;
        if (current && Math.abs(current.y - y) > Math.max(2, height * 0.4)) flush();
        if (!current) {
          current = { y, spans: [], x0: x, x1: x + width };
        }
        current.x0 = Math.min(current.x0, x);
        current.x1 = Math.max(current.x1, x + width);
        const style = content.styles?.[item.fontName ?? ""] ?? {};
        const fontName = style.fontFamily || item.fontName || "Arial";
        const lower = fontName.toLowerCase();
        const bold = /bold|black|heavy/.test(lower);
        const italic = /italic|oblique/.test(lower);
        const flags = (bold ? 16 : 0) | (italic ? 2 : 0);
        current.spans.push({
          text,
          font: fontName,
          size: height || 11,
          flags,
          color: "#000000",
          bbox: [x, y - height, x + width, y + 2],
        });
        if (item.hasEOL) flush();
      }
      flush();
      pages.push({ width: viewport.width, height: viewport.height, blocks: lines });
    }
  } finally {
    await document.destroy().catch(() => {});
  }
  return { pages, title: "" };
}

function countWords(html: string): number {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function promoteHeaderImages(page: PdfPageData): Set<PdfImageData> {
  const floating = new Set<PdfImageData>();
  for (const block of page.blocks) {
    if (block.kind !== "image") continue;
    const width = block.bbox[2] - block.bbox[0];
    const height = block.bbox[3] - block.bbox[1];
    if (block.bbox[1] > page.height * 0.35 || width > page.width * 0.4 || height > page.height * 0.35) {
      continue;
    }
    const overlapping = page.blocks.filter((candidate) => {
      if (candidate.kind !== "line") return false;
      const lineHeight = Math.max(1, candidate.bbox[3] - candidate.bbox[1]);
      const overlap =
        Math.min(candidate.bbox[3], block.bbox[3]) - Math.max(candidate.bbox[1], block.bbox[1]);
      return overlap >= lineHeight * 0.3 && candidate.bbox[0] > block.bbox[2] - 4;
    });
    if (overlapping.length === 0) continue;
    const imageIndex = page.blocks.indexOf(block);
    const firstLineIndex = page.blocks.indexOf(overlapping[0]);
    if (firstLineIndex >= 0 && firstLineIndex < imageIndex) {
      page.blocks.splice(imageIndex, 1);
      page.blocks.splice(firstLineIndex, 0, block);
    }
    floating.add(block);
  }
  return floating;
}

export async function convertPdfToDocument(
  buffer: Buffer,
  options: PdfConvertOptions = {},
): Promise<ConvertedDocument> {
  const warnings: string[] = [];
  let extracted: PdfExtractResponse;
  let usedFallback = false;
  try {
    extracted = await extractWithPython(buffer);
  } catch (error) {
    const typed = error as NodeJS.ErrnoException;
    if (typed.code !== "PYTHON_UNAVAILABLE") {
      const message = error instanceof Error ? error.message : String(error);
      if (/encrypted|password/i.test(message)) {
        throw new Error("PDF terenkripsi atau membutuhkan kata sandi sehingga tidak dapat diimpor.");
      }
      throw new Error(`PDF tidak dapat dibaca: ${message}`);
    }
    warnings.push(
      "Ekstraksi PDF lanjutan (PyMuPDF) tidak tersedia; gambar dan sebagian gaya mungkin tidak terbawa.",
    );
    try {
      extracted = await extractWithPdfJs(buffer);
      usedFallback = true;
    } catch {
      throw new Error(
        "PDF tidak dapat dibaca. Pastikan file valid, atau pasang Python dengan paket PyMuPDF untuk impor PDF lengkap.",
      );
    }
  }

  const pages = extracted.pages.filter((page) => page && page.width > 0 && page.height > 0);
  if (pages.length === 0) {
    throw new Error("PDF tidak memiliki halaman yang dapat dibaca.");
  }
  for (const page of pages) {
    page.blocks = page.blocks.filter(
      (block) => block.kind !== "line" || block.spans.length > 0,
    );
    page.blocks = mergeStandaloneBulletLines(page.blocks);
    page.blocks = mergeSameBaselineLines(page.blocks);
  }

  const weightFamilies: Array<{ value: string; weight: number }> = [];
  const weightSizes: Array<{ value: number; weight: number }> = [];
  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.kind !== "line") continue;
      for (const span of block.spans) {
        const weight = span.text.trim().length || span.text.length;
        if (weight <= 0) continue;
        weightFamilies.push({ value: cleanFontFamily(span.font), weight });
        weightSizes.push({ value: roundTo(span.size, 0.5), weight });
      }
    }
  }
  const baseFamily = mostCommon(weightFamilies, DEFAULT_PAGE.fontFamily);
  const baseSize = clamp(roundTo(mostCommon(weightSizes, 11), 0.5), 7, 24);
  const lineHeight = usedFallback ? 1.2 : estimateLineHeight(pages);
  const base = { family: baseFamily, size: baseSize, color: "#000000" };
  const pageConfig = validateImportedPage(detectPageConfig(pages, lineHeight), base);

  const imageCache = new Map<string, string>();
  const imageMap = new Map<PdfImageData, PageImage>();
  const imageUrls = new Map<PdfImageData, string>();
  let imageCount = 0;

  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.kind !== "image") continue;
      try {
        const bytes = Buffer.from(block.data, "base64");
        if (bytes.length === 0) continue;
        const hash = createHash("sha256").update(bytes).digest("hex");
        let url = imageCache.get(hash);
        if (!url) {
          const saved = await saveImportedImage(bytes, block.ext);
          if (!saved) {
            warnings.push(`Gambar ${block.ext.toUpperCase()} di dalam PDF tidak didukung.`);
            continue;
          }
          url = saved;
          imageCache.set(hash, url);
          imageCount += 1;
        }
        imageMap.set(block, { kind: "image", bbox: block.bbox, block });
        imageUrls.set(block, url);
      } catch {
        warnings.push("Sebagian gambar di dalam PDF gagal disimpan.");
      }
    }
  }

  const floatImages = new Set<PdfImageData>();
  for (const page of pages) {
    for (const block of promoteHeaderImages(page)) floatImages.add(block);
  }

  const htmlPages: string[] = [];
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const page = pages[pageIndex];
    const bounds = pageTextBounds(page);
    const items = groupPageItems(page, imageMap);
    if (items.length === 0) continue;
    const pieces: string[] = [];
    let itemIndex = 0;
    while (itemIndex < items.length) {
      const item = items[itemIndex];
      const next = items[itemIndex + 1];
      const gapAfter =
        next && next.bbox[1] >= item.bbox[3]
          ? Math.max(0, next.bbox[1] - item.bbox[3])
          : 0;

      if (item.kind === "table") {
        pieces.push(tableBlockHtml(item.block));
        itemIndex += 1;
        continue;
      }
      if (item.kind === "rule") {
        pieces.push(ruleHtml(item.block, gapAfter));
        itemIndex += 1;
        continue;
      }
      if (item.kind === "image") {
        const rowImages: PageImage[] = [item];
        const rowUrls: string[] = [];
        const resolvedFirst = imageUrls.get(item.block);
        if (resolvedFirst) rowUrls.push(resolvedFirst);
        let scan = itemIndex + 1;
        while (scan < items.length) {
          const candidate = items[scan];
          if (candidate.kind !== "image") break;
          const anchor = rowImages[0]!;
          const anchorHeight = Math.max(1, anchor.bbox[3] - anchor.bbox[1]);
          const candidateHeight = Math.max(1, candidate.bbox[3] - candidate.bbox[1]);
          const overlap =
            Math.min(anchor.bbox[3], candidate.bbox[3]) -
            Math.max(anchor.bbox[1], candidate.bbox[1]);
          if (overlap < Math.min(anchorHeight, candidateHeight) * 0.45) break;
          const resolvedCandidate = imageUrls.get(candidate.block);
          if (!resolvedCandidate) break;
          rowImages.push(candidate);
          rowUrls.push(resolvedCandidate);
          scan += 1;
        }
        if (rowImages.length > 1) {
          const rowHtml = imageRowHtml(
            rowImages.map((entry) => entry.block),
            rowUrls,
          );
          if (rowHtml) pieces.push(rowHtml);
          itemIndex = scan;
          continue;
        }
        const resolved = rowUrls[0];
        if (resolved) pieces.push(imageBlockHtml(item.block, resolved, page, floatImages.has(item.block)));
        itemIndex += 1;
        continue;
      }

      const marker = parseListMarker(item);
      if (marker) {
        const entries: PdfListEntry[] = [];
        let scan = itemIndex;
        const step = Math.max(12, baseSize * 1.6);
        while (scan < items.length) {
          const candidate = items[scan];
          if (candidate.kind !== "paragraph") break;
          const info = parseListMarker(candidate);
          if (!info) break;
          const html = listItemHtml(candidate, info.prefixLength, base);
          if (html.trim()) {
            const indent = candidate.bbox[0] - bounds.left;
            const level = Math.max(0, Math.floor((indent + step * 0.35) / step));
            entries.push({
              ordered: info.ordered,
              start: info.start,
              level,
              html,
            });
          }
          scan += 1;
        }
        if (entries.length > 0) {
          pieces.push(renderListEntries(entries));
          itemIndex = scan;
          continue;
        }
      }

      const metrics = paragraphFontMetrics(item);
      const alignment = paragraphAlignment(item, page, bounds);
      const headingLevel = usedFallback
        ? null
        : detectHeadingLevel(item, baseSize, alignment);
      const inlineHtml = paragraphInlineHtml(item, base);
      if (!inlineHtml.trim()) {
        itemIndex += 1;
        continue;
      }

      const styles: string[] = [];
      if (alignment !== "left") styles.push(`text-align:${alignment}`);
      if (item.lines.length > 1 && Math.abs(metrics.lineHeight - lineHeight) > 0.09) {
        styles.push(`line-height:${metrics.lineHeight}`);
      }
      if (alignment === "left") {
        const indent = item.bbox[0] - bounds.left;
        if (indent > 4) styles.push(`margin-left:${roundTo(Math.min(indent, 96), 0.5)}pt`);
      }
      const marginBottom =
        gapAfter > 1.5 ? clamp(roundTo(gapAfter * 0.8, 0.5), 0, 36) : 0;
      if (marginBottom > 0) styles.push(`margin-bottom:${marginBottom}pt`);

      const attrs = styles.length > 0 ? ` style="${styles.join(";")}"` : "";
      const tag = headingLevel ? `h${headingLevel}` : "p";
      pieces.push(`<${tag}${attrs}>${inlineHtml}</${tag}>`);
      itemIndex += 1;
    }
    if (pieces.length > 0) htmlPages.push(pieces.join(""));
  }

  const html = htmlPages.join('<div class="rte-page-break" data-rte-page-break="1"></div>');
  const finalHtml = html.trim() || "<p><br></p>";

  let title = extracted.title?.trim() ?? "";
  if (!title && options.fileName) {
    title = options.fileName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();
  }
  if (!title) title = "Dokumen impor";

  return {
    format: "pdf",
    title: title.slice(0, 100),
    content: {
      version: 1,
      blocks: [{ id: newId("blk"), type: "richtext", html: finalHtml }],
    },
    page: pageConfig,
    warnings: Array.from(new Set(warnings)),
    stats: { images: imageCount, words: countWords(finalHtml) },
  };
}
