import { spawn } from "node:child_process";
import path from "node:path";
import JSZip from "jszip";
import {
  DEFAULT_HEADER_FOOTER,
  DEFAULT_PAGE,
  PAPER_MM,
  type HeaderFooterConfig,
  type HeaderFooterSection,
  type HeaderFooterText,
  type PageConfig,
  type PaperSize,
} from "@/lib/documents/types";
import { newId } from "@/lib/documents/blocks";
import {
  attr,
  childrenNamed,
  findAllDescendants,
  findDescendant,
  firstChild,
  parseXml,
  textOf,
  type XmlNode,
} from "./xml";
import { saveImportedImage } from "./storage";
import type { ConvertedDocument } from "./types";

export interface DocxConvertOptions {
  fileName?: string;
}

interface RunProps {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSize?: number;
  fontFamily?: string;
  color?: string;
  background?: string;
  vertAlign?: "superscript" | "subscript";
  rStyle?: string;
}

interface ParaProps {
  align?: "left" | "center" | "right" | "justify";
  spaceBefore?: number;
  spaceAfter?: number;
  line?: number;
  lineRule?: string;
  indentLeft?: number;
  indentRight?: number;
  firstLine?: number;
  hanging?: number;
  background?: string;
  numId?: string;
  ilvl?: number;
  pStyle?: string;
  outlineLvl?: number;
  pageBreakBefore?: boolean;
}

interface StyleDef {
  id: string;
  type: string;
  name: string;
  basedOn?: string;
  pPr: ParaProps;
  rPr: RunProps;
  tblBorders?: XmlNode | null;
  tblCellMar?: XmlNode | null;
  isDefault: boolean;
}

interface Relationship {
  target: string;
  external: boolean;
  type: string;
}

interface ImageAsset {
  url: string | null;
  width?: number;
  height?: number;
}

interface DocxContext {
  styles: Map<string, StyleDef>;
  normalStyleId: string | null;
  docDefaults: { pPr: ParaProps; rPr: RunProps };
  basePara: ParaProps;
  baseRun: RunProps;
  themeColors: Record<string, string>;
  themeFonts: { major?: string; minor?: string };
  numbering: Map<string, Map<number, NumberingLevel>>;
  relationships: Map<string, Relationship>;
  assets: Map<string, ImageAsset>;
  warnings: string[];
  imageCount: number;
  numberingCounters: Map<string, Map<number, number>>;
  tableMaxWidth?: number;
  inTableCell?: boolean;
  nextSectionByParagraph?: Map<XmlNode, PageConfig>;
}

interface NumberingLevel {
  format: string;
  start: number;
  text: string;
}

type InlinePiece =
  | { kind: "html"; html: string }
  | { kind: "block"; html: string }
  | { kind: "image"; html: string }
  | { kind: "pageBreak" };

interface RunTextPiece {
  kind: "text";
  html: string;
  props: RunProps;
  base: RunProps;
}

type InlineToken = InlinePiece | RunTextPiece;

interface InlineContext {
  ctx: DocxContext;
  paraRunBase: RunProps;
  imageAlign: "left" | "center" | "right";
}

interface RenderedParagraph {
  normalBlocks: string[];
  listInfo?: {
    level: number;
    ordered: boolean;
    type: string | null;
    start: number;
    itemHtml: string;
  };
}

const HIGHLIGHT_COLORS: Record<string, string> = {
  yellow: "#ffff00",
  green: "#00ff00",
  cyan: "#00ffff",
  magenta: "#ff00ff",
  blue: "#0000ff",
  red: "#ff0000",
  darkblue: "#000080",
  darkcyan: "#008080",
  darkgreen: "#008000",
  darkmagenta: "#800080",
  darkred: "#800000",
  darkyellow: "#808000",
  darkgray: "#808080",
  lightgray: "#c0c0c0",
  black: "#000000",
  white: "#ffffff",
};

const LIST_TYPE_MAP: Record<string, string | null> = {
  decimal: "1",
  decimalZero: "1",
  lowerLetter: "a",
  lowerLatin: "a",
  upperLetter: "A",
  upperLatin: "A",
  lowerRoman: "i",
  upperRoman: "I",
};

const FALLBACK_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);

function mergeProps<T extends object>(...parts: Array<T | undefined>): T {
  const result: Record<string, unknown> = {};
  for (const part of parts) {
    if (!part) continue;
    for (const [key, value] of Object.entries(part)) {
      if (value !== undefined) result[key] = value;
    }
  }
  return result as T;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function twipsToPt(value: number): number {
  return value / 20;
}

function twipsToMm(value: number): number {
  return (value / 1440) * 25.4;
}

function twipsToPx(value: number): number {
  return value / 15;
}

function parseNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseToggle(node: XmlNode): boolean | undefined {
  const value = attr(node, "val");
  if (value === undefined) return true;
  return !/^(0|false|off|none)$/i.test(value.trim());
}

function normalizeHex(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return `#${cleaned
      .split("")
      .map((char) => `${char}${char}`)
      .join("")
      .toLowerCase()}`;
  }
  return undefined;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeTextPreserve(value: string): string {
  return escapeHtml(value).replace(/ {2,}/g, (match) => {
    return `${"&nbsp;".repeat(match.length - 1)} `;
  });
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function sanitizeFontFamily(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/^[A-Z]{6}\+/, "")
    .replace(/["'\\;<>]/g, "")
    .trim();
  return cleaned ? cleaned.slice(0, 60) : undefined;
}

function parseColorNode(node: XmlNode, themeColors: Record<string, string>): string | undefined {
  const direct = normalizeHex(attr(node, "val"));
  if (direct) return direct;
  const theme = attr(node, "themeColor");
  if (theme) {
    const normalized = theme.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
    const keyMap: Record<string, string> = {
      text1: "dk1",
      background1: "lt1",
      text2: "dk2",
      background2: "lt2",
      dark1: "dk1",
      light1: "lt1",
      dark2: "dk2",
      light2: "lt2",
      hyperlink: "hlink",
      followedhyperlink: "folHlink",
    };
    const mapped = themeColors[keyMap[normalized] ?? normalized];
    if (mapped) return mapped;
  }
  return undefined;
}

function parseRunProps(node: XmlNode | null, ctx: Pick<DocxContext, "themeColors" | "themeFonts">): RunProps {
  const props: RunProps = {};
  if (!node) return props;
  for (const child of node.children) {
    if (!child.tag) continue;
    switch (child.tag) {
      case "b":
      case "bCs": {
        const value = parseToggle(child);
        if (value !== undefined) props.bold = value;
        break;
      }
      case "i":
      case "iCs": {
        const value = parseToggle(child);
        if (value !== undefined) props.italic = value;
        break;
      }
      case "u": {
        const value = attr(child, "val");
        props.underline = value === undefined ? true : !/^(none|0|false)$/i.test(value);
        break;
      }
      case "strike":
      case "dstrike": {
        const value = parseToggle(child);
        if (value !== undefined) props.strike = value;
        break;
      }
      case "color": {
        const color = parseColorNode(child, ctx.themeColors);
        if (color) props.color = color;
        break;
      }
      case "highlight": {
        const value = (attr(child, "val") ?? "").toLowerCase();
        if (value && value !== "none") props.background = HIGHLIGHT_COLORS[value] ?? props.background;
        break;
      }
      case "shd": {
        const fill = normalizeHex(attr(child, "fill"));
        if (fill) props.background = fill;
        break;
      }
      case "sz":
      case "szCs": {
        const size = parseNumber(attr(child, "val"));
        if (size && size > 0) {
          const pt = size / 2;
          if (child.tag === "sz" || props.fontSize === undefined) props.fontSize = pt;
        }
        break;
      }
      case "rFonts": {
        const direct = sanitizeFontFamily(
          attr(child, "ascii") ?? attr(child, "hAnsi") ?? attr(child, "cs") ?? attr(child, "eastAsia"),
        );
        if (direct) {
          props.fontFamily = direct;
          break;
        }
        const theme =
          attr(child, "asciiTheme") ??
          attr(child, "hAnsiTheme") ??
          attr(child, "cstheme") ??
          attr(child, "eastAsiaTheme");
        if (theme) {
          const isMajor = /^major/i.test(theme);
          const font = isMajor ? ctx.themeFonts.major : ctx.themeFonts.minor;
          if (font) props.fontFamily = font;
        }
        break;
      }
      case "vertAlign": {
        const value = (attr(child, "val") ?? "").toLowerCase();
        if (value === "superscript") props.vertAlign = "superscript";
        else if (value === "subscript") props.vertAlign = "subscript";
        break;
      }
      case "rStyle": {
        const styleId = attr(child, "val");
        if (styleId) props.rStyle = styleId;
        break;
      }
      default:
        break;
    }
  }
  return props;
}

function parseParaProps(node: XmlNode | null): ParaProps {
  const props: ParaProps = {};
  if (!node) return props;
  for (const child of node.children) {
    if (!child.tag) continue;
    switch (child.tag) {
      case "jc": {
        const value = (attr(child, "val") ?? "").toLowerCase();
        if (value === "center") props.align = "center";
        else if (value === "right" || value === "end") props.align = "right";
        else if (value === "both" || value === "distribute") props.align = "justify";
        else if (value === "left" || value === "start") props.align = "left";
        break;
      }
      case "spacing": {
        const before = parseNumber(attr(child, "before"));
        const after = parseNumber(attr(child, "after"));
        const line = parseNumber(attr(child, "line"));
        const lineRule = attr(child, "lineRule");
        if (before !== undefined) props.spaceBefore = before;
        if (after !== undefined) props.spaceAfter = after;
        if (line !== undefined) props.line = line;
        if (lineRule) props.lineRule = lineRule;
        break;
      }
      case "ind": {
        const left = parseNumber(attr(child, "left") ?? attr(child, "start"));
        const right = parseNumber(attr(child, "right") ?? attr(child, "end"));
        const firstLine = parseNumber(attr(child, "firstLine"));
        const hanging = parseNumber(attr(child, "hanging"));
        if (left !== undefined) props.indentLeft = left;
        if (right !== undefined) props.indentRight = right;
        if (firstLine !== undefined) props.firstLine = firstLine;
        if (hanging !== undefined) props.hanging = hanging;
        break;
      }
      case "shd": {
        const fill = normalizeHex(attr(child, "fill"));
        if (fill) props.background = fill;
        break;
      }
      case "pStyle": {
        const styleId = attr(child, "val");
        if (styleId) props.pStyle = styleId;
        break;
      }
      case "numPr": {
        const ilvl = parseNumber(attr(firstChild(child, "ilvl"), "val"));
        const numId = attr(firstChild(child, "numId"), "val");
        if (ilvl !== undefined) props.ilvl = ilvl;
        if (numId !== undefined) props.numId = numId;
        break;
      }
      case "outlineLvl": {
        const level = parseNumber(attr(child, "val"));
        if (level !== undefined) props.outlineLvl = level;
        break;
      }
      case "pageBreakBefore": {
        const value = parseToggle(child);
        if (value !== undefined) props.pageBreakBefore = value;
        break;
      }
      default:
        break;
    }
  }
  return props;
}

function resolveTheme(root: XmlNode | null): {
  colors: Record<string, string>;
  fonts: { major?: string; minor?: string };
} {
  const colors: Record<string, string> = {};
  const fonts: { major?: string; minor?: string } = {};
  if (!root) return { colors, fonts };
  const scheme = findDescendant(root, "clrScheme");
  if (scheme) {
    for (const child of scheme.children) {
      if (!child.tag) continue;
      const srgb = firstChild(child, "srgbClr");
      const sys = firstChild(child, "sysClr");
      const value = normalizeHex(attr(srgb, "val") ?? attr(sys, "lastClr"));
      if (value) colors[child.tag] = value;
    }
  }
  const fontScheme = findDescendant(root, "fontScheme");
  if (fontScheme) {
    const major = firstChild(fontScheme, "majorFont");
    const minor = firstChild(fontScheme, "minorFont");
    const majorLatin = firstChild(major, "latin");
    const minorLatin = firstChild(minor, "latin");
    fonts.major = sanitizeFontFamily(attr(majorLatin, "typeface"));
    fonts.minor = sanitizeFontFamily(attr(minorLatin, "typeface"));
  }
  return { colors, fonts };
}

function parseStyles(
  root: XmlNode | null,
  theme: ReturnType<typeof resolveTheme>,
): {
  styles: Map<string, StyleDef>;
  normalStyleId: string | null;
  docDefaults: { pPr: ParaProps; rPr: RunProps };
} {
  const styles = new Map<string, StyleDef>();
  let normalStyleId: string | null = null;
  const docDefaults: { pPr: ParaProps; rPr: RunProps } = { pPr: {}, rPr: {} };
  if (!root) return { styles, normalStyleId, docDefaults };

  const defaults = firstChild(root, "docDefaults");
  if (defaults) {
    const rPrDefault = firstChild(defaults, "rPrDefault");
    const pPrDefault = firstChild(defaults, "pPrDefault");
    if (pPrDefault) {
      docDefaults.pPr = parseParaProps(firstChild(pPrDefault, "pPr"));
    }
    if (rPrDefault) {
      docDefaults.rPr = parseRunProps(firstChild(rPrDefault, "rPr"), {
        themeColors: theme.colors,
        themeFonts: theme.fonts,
      });
    }
  }

  for (const node of childrenNamed(root, "style")) {
    const id = attr(node, "styleId");
    if (!id) continue;
    const type = attr(node, "type") ?? "paragraph";
    const name = attr(firstChild(node, "name"), "val") ?? id;
    const isDefault = /^(1|true)$/i.test(attr(node, "default") ?? "");
    const basedOn = attr(firstChild(node, "basedOn"), "val");
    const rawProps = parseRunProps(firstChild(node, "rPr"), {
      themeColors: theme.colors,
      themeFonts: theme.fonts,
    });
    const pPr = parseParaProps(firstChild(node, "pPr"));
    const tblPr = type === "table" ? firstChild(node, "tblPr") : null;
    const rPr: RunProps = { ...rawProps };
    delete rPr.rStyle;
    styles.set(id, {
      id,
      type,
      name,
      basedOn,
      pPr,
      rPr,
      tblBorders: firstChild(tblPr, "tblBorders"),
      tblCellMar: firstChild(tblPr, "tblCellMar"),
      isDefault,
    });
    if (type === "paragraph" && isDefault && !normalStyleId) normalStyleId = id;
  }
  return { styles, normalStyleId, docDefaults };
}

function styleChain(styles: Map<string, StyleDef>, id: string | undefined): StyleDef[] {
  const chain: StyleDef[] = [];
  const seen = new Set<string>();
  let current = id;
  while (current && !seen.has(current)) {
    seen.add(current);
    const style = styles.get(current);
    if (!style) break;
    chain.unshift(style);
    current = style.basedOn;
  }
  return chain;
}

function parseNumbering(root: XmlNode | null): Map<string, Map<number, NumberingLevel>> {
  const result = new Map<string, Map<number, NumberingLevel>>();
  if (!root) return result;
  const abstracts = new Map<string, Map<number, NumberingLevel>>();
  for (const abstract of childrenNamed(root, "abstractNum")) {
    const id = attr(abstract, "abstractNumId");
    if (!id) continue;
    const levels = new Map<number, NumberingLevel>();
    for (const lvl of childrenNamed(abstract, "lvl")) {
      const ilvl = parseNumber(attr(lvl, "ilvl")) ?? 0;
      const format = attr(firstChild(lvl, "numFmt"), "val") ?? "decimal";
      const start = parseNumber(attr(firstChild(lvl, "start"), "val")) ?? 1;
      const text = attr(firstChild(lvl, "lvlText"), "val") ?? "";
      levels.set(ilvl, { format, start, text });
    }
    abstracts.set(id, levels);
  }
  for (const num of childrenNamed(root, "num")) {
    const numId = attr(num, "numId");
    const abstractId = attr(firstChild(num, "abstractNumId"), "val");
    if (numId && abstractId) {
      const levels = abstracts.get(abstractId);
      if (levels) result.set(numId, levels);
    }
  }
  return result;
}

async function readZipText(zip: JSZip, filePath: string): Promise<string | null> {
  const file = zip.file(filePath);
  if (!file) return null;
  try {
    return await file.async("string");
  } catch {
    return null;
  }
}

function parseRelationships(root: XmlNode | null): Map<string, Relationship> {
  const result = new Map<string, Relationship>();
  if (!root) return result;
  for (const rel of childrenNamed(root, "Relationship")) {
    const id = attr(rel, "Id");
    const target = attr(rel, "Target");
    if (!id || !target) continue;
    result.set(id, {
      target,
      external: /^external$/i.test(attr(rel, "TargetMode") ?? ""),
      type: attr(rel, "Type") ?? "",
    });
  }
  return result;
}

function readImageDimensions(data: Uint8Array, ext: string): { width?: number; height?: number } {
  try {
    if (ext === "png" && data.length >= 24) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (ext === "gif" && data.length >= 10) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    }
    if ((ext === "jpg" || ext === "jpeg") && data.length > 4) {
      let offset = 2;
      while (offset + 9 < data.length) {
        if (data[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = data[offset + 1];
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        const length = (data[offset + 2] << 8) | data[offset + 3];
        if (
          marker >= 0xc0 &&
          marker <= 0xcf &&
          marker !== 0xc4 &&
          marker !== 0xc8 &&
          marker !== 0xcc
        ) {
          const height = (data[offset + 5] << 8) | data[offset + 6];
          const width = (data[offset + 7] << 8) | data[offset + 8];
          return { width, height };
        }
        if (length < 2) break;
        offset += 2 + length;
      }
    }
  } catch {
    // Ignore malformed image headers.
  }
  return {};
}

function convertLegacyImageToPng(
  data: Uint8Array,
  ext: string,
): Promise<Uint8Array | null> {
  const scriptPath = path.join(
    process.cwd(),
    "src",
    "features",
    "documents-import",
    "wmf_convert.py",
  );
  const preferred = (process.env.IMPORT_PYTHON ?? process.env.PDF_PYTHON)?.trim();
  const candidates = preferred ? [preferred] : ["python", "python3", "py"];

  const runCandidate = (command: string) =>
    new Promise<Uint8Array>((resolve, reject) => {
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
        fail(new Error("Konversi gambar melebihi batas waktu."));
      }, 30_000);
      child.stdout.on("data", (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > 20 * 1024 * 1024) {
          child.kill();
          fail(new Error("Hasil konversi gambar terlalu besar."));
          return;
        }
        chunks.push(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < 2000) stderr += chunk.toString("utf8");
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        fail(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (settled) return;
        if (code === 0 && totalBytes > 0) {
          settled = true;
          resolve(new Uint8Array(Buffer.concat(chunks)));
        } else {
          fail(
            new Error(
              stderr.trim() || `Konversi ${ext.toUpperCase()} gagal (kode ${code ?? "?"}).`,
            ),
          );
        }
      });
      child.stdin.on("error", () => {});
      child.stdin.end(Buffer.from(data));
    });

  return (async () => {
    for (const candidate of candidates) {
      try {
        return await runCandidate(candidate);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        return null;
      }
    }
    return null;
  })();
}

async function loadPartAssets(
  zip: JSZip,
  partPath: string,
  relationships: Map<string, Relationship>,
  ctx: DocxContext,
): Promise<Map<string, ImageAsset>> {
  const assets = new Map<string, ImageAsset>();
  for (const [relId, rel] of relationships) {
    if (!/\/image$/i.test(rel.type) && !/\.(png|jpe?g|gif|webp|bmp|svg|emf|wmf|tiff?)$/i.test(rel.target)) {
      continue;
    }
    if (rel.external) {
      assets.set(relId, { url: rel.target });
      continue;
    }
    const baseDir = path.posix.dirname(partPath);
    const normalizedTarget = rel.target.startsWith("/")
      ? rel.target.replace(/^\/+/, "")
      : path.posix.normalize(path.posix.join(baseDir, rel.target));
    const file = zip.file(normalizedTarget);
    if (!file) continue;
    const ext = normalizedTarget.split(".").pop()?.toLowerCase() ?? "";
    const legacyVector = ext === "wmf" || ext === "emf";
    if (!FALLBACK_IMAGE_EXTENSIONS.has(ext) && !legacyVector) {
      ctx.warnings.push(`Gambar ${ext.toUpperCase()} di dalam dokumen tidak didukung browser.`);
      assets.set(relId, { url: null });
      continue;
    }
    let data = await file.async("uint8array");
    let storedExt = ext;
    if (legacyVector) {
      const converted = await convertLegacyImageToPng(data, ext);
      if (!converted) {
        ctx.warnings.push(
          `Gambar ${ext.toUpperCase()} di dalam dokumen tidak dapat dikonversi.`,
        );
        assets.set(relId, { url: null });
        continue;
      }
      data = converted;
      storedExt = "png";
    }
    const url = await saveImportedImage(data, storedExt);
    if (!url) {
      ctx.warnings.push(`Gagal menyimpan gambar ${normalizedTarget}.`);
      assets.set(relId, { url: null });
      continue;
    }
    ctx.imageCount += 1;
    const dimensions = readImageDimensions(data, storedExt);
    assets.set(relId, { url, ...dimensions });
  }
  return assets;
}

function buildPageStyle(
  para: ParaProps,
  basePara: ParaProps,
  baseFontSize: number,
): string {
  const styles: string[] = [];
  if (para.align && para.align !== "left") {
    styles.push(`text-align:${para.align}`);
  }
  if (para.line !== undefined) {
    const singleLineFactor = 1.15;
    const value =
      !para.lineRule || para.lineRule === "auto"
        ? (para.line / 240) * singleLineFactor
        : para.line / Math.max(1, baseFontSize * 20);
    const baseLine =
      basePara.line !== undefined
        ? !basePara.lineRule || basePara.lineRule === "auto"
          ? (basePara.line / 240) * singleLineFactor
          : basePara.line / Math.max(1, baseFontSize * 20)
        : singleLineFactor;
    if (Math.abs(value - baseLine) > 0.02) {
      styles.push(`line-height:${Math.round(value * 100) / 100}`);
    }
  }
  if (para.spaceBefore !== undefined && para.spaceBefore > 0) {
    styles.push(`margin-top:${Math.round(twipsToPt(para.spaceBefore) * 10) / 10}pt`);
  }
  if (para.spaceAfter !== undefined && para.spaceAfter > 0) {
    styles.push(`margin-bottom:${Math.round(twipsToPt(para.spaceAfter) * 10) / 10}pt`);
  }
  if (para.indentLeft !== undefined && para.indentLeft > 0) {
    styles.push(`margin-left:${Math.round(twipsToPt(para.indentLeft) * 10) / 10}pt`);
  }
  if (para.indentRight !== undefined && para.indentRight > 0) {
    styles.push(`margin-right:${Math.round(twipsToPt(para.indentRight) * 10) / 10}pt`);
  }
  if (para.hanging !== undefined && para.hanging > 0) {
    styles.push(`text-indent:-${Math.round(twipsToPt(para.hanging) * 10) / 10}pt`);
  } else if (para.firstLine !== undefined && para.firstLine > 0) {
    styles.push(`text-indent:${Math.round(twipsToPt(para.firstLine) * 10) / 10}pt`);
  }
  if (para.background) {
    styles.push(`background-color:${para.background}`);
  }
  return styles.length > 0 ? ` style="${styles.join(";")}"` : "";
}

function wrapRunHtml(
  textHtml: string,
  props: RunProps,
  base: RunProps,
): string {
  if (!textHtml) return "";
  let html = textHtml;

  if (props.vertAlign === "superscript") html = `<sup>${html}</sup>`;
  else if (props.vertAlign === "subscript") html = `<sub>${html}</sub>`;
  if (props.strike) html = `<s>${html}</s>`;
  if (props.underline) html = `<u>${html}</u>`;
  if (props.italic) html = `<em>${html}</em>`;
  if (props.bold) html = `<strong>${html}</strong>`;

  const styles: string[] = [];
  const baseSize = base.fontSize ?? 0;
  if (props.fontSize && Math.abs(props.fontSize - baseSize) > 0.1) {
    styles.push(`font-size:${Math.round(props.fontSize * 100) / 100}pt`);
  } else if (props.fontSize === undefined && base.fontSize) {
    // Keep document default size; nothing to emit.
  }
  if (
    props.fontFamily &&
    props.fontFamily.toLowerCase() !== (base.fontFamily ?? "").toLowerCase()
  ) {
    styles.push(`font-family:'${escapeAttr(props.fontFamily)}'`);
  }
  if (props.color && props.color.toLowerCase() !== (base.color ?? "").toLowerCase()) {
    styles.push(`color:${props.color}`);
  }
  if (props.bold === false && base.bold) {
    styles.push("font-weight:400");
  }
  if (styles.length > 0) {
    html = `<span style="${styles.join(";")}">${html}</span>`;
  }
  if (props.background) {
    html = `<mark data-color="${props.background}" style="background-color:${props.background}">${html}</mark>`;
  }
  return html;
}

function runFormatKey(props: RunProps, base: RunProps): string {
  const fields: Array<keyof RunProps> = [
    "bold",
    "italic",
    "underline",
    "strike",
    "fontSize",
    "fontFamily",
    "color",
    "background",
    "vertAlign",
    "rStyle",
  ];
  return JSON.stringify([
    fields.map((field) => props[field] ?? null),
    fields.map((field) => base[field] ?? null),
  ]);
}

function finalizeInlinePieces(tokens: InlineToken[]): InlinePiece[] {
  const pieces: InlinePiece[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (!token) {
      index += 1;
      continue;
    }
    if (token.kind !== "text") {
      pieces.push(token);
      index += 1;
      continue;
    }
    let html = token.html;
    const key = runFormatKey(token.props, token.base);
    let next = index + 1;
    while (next < tokens.length) {
      const candidate = tokens[next];
      if (
        !candidate ||
        candidate.kind !== "text" ||
        runFormatKey(candidate.props, candidate.base) !== key
      ) {
        break;
      }
      html += candidate.html;
      next += 1;
    }
    const wrapped = wrapRunHtml(html, token.props, token.base);
    if (wrapped) pieces.push({ kind: "html", html: wrapped });
    index = next;
  }
  return pieces;
}

type ImageWrap = "square" | "tight" | "through" | "topBottom" | "front" | "behind";

function imageHtmlFromAsset(
  asset: ImageAsset | undefined,
  options: {
    align: "left" | "center" | "right";
    width?: number;
    height?: number;
    alt?: string;
    wrap?: ImageWrap;
    wrapSide?: "left" | "right";
    wrapDistance?: number;
  },
): string | null {
  if (!asset?.url) return null;
  const width = options.width ?? asset.width;
  const height = options.height ?? asset.height;
  const align = options.align;
  const wrap = options.wrap;
  const floating = wrap === "square" || wrap === "tight" || wrap === "through";
  const styles: string[] = ["display:block", "max-width:100%"];
  if (width) styles.push(`width:${Math.round(width)}px`);
  if (height) styles.push(`height:${Math.round(height)}px`);
  styles.push(`border-radius:4px`);
  if (floating) {
    const side = options.wrapSide === "right" ? "right" : "left";
    const distance = Math.max(0, Math.round(options.wrapDistance ?? 12));
    styles.push(`float:${side}`);
    styles.push(
      side === "left"
        ? `margin:6px ${distance}px 6px 0`
        : `margin:6px 0 6px ${distance}px`,
    );
  } else if (wrap === "topBottom") {
    styles.push("clear:both");
    styles.push(
      align === "center"
        ? "margin:6px auto"
        : align === "right"
          ? "margin:6px 0 6px auto"
          : "margin:6px auto 6px 0",
    );
  } else if (wrap === "front" || wrap === "behind") {
    styles.push("position:relative");
    styles.push(`z-index:${wrap === "front" ? 2 : -1}`);
    styles.push(height ? `margin:6px auto -${Math.round(height) + 6}px` : "margin:6px auto");
  } else {
    styles.push(
      align === "center"
        ? "margin:6px auto"
        : align === "right"
          ? "margin:6px 0 6px auto"
          : "margin:6px auto 6px 0",
    );
  }
  const attrs = [
    `src="${escapeAttr(asset.url)}"`,
    `alt="${escapeAttr(options.alt ?? "")}"`,
    `style="${styles.join(";")}"`,
  ];
  if (width) attrs.push(`width="${Math.round(width)}"`);
  if (height) attrs.push(`height="${Math.round(height)}"`);
  if (floating) {
    attrs.push(`data-wrap="${wrap}"`);
    if (options.wrapSide === "right") attrs.push(`data-wrap-side="right"`);
    const distance = Math.max(0, Math.round(options.wrapDistance ?? 12));
    if (distance !== 12) attrs.push(`data-wrap-distance="${distance}"`);
  } else if (wrap === "topBottom") {
    attrs.push(`data-wrap="topBottom"`);
    if (align !== "left") attrs.push(`data-align="${align}"`);
  } else if (wrap === "front" || wrap === "behind") {
    attrs.push(`data-wrap="${wrap}"`);
    if (align !== "left") attrs.push(`data-align="${align}"`);
  } else if (align !== "left") {
    attrs.push(`data-align="${align}"`);
  }
  return `<img ${attrs.join(" ")}>`;
}

function anchorWrapInfo(node: XmlNode): {
  wrap?: ImageWrap;
  wrapSide?: "left" | "right";
  wrapDistance?: number;
} {
  const anchor = node.tag === "anchor" ? node : findDescendant(node, "anchor");
  if (!anchor) return {};
  const hasWrap = (tag: string) =>
    Boolean(anchor.children?.some((child) => child.tag === tag)) ||
    Boolean(findDescendant(anchor, tag));
  if (hasWrap("wrapSquare") || hasWrap("wrapTight") || hasWrap("wrapThrough")) {
    const wrap: ImageWrap = hasWrap("wrapSquare")
      ? "square"
      : hasWrap("wrapTight")
        ? "tight"
        : "through";
    const posH = findDescendant(anchor, "positionH");
    const align = (attr(findDescendant(posH, "align"), "val") ?? "").toLowerCase();
    const offset = parseNumber(textOf(findDescendant(posH, "posOffset"))) ?? 0;
    const side: "left" | "right" =
      align === "right" || (align !== "left" && offset / 9525 > 260) ? "right" : "left";
    const dist = parseNumber(attr(anchor, side === "left" ? "distR" : "distL"));
    return {
      wrap,
      wrapSide: side,
      wrapDistance: dist !== undefined ? dist / 9525 : 12,
    };
  }
  if (hasWrap("wrapTopAndBottom")) return { wrap: "topBottom" };
  if (hasWrap("wrapNone")) {
    return { wrap: attr(anchor, "behindDoc") === "1" ? "behind" : "front" };
  }
  return {};
}

function imageSizeFromDrawing(node: XmlNode): { width?: number; height?: number } {
  const extentNodes = findAllDescendants(node, "extent").filter(
    (item) => attr(item, "cx") && attr(item, "cy"),
  );
  let extent = extentNodes[0];
  if (!extent) {
    const extNodes = findAllDescendants(node, "ext").filter(
      (item) => attr(item, "cx") && attr(item, "cy"),
    );
    extent = extNodes[0];
  }
  const cx = parseNumber(attr(extent, "cx"));
  const cy = parseNumber(attr(extent, "cy"));
  return {
    width: cx ? cx / 9525 : undefined,
    height: cy ? cy / 9525 : undefined,
  };
}

function extractDrawingImages(node: XmlNode, inline: InlineContext): string[] {
  const images: string[] = [];
  const blips = findAllDescendants(node, "blip");
  const imageDatas = findAllDescendants(node, "imagedata");
  const docPr = findDescendant(node, "docPr") ?? findDescendant(node, "cNvPr");
  const alt = attr(docPr, "descr") ?? attr(docPr, "title") ?? attr(docPr, "name") ?? "";
  const { width, height } = imageSizeFromDrawing(node);
  const wrapInfo = anchorWrapInfo(node);

  for (const blip of blips) {
    const relId = attr(blip, "embed") ?? attr(blip, "link");
    if (!relId) continue;
    const asset = inline.ctx.assets.get(relId);
    const html = imageHtmlFromAsset(asset, {
      align: inline.imageAlign,
      width,
      height,
      alt,
      ...wrapInfo,
    });
    if (html) images.push(html);
  }
  for (const imageData of imageDatas) {
    const relId = attr(imageData, "id");
    if (!relId) continue;
    const asset = inline.ctx.assets.get(relId);
    const html = imageHtmlFromAsset(asset, {
      align: inline.imageAlign,
      width,
      height,
      alt,
      ...wrapInfo,
    });
    if (html) images.push(html);
  }
  return images;
}

function extractShapeLine(node: XmlNode): string | null {
  const geom = findDescendant(node, "prstGeom");
  const prst = (attr(geom, "prst") ?? "").toLowerCase();
  if (!prst || (!prst.includes("line") && !prst.includes("connector"))) return null;
  const { width, height } = imageSizeFromDrawing(node);
  if (!width || width < 4) return null;
  if (height && height > width) return null;
  const lineNode = findDescendant(node, "ln");
  const lineWidthEmu = parseNumber(attr(lineNode, "w")) ?? 9525;
  const lineWidth = Math.max(0.5, lineWidthEmu / 9525);
  const compound = (attr(lineNode, "cmpd") ?? "").toLowerCase();
  const borderStyle =
    compound === "double" ||
    compound === "thickthin" ||
    compound === "thinthick" ||
    compound === "triple"
      ? "double"
      : "solid";
  const colorNode = findDescendant(lineNode, "srgbClr");
  const color = attr(colorNode, "val") ? `#${attr(colorNode, "val")}` : "#000000";
  const style = [
    "margin:0",
    "padding:0",
    "height:16px",
    "min-height:0",
    "line-height:0",
    "font-size:0",
    `border-top:${Math.round(lineWidth * 100) / 100}px ${borderStyle} ${color}`,
    `width:${Math.round(width)}px`,
    "max-width:100%",
  ].join(";");
  return `<p style="${style}"></p>`;
}

function drawingPieces(node: XmlNode, inline: InlineContext): InlinePiece[] {
  const result: InlinePiece[] = [];
  const images = extractDrawingImages(node, inline);
  if (images.length > 0) {
    for (const html of images) result.push({ kind: "image", html });
    return result;
  }
  const line = extractShapeLine(node);
  if (line) result.push({ kind: "block", html: line });
  return result;
}

function piecesFromRun(run: XmlNode, inline: InlineContext): InlineToken[] {
  const pieces: InlineToken[] = [];
  const directProps = parseRunProps(firstChild(run, "rPr"), inline.ctx);
  const charChain = directProps.rStyle
    ? styleChain(inline.ctx.styles, directProps.rStyle)
    : [];
  const charProps = mergeProps<RunProps>(undefined, ...charChain.map((style) => style.rPr));
  const props: RunProps = mergeProps<RunProps>(inline.paraRunBase, charProps, directProps);

  for (const child of run.children) {
    if (!child.tag) continue;
    switch (child.tag) {
      case "t": {
        const raw = textOf(child);
        if (!raw) break;
        pieces.push({
          kind: "text",
          html: escapeTextPreserve(raw),
          props,
          base: inline.ctx.baseRun,
        });
        break;
      }
      case "tab": {
        pieces.push({ kind: "html", html: "&emsp;" });
        break;
      }
      case "br": {
        if ((attr(child, "type") ?? "").toLowerCase() === "page") {
          pieces.push({ kind: "pageBreak" });
        } else {
          pieces.push({ kind: "html", html: "<br>" });
        }
        break;
      }
      case "cr": {
        pieces.push({ kind: "html", html: "<br>" });
        break;
      }
      case "noBreakHyphen": {
        pieces.push({ kind: "html", html: "-" });
        break;
      }
      case "softHyphen": {
        pieces.push({ kind: "html", html: "&shy;" });
        break;
      }
      case "sym": {
        const code = parseInt(attr(child, "char") ?? "", 16);
        if (Number.isFinite(code) && code > 0) {
          pieces.push({
            kind: "text",
            html: escapeHtml(String.fromCodePoint(code)),
            props,
            base: inline.ctx.baseRun,
          });
        }
        break;
      }
      case "drawing":
      case "pict":
      case "object": {
        pieces.push(...drawingPieces(child, inline));
        break;
      }
      case "AlternateContent": {
        const choice = firstChild(child, "Choice") ?? firstChild(child, "Fallback");
        const branch = choice ? firstChild(choice, "drawing") ?? firstChild(choice, "pict") ?? firstChild(choice, "object") : null;
        if (branch) pieces.push(...drawingPieces(branch, inline));
        break;
      }
      default:
        break;
    }
  }
  return pieces;
}

function fieldTokenForInstruction(instruction: string): string | null {
  const upper = instruction.toUpperCase();
  if (/\bNUMPAGES\b/.test(upper)) return "{NUMPAGES}";
  if (/\bSECTIONPAGES\b/.test(upper)) return "{SECTIONPAGES}";
  if (/\bPAGE\b/.test(upper)) return "{PAGE}";
  return null;
}

interface ActiveFieldState {
  instr: string;
  phase: "instr" | "result";
  depth: number;
  token: string | null;
}

function piecesFromParagraphChildren(
  children: XmlNode[],
  inline: InlineContext,
): InlinePiece[] {
  const pieces: InlineToken[] = [];
  let activeField: ActiveFieldState | null = null;
  for (const child of children) {
    if (!child.tag) continue;
    switch (child.tag) {
      case "AlternateContent": {
        const choice = firstChild(child, "Choice") ?? firstChild(child, "Fallback");
        if (choice) pieces.push(...piecesFromParagraphChildren(choice.children, inline));
        break;
      }
      case "pPr":
      case "bookmarkStart":
      case "bookmarkEnd":
      case "proofErr":
      case "commentRangeStart":
      case "commentRangeEnd":
      case "commentReference":
      case "permStart":
      case "permEnd":
      case "moveFromRangeStart":
      case "moveFromRangeEnd":
      case "moveToRangeStart":
      case "moveToRangeEnd":
      case "customXmlInsRangeStart":
      case "customXmlInsRangeEnd":
      case "customXmlDelRangeStart":
      case "customXmlDelRangeEnd":
      case "customXmlMoveFromRangeStart":
      case "customXmlMoveFromRangeEnd":
      case "customXmlMoveToRangeStart":
      case "customXmlMoveToRangeEnd":
        continue;
      case "r": {
        const fieldEvents = child.children.filter(
          (node) => node.tag === "fldChar" || node.tag === "instrText",
        );
        if (fieldEvents.length > 0) {
          let handled = false;
          for (const event of fieldEvents) {
            if (!activeField) {
              if (event.tag === "fldChar" && attr(event, "fldCharType") === "begin") {
                activeField = { instr: "", phase: "instr", depth: 1, token: null };
                handled = true;
              }
              continue;
            }
            handled = true;
            if (event.tag === "instrText") {
              if (activeField.phase === "instr" && activeField.depth === 1) {
                activeField.instr += textOf(event);
              }
              continue;
            }
            const fieldType = attr(event, "fldCharType");
            if (fieldType === "begin") {
              activeField.depth += 1;
            } else if (fieldType === "separate" && activeField.depth === 1) {
              activeField.phase = "result";
              activeField.token = fieldTokenForInstruction(activeField.instr);
              if (activeField.token) {
                pieces.push({ kind: "html", html: activeField.token });
              }
            } else if (fieldType === "end") {
              if (activeField.depth > 1) {
                activeField.depth -= 1;
              } else {
                if (activeField.phase === "instr") {
                  const token = fieldTokenForInstruction(activeField.instr);
                  if (token) pieces.push({ kind: "html", html: token });
                }
                activeField = null;
              }
            }
          }
          if (handled) {
            if (
              activeField &&
              activeField.phase === "result" &&
              !activeField.token &&
              child.children.some((node) => node.tag === "t" || node.tag === "tab")
            ) {
              pieces.push(...piecesFromRun(child, inline));
            }
            continue;
          }
        }
        if (activeField) {
          if (activeField.phase === "instr" || activeField.token) continue;
        }
        pieces.push(...piecesFromRun(child, inline));
        continue;
      }
      case "hyperlink": {
        const relId = attr(child, "id");
        const anchor = attr(child, "anchor");
        let href = anchor ? `#${anchor}` : undefined;
        if (relId) {
          const rel = inline.ctx.relationships.get(relId);
          if (rel) {
            if (rel.external) href = rel.target;
            else href = `#${rel.target}`;
          }
        }
        const inner = piecesFromParagraphChildren(child.children, inline);
        for (const piece of inner) {
          if (piece.kind === "html" && href) {
            pieces.push({
              kind: "html",
              html: `<a href="${escapeAttr(href)}">${piece.html}</a>`,
            });
          } else {
            pieces.push(piece);
          }
        }
        continue;
      }
      case "del":
      case "moveFrom":
      case "pPrChange":
      case "rPrChange":
      case "tblPrChange":
      case "trPrChange":
      case "tcPrChange":
      case "sectPrChange":
        continue;
      case "fldSimple": {
        const token = fieldTokenForInstruction(attr(child, "instr") ?? "");
        if (token) {
          pieces.push({ kind: "html", html: token });
        } else {
          pieces.push(...piecesFromParagraphChildren(child.children, inline));
        }
        continue;
      }
      case "ins":
      case "moveTo":
      case "smartTag":
      case "customXml":
      case "dir":
      case "bdo": {
        pieces.push(...piecesFromParagraphChildren(child.children, inline));
        continue;
      }
      case "sdt": {
        const content = firstChild(child, "sdtContent");
        if (content) pieces.push(...piecesFromParagraphChildren(content.children, inline));
        continue;
      }
      default:
        if (child.children.length > 0) {
          pieces.push(...piecesFromParagraphChildren(child.children, inline));
        }
        break;
    }
  }
  return finalizeInlinePieces(pieces);
}

function trimTrailingInlineSpace(html: string): string {
  return html.replace(/(?:\s|&nbsp;|&#160;|&emsp;)+(?=(?:<\/[a-z][^>]*>)*$)/gi, "");
}

function piecesToNormalBlocks(
  pieces: InlinePiece[],
  tag: string,
  attrs: string,
): string[] {
  const blocks: string[] = [];
  let buffer = "";
  const flush = () => {
    if (!buffer) return;
    const cleaned = trimTrailingInlineSpace(buffer);
    const hasContent = cleaned.replace(/<br>/g, "").trim().length > 0;
    if (hasContent) {
      blocks.push(`<${tag}${attrs}>${cleaned}</${tag}>`);
    }
    buffer = "";
  };

  for (const piece of pieces) {
    if (piece.kind === "html") {
      buffer += piece.html;
    } else if (piece.kind === "block") {
      if (buffer) flush();
      blocks.push(piece.html);
    } else if (piece.kind === "image") {
      if (buffer) flush();
      blocks.push(piece.html);
    } else {
      if (buffer) flush();
      blocks.push('<div class="rte-page-break" data-rte-page-break="1"></div>');
    }
  }
  if (buffer) flush();
  if (blocks.length === 0) {
    blocks.push(`<${tag}${attrs}></${tag}>`);
  }
  return blocks;
}

function detectHeadingLevel(
  pPr: ParaProps,
  styleName: string,
  styleId: string,
): number | null {
  const candidates = [styleName.toLowerCase(), styleId.toLowerCase()];
  for (const candidate of candidates) {
    const heading = /^heading\s*([1-9])$/.exec(candidate) ?? /^heading([1-9])$/.exec(candidate);
    if (heading) return clamp(Number(heading[1]), 1, 3);
    if (candidate === "title") return 1;
    if (candidate === "subtitle") return 2;
  }
  if (pPr.outlineLvl !== undefined && pPr.outlineLvl >= 0 && pPr.outlineLvl <= 2) {
    return clamp(pPr.outlineLvl + 1, 1, 3);
  }
  return null;
}

const PAGE_BREAK_HTML = '<div class="rte-page-break" data-rte-page-break="1"></div>';

function pageContentWidthPx(page: PageConfig): number {
  const paper = PAPER_MM[page.paper] ?? PAPER_MM.F4;
  const widthMm = page.orientation === "landscape" ? paper.height : paper.width;
  return Math.max(
    120,
    ((widthMm - page.margins.left - page.margins.right) * 96) / 25.4,
  );
}

function sectionBreakHtml(setup: PageConfig | undefined): string {
  if (!setup) return PAGE_BREAK_HTML;
  const value = [
    setup.paper,
    setup.orientation,
    setup.margins.top,
    setup.margins.right,
    setup.margins.bottom,
    setup.margins.left,
  ].join("|");
  return `<div class="rte-page-break" data-rte-page-break="1" data-section-setup="${value}"></div>`;
}

function sectionBreakAfterParagraph(node: XmlNode): boolean {
  const sectPr = firstChild(firstChild(node, "pPr"), "sectPr");
  if (!sectPr) return false;
  const type = (attr(firstChild(sectPr, "type"), "val") ?? "nextPage").toLowerCase();
  return type !== "continuous";
}

function paragraphHasVisibleContent(pieces: InlinePiece[]): boolean {
  return pieces.some((piece) => {
    if (piece.kind === "image" || piece.kind === "pageBreak") return true;
    if (piece.kind === "block") return true;
    const text = piece.html
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;|&emsp;|&#160;/gi, "")
      .trim();
    return text.length > 0;
  });
}

function renderParagraph(
  node: XmlNode,
  ctx: DocxContext,
  listLevelInfo?: { level: number },
): RenderedParagraph {
  const directPPr = parseParaProps(firstChild(node, "pPr"));
  const paraChain = directPPr.pStyle
    ? styleChain(ctx.styles, directPPr.pStyle)
    : styleChain(ctx.styles, ctx.normalStyleId ?? undefined);
  const paraProps: ParaProps = mergeProps<ParaProps>(
    ctx.docDefaults.pPr,
    ...paraChain.map((style) => style.pPr),
    directPPr,
  );
  if (ctx.inTableCell) {
    const inheritedAfter = paraChain.some((style) => style.pPr.spaceAfter !== undefined);
    const inheritedBefore = paraChain.some((style) => style.pPr.spaceBefore !== undefined);
    if (directPPr.spaceAfter === undefined && !inheritedAfter) paraProps.spaceAfter = 0;
    if (directPPr.spaceBefore === undefined && !inheritedBefore) paraProps.spaceBefore = 0;
  }
  const paraRunBase: RunProps = mergeProps<RunProps>(
    ctx.docDefaults.rPr,
    ...paraChain.map((style) => style.rPr),
  );
  const styleId = directPPr.pStyle ?? ctx.normalStyleId ?? "";
  const styleDef = ctx.styles.get(styleId);
  const styleName = styleDef?.name ?? "";

  const isList = paraProps.numId !== undefined && paraProps.numId !== "0";
  let level = listLevelInfo?.level ?? paraProps.ilvl ?? 0;
  if (isList && paraProps.ilvl === undefined && listLevelInfo?.level === undefined) {
    const styleLevel =
      /(?:bullet|number)\s*(\d+)$/i.exec(styleName.trim()) ??
      /^list(?:bullet|number)(\d+)$/i.exec(styleId.trim());
    if (styleLevel) level = clamp(Number(styleLevel[1]) - 1, 0, 8);
  }
  const imageAlign: "left" | "center" | "right" =
    paraProps.align === "center" ? "center" : paraProps.align === "right" ? "right" : "left";
  const inline: InlineContext = { ctx, paraRunBase, imageAlign };
  const pieces = piecesFromParagraphChildren(node.children, inline);

  const baseFontSize = ctx.baseRun.fontSize ?? 12;
  const attrs = buildPageStyle(paraProps, ctx.basePara, baseFontSize);
  const levelHeading = isList ? null : detectHeadingLevel(paraProps, styleName, styleId);

  if (isList) {
    const numId = paraProps.numId ?? "";
    const numberingLevels = ctx.numbering.get(numId);
    const numbering =
      numberingLevels?.get(level) ?? numberingLevels?.get(paraProps.ilvl ?? 0);
    const format = numbering?.format ?? "bullet";
    const ordered = format !== "bullet" && format !== "none";
    const type = ordered ? LIST_TYPE_MAP[format] ?? "1" : null;
    let counters = ctx.numberingCounters.get(numId);
    if (!counters) {
      counters = new Map<number, number>();
      ctx.numberingCounters.set(numId, counters);
    }
    const nextNumber = counters.get(level) ?? numbering?.start ?? 1;
    counters.set(level, nextNumber + 1);
    for (const key of Array.from(counters.keys())) {
      if (key > level) counters.delete(key);
    }
    const start = ordered ? nextNumber : 1;

    let inlineHtml = "";
    const imageBlocks: string[] = [];
    for (const piece of pieces) {
      if (piece.kind === "html") inlineHtml += piece.html;
      else if (piece.kind === "block" || piece.kind === "image") imageBlocks.push(piece.html);
    }
    const itemHtml = `<p${attrs}>${trimTrailingInlineSpace(inlineHtml)}</p>${imageBlocks.join("")}`;
    return {
      normalBlocks: [],
      listInfo: { level, ordered, type, start, itemHtml },
    };
  }

  const tag = levelHeading ? `h${levelHeading}` : "p";
  const sectionBreak = sectionBreakAfterParagraph(node);
  const hasVisible = paragraphHasVisibleContent(pieces);
  let blocks = sectionBreak && !hasVisible ? [] : piecesToNormalBlocks(pieces, tag, attrs);
  if (sectionBreak) {
    blocks = [...blocks, sectionBreakHtml(ctx.nextSectionByParagraph?.get(node))];
  }
  if (paraProps.pageBreakBefore) {
    blocks = [PAGE_BREAK_HTML, ...blocks];
  }
  return { normalBlocks: blocks };
}

interface TableCellData {
  tag: "td" | "th";
  colspan: number;
  rowspan: number;
  colStart: number;
  colwidth: number[];
  vMerge: "none" | "restart" | "continue";
  node: XmlNode;
  styleParts: string[];
  cellAttrs: string;
  html: string;
}

interface TableRowData {
  cells: TableCellData[];
  isHeader: boolean;
}

interface TableStyleAttrs {
  borders: XmlNode | null;
  cellMar: XmlNode | null;
}

function tableStyleFor(tblPr: XmlNode | null, ctx: DocxContext): TableStyleAttrs {
  const styleId = attr(firstChild(tblPr, "tblStyle"), "val");
  let borders: XmlNode | null = null;
  let cellMar: XmlNode | null = null;
  for (const style of styleChain(ctx.styles, styleId)) {
    if (style.tblBorders) borders = style.tblBorders;
    if (style.tblCellMar) cellMar = style.tblCellMar;
  }
  const directBorders = firstChild(tblPr, "tblBorders");
  if (directBorders) borders = directBorders;
  const directCellMar = firstChild(tblPr, "tblCellMar");
  if (directCellMar) cellMar = directCellMar;
  return { borders, cellMar };
}

function borderCss(borderNode: XmlNode | null): string {
  if (!borderNode) return "none";
  const val = (attr(borderNode, "val") ?? "").toLowerCase();
  if (!val || val === "nil" || val === "none") return "none";
  const sz = parseNumber(attr(borderNode, "sz"));
  const width = sz && sz > 0 ? Math.max(1, Math.round((sz / 8) * 2) / 2) : 1;
  const color = normalizeHex(attr(borderNode, "color")) ?? "#000000";
  const style =
    val === "double"
      ? "double"
      : val === "dashed" || val === "dashSmallGap"
        ? "dashed"
        : val === "dotted"
          ? "dotted"
          : "solid";
  return `${width}px ${style} ${color}`;
}

function parseTableBorders(
  style: TableStyleAttrs,
  tcPr: XmlNode | null,
): { top: string; right: string; bottom: string; left: string } {
  const cellBorders = firstChild(tcPr, "tcBorders");
  const pick = (side: "top" | "right" | "bottom" | "left"): XmlNode | null => {
    const inner = side === "top" || side === "bottom" ? "insideH" : "insideV";
    const direct = firstChild(cellBorders, side);
    if (direct) return direct;
    const tableSide = firstChild(style.borders, side);
    if (tableSide) return tableSide;
    const inside = firstChild(style.borders, inner);
    if (inside) return inside;
    const opposite =
      side === "top" ? "bottom" : side === "bottom" ? "top" : side === "left" ? "right" : "left";
    return firstChild(style.borders, opposite);
  };
  return {
    top: borderCss(pick("top")),
    right: borderCss(pick("right")),
    bottom: borderCss(pick("bottom")),
    left: borderCss(pick("left")),
  };
}

function cellPaddingCss(tcPr: XmlNode | null, style: TableStyleAttrs): string | undefined {
  const tcMar = firstChild(tcPr, "tcMar") ?? style.cellMar;
  if (!tcMar) return undefined;
  const parts: string[] = [];
  const read = (side: string) => {
    const node = firstChild(tcMar, side);
    const w = parseNumber(attr(node, "w"));
    if (w === undefined) return null;
    return `${Math.round(twipsToPt(w) * 10) / 10}pt`;
  };
  const top = read("top");
  const right = read("right");
  const bottom = read("bottom");
  const left = read("left");
  if (!top && !right && !bottom && !left) return undefined;
  if (top) parts.push(`padding-top:${top}`);
  if (right) parts.push(`padding-right:${right}`);
  if (bottom) parts.push(`padding-bottom:${bottom}`);
  if (left) parts.push(`padding-left:${left}`);
  return parts.join(";");
}

function parseTableContext(tbl: XmlNode, ctx: DocxContext): {
  tblPr: XmlNode | null;
  grid: number[];
  rows: XmlNode[];
  style: TableStyleAttrs;
} {
  const tblPr = firstChild(tbl, "tblPr");
  const tblGrid = firstChild(tbl, "tblGrid");
  const grid = childrenNamed(tblGrid, "gridCol")
    .map((col) => parseNumber(attr(col, "w")) ?? 0)
    .filter((width) => width > 0);
  const rows: XmlNode[] = [];
  const collect = (nodes: XmlNode[]) => {
    for (const node of nodes) {
      if (node.tag === "tr") rows.push(node);
      else if (node.tag === "sdt") {
        const content = firstChild(node, "sdtContent");
        if (content) collect(content.children);
      } else if (node.tag === "customXml") {
        collect(node.children);
      }
    }
  };
  collect(tbl.children);
  return { tblPr, grid, rows, style: tableStyleFor(tblPr, ctx) };
}

function parseTableRowCells(
  tr: XmlNode,
  grid: number[],
  style: TableStyleAttrs,
): TableRowData {
  const trPr = firstChild(tr, "trPr");
  const headerNode = firstChild(trPr, "tblHeader");
  const isHeader = Boolean(headerNode && parseToggle(headerNode) !== false);
  const cells: TableCellData[] = [];
  let col = 0;

  const collectCells = (nodes: XmlNode[]) => {
    for (const node of nodes) {
      if (node.tag === "tc") {
        const tcPr = firstChild(node, "tcPr");
        const gridSpan = parseNumber(attr(firstChild(tcPr, "gridSpan"), "val")) ?? 1;
        const vMergeNode = firstChild(tcPr, "vMerge");
        const vMergeVal = attr(vMergeNode, "val");
        const vMerge: TableCellData["vMerge"] = !vMergeNode
          ? "none"
          : vMergeVal && /restart/i.test(vMergeVal)
            ? "restart"
            : "continue";
        const shading = normalizeHex(attr(firstChild(tcPr, "shd"), "fill"));
        const borders = parseTableBorders(style, tcPr);
        const padding = cellPaddingCss(tcPr, style);
        const align = parseParaProps(firstChild(firstChild(node, "p"), "pPr")).align;
        const styleParts = [
          `border-top:${borders.top}`,
          `border-right:${borders.right}`,
          `border-bottom:${borders.bottom}`,
          `border-left:${borders.left}`,
        ];
        if (shading) styleParts.push(`background-color:${shading}`);
        if (padding) styleParts.push(padding);
        if (align && align !== "left") styleParts.push(`text-align:${align}`);
        const colwidth: number[] = [];
        for (let offset = 0; offset < gridSpan; offset += 1) {
          const rawWidth = grid[col + offset];
          colwidth.push(Math.max(24, Math.round(twipsToPx(rawWidth ?? 0) || 60)));
        }
        cells.push({
          tag: isHeader ? "th" : "td",
          colspan: gridSpan,
          rowspan: 1,
          colStart: col,
          colwidth,
          vMerge,
          node,
          styleParts,
          cellAttrs: "",
          html: "",
        });
        col += gridSpan;
      } else if (node.tag === "sdt") {
        const content = firstChild(node, "sdtContent");
        if (content) collectCells(content.children);
      } else if (node.tag === "customXml") {
        collectCells(node.children);
      }
    }
  };
  collectCells(tr.children);
  return { cells, isHeader };
}

function parseTableAlign(tblPr: XmlNode | null): "left" | "center" | "right" | undefined {
  const value = (attr(firstChild(tblPr, "jc"), "val") ?? "").toLowerCase();
  if (value === "center") return "center";
  if (value === "right" || value === "end") return "right";
  if (value === "left" || value === "start") return "left";
  return undefined;
}

interface ParsedCellList {
  tag: "ol" | "ul";
  attrs: string;
  items: string[];
}

function parseSingleListHtml(html: string): ParsedCellList | null {
  const trimmed = html.trim();
  const match = /^<(ol|ul)([^>]*)>([\s\S]*?)<\/\1>([\s\S]*)$/i.exec(trimmed);
  if (!match) return null;
  const tail = (match[4] ?? "").replace(/<p[^>]*>(?:\s|<br\s*\/?>)*<\/p>/gi, "").trim();
  if (tail) return null;
  const tag = match[1]!.toLowerCase() as "ol" | "ul";
  const attrs = match[2] ?? "";
  const inner = match[3] ?? "";
  const items = inner.match(/<li(?:\s[^>]*)?>[\s\S]*?<\/li>/gi) ?? [];
  if (items.length === 0) return null;
  const openCount = (inner.match(/<li(?:\s[^>]*)?>/gi) ?? []).length;
  if (openCount !== items.length) return null;
  if (inner.replace(/<li(?:\s[^>]*)?>[\s\S]*?<\/li>/gi, "").trim()) return null;
  return { tag, attrs, items };
}

function splitListRow(row: TableRowData): TableRowData[] {
  if (row.isHeader) return [row];
  if (row.cells.some((cell) => cell.colspan > 1 || cell.rowspan > 1)) return [row];
  const parsed = row.cells.map((cell) => parseSingleListHtml(cell.html));
  if (parsed.filter(Boolean).length < 2) return [row];
  const maxItems = Math.max(0, ...parsed.map((item) => item?.items.length ?? 0));
  if (maxItems < 4) return [row];
  const ranges: Array<[number, number]> = [
    [0, 1],
    [1, maxItems],
  ];
  const result: TableRowData[] = [];
  for (let chunk = 0; chunk < ranges.length; chunk += 1) {
    const [startIndex, endIndex] = ranges[chunk]!;
    const cells = row.cells.map((cell, cellIndex) => {
      const list = parsed[cellIndex];
      let html: string;
      if (list) {
        const items = list.items.slice(startIndex, endIndex);
        if (items.length === 0) {
          html = "<p></p>";
        } else {
          const attrs = list.attrs.replace(/\sstart="[^"]*"/gi, "");
          const cleanedItems = items.map((item) =>
            item
              .replace(
                /<p([^>]*?)style="([^"]*)"/gi,
                (_, before: string, style: string) =>
                  `<p${before}style="margin-bottom:0;${style
                    .replace(/margin-bottom\s*:\s*[^;]+;?/gi, "")
                    .replace(/margin-left\s*:\s*[^;"]+;?/gi, "")}"`,
              )
              .replace(/<p>/gi, '<p style="margin-bottom:0">'),
          );
          if (list.tag === "ol") {
            const baseMatch = /start="?(\d+)/i.exec(list.attrs);
            const baseStart = baseMatch ? Number(baseMatch[1]) : 1;
            const startNumber = baseStart + startIndex;
            html = `<ol${attrs}${startNumber !== 1 ? ` start="${startNumber}"` : ""}>${cleanedItems.join("")}</ol>`;
          } else {
            html = `<ul${attrs}>${cleanedItems.join("")}</ul>`;
          }
        }
      } else {
        html = chunk === 0 ? cell.html : "<p></p>";
      }
      const styleParts = cell.styleParts.map((part) => {
        if (chunk === 0 && /^border-bottom:/i.test(part)) return "border-bottom:none";
        if (chunk > 0 && /^border-top:/i.test(part)) return "border-top:none";
        return part;
      });
      const cellAttrs = [
        cell.colspan > 1 ? `colspan="${cell.colspan}"` : "",
        `colwidth="${cell.colwidth.join(",")}"`,
        `style="${styleParts.join(";")}"`,
      ]
        .filter(Boolean)
        .join(" ");
      return { ...cell, html, styleParts, cellAttrs };
    });
    result.push({ cells, isHeader: row.isHeader });
  }
  return result;
}

function renderTable(tbl: XmlNode, ctx: DocxContext): string {
  const { tblPr, grid, rows, style } = parseTableContext(tbl, ctx);
  const parsedRows = rows.map((row) => parseTableRowCells(row, grid, style));

  for (const row of parsedRows) {
    for (const cell of row.cells) {
      const contentNodes = cell.node.children.filter((child) => child.tag !== "tcPr");
      const previousInTableCell = ctx.inTableCell;
      ctx.inTableCell = true;
      cell.html = renderBlocks(contentNodes, ctx) || "<p></p>";
      ctx.inTableCell = previousInTableCell;
      cell.cellAttrs = [
        cell.colspan > 1 ? `colspan="${cell.colspan}"` : "",
        `colwidth="${cell.colwidth.join(",")}"`,
        `style="${cell.styleParts.join(";")}"`,
      ]
        .filter(Boolean)
        .join(" ");
    }
  }

  const active = new Map<number, TableCellData>();
  const finalRows: TableRowData[] = [];

  for (const row of parsedRows) {
    const finalCells: TableCellData[] = [];
    for (const cell of row.cells) {
      const overlapping: number[] = [];
      for (const [key, merge] of active) {
        if (cell.colStart < key + merge.colspan && cell.colStart + cell.colspan > key) {
          overlapping.push(key);
        }
      }
      if (cell.vMerge === "continue") {
        const merge = active.get(cell.colStart);
        if (merge && merge.colspan === cell.colspan && cell.colStart === merge.colStart) {
          merge.rowspan += 1;
          continue;
        }
        for (const key of overlapping) active.delete(key);
        continue;
      }
      for (const key of overlapping) active.delete(key);
      if (cell.vMerge === "restart") active.set(cell.colStart, cell);
      finalCells.push(cell);
    }
    finalRows.push({ cells: finalCells, isHeader: row.isHeader });
  }

  const serializedRows = finalRows
    .flatMap((row) => splitListRow(row))
    .map((row) => {
      const cells = row.cells
        .map((cell) => {
          const extra = [
            cell.rowspan > 1 ? `rowspan="${cell.rowspan}"` : "",
            cell.cellAttrs,
          ]
            .filter(Boolean)
            .join(" ");
          return `<${cell.tag}${extra ? ` ${extra}` : ""}>${cell.html}</${cell.tag}>`;
        })
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");

  if (!serializedRows) {
    return "<table><tbody><tr><td><p></p></td></tr></tbody></table>";
  }
  const align = parseTableAlign(tblPr);
  const tableWidthPx = grid.reduce((sum, width) => sum + twipsToPx(width), 0);
  const zoom =
    ctx.tableMaxWidth && tableWidthPx > ctx.tableMaxWidth
      ? Math.max(0.35, ctx.tableMaxWidth / tableWidthPx)
      : 1;
  const styleParts: string[] = [];
  if (align === "center") {
    styleParts.push("margin-left:auto", "margin-right:auto");
  } else if (align === "right") {
    styleParts.push("margin-left:0", "margin-right:0");
  }
  if (zoom < 1) styleParts.push(`zoom:${Math.round(zoom * 1000) / 1000}`);
  const tableStyle = styleParts.length > 0 ? ` style="${styleParts.join(";")}"` : "";
  return `<table${tableStyle}><tbody>${serializedRows}</tbody></table>`;
}

interface FlatListItem {
  level: number;
  ordered: boolean;
  type: string | null;
  start: number;
  html: string;
}

interface ListTreeNode {
  ordered: boolean;
  type: string | null;
  start: number;
  items: Array<{ html: string; children: ListTreeNode[] }>;
}

function buildListTree(items: FlatListItem[]): ListTreeNode[] {
  const roots: ListTreeNode[] = [];
  const stack: Array<{ level: number; node: ListTreeNode }> = [];

  for (const item of items) {
    while (stack.length > 0 && item.level < stack[stack.length - 1].level) {
      stack.pop();
    }
    let current = stack[stack.length - 1];
    const needsNew =
      !current ||
      item.level > current.level ||
      current.node.ordered !== item.ordered ||
      current.node.type !== item.type;
    if (needsNew) {
      const node: ListTreeNode = {
        ordered: item.ordered,
        type: item.type,
        start: item.start,
        items: [],
      };
      if (stack.length === 0 || !current) {
        roots.push(node);
      } else if (item.level > current.level) {
        const parentItem = current.node.items[current.node.items.length - 1];
        if (parentItem) parentItem.children.push(node);
        else roots.push(node);
      } else {
        // Same level but different list kind: restart under the same parent.
        if (stack.length === 1) roots.push(node);
        else {
          const parent = stack[stack.length - 2].node;
          const parentItem = parent.items[parent.items.length - 1];
          if (parentItem) parentItem.children.push(node);
          else roots.push(node);
        }
      }
      stack.push({ level: item.level, node });
      current = stack[stack.length - 1];
    }
    current.node.items.push({ html: item.html, children: [] });
  }
  return roots;
}

function renderListTree(nodes: ListTreeNode[]): string {
  return nodes
    .map((node) => {
      const tag = node.ordered ? "ol" : "ul";
      const attrs: string[] = [];
      if (node.ordered && node.start !== 1) attrs.push(`start="${node.start}"`);
      if (node.ordered && node.type && node.type !== "1") attrs.push(`type="${node.type}"`);
      const items = node.items
        .map(
          (item) =>
            `<li>${item.html}${item.children.length > 0 ? renderListTree(item.children) : ""}</li>`,
        )
        .join("");
      return `<${tag}${attrs.length > 0 ? ` ${attrs.join(" ")}` : ""}>${items}</${tag}>`;
    })
    .join("");
}

function renderBlocks(nodes: XmlNode[], ctx: DocxContext): string {
  const output: string[] = [];
  let listItems: FlatListItem[] = [];

  const flushList = () => {
    if (listItems.length === 0) return;
    output.push(renderListTree(buildListTree(listItems)));
    listItems = [];
  };

  const visit = (items: XmlNode[]) => {
    for (const node of items) {
      if (!node.tag) continue;
      switch (node.tag) {
        case "p": {
          const rendered = renderParagraph(node, ctx);
          const nextSection = ctx.nextSectionByParagraph?.get(node);
          if (nextSection) ctx.tableMaxWidth = pageContentWidthPx(nextSection);
          if (rendered.listInfo) {
            listItems.push({
              level: rendered.listInfo.level,
              ordered: rendered.listInfo.ordered,
              type: rendered.listInfo.type,
              start: rendered.listInfo.start,
              html: rendered.listInfo.itemHtml,
            });
          } else {
            flushList();
            output.push(...rendered.normalBlocks);
          }
          break;
        }
        case "tbl": {
          flushList();
          output.push(renderTable(node, ctx));
          break;
        }
        case "sdt": {
          const content = firstChild(node, "sdtContent");
          if (content) visit(content.children);
          break;
        }
        case "customXml": {
          visit(node.children);
          break;
        }
        case "sectPr": {
          break;
        }
        case "altChunk": {
          ctx.warnings.push("Sebagian konten tertanam (altChunk) tidak dapat diimpor.");
          break;
        }
        default: {
          if (node.children.some((child) => child.tag === "p" || child.tag === "tbl")) {
            visit(node.children);
          }
          break;
        }
      }
    }
  };
  visit(nodes);
  flushList();
  return output.join("");
}

function parseSectionPage(
  sectPr: XmlNode | null,
  ctx: DocxContext,
  collectHeaderFooter = true,
): PageConfig {
  const base: PageConfig = {
    ...DEFAULT_PAGE,
    margins: { ...DEFAULT_PAGE.margins },
    fontFamily: ctx.baseRun.fontFamily ?? DEFAULT_PAGE.fontFamily,
    fontSize: ctx.baseRun.fontSize ?? DEFAULT_PAGE.fontSize,
    lineHeight: 1.15,
  };
  if (ctx.basePara.line !== undefined) {
    const value =
      !ctx.basePara.lineRule || ctx.basePara.lineRule === "auto"
        ? ctx.basePara.line / 240
        : ctx.basePara.line / Math.max(1, (ctx.baseRun.fontSize ?? 12) * 20);
    base.lineHeight = clamp(Math.round(value * 100) / 100, 1, 3);
  }
  base.fontSize = clamp(Math.round(base.fontSize * 2) / 2, 7, 24);
  if (!sectPr) return base;

  const pgSz = firstChild(sectPr, "pgSz");
  const pgMar = firstChild(sectPr, "pgMar");
  let orientation: "portrait" | "landscape" = "portrait";
  let paper: PaperSize = base.paper;

  const widthTwips = parseNumber(attr(pgSz, "w"));
  const heightTwips = parseNumber(attr(pgSz, "h"));
  if (widthTwips && heightTwips) {
    orientation =
      (attr(pgSz, "orient") ?? "").toLowerCase() === "landscape" || widthTwips > heightTwips
        ? "landscape"
        : "portrait";
    const portraitWidth = twipsToMm(orientation === "landscape" ? heightTwips : widthTwips);
    const portraitHeight = twipsToMm(orientation === "landscape" ? widthTwips : heightTwips);
    let best: PaperSize = "A4";
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const [key, size] of Object.entries(PAPER_MM) as Array<
      [PaperSize, { width: number; height: number }]
    >) {
      const distance =
        Math.abs(size.width - portraitWidth) + Math.abs(size.height - portraitHeight);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = key;
      }
    }
    paper = best;
  }

  const margin = (name: string, fallback: number): number => {
    const value = parseNumber(attr(pgMar, name));
    if (value === undefined) return fallback;
    return clamp(Math.round(twipsToMm(value) * 100) / 100, 5, 60);
  };

  const page: PageConfig = {
    ...base,
    paper,
    orientation,
    margins: {
      top: margin("top", base.margins.top),
      right: margin("right", base.margins.right),
      bottom: margin("bottom", base.margins.bottom),
      left: margin("left", base.margins.left),
    },
  };

  if (!collectHeaderFooter) return page;

  const parseRefs = (refTag: "headerReference" | "footerReference"): Map<string, string> => {
    const result = new Map<string, string>();
    for (const ref of childrenNamed(sectPr, refTag)) {
      const type = (attr(ref, "type") ?? "default").toLowerCase();
      const id = attr(ref, "id");
      if (id) result.set(type, id);
    }
    return result;
  };

  const headerRefs = parseRefs("headerReference");
  const footerRefs = parseRefs("footerReference");
  const headerDistance = parseNumber(attr(pgMar, "header"));
  const footerDistance = parseNumber(attr(pgMar, "footer"));
  const titlePgNode = firstChild(sectPr, "titlePg");
  const differentFirst = Boolean(titlePgNode && parseToggle(titlePgNode) !== false);
  const differentOddEven = headerRefs.has("even") || footerRefs.has("even");

  (ctx as DocxContext & { sectionRefs?: unknown }).sectionRefs = {
    headerRefs,
    footerRefs,
  };

  if (
    headerRefs.size > 0 ||
    footerRefs.size > 0 ||
    differentFirst ||
    differentOddEven
  ) {
    const empty = (): HeaderFooterText => ({ left: "", center: "", right: "" });
    const hf: HeaderFooterConfig = {
      header: empty(),
      footer: empty(),
      differentFirst,
      differentOddEven,
      showDocumentText: true,
      headerFromTop:
        headerDistance !== undefined
          ? clamp(Math.round(twipsToMm(headerDistance) * 100) / 100, 0, 100)
          : 12.7,
      footerFromBottom:
        footerDistance !== undefined
          ? clamp(Math.round(twipsToMm(footerDistance) * 100) / 100, 0, 100)
          : 12.7,
      pageNumber: { margin: null, format: "decimal", startAt: 1 },
    };
    (ctx as DocxContext & { sectionHf?: HeaderFooterConfig }).sectionHf = hf;
  }

  return page;
}

function trimTrailingEmptyParagraphs(html: string): string {
  let result = html.trim();
  for (;;) {
    const match = result.match(/<p\b[^>]*>(?:(?!<\/p>).)*<\/p>\s*$/s);
    if (!match || match.index === undefined) break;
    const inner = match[0]
      .replace(/^<p\b[^>]*>/i, "")
      .replace(/<\/p>\s*$/i, "");
    const text = inner
      .replace(/<br\s*\/?>/gi, "")
      .replace(/<[^>]+>/g, "")
      .replace(/&(nbsp|emsp|ensp|thinsp|#160|#8201|#8194|#8195);/gi, "")
      .replace(/[\u00a0\u2002\u2003\u2009]/g, "")
      .trim();
    if (text) break;
    result = result.slice(0, match.index).trimEnd();
  }
  return result;
}

async function renderHeaderFooterParts(
  zip: JSZip,
  ctx: DocxContext,
  page: PageConfig,
): Promise<void> {
  const sectionRefs = (ctx as DocxContext & {
    sectionRefs?: { headerRefs: Map<string, string>; footerRefs: Map<string, string> };
  }).sectionRefs;
  const sectionHf = (ctx as DocxContext & { sectionHf?: HeaderFooterConfig }).sectionHf;
  if (!sectionRefs || !sectionHf) return;

  const renderPart = async (
    kind: "header" | "footer",
    relId: string,
  ): Promise<HeaderFooterText | null> => {
    const rel = ctx.relationships.get(relId);
    if (!rel) return null;
    const partPath = path.posix.normalize(
      rel.target.startsWith("/")
        ? rel.target.replace(/^\/+/, "")
        : path.posix.join("word", rel.target),
    );
    const xmlText = await readZipText(zip, partPath);
    if (!xmlText) return null;
    const root = parseXml(xmlText);
    const partDir = path.posix.dirname(partPath);
    const relsPath = `${partDir}/_rels/${path.posix.basename(partPath)}.rels`;
    const relsXml = await readZipText(zip, relsPath);
    let partCtx = ctx;
    if (relsXml) {
      const partRels = parseRelationships(parseXml(relsXml));
      if (partRels.size > 0) {
        const partAssets = await loadPartAssets(zip, partPath, partRels, ctx);
        partCtx = {
          ...ctx,
          relationships: new Map([...ctx.relationships, ...partRels]),
          assets: new Map([...ctx.assets, ...partAssets]),
        };
      }
    }
    const container = root.tag === "hdr" || root.tag === "ftr" ? root : root.children.find((child) => child.tag === "hdr" || child.tag === "ftr");
    const children = container?.children ?? root.children;
    const html = trimTrailingEmptyParagraphs(renderBlocks(children, partCtx));
    if (!html) return null;
    return { left: "", center: "", right: "", html };
  };

  const assign = async (
    refs: Map<string, string>,
    kind: "header" | "footer",
  ) => {
    for (const [type, relId] of refs) {
      const text = await renderPart(kind, relId);
      if (!text) continue;
      if (kind === "header") {
        if (type === "default") sectionHf.header = text;
        else if (type === "first") sectionHf.firstHeader = text;
        else if (type === "even") sectionHf.evenHeader = text;
      } else if (type === "default") sectionHf.footer = text;
      else if (type === "first") sectionHf.firstFooter = text;
      else if (type === "even") sectionHf.evenFooter = text;
    }
  };

  await assign(sectionRefs.headerRefs, "header");
  await assign(sectionRefs.footerRefs, "footer");

  const hasContent = (part: HeaderFooterText | undefined) =>
    Boolean(part && (part.html?.trim() || part.left || part.center || part.right));
  if (
    hasContent(sectionHf.header) ||
    hasContent(sectionHf.footer) ||
    hasContent(sectionHf.firstHeader) ||
    hasContent(sectionHf.firstFooter) ||
    hasContent(sectionHf.evenHeader) ||
    hasContent(sectionHf.evenFooter)
  ) {
    page.headerFooter = sectionHf;
  }
}

export async function convertDocxToDocument(
  buffer: Buffer,
  options: DocxConvertOptions = {},
): Promise<ConvertedDocument> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error("File DOCX tidak dapat dibaca. Pastikan file tidak rusak.");
  }

  const documentXmlText = await readZipText(zip, "word/document.xml");
  if (!documentXmlText) {
    throw new Error("Struktur DOCX tidak dikenali (word/document.xml tidak ditemukan).");
  }
  const documentXml = parseXml(documentXmlText);
  const documentRoot = documentXml.tag === "document" ? documentXml : findDescendant(documentXml, "document") ?? documentXml;
  const body = firstChild(documentRoot, "body");
  if (!body) throw new Error("Isi dokumen tidak ditemukan di dalam file DOCX.");

  const themeXmlText = await readZipText(zip, "word/theme/theme1.xml");
  const theme = resolveTheme(themeXmlText ? parseXml(themeXmlText) : null);

  const stylesXmlText = await readZipText(zip, "word/styles.xml");
  const { styles, normalStyleId, docDefaults } = parseStyles(
    stylesXmlText ? parseXml(stylesXmlText) : null,
    theme,
  );

  const numberingXmlText = await readZipText(zip, "word/numbering.xml");
  const numbering = parseNumbering(numberingXmlText ? parseXml(numberingXmlText) : null);

  const relsXmlText = await readZipText(zip, "word/_rels/document.xml.rels");
  const relationships = parseRelationships(relsXmlText ? parseXml(relsXmlText) : null);

  const normalChain = styleChain(styles, normalStyleId ?? undefined);
  const basePara = mergeProps<ParaProps>(
    docDefaults.pPr,
    ...normalChain.map((style) => style.pPr),
  );
  const baseRun = mergeProps<RunProps>(
    docDefaults.rPr,
    ...normalChain.map((style) => style.rPr),
  );

  const ctx: DocxContext = {
    styles,
    normalStyleId,
    docDefaults,
    basePara,
    baseRun,
    themeColors: theme.colors,
    themeFonts: theme.fonts,
    numbering,
    relationships,
    assets: new Map(),
    warnings: [],
    imageCount: 0,
    numberingCounters: new Map(),
  };

  ctx.assets = await loadPartAssets(zip, "word/document.xml", relationships, ctx);

  const bodyChildren = body.children.filter((child) => child.tag !== "sectPr");

  const sectionNodes: XmlNode[] = [];
  for (const child of bodyChildren) {
    if (child.tag !== "p") continue;
    const sect = firstChild(firstChild(child, "pPr"), "sectPr");
    if (sect) sectionNodes.push(sect);
  }
  const finalSectPr = firstChild(body, "sectPr");
  if (finalSectPr) sectionNodes.push(finalSectPr);
  const allSetups =
    sectionNodes.length > 0
      ? sectionNodes.map((node, index) => parseSectionPage(node, ctx, index === 0))
      : [parseSectionPage(null, ctx, true)];
  const page = allSetups[0]!;

  const sectionIndexByNode = new Map<XmlNode, number>();
  sectionNodes.forEach((node, index) => sectionIndexByNode.set(node, index));
  const nextSectionByParagraph = new Map<XmlNode, PageConfig>();
  for (const child of bodyChildren) {
    if (child.tag !== "p" || !sectionBreakAfterParagraph(child)) continue;
    const sect = firstChild(firstChild(child, "pPr"), "sectPr");
    if (!sect) continue;
    const index = sectionIndexByNode.get(sect);
    if (index === undefined) continue;
    nextSectionByParagraph.set(child, allSetups[index + 1] ?? allSetups[index]!);
  }
  ctx.nextSectionByParagraph = nextSectionByParagraph;
  ctx.tableMaxWidth = pageContentWidthPx(page);
  const html = trimTrailingEmptyParagraphs(renderBlocks(bodyChildren, ctx));
  await renderHeaderFooterParts(zip, ctx, page);

  if (allSetups.length > 1) {
    const hf: HeaderFooterConfig = page.headerFooter ?? {
      ...DEFAULT_HEADER_FOOTER,
      header: { ...DEFAULT_HEADER_FOOTER.header },
      footer: { ...DEFAULT_HEADER_FOOTER.footer },
      pageNumber: { ...DEFAULT_HEADER_FOOTER.pageNumber },
    };
    const clonePart = (part: HeaderFooterText): HeaderFooterText => ({
      left: part.left,
      center: part.center,
      right: part.right,
      ...(typeof part.html === "string" ? { html: part.html } : {}),
      ...(part.images ? { images: [...part.images] } : {}),
      ...(part.format ? { format: { ...part.format } } : {}),
    });
    const readDistance = (
      sectPr: XmlNode | undefined,
      name: "header" | "footer",
      fallback: number,
    ): number => {
      const pgMar = firstChild(sectPr ?? null, "pgMar");
      const value = parseNumber(attr(pgMar, name));
      return value === undefined
        ? fallback
        : clamp(Math.round(twipsToMm(value) * 100) / 100, 0, 100);
    };
    let previousHeader = hf.headerFromTop;
    let previousFooter = hf.footerFromBottom;
    const sections: HeaderFooterSection[] = allSetups.slice(1).map((setup, index) => {
      const sectNode = sectionNodes[index + 1];
      const headerFromTop = readDistance(sectNode, "header", previousHeader);
      const footerFromBottom = readDistance(sectNode, "footer", previousFooter);
      previousHeader = headerFromTop;
      previousFooter = footerFromBottom;
      return {
        startPage: index + 2,
        header: clonePart(hf.header),
        footer: clonePart(hf.footer),
        ...(hf.firstHeader ? { firstHeader: clonePart(hf.firstHeader) } : {}),
        ...(hf.firstFooter ? { firstFooter: clonePart(hf.firstFooter) } : {}),
        ...(hf.evenHeader ? { evenHeader: clonePart(hf.evenHeader) } : {}),
        ...(hf.evenFooter ? { evenFooter: clonePart(hf.evenFooter) } : {}),
        pageNumber: {
          ...hf.pageNumber,
          startAt: hf.pageNumber.startAt + index + 1,
        },
        page: {
          paper: setup.paper,
          orientation: setup.orientation,
          margins: { ...setup.margins },
        },
        headerFromTop,
        footerFromBottom,
      };
    });
    page.headerFooter = { ...hf, sections };
  }

  let title = options.fileName
    ? options.fileName.replace(/\.docx?$/i, "").replace(/[_-]+/g, " ").trim()
    : "";
  const coreXmlText = await readZipText(zip, "docProps/core.xml");
  if (coreXmlText) {
    const coreTitle = textOf(findDescendant(parseXml(coreXmlText), "title")).trim();
    if (coreTitle) title = coreTitle;
  }
  if (!title) title = "Dokumen impor";

  const finalHtml = html.trim() || "<p></p>";
  const words = finalHtml.replace(/<[^>]+>/g, " ").trim().split(/\s+/).filter(Boolean).length;

  return {
    format: "docx",
    title: title.slice(0, 100),
    content: {
      version: 1,
      blocks: [{ id: newId("blk"), type: "richtext", html: finalHtml }],
    },
    page,
    warnings: Array.from(new Set(ctx.warnings)),
    stats: { images: ctx.imageCount, words },
  };
}
