"use client";

import { useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { EditorContent, type Editor } from "@tiptap/react";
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
  Hash,
  Link2,
  PanelBottom,
  PanelTop,
  TextCursorInput,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  type HeaderFooterConfig,
  type HeaderFooterSection,
  type HeaderFooterSlot,
  type HeaderFooterText,
  type HeaderFooterVariant,
  type PageConfig,
  type PageNumberConfig,
  type PageNumberFormat,
  type PaperSize,
  type SectionPageSetup,
} from "@/lib/documents/types";
import { normalizeHeaderFooter } from "@/lib/documents/header-footer";
import { mmToPx, type PageGeometry } from "./pagination";
import { useDismissOnOutside } from "./global-data";

export { normalizeHeaderFooter };

export interface HeaderFooterInfo {
  author: string;
  fileName: string;
  filePath: string;
  title: string;
}

export const DEFAULT_HEADER_FOOTER_INFO: HeaderFooterInfo = {
  author: "Administrator",
  fileName: "Documents.docx",
  filePath: "/app/documents",
  title: "Documents",
};

const HF_CONTENT_CLASS =
  "rte-content text-ink outline-none [&_p]:my-0 [&_ul]:my-0 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:my-0 [&_ol]:list-decimal [&_ol]:pl-4 [&_a]:text-brand [&_a]:underline [&_img]:max-h-12 [&_img]:w-auto [&_img]:object-contain [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-line [&_td]:px-1 [&_th]:border [&_th]:border-line [&_th]:px-1 [&_td]:align-top [&_th]:align-top";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function htmlHasContent(html: string): boolean {
  const lower = html.toLowerCase();
  if (["<img", "<table", "<hr", "<svg", "<video", "<canvas", "<iframe", "<input"].some((tag) => lower.includes(tag))) {
    return true;
  }
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim().length > 0;
}

/** HTML shown in the unified header/footer rich text editor. */
export function headerFooterPartEditableHtml(part: HeaderFooterText): string {
  if (typeof part.html === "string" && htmlHasContent(part.html)) return part.html;
  const legacyText = [part.left, part.center, part.right].filter((text) => text.trim().length > 0);
  const imageTags = (part.images ?? []).map((src) => `<p><img src="${escapeHtml(src)}" /></p>`);
  const paragraphs = legacyText.map((text) => `<p>${escapeHtml(text)}</p>`);
  const combined = [...imageTags, ...paragraphs];
  return combined.length > 0 ? combined.join("") : "<p></p>";
}

function emptyHeaderFooterText(): HeaderFooterText {
  return { left: "", center: "", right: "" };
}

export function cloneHeaderFooterText(part: HeaderFooterText): HeaderFooterText {
  return {
    left: part.left,
    center: part.center,
    right: part.right,
    ...(typeof part.html === "string" ? { html: part.html } : {}),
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

/** Header/footer distance from paper edge for a 0-based page. */
export function headerFooterOffsetsForPage(
  config: HeaderFooterConfig,
  pageIndex: number,
): { headerFromTop: number; footerFromBottom: number } {
  const section = sectionIndexForPage(config, pageIndex);
  const item = section > 0 ? config.sections?.[section - 1] : undefined;
  return {
    headerFromTop: item?.headerFromTop ?? config.headerFromTop,
    footerFromBottom: item?.footerFromBottom ?? config.footerFromBottom,
  };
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

export interface HeaderFooterRenderInfo {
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
  if (typeof part.html === "string" && part.html.trim().length > 0) {
    return !htmlHasContent(part.html) && (part.images?.length ?? 0) === 0;
  }
  return (
    !part.left.trim() &&
    !part.center.trim() &&
    !part.right.trim() &&
    (part.images?.length ?? 0) === 0
  );
}

function stripPageTokens(part: HeaderFooterText): HeaderFooterText {
  const clean = (value: string) => value.replace(/\{PAGE\}/g, "");
  return {
    ...part,
    left: clean(part.left),
    center: clean(part.center),
    right: clean(part.right),
    ...(typeof part.html === "string" ? { html: clean(part.html) } : {}),
  };
}

function resolveHeaderFooterHtml(
  html: string,
  pageNumberText: string,
  context: HeaderFooterRenderInfo,
): string {
  return html.replace(/\{[A-Z_]+(?::[^}]+)?\}/g, (match) =>
    escapeHtml(resolveHeaderFooterText(match, pageNumberText, context)),
  );
}

interface HeaderFooterRowProps {
  part: HeaderFooterText;
  pageNumberText: string;
  context: HeaderFooterRenderInfo;
  fontFamily: string;
  fontSize: string;
}

/** Read-only unified header/footer content. */
function HeaderFooterRow({
  part,
  pageNumberText,
  context,
  fontFamily,
  fontSize,
}: HeaderFooterRowProps) {
  const resolved = (text: string) => resolveHeaderFooterText(text, pageNumberText, context);
  const rowStyle = headerFooterTextStyle(part, fontFamily, fontSize);
  if (typeof part.html === "string" && htmlHasContent(part.html)) {
    const html = resolveHeaderFooterHtml(part.html, pageNumberText, context);
    return (
      <div
        className={cn(HF_CONTENT_CLASS, "w-full leading-snug")}
        style={rowStyle}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  const legacyText = [part.left, part.center, part.right]
    .map(resolved)
    .filter((text) => text.trim().length > 0)
    .join("  ");
  return (
    <div className={cn(HF_CONTENT_CLASS, "flex w-full flex-col gap-1 leading-snug")} style={rowStyle}>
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
      {legacyText ? <div className="whitespace-pre-wrap">{legacyText}</div> : null}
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
  const offsets = headerFooterOffsetsForPage(config, pageIndex);
  const headerFromTopPx = mmToPx(offsets.headerFromTop);
  const footerFromBottomPx = mmToPx(offsets.footerFromBottom);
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
  editor: Editor | null;
  onStartEdit: (slot: HeaderFooterSlot, variant: HeaderFooterVariant, pageIndex: number) => void;
  renderInfo: HeaderFooterRenderInfo;
  fontFamily: string;
  fontSize: string;
}

/** Interactive header/footer layer shown on every sheet of the paginated editor. */
export function HeaderFooterLayer({
  config,
  pageCount,
  pages: pageGeometries,
  editing,
  editor,
  onStartEdit,
  renderInfo,
  fontFamily,
  fontSize,
}: HeaderFooterLayerProps) {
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

  const renderEditBox = (
    slot: HeaderFooterSlot,
    _variant: HeaderFooterVariant,
    sheetIndex: number,
  ) => {
    const pageSection = sectionIndexForPage(config, sheetIndex);
    const part = getHeaderFooterPart(config, slot, _variant, pageSection);
    const geometry = geometryAt(sheetIndex);
    const boxStyle = headerFooterTextStyle(part, fontFamily, fontSize);
    const offsets = headerFooterOffsetsForPage(config, sheetIndex);
    const headerFromTopPx = mmToPx(offsets.headerFromTop);
    const footerFromBottomPx = mmToPx(offsets.footerFromBottom);
    return (
      <div
        data-hf-editor={slot}
        data-hf-measure={slot}
        data-hf-measure-page={sheetIndex}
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
        <div className={HF_CONTENT_CLASS}>
          <EditorContent editor={editor} />
        </div>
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
        const offsets = headerFooterOffsetsForPage(config, index);
        const headerFromTopPx = mmToPx(offsets.headerFromTop);
        const footerFromBottomPx = mmToPx(offsets.footerFromBottom);
        const showEditor =
          Boolean(editing) &&
          editing?.pageIndex === index &&
          editing?.variant === variant;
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
                data-hf-measure="header"
                data-hf-measure-page={index}
                data-hf-empty={headerFooterPartIsEmpty(header) ? "1" : undefined}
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
                data-hf-measure="footer"
                data-hf-measure-page={index}
                data-hf-empty={headerFooterPartIsEmpty(footer) ? "1" : undefined}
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
}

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
    hint: "{DOCUMENT_TITLE} dan {DATE} dalam satu area",
    build: () => ({
      left: "",
      center: "",
      right: "",
      html: "<p>{DOCUMENT_TITLE} &nbsp;—&nbsp; {DATE}</p>",
    }),
  },
  {
    label: "Judul bab",
    hint: "Judul bab aktif",
    build: () => ({
      left: "",
      center: "",
      right: "",
      html: "<p style=\"text-align: center\">{STYLE_REF}</p>",
    }),
  },
  {
    label: "Catatan berulang",
    hint: "{DOCUMENT_TITLE}",
    build: () => ({
      left: "",
      center: "",
      right: "",
      html: "<p style=\"text-align: right\">{DOCUMENT_TITLE}</p>",
    }),
  },
];

const BUILTIN_FOOTERS: Array<{ label: string; hint: string; build: () => HeaderFooterText }> = [
  { label: "Kosong", hint: "Hapus isi footer", build: () => emptyHeaderFooterText() },
  {
    label: "Nomor halaman",
    hint: "Nomor halaman {PAGE}",
    build: () => ({
      left: "",
      center: "",
      right: "",
      html: "<p style=\"text-align: center\">{PAGE}</p>",
    }),
  },
  {
    label: "Hak cipta",
    hint: "© {YEAR} Instansi dan Halaman {PAGE} dari {NUMPAGES}",
    build: () => ({
      left: "",
      center: "",
      right: "",
      html: "<p>© {YEAR} Instansi &nbsp;—&nbsp; Halaman {PAGE} dari {NUMPAGES}</p>",
    }),
  },
  {
    label: "Alamat instansi",
    hint: "Alamat instansi dan {PAGE}",
    build: () => ({
      left: "",
      center: "",
      right: "",
      html: "<p>Alamat instansi &nbsp;—&nbsp; {PAGE}</p>",
    }),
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
  | "headerPosition"
  | "footerPosition"
  | null;

export interface HeaderFooterPanelProps {
  config: HeaderFooterConfig;
  editing: HeaderFooterEditTarget | null;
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
  onInsertText: (text: string) => void;
  onInsertToken: (
    slot: HeaderFooterSlot,
    variant: HeaderFooterVariant,
    pageIndex: number,
    token: string,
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
  pageCount,
  onChange,
  onChangePart,
  onChangePageNumber,
  onStartEdit,
  onInsertText,
  onInsertToken,
  onAddSection,
  onRemoveSection,
  onClose,
}: HeaderFooterPanelProps) {
  const [open, setOpen] = useState<HfMenu>(null);
  const [datePattern, setDatePattern] = useState<string>("dd/MM/yyyy HH:mm");
  const [autoDate, setAutoDate] = useState(true);
  const menuRefs: Record<Exclude<HfMenu, null>, RefObject<HTMLDivElement | null>> = {
    header: useRef<HTMLDivElement | null>(null),
    footer: useRef<HTMLDivElement | null>(null),
    pageNumber: useRef<HTMLDivElement | null>(null),
    dateTime: useRef<HTMLDivElement | null>(null),
    docInfo: useRef<HTMLDivElement | null>(null),
    quickParts: useRef<HTMLDivElement | null>(null),
    headerPosition: useRef<HTMLDivElement | null>(null),
    footerPosition: useRef<HTMLDivElement | null>(null),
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

  const placeToken = (slot: HeaderFooterSlot, token: string) => {
    onChangePageNumber({ margin: null });
    if (editing && editing.slot === slot && editing.variant === targetVariant) {
      onInsertText(token);
      return;
    }
    onInsertToken(slot, targetVariant, targetPageIndex, token);
  };

  const clearSlot = (slot: HeaderFooterSlot) => {
    onChangePart(
      slot,
      targetVariant,
      {
        left: "",
        center: "",
        right: "",
        html: "",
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
        if (
          cleaned.left !== part.left ||
          cleaned.center !== part.center ||
          cleaned.right !== part.right ||
          cleaned.html !== part.html
        ) {
          onChangePart(slot, variant, cleaned, targetSection);
        }
      }
    }
    onChangePageNumber({ margin: null });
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
                  placeToken("header", "{PAGE}");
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
                  placeToken("footer", "{PAGE}");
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
