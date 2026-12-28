"use client";

import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpToLine,
  Blocks,
  CalendarClock,
  ChevronsDown,
  ChevronsUp,
  FilePlus2,
  FileText,
  Globe,
  Hash,
  ImagePlus,
  Link2,
  PanelBottom,
  PanelTop,
  TextCursorInput,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DEFAULT_HEADER_FOOTER,
  type HeaderFooterAlign,
  type HeaderFooterConfig,
  type HeaderFooterSection,
  type HeaderFooterSlot,
  type HeaderFooterText,
  type HeaderFooterTextFormat,
  type HeaderFooterVariant,
  type PageConfig,
  type PageNumberConfig,
  type PageNumberFormat,
  type PaperSize,
  type SectionPageSetup,
} from "@/lib/documents/types";
import { mmToPx, type PageGeometry } from "./pagination";
import { useDismissOnOutside } from "./global-data";

export interface HeaderFooterInfo {
  author: string;
  fileName: string;
  filePath: string;
  title: string;
}

export const DEFAULT_HEADER_FOOTER_INFO: HeaderFooterInfo = {
  author: "Administrator",
  fileName: "Template.docx",
  filePath: "/app/templates",
  title: "Template",
};

const MAX_HF_IMAGE_BYTES = 2 * 1024 * 1024;

function emptyHeaderFooterText(): HeaderFooterText {
  return { left: "", center: "", right: "" };
}

export function cloneHeaderFooterText(part: HeaderFooterText): HeaderFooterText {
  return {
    left: part.left,
    center: part.center,
    right: part.right,
    ...(part.images ? { images: [...part.images] } : {}),
    ...(part.format ? { format: { ...part.format } } : {}),
  };
}

/** Text format of a header/footer part with the document defaults as fallback. */
function headerFooterTextStyle(
  part: HeaderFooterText,
  fontFamily: string,
  fontSize: string,
): CSSProperties {
  const format = part.format ?? {};
  return {
    fontFamily: format.fontFamily ? `'${format.fontFamily}', serif` : fontFamily,
    fontSize: format.fontSize ? `${format.fontSize}pt` : fontSize,
    fontWeight: format.bold ? 700 : undefined,
    fontStyle: format.italic ? "italic" : undefined,
    textDecoration: format.underline ? "underline" : undefined,
    color: format.color ?? "#111827",
  };
}

/** Fills missing fields so old saved page configs stay valid. */
export function normalizeHeaderFooter(value: unknown): HeaderFooterConfig {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<HeaderFooterConfig>;
  const textFormatOf = (input: unknown): HeaderFooterTextFormat | undefined => {
    if (!input || typeof input !== "object") return undefined;
    const item = input as Partial<HeaderFooterTextFormat>;
    const next: HeaderFooterTextFormat = {};
    if (item.bold) next.bold = true;
    if (item.italic) next.italic = true;
    if (item.underline) next.underline = true;
    if (typeof item.fontFamily === "string" && item.fontFamily.trim()) {
      next.fontFamily = item.fontFamily.trim();
    }
    const size = Number(item.fontSize);
    if (Number.isFinite(size) && size >= 4 && size <= 200) next.fontSize = size;
    if (typeof item.color === "string" && /^#[0-9a-f]{6}$/i.test(item.color)) {
      next.color = item.color;
    }
    return Object.keys(next).length > 0 ? next : undefined;
  };
  const part = (input: unknown): HeaderFooterText => {
    const item = (input && typeof input === "object" ? input : {}) as Partial<HeaderFooterText>;
    const format = textFormatOf(item.format);
    return {
      left: typeof item.left === "string" ? item.left : "",
      center: typeof item.center === "string" ? item.center : "",
      right: typeof item.right === "string" ? item.right : "",
      ...(Array.isArray(item.images) && item.images.length > 0
        ? { images: item.images.filter((src): src is string => typeof src === "string") }
        : {}),
      ...(format ? { format } : {}),
    };
  };
  const paperSizes: PaperSize[] = ["A4", "F4", "Letter"];
  const parseSectionPage = (input: unknown): SectionPageSetup | undefined => {
    if (!input || typeof input !== "object") return undefined;
    const item = input as Partial<SectionPageSetup>;
    if (!paperSizes.includes(item.paper as PaperSize)) return undefined;
    if (item.orientation !== "portrait" && item.orientation !== "landscape") return undefined;
    const margins = item.margins;
    if (!margins || typeof margins !== "object") return undefined;
    const sides = [margins.top, margins.right, margins.bottom, margins.left].map(Number);
    if (!sides.every((value) => Number.isFinite(value))) return undefined;
    return {
      paper: item.paper as PaperSize,
      orientation: item.orientation,
      margins: {
        top: Math.max(0, Math.min(100, sides[0] ?? 25.4)),
        right: Math.max(0, Math.min(100, sides[1] ?? 25.4)),
        bottom: Math.max(0, Math.min(100, sides[2] ?? 25.4)),
        left: Math.max(0, Math.min(100, sides[3] ?? 25.4)),
      },
    };
  };
  const formats: PageNumberFormat[] = [
    "decimal",
    "roman-lower",
    "roman-upper",
    "letters-lower",
    "letters-upper",
  ];
  const number = (input: unknown, fallback: number) => {
    const parsed = Number(input);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const formatOf = (input: unknown): PageNumberFormat =>
    formats.includes(input as PageNumberFormat) ? (input as PageNumberFormat) : "decimal";
  const parsePageNumber = (input: unknown, fallback: PageNumberConfig): PageNumberConfig => {
    const item = (input && typeof input === "object" ? input : {}) as Partial<PageNumberConfig>;
    return {
      margin: item.margin === "left" || item.margin === "right" ? item.margin : null,
      format: formatOf(item.format ?? fallback.format),
      startAt: Math.max(0, Math.round(number(item.startAt, fallback.startAt))),
    };
  };
  const pageNumber = parsePageNumber(raw.pageNumber, {
    margin: null,
    format: "decimal",
    startAt: 1,
  });
  const sections: HeaderFooterSection[] = [];
  if (Array.isArray(raw.sections)) {
    const seen = new Set<number>();
    const sorted = raw.sections
      .map((input) =>
        (input && typeof input === "object" ? input : {}) as Partial<HeaderFooterSection>,
      )
      .filter((item) => Number.isFinite(Number(item.startPage)))
      .sort((first, second) => Number(first.startPage) - Number(second.startPage));
    for (const item of sorted) {
      const startPage = Math.max(2, Math.round(Number(item.startPage)));
      if (seen.has(startPage)) continue;
      seen.add(startPage);
      const page = parseSectionPage(item.page);
      sections.push({
        startPage,
        header: part(item.header),
        footer: part(item.footer),
        ...(item.firstHeader ? { firstHeader: part(item.firstHeader) } : {}),
        ...(item.firstFooter ? { firstFooter: part(item.firstFooter) } : {}),
        ...(item.evenHeader ? { evenHeader: part(item.evenHeader) } : {}),
        ...(item.evenFooter ? { evenFooter: part(item.evenFooter) } : {}),
        pageNumber: parsePageNumber(item.pageNumber, {
          margin: null,
          format: pageNumber.format,
          startAt: pageNumber.startAt + startPage - 1,
        }),
        ...(page ? { page } : {}),
      });
    }
  }
  return {
    header: part(raw.header),
    footer: part(raw.footer),
    ...(raw.firstHeader ? { firstHeader: part(raw.firstHeader) } : {}),
    ...(raw.firstFooter ? { firstFooter: part(raw.firstFooter) } : {}),
    ...(raw.evenHeader ? { evenHeader: part(raw.evenHeader) } : {}),
    ...(raw.evenFooter ? { evenFooter: part(raw.evenFooter) } : {}),
    differentFirst: Boolean(raw.differentFirst),
    differentOddEven: Boolean(raw.differentOddEven),
    showDocumentText: raw.showDocumentText !== false,
    headerFromTop: Math.max(0, Math.min(100, number(raw.headerFromTop, DEFAULT_HEADER_FOOTER.headerFromTop))),
    footerFromBottom: Math.max(
      0,
      Math.min(100, number(raw.footerFromBottom, DEFAULT_HEADER_FOOTER.footerFromBottom)),
    ),
    pageNumber,
    ...(sections.length > 0 ? { sections } : {}),
  };
}

export function getHeaderFooterPart(
  config: HeaderFooterConfig,
  slot: HeaderFooterSlot,
  variant: HeaderFooterVariant,
  sectionIndex = 0,
): HeaderFooterText {
  const section = sectionIndex > 0 ? config.sections?.[sectionIndex - 1] : undefined;
  if (section) {
    if (variant === "first") {
      return (slot === "header" ? section.firstHeader : section.firstFooter) ??
        (slot === "header" ? section.header : section.footer);
    }
    if (variant === "even") {
      return (slot === "header" ? section.evenHeader : section.evenFooter) ??
        (slot === "header" ? section.header : section.footer);
    }
    return slot === "header" ? section.header : section.footer;
  }
  if (variant === "first") {
    const part = slot === "header" ? config.firstHeader : config.firstFooter;
    return part ?? emptyHeaderFooterText();
  }
  if (variant === "even") {
    const part = slot === "header" ? config.evenHeader : config.evenFooter;
    return part ?? emptyHeaderFooterText();
  }
  return slot === "header" ? config.header : config.footer;
}

/** Section index that owns a 0-based page: 0 is the first section. */
export function sectionIndexForPage(config: HeaderFooterConfig, pageIndex: number): number {
  const sections = config.sections ?? [];
  const page = pageIndex + 1;
  let index = 0;
  for (let i = 0; i < sections.length; i += 1) {
    if (sections[i].startPage <= page) index = i + 1;
    else break;
  }
  return index;
}

/** 1-based first page of a section. */
export function sectionStartPage(config: HeaderFooterConfig, sectionIndex: number): number {
  if (sectionIndex <= 0) return 1;
  return config.sections?.[sectionIndex - 1]?.startPage ?? 1;
}

/** Paper setup of a 0-based page: its section setup or the document setup. */
export function pageSetupForPage(
  page: PageConfig,
  config: HeaderFooterConfig,
  pageIndex: number,
): SectionPageSetup {
  const section = config.sections?.[sectionIndexForPage(config, pageIndex) - 1];
  if (section?.page) return section.page;
  return { paper: page.paper, orientation: page.orientation, margins: page.margins };
}

/** Page number settings used by a section. */
function pageNumberConfigForSection(
  config: HeaderFooterConfig,
  sectionIndex: number,
): PageNumberConfig {
  if (sectionIndex <= 0) return config.pageNumber;
  return config.sections?.[sectionIndex - 1]?.pageNumber ?? config.pageNumber;
}

export function pageNumberForPage(
  config: HeaderFooterConfig,
  pageIndex: number,
): { number: number; text: string; pageNumber: PageNumberConfig } {
  const sectionIndex = sectionIndexForPage(config, pageIndex);
  const section = sectionIndex > 0 ? config.sections?.[sectionIndex - 1] : undefined;
  const pageNumber = pageNumberConfigForSection(config, sectionIndex);
  const number = section
    ? pageNumber.startAt + (pageIndex - (section.startPage - 1))
    : pageNumber.startAt + pageIndex;
  return { number, text: formatPageNumber(number, pageNumber.format), pageNumber };
}

export function variantForPage(
  index: number,
  config: HeaderFooterConfig,
): HeaderFooterVariant {
  if (index === 0 && config.differentFirst) return "first";
  if (config.differentOddEven && (index + 1) % 2 === 0) return "even";
  return "default";
}

function formatPageNumber(
  value: number,
  format: PageNumberFormat,
): string {
  const safe = Math.max(0, Math.round(value));
  if (format === "decimal") return String(safe);
  if (format === "letters-lower" || format === "letters-upper") {
    if (safe <= 0) return format === "letters-upper" ? "A" : "a";
    let n = safe;
    let out = "";
    while (n > 0) {
      const rest = (n - 1) % 26;
      out = String.fromCharCode(97 + rest) + out;
      n = Math.floor((n - 1) / 26);
    }
    return format === "letters-upper" ? out.toUpperCase() : out;
  }
  const roman = (num: number) => {
    if (num <= 0) return "";
    const table: Array<[number, string]> = [
      [1000, "m"],
      [900, "cm"],
      [500, "d"],
      [400, "cd"],
      [100, "c"],
      [90, "xc"],
      [50, "l"],
      [40, "xl"],
      [10, "x"],
      [9, "ix"],
      [5, "v"],
      [4, "iv"],
      [1, "i"],
    ];
    let n = num;
    let out = "";
    for (const [value, symbol] of table) {
      while (n >= value) {
        out += symbol;
        n -= value;
      }
    }
    return out;
  };
  const value2 = roman(Math.min(safe, 3999));
  return format === "roman-upper" ? value2.toUpperCase() : value2;
}

const DATE_PATTERNS = [
  { id: "dd/MM/yyyy HH:mm", label: "31/12/2026 14:05" },
  { id: "dd/MM/yyyy", label: "31/12/2026" },
  { id: "dd MMMM yyyy", label: "31 Desember 2026" },
  { id: "dd MMM yyyy", label: "31 Des 2026" },
  { id: "HH:mm", label: "14:05" },
] as const;

function formatDateTime(date: Date, pattern: string): string {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yyyy = String(date.getFullYear());
  const hh = String(date.getHours()).padStart(2, "0");
  const ii = String(date.getMinutes()).padStart(2, "0");
  const monthLong = new Intl.DateTimeFormat("id-ID", { month: "long" }).format(date);
  const monthShort = new Intl.DateTimeFormat("id-ID", { month: "short" }).format(date);
  switch (pattern) {
    case "dd MMMM yyyy":
      return `${dd} ${monthLong} ${yyyy}`;
    case "dd MMM yyyy":
      return `${dd} ${monthShort} ${yyyy}`;
    case "dd/MM/yyyy":
      return `${dd}/${mm}/${yyyy}`;
    case "HH:mm":
      return `${hh}:${ii}`;
    default:
      return `${dd}/${mm}/${yyyy} ${hh}:${ii}`;
  }
}

interface HeaderFooterRenderInfo {
  totalPages: number;
  info: HeaderFooterInfo;
  styleRef: string;
}

function resolveHeaderFooterText(
  text: string,
  pageNumberText: string,
  context: HeaderFooterRenderInfo,
): string {
  return text.replace(/\{([A-Z_]+)(?::([^}]+))?\}/g, (match, rawKey: string, arg?: string) => {
    switch (rawKey) {
      case "PAGE":
        return pageNumberText;
      case "NUMPAGES":
      case "SECTIONPAGES":
        return String(context.totalPages);
      case "STYLE_REF":
        return context.styleRef || "Judul bab";
      case "DATE": {
        const pattern = DATE_PATTERNS.some((item) => item.id === arg)
          ? (arg as string)
          : "dd/MM/yyyy HH:mm";
        return formatDateTime(new Date(), pattern);
      }
      case "YEAR":
        return String(new Date().getFullYear());
      case "AUTHOR":
        return context.info.author;
      case "FILE_NAME":
        return context.info.fileName;
      case "FILE_PATH":
        return context.info.filePath;
      case "DOCUMENT_TITLE":
        return context.info.title;
      default:
        return match;
    }
  });
}

function headerFooterPartIsEmpty(part: HeaderFooterText): boolean {
  return (
    !part.left.trim() &&
    !part.center.trim() &&
    !part.right.trim() &&
    (part.images?.length ?? 0) === 0
  );
}

function stripPageTokens(part: HeaderFooterText): HeaderFooterText {
  const clean = (value: string) => value.replace(/\{PAGE\}/g, "");
  return { ...part, left: clean(part.left), center: clean(part.center), right: clean(part.right) };
}

interface HeaderFooterRowProps {
  part: HeaderFooterText;
  pageNumberText: string;
  context: HeaderFooterRenderInfo;
  fontFamily: string;
  fontSize: string;
}

/** Read-only header/footer line: left, center and right text plus images. */
function HeaderFooterRow({
  part,
  pageNumberText,
  context,
  fontFamily,
  fontSize,
}: HeaderFooterRowProps) {
  const resolved = (text: string) => resolveHeaderFooterText(text, pageNumberText, context);
  const rowStyle = headerFooterTextStyle(part, fontFamily, fontSize);
  return (
    <div className="flex w-full flex-col gap-1" style={rowStyle}>
      {part.images && part.images.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          {part.images.map((src, index) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${index}-${src.slice(0, 24)}`}
              src={src}
              alt=""
              className="max-h-12 w-auto object-contain"
            />
          ))}
        </div>
      ) : null}
      <div
        className="grid w-full grid-cols-3 items-end gap-2 leading-snug"
        style={{ color: rowStyle.color }}
      >
        <span className="whitespace-pre-wrap text-left">{resolved(part.left)}</span>
        <span className="whitespace-pre-wrap text-center">{resolved(part.center)}</span>
        <span className="whitespace-pre-wrap text-right">{resolved(part.right)}</span>
      </div>
    </div>
  );
}

interface HeaderFooterSheetMarksProps {
  config: HeaderFooterConfig;
  pageIndex: number;
  pageCount: number;
  geometry: PageGeometry;
  renderInfo: HeaderFooterRenderInfo;
  fontFamily: string;
  fontSize: string;
}

/** Static header/footer overlay used by the clean render preview sheets. */
export function HeaderFooterSheetMarks({
  config,
  pageIndex,
  pageCount,
  geometry,
  renderInfo,
  fontFamily,
  fontSize,
}: HeaderFooterSheetMarksProps) {
  const pageHeightPx = geometry.height;
  const marginLeftPx = geometry.marginLeft;
  const marginRightPx = geometry.marginRight;
  const headerFromTopPx = mmToPx(config.headerFromTop);
  const footerFromBottomPx = mmToPx(config.footerFromBottom);
  const variant = variantForPage(pageIndex, config);
  const sectionIndex = sectionIndexForPage(config, pageIndex);
  const header = getHeaderFooterPart(config, "header", variant, sectionIndex);
  const footer = getHeaderFooterPart(config, "footer", variant, sectionIndex);
  const pageNumberInfo = pageNumberForPage(config, pageIndex);
  const pageNumberText = pageNumberInfo.text;
  const sideStyle: CSSProperties = {
    position: "absolute",
    left: marginLeftPx,
    right: marginRightPx,
  };
  const marginNumber = pageNumberInfo.pageNumber.margin;
  const showHeader = !headerFooterPartIsEmpty(header);
  const showFooter = !headerFooterPartIsEmpty(footer);
  return (
    <>
      {showHeader ? (
        <div style={{ ...sideStyle, top: headerFromTopPx }}>
          <HeaderFooterRow
            part={header}
            pageNumberText={pageNumberText}
            context={{ ...renderInfo, totalPages: pageCount }}
            fontFamily={fontFamily}
            fontSize={fontSize}
          />
        </div>
      ) : null}
      {showFooter ? (
        <div style={{ ...sideStyle, top: pageHeightPx - footerFromBottomPx, transform: "translateY(-100%)" }}>
          <HeaderFooterRow
            part={footer}
            pageNumberText={pageNumberText}
            context={{ ...renderInfo, totalPages: pageCount }}
            fontFamily={fontFamily}
            fontSize={fontSize}
          />
        </div>
      ) : null}
      {marginNumber ? (
        <div
          style={{
            position: "absolute",
            top: pageHeightPx / 2,
            ...(marginNumber === "left"
              ? { left: Math.max(4, marginLeftPx / 2 - 6) }
              : { right: Math.max(4, marginRightPx / 2 - 6) }),
            transform: "translateY(-50%)",
            fontFamily,
            fontSize,
            color: "#111827",
          }}
        >
          {pageNumberText}
        </div>
      ) : null}
    </>
  );
}

export interface HeaderFooterLayerHandle {
  insertText: (text: string) => void;
  focusSegment: (segment: HeaderFooterAlign) => void;
}

export interface HeaderFooterEditTarget {
  slot: HeaderFooterSlot;
  variant: HeaderFooterVariant;
  /** 0-based page where the user started editing; selects the section. */
  pageIndex: number;
}

interface HeaderFooterLayerProps {
  config: HeaderFooterConfig;
  pageCount: number;
  pages: PageGeometry[];
  editing: HeaderFooterEditTarget | null;
  activeSegment: HeaderFooterAlign;
  onSegmentFocus: (segment: HeaderFooterAlign) => void;
  onStartEdit: (slot: HeaderFooterSlot, variant: HeaderFooterVariant, pageIndex: number) => void;
  onChangePart: (
    slot: HeaderFooterSlot,
    variant: HeaderFooterVariant,
    patch: Partial<HeaderFooterText>,
    sectionIndex?: number,
  ) => void;
  renderInfo: HeaderFooterRenderInfo;
  fontFamily: string;
  fontSize: string;
  onRemoveImage: (
    slot: HeaderFooterSlot,
    variant: HeaderFooterVariant,
    index: number,
    sectionIndex?: number,
  ) => void;
}

/** Interactive header/footer layer shown on every sheet of the paginated editor. */
export const HeaderFooterLayer = forwardRef<HeaderFooterLayerHandle, HeaderFooterLayerProps>(
  function HeaderFooterLayer(
    {
      config,
      pageCount,
      pages: pageGeometries,
      editing,
      activeSegment,
      onSegmentFocus,
      onStartEdit,
      onChangePart,
      renderInfo,
      fontFamily,
      fontSize,
      onRemoveImage,
    },
    ref,
  ) {
    const inputRefs = useRef<Record<HeaderFooterAlign, HTMLInputElement | null>>({
      left: null,
      center: null,
      right: null,
    });
    const latest = useRef({ config, editing, activeSegment, onChangePart });
    latest.current = { config, editing, activeSegment, onChangePart };

    const insertText = (text: string) => {
      const { editing: currentEditing, activeSegment: segment } = latest.current;
      if (!currentEditing) return;
      const input = inputRefs.current[segment];
      const sectionIndex = sectionIndexForPage(
        latest.current.config,
        currentEditing.pageIndex,
      );
      const part = getHeaderFooterPart(
        latest.current.config,
        currentEditing.slot,
        currentEditing.variant,
        sectionIndex,
      );
      const value = part[segment];
      const start = input?.selectionStart ?? value.length;
      const end = input?.selectionEnd ?? value.length;
      const next = `${value.slice(0, start)}${text}${value.slice(end)}`;
      latest.current.onChangePart(
        currentEditing.slot,
        currentEditing.variant,
        { [segment]: next },
        sectionIndex,
      );
      requestAnimationFrame(() => {
        const target = inputRefs.current[segment];
        if (!target) return;
        target.focus();
        const caret = start + text.length;
        try {
          target.setSelectionRange(caret, caret);
        } catch {
          // ignore caret failures
        }
      });
    };

    useImperativeHandle(ref, () => ({
      insertText,
      focusSegment: (segment) => {
        inputRefs.current[segment]?.focus();
      },
    }));

    const headerFromTopPx = mmToPx(config.headerFromTop);
    const footerFromBottomPx = mmToPx(config.footerFromBottom);
    const emptyGeometry: PageGeometry = {
      top: 0,
      width: 0,
      height: 1,
      marginTop: 0,
      marginRight: 0,
      marginBottom: 0,
      marginLeft: 0,
    };
    const geometryAt = (index: number): PageGeometry =>
      pageGeometries[Math.min(index, pageGeometries.length - 1)] ?? emptyGeometry;
    const pageIndexes = Array.from({ length: Math.max(1, pageCount) }, (_, index) => index);
    const editSection = editing ? sectionIndexForPage(config, editing.pageIndex) : -1;

    const renderEditBox = (
      slot: HeaderFooterSlot,
      variant: HeaderFooterVariant,
      sheetIndex: number,
    ) => {
      const pageSection = sectionIndexForPage(config, sheetIndex);
      const part = getHeaderFooterPart(config, slot, variant, pageSection);
      const geometry = geometryAt(sheetIndex);
      const boxStyle = headerFooterTextStyle(part, fontFamily, fontSize);
      const inputStyle: CSSProperties = {
        fontWeight: boxStyle.fontWeight,
        fontStyle: boxStyle.fontStyle,
        textDecoration: boxStyle.textDecoration,
        color: boxStyle.color,
      };
      return (
        <div
          data-hf-editor={slot}
          className="pointer-events-auto rounded-[4px] border border-brand bg-white/95 px-2 py-1.5 shadow-float"
          style={{
            position: "absolute",
            left: geometry.marginLeft,
            right: geometry.marginRight,
            ...(slot === "header"
              ? { top: geometry.top + headerFromTopPx }
              : {
                  top: geometry.top + geometry.height - footerFromBottomPx,
                  transform: "translateY(-100%)",
                }),
            ...boxStyle,
            zIndex: 6,
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <div className="grid grid-cols-3 gap-1.5">
            {(["left", "center", "right"] as HeaderFooterAlign[]).map((segment) => (
              <input
                key={segment}
                ref={(element) => {
                  inputRefs.current[segment] = element;
                }}
                type="text"
                value={part[segment]}
                aria-label={`${slot === "header" ? "Header" : "Footer"} ${
                  segment === "left" ? "kiri" : segment === "center" ? "tengah" : "kanan"
                }`}
                title={
                  segment === "left"
                    ? "Teks kiri"
                    : segment === "center"
                      ? "Teks tengah"
                      : "Teks kanan"
                }
                placeholder={
                  segment === "left" ? "Kiri" : segment === "center" ? "Tengah" : "Kanan"
                }
                onFocus={() => onSegmentFocus(segment)}
                onChange={(event) =>
                  onChangePart(slot, variant, { [segment]: event.target.value }, pageSection)
                }
                onKeyDown={(event) => {
                  if (event.key === "Escape") event.currentTarget.blur();
                }}
                style={inputStyle}
                className={cn(
                  "h-6 w-full min-w-0 rounded-[3px] border-b bg-transparent px-1 text-[#111827] outline-none placeholder:text-neutral-300",
                  activeSegment === segment ? "border-brand" : "border-line",
                  segment === "left"
                    ? "text-left"
                    : segment === "center"
                      ? "text-center"
                      : "text-right",
                )}
              />
            ))}
          </div>
          {part.images && part.images.length > 0 ? (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {part.images.map((src, imageIndex) => (
                <span key={`${imageIndex}-${src.slice(0, 24)}`} className="relative inline-flex">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt="" className="max-h-12 w-auto object-contain" />
                  <button
                    type="button"
                    title="Hapus gambar"
                    aria-label="Hapus gambar header/footer"
                    onClick={() => onRemoveImage(slot, variant, imageIndex, pageSection)}
                    className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-line bg-white text-muted hover:text-danger"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <p className="mt-1 text-[9.5px] text-faint">
            Klik dua kali isi dokumen atau tekan Esc untuk selesai.
          </p>
        </div>
      );
    };

    return (
      <div className="pointer-events-none absolute inset-0 z-[3]" data-hf-layer="1">
        {pageIndexes.map((index) => {
          const variant = variantForPage(index, config);
          const pageSection = sectionIndexForPage(config, index);
          const header = getHeaderFooterPart(config, "header", variant, pageSection);
          const footer = getHeaderFooterPart(config, "footer", variant, pageSection);
          const pageNumberInfo = pageNumberForPage(config, index);
          const pageNumberText = pageNumberInfo.text;
          const geometry = geometryAt(index);
          const y = geometry.top;
          const showEditor = Boolean(editing) && editSection === pageSection && editing?.variant === variant;
          const editingVariant = editing?.variant ?? "default";
          const sideStyle: CSSProperties = {
            position: "absolute",
            left: geometry.marginLeft,
            right: geometry.marginRight,
          };
          const footerContext: HeaderFooterRenderInfo = {
            ...renderInfo,
            totalPages: pageCount,
          };
          return (
            <div key={index}>
              {editing && editing.slot === "header" && showEditor ? (
                renderEditBox("header", editingVariant, index)
              ) : (
                <div
                  role="button"
                  tabIndex={-1}
                  title="Klik dua kali untuk mengedit header"
                  aria-label={`Area header halaman ${index + 1}`}
                  onDoubleClick={() => onStartEdit("header", variant, index)}
                  className="pointer-events-auto cursor-text rounded-[3px] px-0.5 py-0.5 outline-none transition-colors hover:bg-brand/[0.04] hover:ring-1 hover:ring-dashed hover:ring-brand/40"
                  style={{ ...sideStyle, top: y + headerFromTopPx, zIndex: 4 }}
                >
                  {headerFooterPartIsEmpty(header) ? (
                    <span className="block text-[9.5px] italic text-neutral-400/80">
                      Klik dua kali untuk menambah header
                    </span>
                  ) : (
                    <HeaderFooterRow
                      part={header}
                      pageNumberText={pageNumberText}
                      context={footerContext}
                      fontFamily={fontFamily}
                      fontSize={fontSize}
                    />
                  )}
                </div>
              )}
              {editing && editing.slot === "footer" && showEditor ? (
                renderEditBox("footer", editingVariant, index)
              ) : (
                <div
                  role="button"
                  tabIndex={-1}
                  title="Klik dua kali untuk mengedit footer"
                  aria-label={`Area footer halaman ${index + 1}`}
                  onDoubleClick={() => onStartEdit("footer", variant, index)}
                  className="pointer-events-auto cursor-text rounded-[3px] px-0.5 py-0.5 outline-none transition-colors hover:bg-brand/[0.04] hover:ring-1 hover:ring-dashed hover:ring-brand/40"
                  style={{
                    ...sideStyle,
                    top: y + geometry.height - footerFromBottomPx,
                    transform: "translateY(-100%)",
                    zIndex: 4,
                  }}
                >
                  {headerFooterPartIsEmpty(footer) ? (
                    <span className="block text-[9.5px] italic text-neutral-400/80">
                      Klik dua kali untuk menambah footer
                    </span>
                  ) : (
                    <HeaderFooterRow
                      part={footer}
                      pageNumberText={pageNumberText}
                      context={footerContext}
                      fontFamily={fontFamily}
                      fontSize={fontSize}
                    />
                  )}
                </div>
              )}
              {pageNumberInfo.pageNumber.margin ? (
                <div
                  className="pointer-events-none absolute z-[4]"
                  style={{
                    top: y + geometry.height / 2,
                    ...(pageNumberInfo.pageNumber.margin === "left"
                      ? { left: Math.max(4, geometry.marginLeft / 2 - 6) }
                      : { right: Math.max(4, geometry.marginRight / 2 - 6) }),
                    transform: "translateY(-50%)",
                    fontFamily,
                    fontSize,
                    color: "#111827",
                  }}
                >
                  {pageNumberText}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  },
);

/* -------------------------------------------------------------------------- */
/* Toolbar panel                                                              */
/* -------------------------------------------------------------------------- */

function HfIconButton({
  title,
  active,
  disabled,
  danger,
  onClick,
  children,
}: {
  title: string;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] border text-muted transition-colors",
        active
          ? "border-brand/40 bg-brand/10 text-brand"
          : "border-transparent hover:bg-warm hover:text-ink",
        danger && "hover:border-danger/40 hover:text-danger",
        disabled && "pointer-events-none opacity-40",
      )}
    >
      {children}
    </button>
  );
}

function HfDivider() {
  return <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden="true" />;
}

const BUILTIN_HEADERS: Array<{ label: string; hint: string; build: () => HeaderFooterText }> = [
  { label: "Kosong", hint: "Hapus isi header", build: () => emptyHeaderFooterText() },
  {
    label: "Kop surat",
    hint: "{DOCUMENT_TITLE} di kiri, {DATE} di kanan",
    build: () => ({ left: "{DOCUMENT_TITLE}", center: "", right: "{DATE}" }),
  },
  {
    label: "Judul bab",
    hint: "Judul bab aktif di tengah",
    build: () => ({ left: "", center: "{STYLE_REF}", right: "" }),
  },
  {
    label: "Catatan berulang",
    hint: "{DOCUMENT_TITLE} di kanan",
    build: () => ({ left: "", center: "", right: "{DOCUMENT_TITLE}" }),
  },
];

const BUILTIN_FOOTERS: Array<{ label: string; hint: string; build: () => HeaderFooterText }> = [
  { label: "Kosong", hint: "Hapus isi footer", build: () => emptyHeaderFooterText() },
  {
    label: "Nomor halaman",
    hint: "Nomor halaman di tengah",
    build: () => ({ left: "", center: "{PAGE}", right: "" }),
  },
  {
    label: "Hak cipta",
    hint: "© {YEAR} di kiri, Halaman {PAGE} dari {NUMPAGES} di kanan",
    build: () => ({
      left: "© {YEAR} Instansi",
      center: "",
      right: "Halaman {PAGE} dari {NUMPAGES}",
    }),
  },
  {
    label: "Alamat instansi",
    hint: "Alamat di kiri, {PAGE} di kanan",
    build: () => ({ left: "Alamat instansi", center: "", right: "{PAGE}" }),
  },
];

const QUICK_TEXTS = [
  "Dokumen ini sah tanpa tanda tangan basah.",
  "Dicetak dari sistem administrasi.",
  "Rahasia — hanya untuk penerima yang berwenang.",
];

const PAGE_NUMBER_FORMATS: Array<{ value: PageNumberFormat; label: string; sample: string }> = [
  { value: "decimal", label: "1, 2, 3 (angka)", sample: "1" },
  { value: "roman-lower", label: "i, ii, iii (Romawi kecil)", sample: "i" },
  { value: "roman-upper", label: "I, II, III (Romawi besar)", sample: "I" },
  { value: "letters-lower", label: "a, b, c (huruf kecil)", sample: "a" },
  { value: "letters-upper", label: "A, B, C (huruf besar)", sample: "A" },
];

type HfMenu =
  | "header"
  | "footer"
  | "pageNumber"
  | "dateTime"
  | "docInfo"
  | "quickParts"
  | "pictures"
  | "online"
  | "headerPosition"
  | "footerPosition"
  | "alignTab"
  | null;

export interface HeaderFooterPanelProps {
  config: HeaderFooterConfig;
  editing: HeaderFooterEditTarget | null;
  activeSegment: HeaderFooterAlign;
  pageCount: number;
  onChange: (patch: Partial<HeaderFooterConfig>) => void;
  onChangePart: (
    slot: HeaderFooterSlot,
    variant: HeaderFooterVariant,
    patch: Partial<HeaderFooterText>,
    sectionIndex?: number,
  ) => void;
  onChangePageNumber: (patch: Partial<PageNumberConfig>) => void;
  onStartEdit: (slot: HeaderFooterSlot, variant: HeaderFooterVariant, pageIndex?: number) => void;
  onSetSegment: (segment: HeaderFooterAlign) => void;
  onInsertText: (text: string) => void;
  onAddImage: (src: string) => void;
  onRemoveImage: (
    slot: HeaderFooterSlot,
    variant: HeaderFooterVariant,
    index: number,
    sectionIndex?: number,
  ) => void;
  onAddSection: () => void;
  onRemoveSection: (sectionIndex: number) => void;
  onClose: () => void;
}

const HF_POPOVER_CLASS =
  "animate-fade absolute left-0 top-full z-50 mt-1 rounded-[6px] border border-line bg-canvas p-2.5 shadow-float";
const HF_ACTION_CLASS =
  "flex w-full items-center gap-1.5 rounded-[4px] px-2 py-1.5 text-left text-[11px] text-ink transition-colors hover:bg-warm disabled:pointer-events-none disabled:opacity-40";

/** Popover for the Header or Footer button: edit, built-in designs, delete. */
function HfSlotMenu({
  label,
  items,
  icon,
  variantName,
  onEdit,
  onPick,
  onClear,
  onClose,
}: {
  label: string;
  items: Array<{ label: string; hint: string; build: () => HeaderFooterText }>;
  icon: ReactNode;
  variantName: string;
  onEdit: () => void;
  onPick: (part: HeaderFooterText) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const lower = label.toLowerCase();
  return (
    <div className={cn(HF_POPOVER_CLASS, "w-[16rem]")}>
      <p className="mb-2 text-[11px] font-semibold text-ink">{label}</p>
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          onEdit();
          onClose();
        }}
        className={cn(HF_ACTION_CLASS, "border border-line bg-warm/50 font-medium")}
      >
        {icon}
        Sunting {lower} {variantName || "dokumen"}
      </button>
      <p className="mb-1 mt-2.5 text-[10.5px] text-muted">Desain bawaan</p>
      <div className="flex flex-col gap-0.5">
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onPick(item.build());
              onClose();
            }}
            className={HF_ACTION_CLASS}
          >
            <span className="flex flex-col">
              <span className="font-medium">{item.label}</span>
              <span className="text-[10px] text-faint">{item.hint}</span>
            </span>
          </button>
        ))}
      </div>
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          onClear();
          onClose();
        }}
        className={cn(HF_ACTION_CLASS, "mt-2 text-danger hover:bg-danger/10")}
      >
        <X className="h-3.5 w-3.5" />
        Hapus {lower} {variantName || "dokumen"}
      </button>
    </div>
  );
}

/** Contextual "Header & Footer" toolbar, grouped like Microsoft Word. */
export function HeaderFooterPanel({
  config,
  editing,
  activeSegment,
  pageCount,
  onChange,
  onChangePart,
  onChangePageNumber,
  onStartEdit,
  onSetSegment,
  onInsertText,
  onAddImage,
  onRemoveImage,
  onAddSection,
  onRemoveSection,
  onClose,
}: HeaderFooterPanelProps) {
  const [open, setOpen] = useState<HfMenu>(null);
  const [datePattern, setDatePattern] = useState<string>("dd/MM/yyyy HH:mm");
  const [autoDate, setAutoDate] = useState(true);
  const [onlineUrl, setOnlineUrl] = useState("");
  const [pictureError, setPictureError] = useState<string | null>(null);
  const menuRefs: Record<Exclude<HfMenu, null>, RefObject<HTMLDivElement | null>> = {
    header: useRef<HTMLDivElement | null>(null),
    footer: useRef<HTMLDivElement | null>(null),
    pageNumber: useRef<HTMLDivElement | null>(null),
    dateTime: useRef<HTMLDivElement | null>(null),
    docInfo: useRef<HTMLDivElement | null>(null),
    quickParts: useRef<HTMLDivElement | null>(null),
    pictures: useRef<HTMLDivElement | null>(null),
    online: useRef<HTMLDivElement | null>(null),
    headerPosition: useRef<HTMLDivElement | null>(null),
    footerPosition: useRef<HTMLDivElement | null>(null),
    alignTab: useRef<HTMLDivElement | null>(null),
  };
  useDismissOnOutside(open !== null, () => setOpen(null), Object.values(menuRefs));
  const toggle = (key: Exclude<HfMenu, null>) =>
    setOpen((current) => (current === key ? null : key));
  const closeMenu = () => setOpen(null);

  const targetSlot: HeaderFooterSlot = editing?.slot ?? "header";
  const targetVariant: HeaderFooterVariant = editing?.variant ?? "default";
  const targetPageIndex = editing?.pageIndex ?? 0;
  const targetSection = sectionIndexForPage(config, targetPageIndex);
  const targetPageNumber = pageNumberConfigForSection(config, targetSection);
  const maxSection = (config.sections ?? []).filter((item) => item.startPage <= pageCount).length;
  const canAddSection = Boolean(editing) && targetPageIndex + 1 < pageCount;
  const goToSection = (sectionIndex: number) => {
    const startPage = sectionStartPage(config, sectionIndex);
    const pageIndex = Math.max(0, startPage - 1);
    onStartEdit(targetSlot, variantForPage(pageIndex, config), pageIndex);
  };
  const variantName =
    targetVariant === "first"
      ? "halaman pertama"
      : targetVariant === "even"
        ? "halaman genap"
        : "";
  const targetLabel = `${targetSlot === "header" ? "Header" : "Footer"}${
    variantName ? ` ${variantName}` : ""
  }`;

  const labelClass = "flex flex-col gap-1 text-[10.5px] text-muted";
  const fieldClass =
    "h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40";

  const placeToken = (
    slot: HeaderFooterSlot,
    token: string,
    preferredSegment?: HeaderFooterAlign,
  ) => {
    onChangePageNumber({ margin: null });
    if (editing && editing.slot === slot && editing.variant === targetVariant) {
      onInsertText(token);
      return;
    }
    const segment = preferredSegment ?? activeSegment;
    const part = getHeaderFooterPart(config, slot, targetVariant, targetSection);
    onChangePart(
      slot,
      targetVariant,
      { [segment]: `${part[segment]}${token}` },
      targetSection,
    );
    if (!editing || editing.slot !== slot || editing.variant !== targetVariant) {
      onStartEdit(slot, targetVariant, targetPageIndex);
    }
  };

  const clearSlot = (slot: HeaderFooterSlot) => {
    onChangePart(
      slot,
      targetVariant,
      {
        left: "",
        center: "",
        right: "",
        images: [],
      },
      targetSection,
    );
  };

  const toggleDifferentFirst = () => {
    const next = !config.differentFirst;
    onChange({
      differentFirst: next,
      ...(next
        ? {
            firstHeader: config.firstHeader ?? cloneHeaderFooterText(config.header),
            firstFooter: config.firstFooter ?? cloneHeaderFooterText(config.footer),
          }
        : {}),
    });
  };

  const toggleOddEven = () => {
    const next = !config.differentOddEven;
    onChange({
      differentOddEven: next,
      ...(next
        ? {
            evenHeader: config.evenHeader ?? cloneHeaderFooterText(config.header),
            evenFooter: config.evenFooter ?? cloneHeaderFooterText(config.footer),
          }
        : {}),
    });
  };

  const removePageNumbers = () => {
    const variants: HeaderFooterVariant[] = ["default", "first", "even"];
    for (const variant of variants) {
      for (const slot of ["header", "footer"] as HeaderFooterSlot[]) {
        const part = getHeaderFooterPart(config, slot, variant, targetSection);
        const cleaned = stripPageTokens(part);
        if (cleaned.left !== part.left || cleaned.center !== part.center || cleaned.right !== part.right) {
          onChangePart(slot, variant, cleaned, targetSection);
        }
      }
    }
    onChangePageNumber({ margin: null });
  };

  const pickPicture = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setPictureError("File harus berupa gambar.");
      return;
    }
    if (file.size > MAX_HF_IMAGE_BYTES) {
      setPictureError("Ukuran gambar maksimal 2 MB.");
      return;
    }
    setPictureError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onAddImage(reader.result);
        closeMenu();
      }
    };
    reader.onerror = () => setPictureError("Gagal membaca file gambar.");
    reader.readAsDataURL(file);
  };

  const insertDateTime = () => {
    const text = autoDate ? `{DATE:${datePattern}}` : formatDateTime(new Date(), datePattern);
    onInsertText(text);
    closeMenu();
  };

  return (
    <div
      id="rte-panel-headerfooter"
      role="tabpanel"
      aria-labelledby="rte-tab-headerfooter"
      className="relative flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
    >
      {/* 1. Header & Footer group */}
      <div ref={menuRefs.header} className="relative">
        <HfIconButton
          title="Header: sunting, pilih desain bawaan, atau hapus"
          active={open === "header"}
          onClick={() => toggle("header")}
        >
          <PanelTop className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "header" ? (
          <HfSlotMenu
            label="Header"
            items={BUILTIN_HEADERS}
            icon={<PanelTop className="h-3.5 w-3.5" />}
            variantName={variantName}
            onEdit={() => onStartEdit("header", targetVariant, targetPageIndex)}
            onPick={(part) => {
              onChangePart("header", targetVariant, part, targetSection);
              onStartEdit("header", targetVariant, targetPageIndex);
            }}
            onClear={() => clearSlot("header")}
            onClose={closeMenu}
          />
        ) : null}
      </div>

      <div ref={menuRefs.footer} className="relative">
        <HfIconButton
          title="Footer: sunting, pilih desain bawaan, atau hapus"
          active={open === "footer"}
          onClick={() => toggle("footer")}
        >
          <PanelBottom className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "footer" ? (
          <HfSlotMenu
            label="Footer"
            items={BUILTIN_FOOTERS}
            icon={<PanelBottom className="h-3.5 w-3.5" />}
            variantName={variantName}
            onEdit={() => onStartEdit("footer", targetVariant, targetPageIndex)}
            onPick={(part) => {
              onChangePart("footer", targetVariant, part, targetSection);
              onStartEdit("footer", targetVariant, targetPageIndex);
            }}
            onClear={() => clearSlot("footer")}
            onClose={closeMenu}
          />
        ) : null}
      </div>

      <div ref={menuRefs.pageNumber} className="relative">
        <HfIconButton
          title="Page Number: sisipkan, atur format, atau hapus nomor halaman"
          active={open === "pageNumber"}
          onClick={() => toggle("pageNumber")}
        >
          <Hash className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "pageNumber" ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[17rem]")}>
            <p className="mb-1.5 text-[11px] font-semibold text-ink">Page Number</p>
            <div className="flex flex-col gap-0.5">
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  placeToken("header", "{PAGE}", "center");
                  closeMenu();
                }}
                className={HF_ACTION_CLASS}
              >
                Top of Page — nomor di header
              </button>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  placeToken("footer", "{PAGE}", "right");
                  closeMenu();
                }}
                className={HF_ACTION_CLASS}
              >
                Bottom of Page — nomor di footer
              </button>
              <div className="flex gap-1">
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onChangePageNumber({ margin: "left" });
                    closeMenu();
                  }}
                  className={cn(
                    HF_ACTION_CLASS,
                    "justify-center border border-line text-center",
                    targetPageNumber.margin === "left" && "border-brand/50 bg-brand/10 text-brand",
                  )}
                >
                  Margin kiri
                </button>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onChangePageNumber({ margin: "right" });
                    closeMenu();
                  }}
                  className={cn(
                    HF_ACTION_CLASS,
                    "justify-center border border-line text-center",
                    targetPageNumber.margin === "right" &&
                      "border-brand/50 bg-brand/10 text-brand",
                  )}
                >
                  Margin kanan
                </button>
              </div>
              <button
                type="button"
                disabled={!editing}
                title={
                  editing
                    ? "Sisipkan nomor halaman di posisi kursor"
                    : "Klik dua kali header atau footer dulu"
                }
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onInsertText("{PAGE}");
                  closeMenu();
                }}
                className={HF_ACTION_CLASS}
              >
                Current Position — di titik kursor
              </button>
            </div>
            <div className="mt-2.5 border-t border-line pt-2">
              <div className="grid grid-cols-2 gap-2">
                <label className={labelClass}>
                  Format
                  <select
                    aria-label="Format nomor halaman"
                    value={targetPageNumber.format}
                    onChange={(event) =>
                      onChangePageNumber({ format: event.target.value as PageNumberFormat })
                    }
                    className={fieldClass}
                  >
                    {PAGE_NUMBER_FORMATS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={labelClass}>
                  Mulai dari
                  <input
                    type="number"
                    aria-label="Nomor halaman awal"
                    min={0}
                    max={9999}
                    value={targetPageNumber.startAt}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (!Number.isFinite(value)) return;
                      onChangePageNumber({
                        startAt: Math.max(0, Math.min(9999, Math.round(value))),
                      });
                    }}
                    className={fieldClass}
                  />
                </label>
              </div>
            </div>
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                removePageNumbers();
                closeMenu();
              }}
              className={cn(HF_ACTION_CLASS, "mt-2 text-danger hover:bg-danger/10")}
            >
              <X className="h-3.5 w-3.5" />
              Remove Page Numbers
            </button>
          </div>
        ) : null}
      </div>

      <HfDivider />

      {/* 2. Insert group */}
      <div ref={menuRefs.dateTime} className="relative">
        <HfIconButton
          title="Date & Time: sisipkan tanggal dan waktu"
          active={open === "dateTime"}
          onClick={() => toggle("dateTime")}
        >
          <CalendarClock className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "dateTime" ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[15rem]")}>
            <p className="mb-2 text-[11px] font-semibold text-ink">Date &amp; Time</p>
            <div className="flex flex-col gap-2">
              <label className={labelClass}>
                Format
                <select
                  aria-label="Format tanggal dan waktu"
                  value={datePattern}
                  onChange={(event) => setDatePattern(event.target.value)}
                  className={fieldClass}
                >
                  {DATE_PATTERNS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-muted">
                <input
                  type="checkbox"
                  checked={autoDate}
                  onChange={(event) => setAutoDate(event.target.checked)}
                  className="h-3.5 w-3.5 accent-[#0075de]"
                />
                Update automatically
              </label>
              <p className="text-[10px] leading-relaxed text-faint">
                {autoDate
                  ? "Tanggal mengikuti tanggal sistem saat dokumen dibuka, dicetak, atau diekspor."
                  : "Tanggal disimpan sebagai teks tetap."}
              </p>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={insertDateTime}
                className="h-7 w-full rounded-[4px] bg-brand text-[11px] font-medium text-white transition-colors hover:bg-brand-strong"
              >
                Sisipkan
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div ref={menuRefs.docInfo} className="relative">
        <HfIconButton
          title="Document Info: sisipkan properti dokumen"
          active={open === "docInfo"}
          onClick={() => toggle("docInfo")}
        >
          <FileText className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "docInfo" ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[15rem]")}>
            <p className="mb-1.5 text-[11px] font-semibold text-ink">Document Info</p>
            <div className="flex flex-col gap-0.5">
              {[
                ["Author", "{AUTHOR}", "Nama penulis"],
                ["File Name", "{FILE_NAME}", "Nama file dokumen"],
                ["File Path", "{FILE_PATH}", "Lokasi penyimpanan"],
                ["Document Title", "{DOCUMENT_TITLE}", "Judul dokumen"],
              ].map(([label, token, hint]) => (
                <button
                  key={token}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onInsertText(token);
                    closeMenu();
                  }}
                  className={HF_ACTION_CLASS}
                >
                  <span className="flex flex-col">
                    <span className="font-medium">{label}</span>
                    <span className="text-[10px] text-faint">{hint}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div ref={menuRefs.quickParts} className="relative">
        <HfIconButton
          title="Quick Parts: field siap pakai dan teks cepat"
          active={open === "quickParts"}
          onClick={() => toggle("quickParts")}
        >
          <Blocks className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "quickParts" ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[17rem]")}>
            <p className="mb-1.5 text-[11px] font-semibold text-ink">Quick Parts</p>
            <div className="flex flex-col gap-0.5">
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onInsertText("{NUMPAGES}");
                  closeMenu();
                }}
                className={HF_ACTION_CLASS}
              >
                <span className="flex flex-col">
                  <span className="font-medium">Field: NumPages</span>
                  <span className="text-[10px] text-faint">Jumlah total halaman</span>
                </span>
              </button>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onInsertText("{STYLE_REF}");
                  closeMenu();
                }}
                className={HF_ACTION_CLASS}
              >
                <span className="flex flex-col">
                  <span className="font-medium">Field: StyleRef</span>
                  <span className="text-[10px] text-faint">Judul bab aktif (heading pertama)</span>
                </span>
              </button>
            </div>
            <div className="flex flex-col gap-0.5">
              {QUICK_TEXTS.map((text) => (
                <button
                  key={text}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onInsertText(text);
                    closeMenu();
                  }}
                  className={HF_ACTION_CLASS}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div ref={menuRefs.pictures} className="relative">
        <HfIconButton
          title="Pictures: sisipkan gambar dari komputer"
          active={open === "pictures"}
          onClick={() => toggle("pictures")}
        >
          <ImagePlus className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "pictures" ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[15rem]")}>
            <p className="mb-1.5 text-[11px] font-semibold text-ink">Pictures</p>
            <p className="mb-2 text-[10.5px] leading-relaxed text-muted">
              Gambar masuk ke {targetLabel}. Cocok untuk logo atau tanda air.
            </p>
            <label className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[4px] border border-dashed border-line-strong bg-warm/40 text-[11px] text-muted transition-colors hover:border-brand hover:text-brand">
              <ImagePlus className="h-3.5 w-3.5" />
              Pilih file gambar
              <input
                type="file"
                accept="image/*"
                aria-label="Pilih file gambar header atau footer"
                className="sr-only"
                onChange={pickPicture}
              />
            </label>
            <p className="mt-1 text-[10px] text-faint">Format gambar, maksimal 2 MB.</p>
            {pictureError ? (
              <p className="mt-1 text-[10.5px] text-danger">{pictureError}</p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div ref={menuRefs.online} className="relative">
        <HfIconButton
          title="Online Pictures: sisipkan gambar dari internet"
          active={open === "online"}
          onClick={() => toggle("online")}
        >
          <Globe className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "online" ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[16rem]")}>
            <p className="mb-1.5 text-[11px] font-semibold text-ink">Online Pictures</p>
            <p className="mb-2 text-[10.5px] leading-relaxed text-muted">
              Tempel tautan gambar dari internet. Gambar masuk ke {targetLabel}.
            </p>
            <div className="flex items-center gap-1">
              <input
                type="url"
                aria-label="URL gambar online"
                placeholder="https://..."
                value={onlineUrl}
                onChange={(event) => setOnlineUrl(event.target.value)}
                className={cn(fieldClass, "min-w-0 flex-1")}
              />
              <button
                type="button"
                disabled={!/^https?:\/\//i.test(onlineUrl.trim())}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onAddImage(onlineUrl.trim());
                  setOnlineUrl("");
                  closeMenu();
                }}
                className="h-7 shrink-0 rounded-[4px] bg-brand px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-brand-strong disabled:opacity-40"
              >
                Sisipkan
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <HfDivider />

      {/* 3. Navigation group */}
      <HfIconButton
        title="Go to Header: pindah ke area header"
        active={editing?.slot === "header"}
        onClick={() => onStartEdit("header", targetVariant, targetPageIndex)}
      >
        <ArrowUpToLine className="h-3.5 w-3.5" />
      </HfIconButton>
      <HfIconButton
        title="Go to Footer: pindah ke area footer"
        active={editing?.slot === "footer"}
        onClick={() => onStartEdit("footer", targetVariant, targetPageIndex)}
      >
        <ArrowDownToLine className="h-3.5 w-3.5" />
      </HfIconButton>
      <HfIconButton
        title={
          targetSection > 0
            ? "Previous: pindah ke bagian header/footer sebelumnya"
            : "Previous: sudah di bagian pertama"
        }
        disabled={targetSection <= 0}
        onClick={() => goToSection(targetSection - 1)}
      >
        <ChevronsUp className="h-3.5 w-3.5" />
      </HfIconButton>
      <HfIconButton
        title={
          targetSection < maxSection
            ? "Next: pindah ke bagian header/footer berikutnya"
            : "Next: belum ada bagian berikutnya. Buat bagian baru dulu."
        }
        disabled={targetSection >= maxSection}
        onClick={() => goToSection(targetSection + 1)}
      >
        <ChevronsDown className="h-3.5 w-3.5" />
      </HfIconButton>
      <HfIconButton
        title={
          targetSection > 0
            ? "Link to Previous: hapus bagian ini, header/footer ikut bagian sebelumnya"
            : "Link to Previous: bagian pertama memakai pengaturan header/footer utama"
        }
        disabled={targetSection <= 0}
        onClick={() => onRemoveSection(targetSection)}
      >
        <Link2 className="h-3.5 w-3.5" />
      </HfIconButton>
      <HfIconButton
        title={
          canAddSection
            ? "Header & Footer berbeda di halaman berikutnya: buat bagian baru mulai halaman berikutnya"
            : "Bagian baru perlu halaman berikutnya. Tambah isi dokumen dulu."
        }
        disabled={!canAddSection}
        onClick={onAddSection}
      >
        <FilePlus2 className="h-3.5 w-3.5" />
      </HfIconButton>

      <HfDivider />

      {/* 4. Options group */}
      <HfIconButton
        title="Different First Page: halaman pertama punya header dan footer sendiri"
        active={config.differentFirst}
        onClick={toggleDifferentFirst}
      >
        <span className="text-[10px] font-semibold leading-none">1</span>
      </HfIconButton>
      <HfIconButton
        title="Different Odd & Even Pages: halaman ganjil dan genap punya header dan footer sendiri"
        active={config.differentOddEven}
        onClick={toggleOddEven}
      >
        <ArrowLeftRight className="h-3.5 w-3.5" />
      </HfIconButton>
      <HfIconButton
        title="Show Document Text: tampilkan atau sembunyikan teks utama saat mengedit header/footer"
        active={config.showDocumentText}
        onClick={() => onChange({ showDocumentText: !config.showDocumentText })}
      >
        <TextCursorInput className="h-3.5 w-3.5" />
      </HfIconButton>

      <HfDivider />

      {/* 5. Position group */}
      <div ref={menuRefs.headerPosition} className="relative">
        <HfIconButton
          title="Header from Top: jarak tepi atas kertas ke header"
          active={open === "headerPosition"}
          onClick={() => toggle("headerPosition")}
        >
          <PanelTop className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "headerPosition" ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[13rem]")}>
            <label className={labelClass}>
              Header from Top (cm)
              <input
                type="number"
                aria-label="Header from Top (cm)"
                min={0}
                max={10}
                step={0.1}
                value={Number((config.headerFromTop / 10).toFixed(2))}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (!Number.isFinite(value)) return;
                  onChange({
                    headerFromTop: Math.round(Math.max(0, Math.min(100, value * 10)) * 10) / 10,
                  });
                }}
                className={fieldClass}
              />
            </label>
            <p className="mt-1 text-[10px] text-faint">
              Margin atas: {Number((config.headerFromTop / 10).toFixed(2))} cm dari tepi kertas.
            </p>
          </div>
        ) : null}
      </div>
      <div ref={menuRefs.footerPosition} className="relative">
        <HfIconButton
          title="Footer from Bottom: jarak tepi bawah kertas ke footer"
          active={open === "footerPosition"}
          onClick={() => toggle("footerPosition")}
        >
          <PanelBottom className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "footerPosition" ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[13rem]")}>
            <label className={labelClass}>
              Footer from Bottom (cm)
              <input
                type="number"
                aria-label="Footer from Bottom (cm)"
                min={0}
                max={10}
                step={0.1}
                value={Number((config.footerFromBottom / 10).toFixed(2))}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (!Number.isFinite(value)) return;
                  onChange({
                    footerFromBottom:
                      Math.round(Math.max(0, Math.min(100, value * 10)) * 10) / 10,
                  });
                }}
                className={fieldClass}
              />
            </label>
            <p className="mt-1 text-[10px] text-faint">
              Margin bawah: {Number((config.footerFromBottom / 10).toFixed(2))} cm dari tepi
              kertas.
            </p>
          </div>
        ) : null}
      </div>
      <div ref={menuRefs.alignTab} className="relative">
        <HfIconButton
          title="Insert Alignment Tab: pindah kursor ke kiri, tengah, atau kanan"
          active={open === "alignTab"}
          disabled={!editing}
          onClick={() => toggle("alignTab")}
        >
          <TextCursorInput className="h-3.5 w-3.5" />
        </HfIconButton>
        {open === "alignTab" && editing ? (
          <div className={cn(HF_POPOVER_CLASS, "w-[13rem]")}>
            <p className="mb-1.5 text-[11px] font-semibold text-ink">Insert Alignment Tab</p>
            <div className="grid grid-cols-3 gap-1">
              {(["left", "center", "right"] as HeaderFooterAlign[]).map((segment) => (
                <button
                  key={segment}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onSetSegment(segment);
                    closeMenu();
                  }}
                  className={cn(
                    "h-7 rounded-[4px] border text-[11px] transition-colors",
                    activeSegment === segment
                      ? "border-brand/50 bg-brand/10 text-brand"
                      : "border-line text-muted hover:bg-warm hover:text-ink",
                  )}
                >
                  {segment === "left" ? "Kiri" : segment === "center" ? "Tengah" : "Kanan"}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <HfDivider />

      {/* 6. Close group */}
      <HfIconButton
        title="Close Header and Footer: kembali ke isi dokumen (Esc)"
        onClick={onClose}
      >
        <X className="h-3.5 w-3.5" />
      </HfIconButton>

      <span className="ml-auto text-[10.5px] text-faint">
        {targetLabel}
        {targetSection > 0
          ? ` · Bagian ${targetSection + 1} (mulai hlm. ${sectionStartPage(config, targetSection)})`
          : ""}
      </span>
    </div>
  );
}
