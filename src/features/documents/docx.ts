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
import type { DocumentRecord } from "@/lib/entities";
import { normalizeHeaderFooter } from "@/lib/documents/header-footer";
import {
  PAPER_MM,
  type HeaderFooterConfig,
  type HeaderFooterText,
  type PageConfig,
  type PageNumberFormat,
} from "@/lib/documents/types";
import { richTextHtmlToDocx, type DocxBlock } from "@/features/surat/rich-text-docx";
import { documentContentHtml, type DocumentExportComponent } from "./content-html";

export interface DocumentExportInput {
  id: string;
  name: string;
  description?: string;
  content: DocumentRecord["content"];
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

async function partDocxChildren(
  part: HeaderFooterText,
  page: PageConfig,
  info: HeaderFooterDocxInfo,
): Promise<DocxBlock[]> {
  const html = resolvePartHtml(part, info);
  if (!html.trim()) return [];
  return richTextHtmlToDocx(html, page, { fields: { ...DOCX_FIELDS } });
}

async function buildHeader(
  part: HeaderFooterText | undefined,
  page: PageConfig,
  info: HeaderFooterDocxInfo,
): Promise<Header | undefined> {
  if (partIsEmpty(part)) return undefined;
  const children = await partDocxChildren(part!, page, info);
  return children.length > 0 ? new Header({ children }) : undefined;
}

async function buildFooter(
  part: HeaderFooterText | undefined,
  page: PageConfig,
  info: HeaderFooterDocxInfo,
): Promise<Footer | undefined> {
  if (partIsEmpty(part)) return undefined;
  const children = await partDocxChildren(part!, page, info);
  return children.length > 0 ? new Footer({ children }) : undefined;
}

async function sectionOptions(
  page: PageConfig,
  hf: HeaderFooterConfig,
  children: DocxBlock[],
  info: HeaderFooterDocxInfo,
): Promise<ISectionOptions> {
  const base = PAPER_MM[page.paper];
  const landscape = page.orientation === "landscape";
  const headers: { default?: Header; first?: Header; even?: Header } = {};
  const footers: { default?: Footer; first?: Footer; even?: Footer } = {};
  const defaultHeader = await buildHeader(hf.header, page, info);
  const defaultFooter = await buildFooter(hf.footer, page, info);
  if (defaultHeader) headers.default = defaultHeader;
  if (defaultFooter) footers.default = defaultFooter;
  if (hf.differentFirst) {
    const firstHeader = await buildHeader(hf.firstHeader, page, info);
    const firstFooter = await buildFooter(hf.firstFooter, page, info);
    if (firstHeader) headers.first = firstHeader;
    if (firstFooter) footers.first = firstFooter;
  }
  if (hf.differentOddEven) {
    const evenHeader = await buildHeader(hf.evenHeader, page, info);
    const evenFooter = await buildFooter(hf.evenFooter, page, info);
    if (evenHeader) headers.even = evenHeader;
    if (evenFooter) footers.even = evenFooter;
  }

  return {
    properties: {
      titlePage: hf.differentFirst,
      page: {
        size: {
          // docx swaps width/height itself when orientation is LANDSCAPE.
          width: convertMillimetersToTwip(base.width),
          height: convertMillimetersToTwip(base.height),
          orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
        },
        margin: {
          // Keep the page's own margins: Word places headers/footers independently.
          top: convertMillimetersToTwip(page.margins.top),
          right: convertMillimetersToTwip(page.margins.right),
          bottom: convertMillimetersToTwip(page.margins.bottom),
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

interface SectionSplit {
  html: string;
  setup?: {
    paper: PageConfig["paper"];
    orientation: PageConfig["orientation"];
    margins: PageConfig["margins"];
  };
}

const SECTION_BREAK_PATTERN =
  /<div class="rte-page-break" data-rte-page-break="1" data-section-setup="([^"]*)"><\/div>/g;

function parseSectionSetup(value: string | undefined): SectionSplit["setup"] {
  if (!value) return undefined;
  const [paper, orientation, top, right, bottom, left] = value.split("|");
  const validPaper =
    paper === "A4" || paper === "F4" || paper === "Letter" ? paper : undefined;
  const toNumber = (raw: string | undefined): number | undefined => {
    const numeric = Number(raw);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
  };
  const margins = {
    top: toNumber(top),
    right: toNumber(right),
    bottom: toNumber(bottom),
    left: toNumber(left),
  };
  if (
    !validPaper ||
    margins.top === undefined ||
    margins.right === undefined ||
    margins.bottom === undefined ||
    margins.left === undefined
  ) {
    return undefined;
  }
  return {
    paper: validPaper,
    orientation: orientation === "landscape" ? "landscape" : "portrait",
    margins: {
      top: margins.top,
      right: margins.right,
      bottom: margins.bottom,
      left: margins.left,
    },
  };
}

/** Splits rich HTML on section-break markers produced by the DOCX importer. */
function splitHtmlSections(html: string): SectionSplit[] {
  const sections: SectionSplit[] = [];
  let pendingSetup: SectionSplit["setup"];
  let cursor = 0;
  const push = (chunk: string) => {
    sections.push({ html: chunk, ...(pendingSetup ? { setup: pendingSetup } : {}) });
    pendingSetup = undefined;
  };
  for (const match of html.matchAll(SECTION_BREAK_PATTERN)) {
    push(html.slice(cursor, match.index));
    pendingSetup = parseSectionSetup(match[1]);
    cursor = match.index + match[0].length;
  }
  push(html.slice(cursor));
  while (sections.length > 1 && sections[sections.length - 1]!.html.trim() === "") {
    sections.pop();
  }
  return sections;
}

export async function documentToDocx(
  record: DocumentExportInput,
  components: DocumentExportComponent[] = [],
): Promise<Buffer> {
  const page = record.page;
  const hf = normalizeHeaderFooter(page.headerFooter);
  const html = documentContentHtml(record.content, components);
  const info: HeaderFooterDocxInfo = {
    author: "Administrator",
    fileName: `${record.name || "Documents"}.docx`,
    filePath: `/app/documents/${record.id}`,
    title: record.name || "Documents",
    styleRef: "Judul bab",
  };

  const parts = html.trim() ? splitHtmlSections(html) : [{ html: "" }];
  const docxSections: ISectionOptions[] = [];
  let totalChildren = 0;

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    const override = index > 0 ? hf.sections?.[index - 1] : undefined;
    const sectionSetup = override?.page ?? part.setup;
    const sectionPage: PageConfig = sectionSetup
      ? {
          ...page,
          paper: sectionSetup.paper,
          orientation: sectionSetup.orientation,
          margins: { ...sectionSetup.margins },
        }
      : page;
    const sectionHf: HeaderFooterConfig = override
      ? {
          ...hf,
          header: override.header ?? hf.header,
          footer: override.footer ?? hf.footer,
          firstHeader: override.firstHeader ?? hf.firstHeader,
          firstFooter: override.firstFooter ?? hf.firstFooter,
          evenHeader: override.evenHeader ?? hf.evenHeader,
          evenFooter: override.evenFooter ?? hf.evenFooter,
          pageNumber: override.pageNumber ?? hf.pageNumber,
          headerFromTop: override.headerFromTop ?? hf.headerFromTop,
          footerFromBottom: override.footerFromBottom ?? hf.footerFromBottom,
        }
      : hf;
    const children = part.html.trim()
      ? await richTextHtmlToDocx(part.html, sectionPage)
      : [];
    totalChildren += children.length;
    docxSections.push(await sectionOptions(sectionPage, sectionHf, children, info));
  }

  if (totalChildren === 0) {
    const empty = [
      new Paragraph({ children: [new TextRun("Dokumen masih kosong.")] }),
    ] as DocxBlock[];
    docxSections[0] = { ...docxSections[0]!, children: empty };
  }

  const document = new Document({
    title: record.name,
    description: record.description,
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
    sections: docxSections,
  });
  return Packer.toBuffer(document);
}
