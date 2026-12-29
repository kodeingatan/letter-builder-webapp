import "server-only";
import {
  Document,
  Footer,
  Header,
  NumberFormat,
  Packer,
  PageOrientation,
  Paragraph,
  TextRun,
  convertMillimetersToTwip,
  type ISectionOptions,
} from "docx";
import type { TemplateRecord } from "@/lib/entities";
import { normalizeHeaderFooter } from "@/lib/documents/header-footer";
import {
  PAPER_MM,
  type HeaderFooterConfig,
  type HeaderFooterText,
  type PageConfig,
  type PageNumberFormat,
} from "@/lib/documents/types";
import { richTextHtmlToDocx, type DocxBlock } from "@/features/surat/rich-text-docx";
import { templateContentHtml, type TemplateExportComponent } from "./content-html";

export interface TemplateExportInput {
  id: string;
  name: string;
  description?: string;
  content: TemplateRecord["content"];
  page: PageConfig;
}

interface HeaderFooterDocxInfo {
  author: string;
  fileName: string;
  filePath: string;
  title: string;
  styleRef: string;
}

const DOCX_FIELDS = {
  PAGE: "page",
  NUMPAGES: "totalPages",
  SECTIONPAGES: "sectionPages",
} as const;

const PAGE_NUMBER_FORMATS: Record<
  PageNumberFormat,
  (typeof NumberFormat)[keyof typeof NumberFormat]
> = {
  decimal: NumberFormat.DECIMAL,
  "roman-lower": NumberFormat.LOWER_ROMAN,
  "roman-upper": NumberFormat.UPPER_ROMAN,
  "letters-lower": NumberFormat.LOWER_LETTER,
  "letters-upper": NumberFormat.UPPER_LETTER,
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function htmlHasContent(html: string): boolean {
  const lower = html.toLowerCase();
  if (
    ["<img", "<table", "<hr", "<svg", "<video", "<canvas", "<iframe", "<input"].some((tag) =>
      lower.includes(tag),
    )
  ) {
    return true;
  }
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim().length > 0;
}

function partBodyHtml(part: HeaderFooterText): string {
  if (typeof part.html === "string" && htmlHasContent(part.html)) return part.html;
  const legacy = [part.left, part.center, part.right].filter((text) => text.trim().length > 0);
  return legacy.map((text) => `<p>${escapeHtml(text)}</p>`).join("");
}

function formatTokenDate(pattern?: string): string {
  const date = new Date();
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

function resolvePartHtml(
  part: HeaderFooterText,
  info: HeaderFooterDocxInfo,
): string {
  return partBodyHtml(part).replace(
    /\{([A-Z_]+)(?::([^}]+))?\}/g,
    (match, rawKey: string, arg?: string) => {
      switch (rawKey) {
        case "PAGE":
        case "NUMPAGES":
        case "SECTIONPAGES":
          return match;
        case "STYLE_REF":
          return escapeHtml(info.styleRef || "Judul bab");
        case "DATE":
          return escapeHtml(formatTokenDate(arg));
        case "YEAR":
          return String(new Date().getFullYear());
        case "AUTHOR":
          return escapeHtml(info.author);
        case "FILE_NAME":
          return escapeHtml(info.fileName);
        case "FILE_PATH":
          return escapeHtml(info.filePath);
        case "DOCUMENT_TITLE":
          return escapeHtml(info.title);
        default:
          return match;
      }
    },
  );
}

function partIsEmpty(part: HeaderFooterText | undefined): boolean {
  if (!part) return true;
  return partBodyHtml(part).trim().length === 0;
}

function partDocxChildren(
  part: HeaderFooterText,
  page: PageConfig,
  info: HeaderFooterDocxInfo,
): DocxBlock[] {
  const html = resolvePartHtml(part, info);
  if (!html.trim()) return [];
  return richTextHtmlToDocx(html, page, { fields: { ...DOCX_FIELDS } });
}

function buildHeader(
  part: HeaderFooterText | undefined,
  page: PageConfig,
  info: HeaderFooterDocxInfo,
): Header | undefined {
  if (partIsEmpty(part)) return undefined;
  const children = partDocxChildren(part!, page, info);
  return children.length > 0 ? new Header({ children }) : undefined;
}

function buildFooter(
  part: HeaderFooterText | undefined,
  page: PageConfig,
  info: HeaderFooterDocxInfo,
): Footer | undefined {
  if (partIsEmpty(part)) return undefined;
  const children = partDocxChildren(part!, page, info);
  return children.length > 0 ? new Footer({ children }) : undefined;
}

function estimatePartHeightMm(part: HeaderFooterText | undefined, page: PageConfig): number {
  if (!part) return 0;
  const html = partBodyHtml(part);
  if (!html.trim()) return 0;
  const text = html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const rows = (html.match(/<tr\b/gi) ?? []).length;
  const fontPt = part.format?.fontSize ?? Math.max(8, page.fontSize - 2);
  const lineMm = fontPt * 1.25 * 0.3528;
  const base = PAPER_MM[page.paper];
  const pageWidth = page.orientation === "landscape" ? base.height : base.width;
  const contentWidth = Math.max(20, pageWidth - page.margins.left - page.margins.right);
  const charsPerLine = Math.max(10, Math.floor(contentWidth / (fontPt * 0.5 * 0.3528)));
  const textLines = Math.max(1, Math.ceil(text.length / charsPerLine));
  const lines = rows > 0 ? Math.max(rows, textLines) : textLines;
  return lines * lineMm + 3;
}

function maxPartHeightMm(parts: Array<HeaderFooterText | undefined>, page: PageConfig): number {
  return parts.reduce((max, part) => Math.max(max, estimatePartHeightMm(part, page)), 0);
}

function sectionOptions(
  page: PageConfig,
  hf: HeaderFooterConfig,
  children: DocxBlock[],
  info: HeaderFooterDocxInfo,
): ISectionOptions {
  const base = PAPER_MM[page.paper];
  const landscape = page.orientation === "landscape";
  const headerParts: Array<HeaderFooterText | undefined> = [hf.header];
  const footerParts: Array<HeaderFooterText | undefined> = [hf.footer];
  if (hf.differentFirst) {
    headerParts.push(hf.firstHeader);
    footerParts.push(hf.firstFooter);
  }
  if (hf.differentOddEven) {
    headerParts.push(hf.evenHeader);
    footerParts.push(hf.evenFooter);
  }
  const headerHeight = maxPartHeightMm(headerParts, page);
  const footerHeight = maxPartHeightMm(footerParts, page);
  const topMargin = Math.max(
    page.margins.top,
    headerHeight > 0 ? hf.headerFromTop + headerHeight + 4 : page.margins.top,
  );
  const bottomMargin = Math.max(
    page.margins.bottom,
    footerHeight > 0 ? hf.footerFromBottom + footerHeight + 4 : page.margins.bottom,
  );

  const headers: { default?: Header; first?: Header; even?: Header } = {};
  const footers: { default?: Footer; first?: Footer; even?: Footer } = {};
  const defaultHeader = buildHeader(hf.header, page, info);
  const defaultFooter = buildFooter(hf.footer, page, info);
  if (defaultHeader) headers.default = defaultHeader;
  if (defaultFooter) footers.default = defaultFooter;
  if (hf.differentFirst) {
    const firstHeader = buildHeader(hf.firstHeader, page, info);
    const firstFooter = buildFooter(hf.firstFooter, page, info);
    if (firstHeader) headers.first = firstHeader;
    if (firstFooter) footers.first = firstFooter;
  }
  if (hf.differentOddEven) {
    const evenHeader = buildHeader(hf.evenHeader, page, info);
    const evenFooter = buildFooter(hf.evenFooter, page, info);
    if (evenHeader) headers.even = evenHeader;
    if (evenFooter) footers.even = evenFooter;
  }

  return {
    properties: {
      titlePage: hf.differentFirst,
      page: {
        size: {
          width: convertMillimetersToTwip(landscape ? base.height : base.width),
          height: convertMillimetersToTwip(landscape ? base.width : base.height),
          orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
        },
        margin: {
          top: convertMillimetersToTwip(topMargin),
          right: convertMillimetersToTwip(page.margins.right),
          bottom: convertMillimetersToTwip(bottomMargin),
          left: convertMillimetersToTwip(page.margins.left),
          header: convertMillimetersToTwip(hf.headerFromTop),
          footer: convertMillimetersToTwip(hf.footerFromBottom),
        },
        pageNumbers: {
          start: hf.pageNumber.startAt,
          formatType: PAGE_NUMBER_FORMATS[hf.pageNumber.format],
        },
      },
    },
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(Object.keys(footers).length > 0 ? { footers } : {}),
    children,
  };
}

export async function templateToDocx(
  template: TemplateExportInput,
  components: TemplateExportComponent[] = [],
): Promise<Buffer> {
  const page = template.page;
  const hf = normalizeHeaderFooter(page.headerFooter);
  const html = templateContentHtml(template.content, components);
  const children = html.trim() ? richTextHtmlToDocx(html, page) : [];
  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun("Dokumen masih kosong.")] }));
  }
  const info: HeaderFooterDocxInfo = {
    author: "Administrator",
    fileName: `${template.name || "Documents"}.docx`,
    filePath: `/app/documents/${template.id}`,
    title: template.name || "Documents",
    styleRef: "Judul bab",
  };
  const document = new Document({
    title: template.name,
    description: template.description,
    creator: "Administrator",
    evenAndOddHeaderAndFooters: hf.differentOddEven,
    styles: {
      default: {
        document: {
          run: {
            font: page.fontFamily,
            size: Math.round(page.fontSize * 2),
          },
          paragraph: {
            spacing: {
              line: Math.round(page.lineHeight * 240),
              lineRule: "auto",
            },
          },
        },
      },
    },
    sections: [sectionOptions(page, hf, children, info)],
  });
  return Packer.toBuffer(document);
}
