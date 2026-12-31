/**
 * Document model — the single source of truth for document, component and
 * generated letter content. Stored as JSON in SQLite, never as raw HTML.
 *
 * Every editor surface (document editor, component editor, live preview,
 * print view and DOCX export) consumes this same model.
 */

export type BlockAlign = "left" | "center" | "right" | "justify";

export type PaperSize = "A4" | "F4" | "Letter";

export interface PageMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type HeaderFooterSlot = "header" | "footer";
export type HeaderFooterVariant = "default" | "first" | "even";
export type HeaderFooterAlign = "left" | "center" | "right";
export type PageNumberFormat =
  | "decimal"
  | "roman-lower"
  | "roman-upper"
  | "letters-lower"
  | "letters-upper";

export interface HeaderFooterTextFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontFamily?: string;
  /** Font size in points. */
  fontSize?: number;
  color?: string;
}

export interface HeaderFooterText {
  left: string;
  center: string;
  right: string;
  /** Rich HTML content of the unified header/footer area. */
  html?: string;
  /** Logo or watermark images shown in this header/footer (legacy). */
  images?: string[];
  format?: HeaderFooterTextFormat;
}

export interface SectionPageSetup {
  paper: PaperSize;
  orientation: "portrait" | "landscape";
  margins: PageMargins;
}

export interface PageNumberConfig {
  /** Side margin placement; null when the number sits in the header/footer text. */
  margin: "left" | "right" | null;
  format: PageNumberFormat;
  /** Number printed on the first page. */
  startAt: number;
}

export interface HeaderFooterSection {
  /** 1-based page number where this section starts. */
  startPage: number;
  header: HeaderFooterText;
  footer: HeaderFooterText;
  firstHeader?: HeaderFooterText;
  firstFooter?: HeaderFooterText;
  evenHeader?: HeaderFooterText;
  evenFooter?: HeaderFooterText;
  pageNumber: PageNumberConfig;
  /** Own paper setup for this section. Missing means it inherits the page setup. */
  page?: SectionPageSetup;
  /** Own header/footer distance from the paper edge, in mm. */
  headerFromTop?: number;
  footerFromBottom?: number;
}

export interface HeaderFooterConfig {
  header: HeaderFooterText;
  footer: HeaderFooterText;
  /** Used on the first page when `differentFirst` is on. */
  firstHeader?: HeaderFooterText;
  firstFooter?: HeaderFooterText;
  /** Used on even pages when `differentOddEven` is on. */
  evenHeader?: HeaderFooterText;
  evenFooter?: HeaderFooterText;
  differentFirst: boolean;
  differentOddEven: boolean;
  /** Show the main text while the header/footer is edited. */
  showDocumentText: boolean;
  /** Distance from the paper top edge to the header, in mm. */
  headerFromTop: number;
  /** Distance from the paper bottom edge to the footer, in mm. */
  footerFromBottom: number;
  pageNumber: PageNumberConfig;
  /** Extra sections that change the header/footer from a page onward. */
  sections?: HeaderFooterSection[];
}

export const DEFAULT_HEADER_FOOTER: HeaderFooterConfig = {
  header: { left: "", center: "", right: "" },
  footer: { left: "", center: "", right: "" },
  differentFirst: false,
  differentOddEven: false,
  showDocumentText: true,
  headerFromTop: 12.7,
  footerFromBottom: 12.7,
  pageNumber: { margin: null, format: "decimal", startAt: 1 },
};

export interface PageConfig {
  paper: PaperSize;
  orientation: "portrait" | "landscape";
  margins: PageMargins;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  headerFooter?: HeaderFooterConfig;
}

export interface TextMark {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  fontSize?: number;
  fontFamily?: string;
}

export type InlineNode =
  | { type: "text"; text: string; marks?: TextMark }
  | { type: "expression"; path: string };

export type ConditionOperator =
  | "eq"
  | "neq"
  | "contains"
  | "notContains"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "empty"
  | "notEmpty";

export interface Condition {
  field: string;
  operator: ConditionOperator;
  value: string;
}

export interface BlockSpacing {
  before?: number;
  after?: number;
}

interface BlockBase {
  id: string;
  spacing?: BlockSpacing;
}

export interface ParagraphBlock extends BlockBase {
  type: "paragraph";
  content: InlineNode[];
  align?: BlockAlign;
  indent?: number;
}

export interface HeadingBlock extends BlockBase {
  type: "heading";
  level: 1 | 2 | 3;
  content: InlineNode[];
  align?: BlockAlign;
}

export interface ListBlock extends BlockBase {
  type: "list";
  ordered: boolean;
  items: InlineNode[][];
}

export interface TableBlock extends BlockBase {
  type: "table";
  header: boolean;
  /**
   * Literal rows. With `repeat` set, index 0 (or 1 when `header`) is the row
   * document and is rendered once per source record.
   */
  rows: InlineNode[][][];
  repeat?: {
    source: "active" | string;
    filter?: Condition[];
  };
  widths?: number[];
  align?: BlockAlign;
}

export interface ComponentRefBlock extends BlockBase {
  type: "componentRef";
  componentId: string;
  /** Cached during authoring so a missing component is still explainable. */
  note?: string;
}

export interface LoopBlock extends BlockBase {
  type: "loop";
  /** "active" iterates the letter's active record source, or a table id. */
  source: "active" | string;
  filter?: Condition[];
  label?: string;
  emptyText?: string;
  blocks: Block[];
}

export interface ConditionalBlock extends BlockBase {
  type: "conditional";
  match: "all" | "any";
  conditions: Condition[];
  label?: string;
  blocks: Block[];
  elseBlocks: Block[];
}

export interface DividerBlock extends BlockBase {
  type: "divider";
}

export interface SpacerBlock extends BlockBase {
  type: "spacer";
  height: number;
}

export interface PageBreakBlock extends BlockBase {
  type: "pageBreak";
}

export interface RichTextBlock extends BlockBase {
  type: "richtext";
  html: string;
}

export type Block =
  | ParagraphBlock
  | HeadingBlock
  | ListBlock
  | TableBlock
  | ComponentRefBlock
  | LoopBlock
  | ConditionalBlock
  | DividerBlock
  | SpacerBlock
  | PageBreakBlock
  | RichTextBlock;

export interface TableConnection {
  id: string;
  name: string;
  tableId: string;
}

export interface DocumentContent {
  version: 1;
  blocks: Block[];
  /** Named table connections saved with component documents (editor only). */
  connections?: TableConnection[];
}

export const DEFAULT_PAGE: PageConfig = {
  paper: "F4",
  orientation: "portrait",
  margins: { top: 25.4, right: 25.4, bottom: 25.4, left: 25.4 },
  fontFamily: "Times New Roman",
  fontSize: 12,
  lineHeight: 1.5,
};

export const PAPER_MM: Record<PaperSize, { width: number; height: number }> = {
  A4: { width: 210, height: 297 },
  F4: { width: 215.94, height: 330.05 },
  Letter: { width: 215.9, height: 279.4 },
};

export const PAPER_LABELS: Record<PaperSize, string> = {
  A4: "A4 — 21 × 29,7 cm",
  F4: "F4 — 21,5 × 33 cm",
  Letter: "Letter — 21,59 × 27,94 cm",
};

/** A letter source record, flattened for the rendering engine. */
export type RenderRecord = Record<string, string | number | boolean | null>;

export interface RenderContext {
  /** Values typed by the operator in the letter wizard. */
  letter: RenderRecord;
  /** Fields of the active global record (mailing-list row). */
  record: RenderRecord;
  /** Alias -> record, e.g. `pegawai` -> active Pegawai row. */
  aliases: Record<string, RenderRecord>;
  /** Table id -> rows, used by loop blocks. */
  sources: Record<string, RenderRecord[]>;
  /** Table id -> slug, e.g. `tbl_pegawai` -> `pegawai`. */
  sourceAliases: Record<string, string>;
}

export interface MissingField {
  path: string;
  fallback?: string;
}
