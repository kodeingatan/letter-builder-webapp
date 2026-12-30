import {
  DEFAULT_HEADER_FOOTER,
  type HeaderFooterConfig,
  type HeaderFooterSection,
  type HeaderFooterText,
  type HeaderFooterTextFormat,
  type PageNumberConfig,
  type PageNumberFormat,
  type PaperSize,
  type SectionPageSetup,
} from "./types";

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
      ...(typeof item.html === "string" ? { html: item.html } : {}),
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
      const distance = (input: unknown): number | undefined => {
        const value = Number(input);
        return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : undefined;
      };
      const headerFromTop = distance(item.headerFromTop);
      const footerFromBottom = distance(item.footerFromBottom);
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
        ...(headerFromTop !== undefined ? { headerFromTop } : {}),
        ...(footerFromBottom !== undefined ? { footerFromBottom } : {}),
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
