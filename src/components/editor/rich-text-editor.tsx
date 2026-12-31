"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { TextAlign } from "@tiptap/extension-text-align";
import { Highlight } from "@tiptap/extension-highlight";
import { FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Color } from "@tiptap/extension-color";
import { Table, TableRow } from "@tiptap/extension-table";
import {
  ImportedStyleAttributes,
  Subscript,
  Superscript,
  TabNode,
} from "./imported-formatting";
import {
  normalizeImageAttrs,
  readDefaultImageLayout,
  ResizableImage,
} from "./image-formatting";
import { ImageToolbarPanel } from "./image-toolbar";
import { ImageResizeOverlay } from "./image-resize-overlay";
import { mergeAttributes, Node as TiptapNode, type Editor } from "@tiptap/core";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Bold,
  Boxes,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code,
  Columns3,
  Database,
  Eraser,
  Eye,
  FilePlus,
  FilePlus2,
  GitBranch,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Merge,
  Minus,
  PanelLeft,
  PanelTop,
  Pilcrow,
  Plus,
  Quote,
  Redo2,
  Repeat,
  RotateCcw,
  RotateCw,
  Rows3,
  Settings2,
  Split,
  Strikethrough,
  Table2,
  Trash2,
  Underline,
  Undo2,
  Unlink,
  Upload,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BorderedTableCell,
  BorderedTableHeader,
  applyTableBorderAction,
  type TableBorderAction,
} from "./table-borders";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { renderRichText } from "@/lib/documents/engine";
import {
  clampRow,
  collectConnectionUsage,
  createConnectionId,
  createVariableStore,
  defaultConnectionName,
  GlobalDataContextMenu,
  GlobalDataDrawer,
  GlobalDataPopover,
  legacyConnection,
  useDismissOnOutside,
  useVariableRows,
  VariableRef,
  type ConnectionEntry,
  type EditorConnection,
  type VariableActivatePayload,
  type VariableStore,
} from "./global-data";
import type { EditorDataTable, TableFieldOption } from "./types";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { cellAround, TableMap } from "@tiptap/pm/tables";
import { htmlToFlowEntries, paginateFlowEntries } from "@/components/document/flow-paginator";
import {
  ActionMenu,
  InsertPalette,
  type ActionItem,
  type PaletteItem,
} from "./quick-insert";
import {
  buildLoopHtml,
  createLoopPreviewContext,
  deleteLoop,
  findLoopAtSelection,
  LoopBlock,
  LoopInsertPopover,
  LoopPanel,
  LoopWrapDialog,
  readLoopAttrs,
  renderLoopNodeHtml,
  unwrapLoop,
  updateLoopAttrs,
  type LoopAttrs,
  type LoopFormat,
  type LoopMarker,
} from "./loop-block";
import { ConditionEditor } from "./condition-editor";
import {
  ConditionalBlock,
  ConditionalBranch,
  conditionalInsertContent,
  deleteConditional,
  findConditionalAtSelection,
  readConditionalAttrs,
  unwrapConditional,
  updateConditionalAttrs,
  type ConditionalAttrs,
} from "./conditional-block";
import { PageBreakNode } from "./page-break";
import {
  cloneHeaderFooterText,
  DEFAULT_HEADER_FOOTER_INFO,
  getHeaderFooterPart,
  HeaderFooterLayer,
  HeaderFooterPanel,
  headerFooterPartEditableHtml,
  HeaderFooterSheetMarks,
  normalizeHeaderFooter,
  pageNumberForPage,
  pageSetupForPage,
  sectionIndexForPage,
  sectionStartPage,
  variantForPage,
  type HeaderFooterEditTarget,
  type HeaderFooterInfo,
} from "./header-footer";
import {
  applyPaginationDecorations,
  buildPageGeometries,
  computePagination,
  mmToPx,
  PaginationDecorations,
  type PageGeometry,
  type PageLayoutPx,
} from "./pagination";
import {
  DEFAULT_PAGE,
  PAPER_LABELS,
  type HeaderFooterConfig,
  type HeaderFooterSection,
  type HeaderFooterSlot,
  type HeaderFooterText,
  type HeaderFooterVariant,
  type PageConfig,
  type PageNumberConfig,
  type PaperSize,
  type SectionPageSetup,
} from "@/lib/documents/types";
import type { VariableOption } from "./types";

interface RichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  className?: string;
  placeholder?: string;
  readOnly?: boolean;
  ariaLabel?: string;
  /** `page` fills the layout with a full-width toolbar and a centered A4 sheet. */
  variant?: "compact" | "page";
  /** Existing components that can be inserted from the Beranda toolbar. */
  components?: Array<{
    id: string;
    name: string;
    category?: string;
    previewHtml?: string;
    editHtml?: string;
  }>;
  /** Global tables with rows, used to insert and preview data variables. */
  dataTables?: EditorDataTable[];
  /** Named table connections saved with the component. */
  connections?: EditorConnection[];
  onConnectionsChange?: (connections: EditorConnection[]) => void;
  /** Paper settings for the paginated page layout. */
  page?: PageConfig;
  onPageChange?: (page: PageConfig) => void;
  /** Show the Layout tab (paper size, orientation, margins, page break). */
  allowLayout?: boolean;
  /** Document properties used by header/footer fields (author, file name, title). */
  documentInfo?: Partial<HeaderFooterInfo>;
}

const BLOCK_FORMATS = ["p", "h1", "h2", "h3"] as const;
type BlockFormat = (typeof BLOCK_FORMATS)[number];
const BLOCK_FORMAT_LABELS: Record<BlockFormat, string> = {
  p: "Paragraf",
  h1: "Judul 1",
  h2: "Judul 2",
  h3: "Judul 3",
};
const BLOCK_FORMAT_ICONS: Record<BlockFormat, LucideIcon> = {
  p: Pilcrow,
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
};
function normalizeBlockFormat(value: unknown): BlockFormat {
  return value === "h1" || value === "h2" || value === "h3" ? value : "p";
}

const HIGHLIGHT_COLOR = "#fef08a";
const FONT_FAMILIES = ["Times New Roman", "Arial", "Georgia", "Calibri", "Cambria", "Verdana"];
const FONT_SIZE_OPTIONS = ["8pt", "9pt", "10pt", "12pt", "14pt", "18pt", "24pt"];
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const GRID_ROWS = 8;
const GRID_COLS = 8;
const POPOVER_WIDTH = 256;
const POPOVER_Z_INDEX = 9999;

type ToolbarTab =
  | "home"
  | "table"
  | "image"
  | "variable"
  | "loop"
  | "condition"
  | "layout"
  | "headerFooter"
  | "render";
type ToolbarMenu =
  | "table"
  | "image"
  | "component"
  | "data"
  | "loop"
  | "headerFooter"
  | "border"
  | "lineSpacing";

const LINE_SPACING_OPTIONS = [
  { label: "1,0", value: "1" },
  { label: "1,15", value: "1.15" },
  { label: "1,5", value: "1.5" },
  { label: "2,0", value: "2" },
  { label: "2,5", value: "2.5" },
  { label: "3,0", value: "3" },
] as const;
const DEFAULT_PARAGRAPH_SPACING_PT = 12;

const TABLE_BORDER_OPTIONS: Array<{
  action: TableBorderAction;
  label: string;
  dividerBefore?: boolean;
}> = [
  { action: "bottom", label: "Bottom Border" },
  { action: "top", label: "Top Border" },
  { action: "left", label: "Left Border" },
  { action: "right", label: "Right Border" },
  { action: "none", label: "No Border", dividerBefore: true },
  { action: "all", label: "All Borders" },
  { action: "outside", label: "Outside Borders" },
  { action: "inside", label: "Inside Borders", dividerBefore: true },
  { action: "insideHorizontal", label: "Inside Horizontal Border" },
  { action: "insideVertical", label: "Inside Vertical Border" },
];

function BorderActionIcon({ action }: { action: TableBorderAction }) {
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinecap: "round" as const,
  };
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" aria-hidden="true">
      {action === "bottom" ? <line x1="2" y1="14" x2="14" y2="14" {...common} /> : null}
      {action === "top" ? <line x1="2" y1="2" x2="14" y2="2" {...common} /> : null}
      {action === "left" ? <line x1="2" y1="2" x2="2" y2="14" {...common} /> : null}
      {action === "right" ? <line x1="14" y1="2" x2="14" y2="14" {...common} /> : null}
      {action === "none" ? (
        <rect x="2" y="2" width="12" height="12" rx="1" strokeDasharray="2 2" opacity="0.4" {...common} />
      ) : null}
      {action === "all" ? (
        <>
          <rect x="2" y="2" width="12" height="12" rx="1" {...common} />
          <line x1="8" y1="2" x2="8" y2="14" {...common} />
          <line x1="2" y1="8" x2="14" y2="8" {...common} />
        </>
      ) : null}
      {action === "outside" ? <rect x="2" y="2" width="12" height="12" rx="1" {...common} /> : null}
      {action === "inside" ? (
        <>
          <line x1="8" y1="2" x2="8" y2="14" {...common} />
          <line x1="2" y1="8" x2="14" y2="8" {...common} />
        </>
      ) : null}
      {action === "insideHorizontal" ? <line x1="2" y1="8" x2="14" y2="8" {...common} /> : null}
      {action === "insideVertical" ? <line x1="8" y1="2" x2="8" y2="14" {...common} /> : null}
    </svg>
  );
}

interface WrapSelection {
  from: number;
  to: number;
  format: LoopFormat;
  marker: LoopMarker;
  tableId: string;
  content: unknown[];
}

function expandSelectionToBlocks(
  editor: Editor,
  from: number,
  to: number,
): { from: number; to: number } {
  const doc = editor.state.doc;
  const $from = doc.resolve(from);
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (
      node.type.name === "table" ||
      node.type.name === "bulletList" ||
      node.type.name === "orderedList" ||
      node.type.name === "blockquote"
    ) {
      const start = $from.before(depth);
      const end = $from.after(depth);
      if (to <= end) return { from: start, to: end };
    }
  }
  const $to = doc.resolve(to);
  const fromStart = $from.depth >= 1 ? $from.before(1) : from;
  const toEnd = $to.depth >= 1 ? $to.after(1) : to;
  return { from: Math.min(fromStart, from), to: Math.max(toEnd, to) };
}

const CONTENT_TYPOGRAPHY = [
  "rte-content text-ink outline-none",
  "[&_p]:my-1",
  "[&_h1]:my-2 [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:leading-tight",
  "[&_h2]:my-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:leading-tight",
  "[&_h3]:my-1.5 [&_h3]:text-[14px] [&_h3]:font-semibold [&_h3]:leading-tight",
  "[&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5",
  "[&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5",
  "[&_li]:my-0.5",
  "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-3 [&_blockquote]:text-muted",
  "[&_code]:rounded [&_code]:bg-warm [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px]",
  "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-[6px] [&_pre]:bg-ink [&_pre]:p-3 [&_pre]:text-[12px] [&_pre]:text-canvas [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-canvas",
  "[&_a]:text-brand [&_a]:underline",
  "[&_hr]:my-3 [&_hr]:border-line",
  "[&_mark]:rounded [&_mark]:px-0.5 [&_mark]:text-ink",
  "[&_.is-editor-empty:first-child::before]:pointer-events-none [&_.is-editor-empty:first-child::before]:float-left [&_.is-editor-empty:first-child::before]:h-0 [&_.is-editor-empty:first-child::before]:text-faint [&_.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]",
].join(" ");

const COMPACT_CONTENT_CLASS = `${CONTENT_TYPOGRAPHY} min-h-[8rem] max-h-[50vh] overflow-y-auto px-3 py-2 text-[13px] leading-relaxed`;

const PAPER_CONTENT_CLASS = `${CONTENT_TYPOGRAPHY} mx-auto h-auto w-full max-w-[210mm] border border-line bg-white px-[16mm] py-[14mm] font-doc text-[12pt] leading-[1.6] shadow-card`;

const PAGE_EDITOR_CLASS = `${CONTENT_TYPOGRAPHY} rte-paginated-content outline-none`;

const PAGE_GAP_PX = 36;
const HF_CONTENT_GAP_PX = 2;

function ToolButton({
  active,
  disabled,
  onClick,
  title,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  title: string;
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
        "flex h-8 min-w-8 items-center justify-center gap-1 rounded-[5px] px-2 text-[12px] text-muted transition-colors",
        active ? "bg-brand/10 text-brand" : "hover:bg-warm hover:text-ink",
        disabled && "pointer-events-none opacity-40",
      )}
    >
      {children}
    </button>
  );
}

function ToolbarDivider() {
  return <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden="true" />;
}

function LineSpacingIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6.5 3h7.5M6.5 8h7.5M6.5 13h7.5" />
      <path d="M3.5 1.5v4M3.5 1.5 2.3 2.7M3.5 1.5l1.2 1.2" />
      <path d="M3.5 14.5v-4M3.5 14.5l-1.2-1.2M3.5 14.5l1.2-1.2" />
    </svg>
  );
}

function parseStyleDeclarations(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof value !== "string") return result;
  for (const part of value.split(";")) {
    const separator = part.indexOf(":");
    if (separator < 0) continue;
    const property = part.slice(0, separator).trim().toLowerCase();
    const declaration = part.slice(separator + 1).trim();
    if (property && declaration) result[property] = declaration;
  }
  return result;
}

function serializeStyleDeclarations(style: Record<string, string>): string | null {
  const declarations = Object.entries(style)
    .filter(([, value]) => value.trim().length > 0)
    .map(([property, value]) => `${property}: ${value.trim()}`);
  return declarations.length > 0 ? declarations.join("; ") : null;
}

function expandMarginShorthand(style: Record<string, string>): void {
  const shorthand = style.margin;
  if (!shorthand) return;
  const parts = shorthand.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    delete style.margin;
    return;
  }
  const [first, second = first, third = first, fourth = second] = parts;
  const top = first!;
  const right = parts.length === 1 ? first! : second;
  const bottom = parts.length <= 2 ? first! : third;
  const left = parts.length === 4 ? fourth : right;
  if (!("margin-top" in style)) style["margin-top"] = top;
  if (!("margin-right" in style)) style["margin-right"] = right;
  if (!("margin-bottom" in style)) style["margin-bottom"] = bottom;
  if (!("margin-left" in style)) style["margin-left"] = left;
  delete style.margin;
}

function readBlockSpacing(styleValue: unknown): {
  lineHeight: string;
  marginTop: string;
  marginBottom: string;
} {
  const style = parseStyleDeclarations(styleValue);
  expandMarginShorthand(style);
  return {
    lineHeight: style["line-height"]?.trim() ?? "",
    marginTop: style["margin-top"]?.trim() ?? "",
    marginBottom: style["margin-bottom"]?.trim() ?? "",
  };
}

function lineHeightNumber(value: string): number | null {
  const raw = value.trim().toLowerCase();
  if (!raw) return null;
  if (raw.endsWith("%")) {
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed / 100 : null;
  }
  if (/^\d*\.?\d+$/.test(raw)) return Number(raw);
  return null;
}

function cssLengthToPtInput(value: string): string {
  const match = value.trim().match(/^(-?\d+(?:\.\d+)?)\s*(pt|px|cm|mm|in)?$/i);
  if (!match) return "";
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return "";
  const unit = (match[2] ?? "pt").toLowerCase();
  const factor =
    unit === "px" ? 0.75 : unit === "cm" ? 28.3465 : unit === "mm" ? 2.83465 : unit === "in" ? 72 : 1;
  const pt = numeric * factor;
  return String(Math.round(pt * 100) / 100);
}

function normalizeFontSize(value: unknown): string {
  return String(value ?? "").trim();
}

function fontSizeToPtInput(value: string): string {
  const match = value.match(/^(\d+(?:\.\d+)?)\s*(pt|px)?$/i);
  if (!match) return "";
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return "";
  const pt = match[2]?.toLowerCase() === "px" ? Math.round(((numeric * 72) / 96) * 10) / 10 : numeric;
  return String(pt);
}

function normalizeFontFamily(value: unknown): string {
  return String(value ?? "")
    .replace(/['"]/g, "")
    .split(",")[0]
    .trim();
}

function normalizeHexColor(value: unknown): string {
  const color = String(value ?? "");
  return /^#[0-9a-f]{6}$/i.test(color) ? color : "#000000";
}

/**
 * Block placeholder for an inserted component. It is saved as a `componentRef`
 * block, so the render engine expands the referenced component normally.
 */
interface ComponentPreviewEntry {
  name: string;
  html: string;
  editHtml: string;
}

interface EnableEditPayload {
  from: number;
  to: number;
  componentId: string;
  componentName: string;
}

interface ComponentPlaceholderOptions {
  previews: Map<string, ComponentPreviewEntry>;
  requestEnableEdit: (payload: EnableEditPayload) => void;
}

const ComponentPlaceholder = TiptapNode.create<ComponentPlaceholderOptions>({
  name: "componentRef",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addOptions() {
    return {
      previews: new Map<string, ComponentPreviewEntry>(),
      requestEnableEdit: () => {},
    };
  },
  addAttributes() {
    return {
      componentId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-component-id"),
        renderHTML: (attributes) => ({ "data-component-id": attributes.componentId }),
      },
      componentName: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-component-name") ?? "",
        renderHTML: (attributes) => ({ "data-component-name": attributes.componentName }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-component-id]" }];
  },
  renderHTML({ node }) {
    const id = String(node.attrs.componentId ?? "");
    const name = String(node.attrs.componentName ?? id);
    return [
      "div",
      {
        class: "rte-component-chip",
        "data-component-id": id,
        "data-component-name": name,
        contenteditable: "false",
      },
      `Komponen: ${name}`,
    ];
  },
  addNodeView() {
    const previews = this.options.previews;
    const requestEnableEdit = this.options.requestEnableEdit;
    return ({ node, getPos }) => {
      const dom = document.createElement("div");
      dom.className = "rte-component-preview";
      dom.setAttribute("contenteditable", "false");
      let currentNode = node;

      const render = (current: typeof node) => {
        currentNode = current;
        const id = String(current.attrs.componentId ?? "");
        const name = String(current.attrs.componentName ?? id);
        const entry = previews.get(id);
        dom.setAttribute("data-component-id", id);
        dom.setAttribute("data-component-name", name);
        dom.innerHTML = "";

        const label = document.createElement("div");
        label.className = "rte-component-preview-label";
        label.textContent = `Komponen: ${entry?.name ?? name}`;

        const action = document.createElement("button");
        action.type = "button";
        action.className = "rte-component-preview-action";
        action.textContent = "Aktifkan edit";
        action.setAttribute("contenteditable", "false");
        action.addEventListener("mousedown", (event) => event.preventDefault());
        action.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          const pos = getPos();
          if (typeof pos !== "number") return;
          requestEnableEdit({
            from: pos,
            to: pos + currentNode.nodeSize,
            componentId: String(currentNode.attrs.componentId ?? ""),
            componentName: String(currentNode.attrs.componentName ?? ""),
          });
        });

        const body = document.createElement("div");
        body.className = "rte-component-preview-body";
        if (!entry) {
          body.innerHTML = '<p class="rte-component-preview-empty">Component tidak ditemukan.</p>';
        } else if (!entry.html.trim()) {
          body.innerHTML = '<p class="rte-component-preview-empty">Component kosong.</p>';
        } else {
          body.innerHTML = entry.html;
        }

        dom.append(label, action, body);
      };

      render(node);
      return {
        dom,
        update: (updated) => {
          if (updated.type.name !== "componentRef") return false;
          render(updated);
          return true;
        },
      };
    };
  },
});

/**
 * Rich text editor built on Tiptap. Stores HTML content and keeps it in sync
 * with the `value` prop, so it can be used both for new records and editing.
 * Supports tables (with a contextual "Tabel" tab) and inline images.
 */
export function RichTextEditor({
  value,
  onChange,
  className,
  placeholder,
  readOnly,
  ariaLabel,
  variant = "compact",
  components,
  dataTables,
  connections,
  onConnectionsChange,
  page,
  onPageChange,
  allowLayout = false,
  documentInfo,
}: RichTextEditorProps) {
  const [tab, setTab] = useState<ToolbarTab>("home");
  const [openMenu, setOpenMenu] = useState<ToolbarMenu | null>(null);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [tableHeaderRow, setTableHeaderRow] = useState(true);
  const [gridHover, setGridHover] = useState<{ rows: number; cols: number } | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [columnWidthDraft, setColumnWidthDraft] = useState("");
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [enableEditTarget, setEnableEditTarget] = useState<EnableEditPayload | null>(null);
  const [variableTabOpen, setVariableTabOpen] = useState(false);
  const [focusedTableId, setFocusedTableId] = useState<string | null>(null);
  const [focusedConnectionId, setFocusedConnectionId] = useState<string | null>(null);
  const [variableDrawerOpen, setVariableDrawerOpen] = useState(false);
  const [drawerView, setDrawerView] = useState<"connections" | "all">("connections");
  const [connectionEntries, setConnectionEntries] = useState<ConnectionEntry[]>([]);
  const [localConnections, setLocalConnections] = useState<EditorConnection[]>([]);
  const [contextMenu, setContextMenu] = useState<{ left: number; top: number } | null>(null);
  const [contextTableId, setContextTableId] = useState<string | null>(null);
  const [loopHoverPos, setLoopHoverPos] = useState<number | null>(null);
  const [activeLoop, setActiveLoop] = useState<LoopAttrs | null>(null);
  const [activeCondition, setActiveCondition] = useState<ConditionalAttrs | null>(null);
  const [localPage, setLocalPage] = useState<PageConfig>(() => ({
    ...DEFAULT_PAGE,
    margins: { ...DEFAULT_PAGE.margins },
  }));
  const [zoom, setZoom] = useState(100);
  const [customFontSize, setCustomFontSize] = useState("");
  const [fontSizeMenuOpen, setFontSizeMenuOpen] = useState(false);
  const [lineSpacingOptionsOpen, setLineSpacingOptionsOpen] = useState(false);
  const [lineSpacingDraft, setLineSpacingDraft] = useState({
    lineHeight: "1.5",
    before: "",
    after: "",
  });
  const [linkInputOpen, setLinkInputOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [layoutSettingsOpen, setLayoutSettingsOpen] = useState(false);
  const [hfEditing, setHfEditing] = useState<HeaderFooterEditTarget | null>(null);
  const hfEditingRef = useRef<HeaderFooterEditTarget | null>(null);
  hfEditingRef.current = hfEditing;
  const headerFooterRef = useRef<HeaderFooterConfig | null>(null);
  const updateHfPartRef = useRef<
    (
      slot: HeaderFooterSlot,
      variant: HeaderFooterVariant,
      patch: Partial<HeaderFooterText>,
      sectionIndex?: number,
    ) => void
  >(() => {});
  const hfEditorLoadingRef = useRef(false);
  const hfEditorWritingRef = useRef(false);
  const pendingHfInsertRef = useRef<string | null>(null);
  const [hfSyncNonce, setHfSyncNonce] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [hfInsets, setHfInsets] = useState<{ top: number[]; bottom: number[] }>({
    top: [],
    bottom: [],
  });
  const [renderPages, setRenderPages] = useState<string[]>([]);
  const [loopPreviewHtml, setLoopPreviewHtml] = useState<string | null>(null);
  const [quickInsert, setQuickInsert] = useState<{ top: number; left: number } | null>(null);
  const [quickLoopMenu, setQuickLoopMenu] = useState<{ top: number; left: number } | null>(null);
  const quickShortcutRef = useRef<() => void>(() => {});
  const pageBreakShortcutRef = useRef<() => void>(() => {});
  const followRef = useRef<"page" | "selection" | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const scrollCursorIntoViewRef = useRef<(alignTop?: boolean) => void>(() => {});
  const [, setRenderNonce] = useState(0);
  const refreshLoopRef = useRef<(instance: Editor) => void>(() => {});
  const refreshConditionRef = useRef<(instance: Editor) => void>(() => {});
  const paginationSigRef = useRef("");
  const paginationDocRef = useRef<unknown>(null);
  const [wrapSelection, setWrapSelection] = useState<WrapSelection | null>(null);
  const [wrapDialogOpen, setWrapDialogOpen] = useState(false);
  const loopAnchorRef = useRef<HTMLDivElement>(null);
  const loopHoverRef = useRef<number | null>(null);
  const loopHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enableEditRef = useRef<(payload: EnableEditPayload) => void>(() => {});
  enableEditRef.current = (payload) => setEnableEditTarget(payload);
  const activateVariableRef = useRef<(payload: VariableActivatePayload) => void>(() => {});
  const hoverVariableRef = useRef<(
    payload: { tableId: string; connectionId: string },
  ) => void>(() => {});
  const leaveVariableRef = useRef<() => void>(() => {});
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readyRef = useRef(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const fontSizeBoxRef = useRef<HTMLDivElement>(null);
  const linkBoxRef = useRef<HTMLDivElement>(null);
  const layoutSettingsRef = useRef<HTMLDivElement>(null);
  const tableAnchorRef = useRef<HTMLDivElement>(null);
  const borderAnchorRef = useRef<HTMLDivElement>(null);
  const lineSpacingAnchorRef = useRef<HTMLDivElement>(null);
  const imageAnchorRef = useRef<HTMLDivElement>(null);
  const componentAnchorRef = useRef<HTMLDivElement>(null);
  const dataAnchorRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const dataTablesRef = useRef(dataTables);
  dataTablesRef.current = dataTables;
  const componentPreviewsRef = useRef(new Map<string, ComponentPreviewEntry>());
  const variableStoreRef = useRef<VariableStore | null>(null);
  if (!variableStoreRef.current) variableStoreRef.current = createVariableStore();
  const variableStore = variableStoreRef.current;
  const connectionList = connections ?? localConnections;
  const updateConnections = (next: EditorConnection[]) => {
    variableStore.setConnections(next);
    setLocalConnections(next);
    onConnectionsChange?.(next);
  };
  variableStore.setTables(dataTables ?? []);
  variableStore.setConnections(connectionList);
  const rows = useVariableRows(variableStore);
  componentPreviewsRef.current.clear();
  for (const component of components ?? []) {
    componentPreviewsRef.current.set(component.id, {
      name: component.name,
      html: component.previewHtml ?? "",
      editHtml: component.editHtml ?? component.previewHtml ?? "",
    });
  }

  const pageConfig = page ?? localPage;
  const paginatedMode = variant === "page" && (page !== undefined || allowLayout);
  const headerFooter = normalizeHeaderFooter(pageConfig.headerFooter);
  const headerFooterKey = JSON.stringify(headerFooter);
  headerFooterRef.current = headerFooter;
  const hfInfo: HeaderFooterInfo = { ...DEFAULT_HEADER_FOOTER_INFO, ...documentInfo };
  const updateHeaderFooter = (patch: Partial<HeaderFooterConfig>) => {
    updatePageConfig({ headerFooter: { ...headerFooter, ...patch } });
  };
  const updateHfPart = (
    slot: HeaderFooterSlot,
    variant: HeaderFooterVariant,
    patch: Partial<HeaderFooterText>,
    sectionIndex = 0,
  ) => {
    if (!hfEditorWritingRef.current) setHfSyncNonce((value) => value + 1);
    if (sectionIndex > 0) {
      const sections = headerFooter.sections ?? [];
      const existing = sections[sectionIndex - 1];
      if (!existing) return;
      const current = getHeaderFooterPart(headerFooter, slot, variant, sectionIndex);
      const merged: HeaderFooterText = { ...current, ...patch };
      const nextSections = sections.map((item, index) => {
        if (index !== sectionIndex - 1) return item;
        if (slot === "header") {
          if (variant === "first") return { ...item, firstHeader: merged };
          if (variant === "even") return { ...item, evenHeader: merged };
          return { ...item, header: merged };
        }
        if (variant === "first") return { ...item, firstFooter: merged };
        if (variant === "even") return { ...item, evenFooter: merged };
        return { ...item, footer: merged };
      });
      updateHeaderFooter({ sections: nextSections });
      return;
    }
    const current = getHeaderFooterPart(headerFooter, slot, variant);
    const merged: HeaderFooterText = { ...current, ...patch };
    if (variant === "default") {
      updateHeaderFooter(slot === "header" ? { header: merged } : { footer: merged });
    } else if (variant === "first") {
      updateHeaderFooter(
        slot === "header" ? { firstHeader: merged } : { firstFooter: merged },
      );
    } else {
      updateHeaderFooter(
        slot === "header" ? { evenHeader: merged } : { evenFooter: merged },
      );
    }
  };
  const hfInsertToken = (
    slot: HeaderFooterSlot,
    variant: HeaderFooterVariant,
    pageIndex: number,
    token: string,
  ) => {
    if (
      hfEditing &&
      hfEditing.slot === slot &&
      hfEditing.variant === variant &&
      hfEditing.pageIndex === pageIndex
    ) {
      hfEditor?.chain().focus().insertContent(token).run();
      return;
    }
    pendingHfInsertRef.current = token;
    startHfEdit(slot, variant, pageIndex);
  };
  const updateHfPageNumber = (patch: Partial<PageNumberConfig>) => {
    const sectionIndex = hfEditing ? sectionIndexForPage(headerFooter, hfEditing.pageIndex) : 0;
    if (sectionIndex <= 0) {
      updateHeaderFooter({ pageNumber: { ...headerFooter.pageNumber, ...patch } });
      return;
    }
    const sections = headerFooter.sections ?? [];
    const nextSections = sections.map((item, index) =>
      index === sectionIndex - 1
        ? { ...item, pageNumber: { ...item.pageNumber, ...patch } }
        : item,
    );
    updateHeaderFooter({ sections: nextSections });
  };
  const closeHfEdit = () => {
    setHfEditing(null);
    setTab("home");
    setOpenMenu(null);
    requestAnimationFrame(() => editor?.commands.focus());
  };
  const closeHfRef = useRef(closeHfEdit);
  closeHfRef.current = closeHfEdit;
  const startHfEdit = (
    slot: HeaderFooterSlot,
    variant: HeaderFooterVariant,
    pageIndex = 0,
  ) => {
    if (readOnly) return;
    setHfEditing({ slot, variant, pageIndex });
    setTab("headerFooter");
    setOpenMenu(null);
    setContextMenu(null);
  };
  const addSectionFromPage = (sourcePageIndex: number, keepTab: boolean) => {
    const nextPageIndex = sourcePageIndex + 1;
    if (nextPageIndex >= pageCount) return;
    const nextStartPage = nextPageIndex + 1;
    const existingSections = headerFooter.sections ?? [];
    if (!existingSections.some((item) => item.startPage === nextStartPage)) {
      const currentSection = sectionIndexForPage(headerFooter, sourcePageIndex);
      const baseSection = currentSection > 0 ? existingSections[currentSection - 1] : undefined;
      const baseHeader = baseSection?.header ?? headerFooter.header;
      const baseFooter = baseSection?.footer ?? headerFooter.footer;
      const setup = pageSetupForPage(pageConfig, headerFooter, sourcePageIndex);
      const section: HeaderFooterSection = {
        startPage: nextStartPage,
        header: cloneHeaderFooterText(baseHeader),
        footer: cloneHeaderFooterText(baseFooter),
        ...(baseSection?.firstHeader
          ? { firstHeader: cloneHeaderFooterText(baseSection.firstHeader) }
          : {}),
        ...(baseSection?.firstFooter
          ? { firstFooter: cloneHeaderFooterText(baseSection.firstFooter) }
          : {}),
        ...(baseSection?.evenHeader
          ? { evenHeader: cloneHeaderFooterText(baseSection.evenHeader) }
          : {}),
        ...(baseSection?.evenFooter
          ? { evenFooter: cloneHeaderFooterText(baseSection.evenFooter) }
          : {}),
        pageNumber: {
          margin: baseSection?.pageNumber.margin ?? headerFooter.pageNumber.margin,
          format: baseSection?.pageNumber.format ?? headerFooter.pageNumber.format,
          startAt: pageNumberForPage(headerFooter, nextPageIndex).number,
        },
        page: {
          paper: setup.paper,
          orientation: setup.orientation,
          margins: { ...setup.margins },
        },
      };
      const sections = [...existingSections, section].sort(
        (first, second) => first.startPage - second.startPage,
      );
      updateHeaderFooter({ sections });
    }
    setHfEditing({
      slot: hfEditing?.slot ?? "header",
      variant: variantForPage(nextPageIndex, headerFooter),
      pageIndex: nextPageIndex,
    });
    if (!keepTab) setTab("headerFooter");
  };
  const hfAddSection = () => {
    if (!hfEditing) return;
    addSectionFromPage(hfEditing.pageIndex, false);
  };
  const hfRemoveSection = (sectionIndex: number) => {
    if (sectionIndex <= 0) return;
    const sections = headerFooter.sections ?? [];
    if (!sections[sectionIndex - 1]) return;
    const nextSections = sections.filter((_, index) => index !== sectionIndex - 1);
    updateHeaderFooter({ sections: nextSections });
    if (hfEditing) {
      const previousIndex = sectionIndex - 1;
      const pageIndex = Math.max(0, sectionStartPage(headerFooter, previousIndex) - 1);
      setHfEditing({
        slot: hfEditing.slot,
        variant: variantForPage(pageIndex, headerFooter),
        pageIndex,
      });
    }
  };
  useEffect(() => {
    if (!hfEditing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeHfRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [hfEditing]);
  const updatePageConfig = (patch: Partial<PageConfig>) => {
    const next: PageConfig = {
      ...pageConfig,
      ...patch,
      margins: patch.margins ? { ...patch.margins } : { ...pageConfig.margins },
    };
    if (onPageChange) onPageChange(next);
    else setLocalPage(next);
  };

  const pageSetupsFor = (count: number): SectionPageSetup[] =>
    Array.from({ length: Math.max(1, count) }, (_, index) =>
      pageSetupForPage(pageConfig, headerFooter, index),
    );
  const rawPageGeometries: PageGeometry[] = buildPageGeometries(
    pageSetupsFor(pageCount),
    PAGE_GAP_PX,
  );
  const applyContentInsets = (geometries: PageGeometry[]): PageGeometry[] =>
    geometries.map((item, index) => {
      const topInset = hfInsets.top[Math.min(index, hfInsets.top.length - 1)] ?? 0;
      const bottomInset = hfInsets.bottom[Math.min(index, hfInsets.bottom.length - 1)] ?? 0;
      return {
        ...item,
        marginTop: Math.max(item.marginTop, topInset),
        marginBottom: Math.max(item.marginBottom, bottomInset),
      };
    });
  const pageGeometries: PageGeometry[] = applyContentInsets(rawPageGeometries);
  const baseGeometry = pageGeometries[0]!;
  const pageWidthPx = baseGeometry.width;
  const pageHeightPx = baseGeometry.height;
  const zoomScale = zoom / 100;
  const stageWidthPx = Math.max(...pageGeometries.map((item) => item.width));
  const lastGeometry = pageGeometries[pageGeometries.length - 1]!;
  const stageHeightPx = Math.max(baseGeometry.height, lastGeometry.top + lastGeometry.height);
  const hfMeasureLayoutKey = rawPageGeometries
    .map(
      (item) =>
        `${item.width.toFixed(1)}:${item.marginLeft.toFixed(1)}:${item.marginRight.toFixed(1)}`,
    )
    .join("|");
  const renderGeometries: PageGeometry[] = applyContentInsets(
    buildPageGeometries(pageSetupsFor(Math.max(pageCount, renderPages.length)), PAGE_GAP_PX),
  );
  const renderWidthPx = Math.max(...renderGeometries.map((item) => item.width));
  const renderLastGeometry = renderGeometries[renderGeometries.length - 1]!;
  const renderStageHeightPx = Math.max(1, renderLastGeometry.top + renderLastGeometry.height);
  const pageGeometryAt = (index: number) =>
    pageGeometries[Math.min(index, Math.max(0, pageGeometries.length - 1))] ?? baseGeometry;
  const renderGeometryAt = (index: number) =>
    renderGeometries[Math.min(index, Math.max(0, renderGeometries.length - 1))] ?? baseGeometry;
  const pageGeometryKey = pageGeometries
    .map(
      (item) =>
        `${item.width.toFixed(1)}x${item.height.toFixed(1)}:${item.marginLeft.toFixed(1)},${item.marginRight.toFixed(1)},${item.marginTop.toFixed(1)},${item.marginBottom.toFixed(1)}`,
    )
    .join("|");
  const pageLayout: PageLayoutPx = {
    pageWidth: pageWidthPx,
    pageHeight: pageHeightPx,
    marginTop: baseGeometry.marginTop,
    marginRight: baseGeometry.marginRight,
    marginBottom: baseGeometry.marginBottom,
    marginLeft: baseGeometry.marginLeft,
    scale: zoomScale,
    gap: PAGE_GAP_PX,
    pages: pageGeometries,
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          HTMLAttributes: {
            rel: "noopener noreferrer nofollow",
            target: "_blank",
          },
        },
      }),
      TextStyle,
      FontFamily,
      FontSize,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      ImportedStyleAttributes,
      Superscript,
      Subscript,
      TabNode,
      Table.configure({
        resizable: true,
        lastColumnResizable: true,
        handleWidth: 10,
        cellMinWidth: 16,
        allowTableNodeSelection: true,
      }),
      TableRow,
      BorderedTableHeader,
      BorderedTableCell,
      ResizableImage.configure({ allowBase64: true }),
      ComponentPlaceholder.configure({
        previews: componentPreviewsRef.current,
        requestEnableEdit: (payload: EnableEditPayload) => enableEditRef.current(payload),
      }),
      VariableRef.configure({
        store: variableStore,
        requestActivate: (payload: VariableActivatePayload) => activateVariableRef.current(payload),
        requestHover: (payload: { tableId: string; connectionId: string }) =>
          hoverVariableRef.current(payload),
        requestLeave: () => leaveVariableRef.current(),
      }),
      LoopBlock.configure({ getTables: () => dataTablesRef.current ?? [] }),
      ConditionalBlock,
      ConditionalBranch,
      PageBreakNode,
      PaginationDecorations,
      Placeholder.configure({ placeholder: placeholder ?? "Tulis konten..." }),
    ],
    content: value,
    editable: !readOnly,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: paginatedMode
          ? PAGE_EDITOR_CLASS
          : variant === "page"
            ? PAPER_CONTENT_CLASS
            : COMPACT_CONTENT_CLASS,
        role: "textbox",
        "aria-multiline": "true",
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      },
      handleKeyDown: (view, event) => {
        if ((event.ctrlKey || event.metaKey) && !event.altKey) {
          if (event.code === "Space" || event.key === " ") {
            event.preventDefault();
            quickShortcutRef.current();
            return true;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            pageBreakShortcutRef.current();
            return true;
          }
          return false;
        }
        if (event.altKey) return false;
        if (event.key !== "Backspace" && event.key !== "Delete") return false;
        const { state } = view;
        const { selection } = state;
        if (!selection.empty) return false;
        const $from = selection.$from;
        if ($from.depth !== 1 || !$from.parent.isTextblock) return false;
        if (event.key === "Backspace") {
          if ($from.parentOffset !== 0) return false;
          const breakPos = $from.before(1) - 1;
          if (breakPos < 0) return false;
          const beforeNode = state.doc.nodeAt(breakPos);
          if (!beforeNode || beforeNode.type.name !== "pageBreakNode") return false;
          event.preventDefault();
          const previous = state.doc.resolve(breakPos).nodeBefore;
          const canGoPrevious = Boolean(previous?.isTextblock);
          const isEmpty = $from.parent.content.size === 0;
          let tr = state.tr;
          if (canGoPrevious && isEmpty) {
            tr = tr.delete(breakPos, breakPos + 1 + $from.parent.nodeSize);
          } else {
            tr = tr.delete(breakPos, breakPos + 1);
          }
          const target = canGoPrevious
            ? Math.max(0, breakPos - 1)
            : Math.min(tr.doc.content.size, breakPos + 1);
          try {
            tr = tr.setSelection(TextSelection.create(tr.doc, target)).scrollIntoView();
          } catch {
            // keep the default selection if the target cannot hold a cursor
          }
          followRef.current = "selection";
          view.dispatch(tr);
          return true;
        }
        if ($from.parentOffset !== $from.parent.content.size) return false;
        const breakPos = $from.after(1);
        const breakNode = state.doc.nodeAt(breakPos);
        if (!breakNode || breakNode.type.name !== "pageBreakNode") return false;
        event.preventDefault();
        let tr = state.tr.delete(breakPos, breakPos + 1);
        const target = Math.min(tr.doc.content.size, breakPos + 1);
        try {
          tr = tr.setSelection(TextSelection.create(tr.doc, target)).scrollIntoView();
        } catch {
          // keep the default selection if the target cannot hold a cursor
        }
        followRef.current = "selection";
        view.dispatch(tr);
        return true;
      },
    },
    onCreate: ({ editor: current }) => {
      refreshLoopRef.current(current);
      refreshConditionRef.current(current);
    },
    onSelectionUpdate: ({ editor: current }) => {
      refreshLoopRef.current(current);
      refreshConditionRef.current(current);
      if (paginatedMode && current.isFocused) {
        requestAnimationFrame(() => scrollCursorIntoViewRef.current(false));
      }
    },
    onUpdate: ({ editor: current }) => {
      refreshLoopRef.current(current);
      refreshConditionRef.current(current);
      // Ignore the initial update Tiptap emits while mounting content,
      // so opening a record is not marked as changed.
      if (!readyRef.current) return;
      const isEmptyDoc = current.isEmpty && !current.view.dom.querySelector("table");
      onChange(isEmptyDoc ? "" : current.getHTML());
      setConnectionEntries(collectConnectionUsage(current, variableStore));
    },
  });

  updateHfPartRef.current = updateHfPart;

  const hfEditor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          HTMLAttributes: {
            rel: "noopener noreferrer nofollow",
            target: "_blank",
          },
        },
      }),
      TextStyle,
      FontFamily,
      FontSize,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      ImportedStyleAttributes,
      Superscript,
      Subscript,
      TabNode,
      Table.configure({
        resizable: true,
        lastColumnResizable: true,
        handleWidth: 10,
        cellMinWidth: 16,
        allowTableNodeSelection: true,
      }),
      TableRow,
      BorderedTableHeader,
      BorderedTableCell,
      ResizableImage.configure({ allowBase64: true }),
      Placeholder.configure({ placeholder: "Tulis header atau footer..." }),
    ],
    content: "",
    editable: true,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "text-ink outline-none",
        role: "textbox",
        "aria-multiline": "true",
      },
    },
    onUpdate: ({ editor: current }) => {
      if (hfEditorLoadingRef.current) return;
      const target = hfEditingRef.current;
      if (!target) return;
      const activeConfig = headerFooterRef.current;
      if (!activeConfig) return;
      const sectionIndex = sectionIndexForPage(activeConfig, target.pageIndex);
      hfEditorWritingRef.current = true;
      updateHfPartRef.current(
        target.slot,
        target.variant,
        {
          html: current.getHTML(),
          left: "",
          center: "",
          right: "",
          images: [],
        },
        sectionIndex,
      );
      hfEditorWritingRef.current = false;
    },
  });
  const activeEditor = hfEditing ? hfEditor : editor;

  useEffect(() => {
    if (!hfEditor) return;
    if (!hfEditing) {
      hfEditor.setEditable(false);
      return;
    }
    const target = hfEditing;
    hfEditor.setEditable(!readOnly);
    const activeConfig = headerFooterRef.current;
    if (!activeConfig) return;
    const sectionIndex = sectionIndexForPage(activeConfig, target.pageIndex);
    const part = getHeaderFooterPart(activeConfig, target.slot, target.variant, sectionIndex);
    const html = headerFooterPartEditableHtml(part);
    if (hfEditor.getHTML() !== html) {
      hfEditorLoadingRef.current = true;
      hfEditor.commands.setContent(html, { emitUpdate: false });
      hfEditorLoadingRef.current = false;
    }
    const pending = pendingHfInsertRef.current;
    pendingHfInsertRef.current = null;
    requestAnimationFrame(() => {
      if (pending) hfEditor.chain().focus("end").insertContent(pending).run();
      else hfEditor.commands.focus("end");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hfEditor,
    hfEditing?.slot,
    hfEditing?.variant,
    hfEditing?.pageIndex,
    hfSyncNonce,
    readOnly,
  ]);

  const editorState = useEditorState({
    editor: activeEditor,
    selector: ({ editor: current }) => {
      if (!current) return null;
      const rawColor = current.getAttributes("textStyle").color;
      const cellAlign = String(
        current.getAttributes("tableCell").align ??
          current.getAttributes("tableHeader").align ??
          "left",
      );
      const inImage = current.isActive("image");
      const imageAttrs = inImage ? current.getAttributes("image") : {};
      const blockSpacing = (() => {
        const $from = current.state.selection.$from;
        for (let depth = $from.depth; depth > 0; depth -= 1) {
          const node = $from.node(depth);
          if (node.type.name === "paragraph" || node.type.name === "heading") {
            return readBlockSpacing(node.attrs.style);
          }
        }
        return { lineHeight: "", marginTop: "", marginBottom: "" };
      })();
      return {
        bold: current.isActive("bold"),
        italic: current.isActive("italic"),
        underline: current.isActive("underline"),
        strike: current.isActive("strike"),
        code: current.isActive("code"),
        codeBlock: current.isActive("codeBlock"),
        blockquote: current.isActive("blockquote"),
        bulletList: current.isActive("bulletList"),
        orderedList: current.isActive("orderedList"),
        link: current.isActive("link"),
        highlight: current.isActive("highlight"),
        inTable: current.isActive("table"),
        inImage,
        image: normalizeImageAttrs(imageAttrs as Record<string, unknown>),
        headerCell: current.isActive("tableHeader"),
        canMergeCells: current.can().mergeCells(),
        cellAlign,
        columnWidth: (() => {
          const $from = current.state.selection.$from;
          for (let depth = $from.depth; depth > 0; depth -= 1) {
            const node = $from.node(depth);
            if (node.type.name !== "tableCell" && node.type.name !== "tableHeader") continue;
            const raw = node.attrs.colwidth;
            if (!Array.isArray(raw)) return null;
            for (let index = raw.length - 1; index >= 0; index -= 1) {
              const value = Number(raw[index]);
              if (Number.isFinite(value) && value > 0) return Math.round(value);
            }
            return null;
          }
          return null;
        })(),
        block: current.isActive("heading", { level: 1 })
          ? "h1"
          : current.isActive("heading", { level: 2 })
            ? "h2"
            : current.isActive("heading", { level: 3 })
              ? "h3"
              : "p",
        align: current.isActive({ textAlign: "center" })
          ? "center"
          : current.isActive({ textAlign: "right" })
            ? "right"
            : current.isActive({ textAlign: "justify" })
              ? "justify"
              : "left",
        color: normalizeHexColor(rawColor),
        fontFamily: normalizeFontFamily(current.getAttributes("textStyle").fontFamily),
        fontSize: normalizeFontSize(current.getAttributes("textStyle").fontSize),
        lineHeight: blockSpacing.lineHeight,
        marginTop: blockSpacing.marginTop,
        marginBottom: blockSpacing.marginBottom,
        canUndo: current.can().undo(),
        canRedo: current.can().redo(),
        selectionFrom: current.state.selection.from,
      };
    },
  });

  const state = editorState;
  const blockFormat = normalizeBlockFormat(state?.block);
  const nextBlockFormat =
    BLOCK_FORMATS[(BLOCK_FORMATS.indexOf(blockFormat) + 1) % BLOCK_FORMATS.length];
  const BlockFormatIcon = BLOCK_FORMAT_ICONS[blockFormat];
  const currentLineHeight = lineHeightNumber(state?.lineHeight ?? "");

  useEffect(() => {
    setCustomFontSize(fontSizeToPtInput(state?.fontSize ?? ""));
  }, [state?.fontSize]);

  const inTable = Boolean(state?.inTable);
  const inImage = Boolean(state?.inImage);
  const showLoopTab = activeLoop !== null || loopHoverPos !== null;
  const showConditionTab = activeCondition !== null;
  const activeTab: ToolbarTab =
    tab === "loop" && !activeLoop
      ? "home"
      : tab === "condition" && !activeCondition
        ? "home"
        : tab === "headerFooter" && (!hfEditing || !allowLayout)
          ? "home"
          : tab;
  const readStyleRef = () => {
    if (!editor) return "";
    try {
      return editor.view.dom.querySelector("h1,h2,h3")?.textContent?.trim() ?? "";
    } catch {
      return "";
    }
  };
  const hfRenderInfo = { totalPages: pageCount, info: hfInfo, styleRef: readStyleRef() };
  refreshLoopRef.current = (instance) => {
    const found = findLoopAtSelection(instance);
    const next = found
      ? readLoopAttrs(found.node.attrs as Record<string, unknown>)
      : null;
    setActiveLoop((current) => {
      const same =
        current === next ||
        (current !== null && next !== null && JSON.stringify(current) === JSON.stringify(next));
      return same ? current : next;
    });
  };
  refreshConditionRef.current = (instance) => {
    const found = findConditionalAtSelection(instance);
    const next = found ? found.attrs : null;
    setActiveCondition((current) => {
      const same =
        current === next ||
        (current !== null && next !== null && JSON.stringify(current) === JSON.stringify(next));
      return same ? current : next;
    });
  };

  const moveSelection = (pos: number) => {
    if (!editor) return;
    const docSize = editor.state.doc.content.size;
    const safe = Math.max(0, Math.min(pos, docSize));
    try {
      editor.chain().focus().setTextSelection(safe).run();
    } catch {
      // ignore selection failures
    }
  };

  const insertPageBreak = () => {
    if (!editor || !editor.isEditable) return;
    const from = editor.state.selection.from;
    followRef.current = "page";
    editor.chain().focus().insertContent({ type: "pageBreakNode" }).run();
    const { state } = editor;
    let breakPos = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    state.doc.descendants((node, pos) => {
      if (node.type.name !== "pageBreakNode") return true;
      const distance = Math.abs(pos - from);
      if (distance < bestDistance) {
        bestDistance = distance;
        breakPos = pos;
      }
      return true;
    });
    if (breakPos < 0) return;
    const after = breakPos + 1;
    const nextNode = state.doc.nodeAt(after);
    let tr = state.tr;
    if (!nextNode || !nextNode.isTextblock) {
      tr = tr.insert(after, state.schema.nodes.paragraph.create());
    }
    let cursor = after + 1;
    try {
      tr = tr
        .setSelection(TextSelection.create(tr.doc, cursor))
        .scrollIntoView();
      editor.view.dispatch(tr);
    } catch {
      // ignore selection failures; the break is already inserted
    }
  };
  pageBreakShortcutRef.current = insertPageBreak;

  scrollCursorIntoViewRef.current = (alignTop = false) => {
    if (!editor || !paginatedMode) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    let rect: { top: number; bottom: number } | null = null;
    const selection = window.getSelection();
    if (
      selection &&
      selection.rangeCount > 0 &&
      editor.view.dom.contains(selection.anchorNode)
    ) {
      const rangeRect = selection.getRangeAt(0).getBoundingClientRect();
      if (rangeRect.bottom > 0 || rangeRect.top > 0) {
        rect = { top: rangeRect.top, bottom: rangeRect.bottom };
      }
    }
    if (!rect) {
      try {
        const coords = editor.view.coordsAtPos(editor.state.selection.from);
        rect = { top: coords.top, bottom: coords.bottom };
      } catch {
        return;
      }
    }
    const viewportRect = viewport.getBoundingClientRect();
    const padding = 24;
    const below = rect.bottom > viewportRect.bottom - padding;
    const above = rect.top < viewportRect.top + padding;
    if (alignTop && below) {
      viewport.scrollTop += rect.top - (viewportRect.top + 56);
    } else if (below) {
      viewport.scrollTop += rect.bottom - (viewportRect.bottom - padding);
    } else if (above) {
      viewport.scrollTop += rect.top - (viewportRect.top + padding);
    }
  };

  const insertConditional = () => {
    if (!editor) return;
    editor.chain().focus().insertContent(conditionalInsertContent()).run();
    const from = editor.state.selection.from;
    let bestPos: number | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "conditionalBlock") {
        const dist = Math.abs(pos - from);
        if (dist < bestDist) {
          bestDist = dist;
          bestPos = pos;
        }
      }
      return true;
    });
    if (bestPos !== null) {
      const position = bestPos;
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, position)),
      );
      const node = editor.state.doc.nodeAt(position);
      if (node) {
        setActiveCondition(readConditionalAttrs(node.attrs as Record<string, unknown>));
      }
      setTab("condition");
    }
  };

  const cursorPageIndex = () => {
    if (!editor) return 0;
    try {
      const coords = editor.view.coordsAtPos(editor.state.selection.from);
      const stage = viewportRef.current?.querySelector<HTMLElement>(".rte-page-stage");
      if (!stage) return 0;
      const rect = stage.getBoundingClientRect();
      const y = (coords.top - rect.top) / zoomScale;
      let index = 0;
      pageGeometries.forEach((item, itemIndex) => {
        if (y >= item.top) index = itemIndex;
      });
      return Math.min(index, Math.max(0, pageCount - 1));
    } catch {
      return 0;
    }
  };
  // Layout controls edit the section of the current header/footer target, or
  // the section under the cursor when no header/footer is being edited.
  const layoutTargetInfo = (() => {
    const pageIndex = hfEditing?.pageIndex ?? cursorPageIndex();
    return {
      pageIndex,
      sectionIndex: sectionIndexForPage(headerFooter, pageIndex),
      setup: pageSetupForPage(pageConfig, headerFooter, pageIndex),
    };
  })();
  const canAddFreshSection = layoutTargetInfo.pageIndex + 1 < pageCount;
  const addFreshSection = () => {
    addSectionFromPage(layoutTargetInfo.pageIndex, true);
  };
  const updateLayoutSetup = (patch: Partial<SectionPageSetup>) => {
    const { sectionIndex, setup } = layoutTargetInfo;
    if (sectionIndex <= 0) {
      updatePageConfig({
        ...(patch.paper ? { paper: patch.paper } : {}),
        ...(patch.orientation ? { orientation: patch.orientation } : {}),
        ...(patch.margins ? { margins: { ...patch.margins } } : {}),
      });
      return;
    }
    const sections = headerFooter.sections ?? [];
    const nextSetup: SectionPageSetup = {
      paper: patch.paper ?? setup.paper,
      orientation: patch.orientation ?? setup.orientation,
      margins: patch.margins ? { ...patch.margins } : { ...setup.margins },
    };
    const nextSections = sections.map((item, index) =>
      index === sectionIndex - 1 ? { ...item, page: nextSetup } : item,
    );
    updateHeaderFooter({ sections: nextSections });
  };
  const setPageMargin = (key: keyof PageConfig["margins"], raw: string) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const mm = Math.round(Math.max(5, Math.min(60, value * 10)) * 10) / 10;
    updateLayoutSetup({
      margins: { ...layoutTargetInfo.setup.margins, [key]: mm },
    });
  };
  const applyFontSize = (size: string) => {
    if (!activeEditor) return;
    if (size) activeEditor.chain().focus().setFontSize(size).run();
    else activeEditor.chain().focus().unsetFontSize().run();
  };
  const commitCustomFontSize = () => {
    const raw = customFontSize.trim();
    const value = Number(raw);
    if (!activeEditor) return;
    if (raw && Number.isFinite(value) && value >= 6 && value <= 72) {
      activeEditor.chain().focus().setFontSize(`${value}pt`).run();
    } else if (!raw) {
      activeEditor.chain().focus().unsetFontSize().run();
    } else {
      setCustomFontSize(fontSizeToPtInput(state?.fontSize ?? ""));
    }
  };
  const chooseAlign = (align: "left" | "center" | "right" | "justify") => {
    if (!activeEditor) return;
    activeEditor.chain().focus().setTextAlign(align).run();
  };

  const loopPosAtTarget = (target: HTMLElement | null): number | null => {
    if (!editor || !target) return null;
    const loopElement = target.closest("[data-rte-loop]");
    if (!loopElement) return null;
    try {
      const anchor = loopElement.querySelector(".rte-loop-template") ?? loopElement;
      const domPos = editor.view.posAtDOM(anchor, 0);
      const $pos = editor.state.doc.resolve(
        Math.max(0, Math.min(domPos, editor.state.doc.content.size)),
      );
      for (let depth = $pos.depth; depth > 0; depth -= 1) {
        if ($pos.node(depth).type.name === "loopBlock") return $pos.before(depth);
      }
    } catch {
      return null;
    }
    return null;
  };

  const clearLoopHover = () => {
    if (loopHoverTimerRef.current) clearTimeout(loopHoverTimerRef.current);
    loopHoverTimerRef.current = setTimeout(() => {
      loopHoverRef.current = null;
      setLoopHoverPos(null);
    }, 250);
  };

  const insertLoop = ({
    table,
    attrs,
    fields,
    connectionId,
  }: {
    table: EditorDataTable;
    attrs: LoopAttrs;
    fields: TableFieldOption[];
    connectionId?: string;
  }) => {
    if (!editor) return;
    editor
      .chain()
      .focus()
      .insertContent(buildLoopHtml(attrs, table, fields, connectionId))
      .run();
    setOpenMenu(null);
  };

  const insertLoopVariable = (
    table: EditorDataTable,
    field: { name: string; label: string },
    relationColumn?: string,
  ) => {
    if (!editor) return;
    const current = findLoopAtSelection(editor);
    const connectionId = current
      ? connectionList.find((item) => item.tableId === String(current.node.attrs.tableId ?? ""))
          ?.id
      : undefined;
    const path = relationColumn
      ? `${table.slug}.${field.name}.${relationColumn}`
      : `${table.slug}.${field.name}`;
    editor
      .chain()
      .focus()
      .insertContent({
        type: "variableRef",
        attrs: { path, connectionId: connectionId ?? "" },
      })
      .run();
  };

  const openLoopWrapDialog = () => {
    if (!wrapSelection) return;
    setContextMenu(null);
    setOpenMenu(null);
    setQuickLoopMenu(null);
    setWrapDialogOpen(true);
  };

  const buildWrapSelection = (): WrapSelection | null => {
    if (!editor) return null;
    const selection = editor.state.selection;
    if (selection.empty) return null;
    const range =
      selection instanceof NodeSelection
        ? { from: selection.from, to: selection.to }
        : expandSelectionToBlocks(editor, selection.from, selection.to);
    const slice = editor.state.doc.slice(range.from, range.to);
    const nodes = slice.content.toJSON() as Array<{ type?: string }>;
    const firstType = nodes[0]?.type;
    const format: LoopFormat =
      firstType === "table"
        ? "table"
        : firstType === "bulletList" || firstType === "orderedList"
          ? "list"
          : "custom";
    const marker: LoopMarker = firstType === "orderedList" ? "number" : "bullet";
    let guessedSlug = "";
    slice.content.descendants((node) => {
      if (guessedSlug || node.type.name !== "variableRef") return;
      guessedSlug = String(node.attrs.path ?? "").split(".")[0] ?? "";
    });
    const guessed = (dataTables ?? []).find((item) => item.slug === guessedSlug);
    return {
      from: range.from,
      to: range.to,
      format,
      marker,
      tableId: guessed?.id ?? dataTables?.[0]?.id ?? "",
      content: nodes,
    };
  };

  const openQuickShortcut = () => {
    if (!editor || !editor.isEditable) return;
    setOpenMenu(null);
    setContextMenu(null);
    const selection = editor.state.selection;
    let coords: { left: number; bottom: number };
    try {
      coords = editor.view.coordsAtPos(selection.from);
    } catch {
      coords = { left: 24, bottom: 24 };
    }
    if (!selection.empty) {
      setWrapSelection(buildWrapSelection());
      setQuickInsert(null);
      setQuickLoopMenu({
        left: Math.max(8, Math.min(coords.left, window.innerWidth - 280)),
        top: Math.max(8, Math.min(coords.bottom + 6, window.innerHeight - 180)),
      });
      return;
    }
    setQuickLoopMenu(null);
    setQuickInsert({
      left: Math.max(8, Math.min(coords.left, window.innerWidth - 328)),
      top: Math.max(8, Math.min(coords.bottom + 6, window.innerHeight - 380)),
    });
  };
  quickShortcutRef.current = openQuickShortcut;

  const confirmWrapLoop = ({
    table,
    attrs,
  }: {
    table: EditorDataTable;
    attrs: Omit<LoopAttrs, "tableId" | "slug" | "tableName">;
  }) => {
    if (!editor || !wrapSelection) return;
    const loopAttrs = {
      tableId: table.id,
      slug: table.slug,
      tableName: table.name,
      ...attrs,
    };
    const nodes = wrapSelection.content as Array<{
      type?: string;
      content?: Array<{ type?: string; content?: Array<{ type?: string }> }>;
    }>;
    const first = nodes[0];
    const rows = first?.type === "table" ? first.content ?? [] : [];
    const firstCells = rows[0]?.content ?? [];
    const hasHeaderRow =
      rows.length > 1 &&
      firstCells.length > 0 &&
      firstCells.every((cell) => cell.type === "tableHeader");
    // A table header stays outside the loop; only the content rows repeat.
    const insertContent = hasHeaderRow
      ? [
          { ...first, content: [rows[0]] },
          { type: "loopBlock", attrs: loopAttrs, content: [{ ...first, content: rows.slice(1) }] },
          ...nodes.slice(1),
        ]
      : [
          {
            type: "loopBlock",
            attrs: loopAttrs,
            content: wrapSelection.content,
          },
          ...nodes.slice(1),
        ];
    editor
      .chain()
      .focus()
      .insertContentAt(
        { from: wrapSelection.from, to: wrapSelection.to },
        insertContent as never,
      )
      .run();
    setWrapDialogOpen(false);
  };

  activateVariableRef.current = (payload) => {
    if (!editor) return;
    setVariableTabOpen(true);
    setTab("variable");
    if (payload.tableId) setFocusedTableId(payload.tableId);
    if (payload.connectionId) setFocusedConnectionId(payload.connectionId);
    setVariableDrawerOpen(true);
    setDrawerView("connections");
    setOpenMenu(null);
    setContextMenu(null);
    const size = editor.state.doc.content.size;
    const pos = Math.max(0, Math.min(payload.from, size));
    try {
      editor.chain().focus().setNodeSelection(pos).run();
    } catch {
      // ignore selection failures
    }
  };
  hoverVariableRef.current = (payload) => {
    if (readOnly) return;
    if (payload.tableId) setFocusedTableId(payload.tableId);
    if (payload.connectionId) setFocusedConnectionId(payload.connectionId);
    if (variableDrawerOpen) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => setVariableDrawerOpen(true), 180);
  };
  leaveVariableRef.current = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!editor) return;
    readyRef.current = false;
    const frame = requestAnimationFrame(() => {
      readyRef.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  // Keep external value changes (e.g. reopening the edit dialog) in sync
  // without clobbering the content while the user is typing.
  useEffect(() => {
    if (!editor) return;
    const current = editor.getHTML();
    if (current === value) return;
    if (editor.isEmpty && (value === "" || value === "<p></p>")) return;
    editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  // Automatic pagination: measures top-level blocks and adds non-editable gap
  // widgets so overflowing content continues on the next paper sheet.
  useEffect(() => {
    if (!editor || !paginatedMode || activeTab === "render") return;
    let frame = 0;
    let settle = 0;
    const run = () => {
      if (editor.isDestroyed) return;
      const dom = editor.view.dom as HTMLElement;
      if (!dom.isConnected || dom.offsetParent === null) return;
      const result = computePagination(editor, pageLayout);
      const markers = result.sectionStarts ?? [];
      const currentHf = headerFooterRef.current ?? headerFooter;
      const currentSections = currentHf.sections ?? [];
      if (markers.length > 0 && currentSections.length >= markers.length) {
        let sectionsChanged = false;
        const nextSections = currentSections.map((section, index) => {
          const marker = markers[index];
          if (!marker) return section;
          const startPage = Math.max(2, marker.pageIndex + 1);
          if (section.startPage === startPage) return section;
          sectionsChanged = true;
          return {
            ...section,
            startPage,
            pageNumber: {
              ...section.pageNumber,
              startAt: currentHf.pageNumber.startAt + startPage - 1,
            },
          };
        });
        if (sectionsChanged) updateHeaderFooter({ sections: nextSections });
      }
      const docChanged = editor.state.doc !== paginationDocRef.current;
      const changed = result.signature !== paginationSigRef.current || docChanged;
      if (changed) {
        paginationSigRef.current = result.signature;
        paginationDocRef.current = editor.state.doc;
        applyPaginationDecorations(editor, result.decorations);
      }
      setPageCount((current) => (current === result.pageCount ? current : result.pageCount));
      // The gaps move content, so measure again until the layout settles.
      if (changed && settle < 8) {
        settle += 1;
        frame = requestAnimationFrame(run);
        return;
      }
      const follow = followRef.current;
      if (follow) {
        followRef.current = null;
        frame = requestAnimationFrame(() =>
          scrollCursorIntoViewRef.current(follow === "page"),
        );
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      settle = 0;
      frame = requestAnimationFrame(run);
    };
    const onEditorUpdate = () => {
      if (!followRef.current) followRef.current = "selection";
      schedule();
    };
    frame = requestAnimationFrame(run);
    editor.on("update", onEditorUpdate);
    window.addEventListener("resize", schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(editor.view.dom);
    if (document.fonts?.ready) {
      document.fonts.ready.then(schedule).catch(() => {});
    }
    return () => {
      cancelAnimationFrame(frame);
      editor.off("update", onEditorUpdate);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      paginationSigRef.current = "";
      paginationDocRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    editor,
    paginatedMode,
    activeTab,
    pageLayout.pageWidth,
    pageLayout.pageHeight,
    pageLayout.marginTop,
    pageLayout.marginRight,
    pageLayout.marginBottom,
    pageLayout.marginLeft,
    pageLayout.scale,
    pageGeometryKey,
  ]);

  // Reserve enough space for headers/footers so long content never overlaps
  // the document body. Heights are measured from the rendered layer and fed
  // back into pagination as extra top/bottom content insets.
  useEffect(() => {
    if (!paginatedMode) return;
    let frame = 0;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const viewport = viewportRef.current;
      if (!viewport) return;
      const nodes = viewport.querySelectorAll<HTMLElement>("[data-hf-measure]");
      const heights: { top: number[]; bottom: number[] } = { top: [], bottom: [] };
      let measured = 0;
      nodes.forEach((node) => {
        if (node.offsetParent === null) return;
        const slot = node.dataset.hfMeasure;
        if (slot !== "header" && slot !== "footer") return;
        const pageIndex = Math.max(0, Number(node.dataset.hfMeasurePage) || 0);
        if (node.dataset.hfEmpty === "1") {
          heights[slot === "header" ? "top" : "bottom"][pageIndex] = 0;
          measured += 1;
          return;
        }
        const height = node.getBoundingClientRect().height / Math.max(0.1, zoomScale);
        if (!Number.isFinite(height) || height <= 0) return;
        heights[slot === "header" ? "top" : "bottom"][pageIndex] =
          Math.ceil(height * 2) / 2;
        measured += 1;
      });
      if (measured === 0) return;
      const count = Math.max(1, pageCount, heights.top.length, heights.bottom.length);
      const top = Array.from({ length: count }, (_, index) => {
        const height = heights.top[index];
        if (!height) return 0;
        const section = sectionIndexForPage(headerFooter, index);
        const item = section > 0 ? headerFooter.sections?.[section - 1] : undefined;
        const headerOffset = mmToPx(item?.headerFromTop ?? headerFooter.headerFromTop);
        return headerOffset + height + HF_CONTENT_GAP_PX;
      });
      const bottom = Array.from({ length: count }, (_, index) => {
        const height = heights.bottom[index];
        if (!height) return 0;
        const section = sectionIndexForPage(headerFooter, index);
        const item = section > 0 ? headerFooter.sections?.[section - 1] : undefined;
        const footerOffset = mmToPx(item?.footerFromBottom ?? headerFooter.footerFromBottom);
        return footerOffset + height + HF_CONTENT_GAP_PX;
      });
      const same = (first: number[], second: number[]) =>
        first.length === second.length &&
        first.every((value, index) => Math.abs(value - second[index]) < 0.25);
      setHfInsets((current) =>
        same(current.top, top) && same(current.bottom, bottom)
          ? current
          : { top, bottom },
      );
    };
    const schedule = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    schedule();
    const viewport = viewportRef.current;
    const observer = new ResizeObserver(schedule);
    if (viewport) {
      observer.observe(viewport);
      viewport.querySelectorAll<HTMLElement>("[data-hf-measure]").forEach((node) => {
        observer.observe(node);
      });
    }
    window.addEventListener("resize", schedule);
    document.fonts?.ready.then(schedule).catch(() => {});
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [
    paginatedMode,
    headerFooterKey,
    hfEditing,
    hfMeasureLayoutKey,
    pageConfig.fontFamily,
    pageConfig.fontSize,
    pageCount,
    zoomScale,
  ]);

  // Hide a contextual tab when the selection no longer matches it.
  useEffect(() => {
    if (tab === "table" && !inTable) setTab("home");
    else if (tab === "image" && !inImage) setTab("home");
    else if (tab === "condition" && !activeCondition) setTab("home");
  }, [activeCondition, inTable, inImage, tab]);

  // Refresh the connection list shown in the drawer when the document or
  // saved connections change.
  useEffect(() => {
    if (!editor) return;
    setConnectionEntries(collectConnectionUsage(editor, variableStore));
  }, [editor, connectionList]);

  useEffect(
    () => () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
      if (loopHoverTimerRef.current) clearTimeout(loopHoverTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    setColumnWidthDraft(state?.columnWidth != null ? String(state.columnWidth) : "");
  }, [state?.columnWidth, state?.selectionFrom]);

  // Close tool popovers on outside click, Escape, scroll or resize.
  useDismissOnOutside(Boolean(openMenu), () => setOpenMenu(null), [toolbarRef, popoverRef]);
  useDismissOnOutside(Boolean(fontSizeMenuOpen), () => setFontSizeMenuOpen(false), [fontSizeBoxRef]);
  useDismissOnOutside(linkInputOpen, () => setLinkInputOpen(false), [linkBoxRef]);
  useDismissOnOutside(Boolean(layoutSettingsOpen), () => setLayoutSettingsOpen(false), [layoutSettingsRef]);

  // Close the right-click menu on outside click, Escape, scroll or resize.
  useDismissOnOutside(Boolean(contextMenu), () => setContextMenu(null), [contextMenuRef]);

  const applyLink = () => {
    if (!activeEditor) return;
    const url = linkUrl.trim();
    if (!url) {
      activeEditor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      activeEditor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
    }
    setLinkInputOpen(false);
  };

  const toggleLinkInput = () => {
    if (!activeEditor) return;
    if (linkInputOpen) {
      setLinkInputOpen(false);
      return;
    }
    setLinkUrl((activeEditor.getAttributes("link").href as string | undefined) ?? "");
    setLinkInputOpen(true);
  };

  const setHeading = (block: string) => {
    if (!activeEditor) return;
    const level = block === "h1" ? 1 : block === "h2" ? 2 : block === "h3" ? 3 : null;
    const chain = activeEditor.chain().focus();
    if (level === null) chain.setParagraph().run();
    else chain.setHeading({ level }).run();
  };

  const setAlign = (align: "left" | "center" | "right" | "justify") => {
    if (!activeEditor) return;
    activeEditor.chain().focus().setTextAlign(align).run();
  };

  const insertTable = (rows: number, cols: number) => {
    if (!activeEditor) return;
    const safeRows = Math.min(30, Math.max(1, rows));
    const safeCols = Math.min(12, Math.max(1, cols));
    activeEditor
      .chain()
      .focus()
      .insertTable({ rows: safeRows, cols: safeCols, withHeaderRow: tableHeaderRow })
      .run();
    setOpenMenu(null);
    setGridHover(null);
  };

  const insertImage = (src: string, alt?: string) => {
    const url = src.trim();
    if (!activeEditor || !url) return;
    const layout = readDefaultImageLayout();
    activeEditor
      .chain()
      .focus()
      .insertContent({
        type: "image",
        attrs: {
          src: url,
          ...(alt ? { alt } : {}),
          ...layout,
        },
      })
      .run();
    setOpenMenu(null);
    setImageUrl("");
  };

  const updateActiveColumnWidth = (width: number | null) => {
    if (!activeEditor) return;
    const { state, view } = activeEditor;
    const $cell = cellAround(state.selection.$from);
    if (!$cell) return;
    const tableNode = $cell.node(-1);
    if (!tableNode) return;
    const map = TableMap.get(tableNode);
    const start = $cell.start(-1);
    const col =
      map.colCount($cell.pos - start) + Number($cell.nodeAfter?.attrs.colspan ?? 1) - 1;
    if (col < 0 || col >= map.width) return;
    const tr = state.tr;
    for (let row = 0; row < map.height; row += 1) {
      const mapIndex = row * map.width + col;
      if (row > 0 && map.map[mapIndex] === map.map[mapIndex - map.width]) continue;
      const relPos = map.map[mapIndex];
      const cell = tableNode.nodeAt(relPos);
      if (!cell) continue;
      const attrs = cell.attrs as { colspan?: number; colwidth?: number[] | null };
      const span = Math.max(1, Number(attrs.colspan) || 1);
      const widthIndex = span === 1 ? 0 : col - map.colCount(relPos);
      if (width === null) {
        if (!attrs.colwidth) continue;
        if (span === 1) {
          tr.setNodeMarkup(start + relPos, null, { ...cell.attrs, colwidth: null });
        } else {
          const colwidth = attrs.colwidth.slice();
          colwidth[widthIndex] = 0;
          tr.setNodeMarkup(start + relPos, null, { ...cell.attrs, colwidth });
        }
      } else {
        if (attrs.colwidth && attrs.colwidth[widthIndex] === width) continue;
        const colwidth = attrs.colwidth ? attrs.colwidth.slice() : new Array(span).fill(0);
        colwidth[widthIndex] = width;
        tr.setNodeMarkup(start + relPos, null, { ...cell.attrs, colwidth });
      }
    }
    if (tr.docChanged) {
      view.dispatch(tr);
      if (width === null) {
        const wrapper = view.nodeDOM($cell.before(-1));
        const columnElement =
          wrapper instanceof HTMLElement ? wrapper.querySelectorAll("col")[col] : null;
        columnElement?.style.removeProperty("width");
      }
    }
  };

  const currentActiveColumnWidth = (): number | null => {
    if (!activeEditor) return null;
    const { state, view } = activeEditor;
    const $cell = cellAround(state.selection.$from);
    if (!$cell) return null;
    const raw = $cell.nodeAfter?.attrs.colwidth;
    if (Array.isArray(raw)) {
      for (let index = raw.length - 1; index >= 0; index -= 1) {
        const value = Number(raw[index]);
        if (Number.isFinite(value) && value > 0) return Math.round(value);
      }
    }
    const dom = view.nodeDOM($cell.pos);
    if (dom instanceof HTMLElement) {
      const width = dom.getBoundingClientRect().width / Math.max(0.1, zoomScale);
      if (Number.isFinite(width) && width > 0) return Math.round(width);
    }
    return 120;
  };

  const applyColumnWidth = (value: number) => {
    const width = Math.max(36, Math.min(1600, Math.round(value)));
    setColumnWidthDraft(String(width));
    updateActiveColumnWidth(width);
  };

  const commitColumnWidthDraft = () => {
    const raw = columnWidthDraft.trim();
    if (!raw) {
      updateActiveColumnWidth(null);
      return;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      setColumnWidthDraft(state?.columnWidth != null ? String(state.columnWidth) : "");
      return;
    }
    applyColumnWidth(value);
  };

  const stepActiveColumnWidth = (delta: number) => {
    const current = currentActiveColumnWidth();
    if (current === null) return;
    applyColumnWidth(current + delta);
  };

  const readImageFile = (file: File, onData: (dataUrl: string, fileName: string) => void) => {
    if (!file.type.startsWith("image/")) {
      window.alert("File harus berupa gambar.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      window.alert("Ukuran gambar maksimal 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") onData(reader.result, file.name);
    };
    reader.readAsDataURL(file);
  };

  const onPickImageFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    readImageFile(file, (dataUrl, fileName) => insertImage(dataUrl, fileName));
  };

  // The popovers render in a portal on document.body so they are never clipped
  // by dialog or editor containers, and always sit on the topmost layer.
  const toggleComponentMenu = () => {
    if (openMenu === "component") {
      setOpenMenu(null);
      return;
    }
    openMenuAt("component");
  };

  const insertComponent = (component: { id: string; name: string }) => {
    if (!editor) return;
    editor
      .chain()
      .focus()
      .insertContent({
        type: "componentRef",
        attrs: { componentId: component.id, componentName: component.name },
      })
      .run();
    setOpenMenu(null);
    setContextMenu(null);
  };

  const ensureConnection = (table: EditorDataTable): EditorConnection => {
    const existing =
      variableStore.connections.find((item) => item.tableId === table.id) ??
      connectionList.find((item) => item.tableId === table.id);
    if (existing) {
      if (!connectionList.some((item) => item.id === existing.id)) {
        updateConnections([...connectionList, existing]);
      }
      return existing;
    }
    const created: EditorConnection = {
      id: createConnectionId(),
      name: defaultConnectionName(table.name, connectionList),
      tableId: table.id,
    };
    updateConnections([...connectionList, created]);
    if (editor) setConnectionEntries(collectConnectionUsage(editor, variableStore));
    return created;
  };

  const createConnection = (table: EditorDataTable, name: string): EditorConnection => {
    const created: EditorConnection = {
      id: createConnectionId(),
      name: name.trim() || defaultConnectionName(table.name, connectionList),
      tableId: table.id,
    };
    updateConnections([...connectionList, created]);
    if (editor) setConnectionEntries(collectConnectionUsage(editor, variableStore));
    return created;
  };

  const insertVariable = (
    table: EditorDataTable,
    field: { name: string; label: string },
    connectionOrId?: EditorConnection | string,
    relationColumn?: string,
  ) => {
    if (!editor) return;
    let connection =
      typeof connectionOrId === "string"
        ? connectionList.find((item) => item.id === connectionOrId)
        : connectionOrId;
    if (!connection || connection.id.startsWith("legacy:")) {
      connection = ensureConnection(table);
    }
    const path = relationColumn
      ? `${table.slug}.${field.name}.${relationColumn}`
      : `${table.slug}.${field.name}`;
    editor
      .chain()
      .focus()
      .insertContent({
        type: "variableRef",
        attrs: { path, connectionId: connection.id },
      })
      .run();
    setFocusedConnectionId(connection.id);
    setFocusedTableId(table.id);
    setVariableTabOpen(true);
    setOpenMenu(null);
    setContextMenu(null);
  };

  const shiftRow = (rowKey: string, delta: number) => {
    const table = variableStore.tableForRowKey(rowKey);
    const count = table?.records.length ?? 0;
    if (count <= 0) return;
    variableStore.setRow(rowKey, clampRow(rows[rowKey] ?? 0, count) + delta);
  };

  const toggleDataMenu = () => {
    if (openMenu === "data") {
      setOpenMenu(null);
      return;
    }
    openMenuAt("data");
  };

  const toggleLoopMenu = () => {
    if (openMenu === "loop") {
      setOpenMenu(null);
      return;
    }
    openMenuAt("loop");
  };

  const onEditorContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (readOnly || !editor) return;
    const target = event.target as HTMLElement;
    if (!target.closest(".ProseMirror")) return;
    event.preventDefault();
    setOpenMenu(null);

    // A dragged selection stays selected and can be wrapped into a data loop.
    const selection = editor.state.selection;
    let wrap: WrapSelection | null = null;
    if (!selection.empty) {
      wrap = buildWrapSelection();
    } else {
      const coords = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (coords && typeof coords.pos === "number") {
        const docSize = editor.state.doc.content.size;
        const pos = Math.max(0, Math.min(coords.pos, docSize));
        try {
          editor.chain().focus().setTextSelection(pos).run();
        } catch {
          // ignore selection failures
        }
      }
    }
    const width = 272;
    const height = wrap ? 420 : 380;
    setContextTableId(null);
    setWrapSelection(wrap);
    setContextMenu({
      left: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
    });
  };

  const openMenuAt = (menu: ToolbarMenu) => {
    const anchor =
      menu === "table"
        ? tableAnchorRef.current
        : menu === "border"
          ? borderAnchorRef.current
          : menu === "image"
            ? imageAnchorRef.current
            : menu === "component"
              ? componentAnchorRef.current
              : menu === "loop"
                ? loopAnchorRef.current
                : menu === "lineSpacing"
                  ? lineSpacingAnchorRef.current
                  : dataAnchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const left = Math.max(8, Math.min(rect.left, viewportWidth - POPOVER_WIDTH - 8));
    const estimatedHeight =
      menu === "table"
        ? 270
        : menu === "border"
          ? 340
          : menu === "image"
            ? 215
            : menu === "component"
              ? 300
              : menu === "loop"
                ? 430
                : menu === "lineSpacing"
                  ? 360
                  : 430;
    const below = rect.bottom + 4;
    const top =
      below + estimatedHeight > viewportHeight - 8 &&
      rect.top - estimatedHeight - 4 >= 8
        ? rect.top - estimatedHeight - 4
        : Math.max(8, Math.min(below, viewportHeight - estimatedHeight - 8));
    setMenuPos({ top, left });
    setOpenMenu(menu);
  };

  const toggleTableMenu = () => {
    if (openMenu === "table") {
      setOpenMenu(null);
      return;
    }
    openMenuAt("table");
  };

  const toggleBorderMenu = () => {
    if (openMenu === "border") {
      setOpenMenu(null);
      return;
    }
    openMenuAt("border");
  };

  const toggleImageMenu = () => {
    if (openMenu === "image") {
      setOpenMenu(null);
      return;
    }
    openMenuAt("image");
  };

  const toggleLineSpacingMenu = () => {
    if (openMenu === "lineSpacing") {
      setOpenMenu(null);
      return;
    }
    openMenuAt("lineSpacing");
  };

  const applyParagraphStyle = (mutate: (style: Record<string, string>) => void) => {
    const targetEditor = activeEditor;
    if (!targetEditor || readOnly) return;
    const { state } = targetEditor;
    const { selection, doc } = state;
    const positions: number[] = [];
    if (selection.empty) {
      const $from = selection.$from;
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        const node = $from.node(depth);
        if (node.type.name === "paragraph" || node.type.name === "heading") {
          positions.push($from.before(depth));
          break;
        }
      }
    } else {
      doc.nodesBetween(selection.from, selection.to, (node, pos) => {
        if (node.type.name === "paragraph" || node.type.name === "heading") {
          positions.push(pos);
          return false;
        }
        return true;
      });
    }
    if (positions.length === 0) return;
    const tr = state.tr;
    let changed = false;
    for (const pos of positions) {
      const node = doc.nodeAt(pos);
      if (!node) continue;
      const style = parseStyleDeclarations(node.attrs.style);
      mutate(style);
      const nextStyle = serializeStyleDeclarations(style);
      if (nextStyle !== (node.attrs.style ?? null)) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, style: nextStyle });
        changed = true;
      }
    }
    if (changed) targetEditor.view.dispatch(tr);
  };

  const applyLineSpacing = (value: string) => {
    applyParagraphStyle((style) => {
      style["line-height"] = value;
    });
    setOpenMenu(null);
  };

  const addSpaceBeforeParagraph = () => {
    applyParagraphStyle((style) => {
      expandMarginShorthand(style);
      style["margin-top"] = `${DEFAULT_PARAGRAPH_SPACING_PT}pt`;
    });
    setOpenMenu(null);
  };

  const addSpaceAfterParagraph = () => {
    applyParagraphStyle((style) => {
      expandMarginShorthand(style);
      style["margin-bottom"] = `${DEFAULT_PARAGRAPH_SPACING_PT}pt`;
    });
    setOpenMenu(null);
  };

  const removeSpaceBeforeParagraph = () => {
    applyParagraphStyle((style) => {
      expandMarginShorthand(style);
      delete style["margin-top"];
    });
    setOpenMenu(null);
  };

  const removeSpaceAfterParagraph = () => {
    applyParagraphStyle((style) => {
      expandMarginShorthand(style);
      delete style["margin-bottom"];
    });
    setOpenMenu(null);
  };

  const openLineSpacingOptions = () => {
    setOpenMenu(null);
    setLineSpacingDraft({
      lineHeight: lineHeightNumber(state?.lineHeight ?? "") !== null
        ? String(lineHeightNumber(state?.lineHeight ?? ""))
        : String(pageConfig.lineHeight || 1.5),
      before: cssLengthToPtInput(state?.marginTop ?? ""),
      after: cssLengthToPtInput(state?.marginBottom ?? ""),
    });
    setLineSpacingOptionsOpen(true);
  };

  const applyLineSpacingOptions = () => {
    const lineHeight = Number.parseFloat(lineSpacingDraft.lineHeight);
    const before = Number.parseFloat(lineSpacingDraft.before);
    const after = Number.parseFloat(lineSpacingDraft.after);
    applyParagraphStyle((style) => {
      if (Number.isFinite(lineHeight) && lineHeight > 0) {
        style["line-height"] = String(Math.min(3, Math.max(1, lineHeight)));
      }
      expandMarginShorthand(style);
      if (Number.isFinite(before)) {
        if (before > 0) style["margin-top"] = `${before}pt`;
        else delete style["margin-top"];
      }
      if (Number.isFinite(after)) {
        if (after > 0) style["margin-bottom"] = `${after}pt`;
        else delete style["margin-bottom"];
      }
    });
    setLineSpacingOptionsOpen(false);
  };

  const popoverStyle = menuPos
    ? { top: menuPos.top, left: menuPos.left, zIndex: POPOVER_Z_INDEX }
    : undefined;

  const tableById = new Map((dataTables ?? []).map((table) => [table.id, table]));
  const focusedConnection = focusedConnectionId
    ? connectionList.find((item) => item.id === focusedConnectionId) ?? null
    : null;
  const activeTableId =
    (focusedConnection && tableById.has(focusedConnection.tableId)
      ? focusedConnection.tableId
      : null) ??
    (focusedTableId && tableById.has(focusedTableId) ? focusedTableId : null) ??
    connectionList.find((item) => tableById.has(item.tableId))?.tableId ??
    dataTables?.[0]?.id ??
    null;
  const activeTable = activeTableId ? tableById.get(activeTableId) ?? null : null;
  const activeConnection =
    activeTable &&
    ((focusedConnection && focusedConnection.tableId === activeTable.id
      ? focusedConnection
      : null) ??
      connectionList.find((item) => item.tableId === activeTable.id) ??
      legacyConnection(activeTable));
  const activeRowCount = activeTable?.records.length ?? 0;
  const activeRowIndex = activeConnection
    ? clampRow(rows[activeConnection.id] ?? 0, activeRowCount)
    : 0;

  const conditionVariables: VariableOption[] = [];
  for (const table of dataTables ?? []) {
    for (const field of table.fields) {
      conditionVariables.push({ path: field.name, label: field.label, group: table.name });
      for (const column of field.relation?.columns ?? []) {
        conditionVariables.push({
          path: `${field.name}.${column.name}`,
          label: `${field.label} · ${column.label}`,
          group: table.name,
        });
      }
    }
  }

  const buildCleanPreview = (): string => {
    if (!editor) return "";
    const html = editor.getHTML();
    if (typeof document === "undefined") return html;
    const container = document.createElement("div");
    container.innerHTML = html;
    // Replace inserted component placeholders with their rendered content.
    container.querySelectorAll("[data-component-id]").forEach((element) => {
      if (!(element instanceof HTMLElement)) return;
      const id = element.getAttribute("data-component-id") ?? "";
      const name = element.getAttribute("data-component-name") ?? id;
      const entry = componentPreviewsRef.current.get(id);
      const wrapper = document.createElement("div");
      wrapper.innerHTML = entry?.html?.trim() || `<p>Komponen: ${name}</p>`;
      element.replaceWith(wrapper);
    });
    // Unwrap data variable chips so the engine resolves them as plain values.
    container.querySelectorAll("span[data-rte-variable]").forEach((element) => {
      const path = element.getAttribute("data-rte-variable") ?? "";
      element.replaceWith(document.createTextNode(`{{${path}}}`));
    });
    const context = createLoopPreviewContext(dataTablesRef.current ?? []);
    return (
      renderRichText(container.innerHTML, context).trim() ||
      '<p class="rte-loop-preview-empty">Belum ada konten untuk dirender.</p>'
    );
  };
  const renderPreviewHtml = activeTab === "render" ? buildCleanPreview() : "";

  // Paginate the clean render preview so long components, data and loops flow
  // to the next sheet instead of crossing the margin or paper edge.
  useEffect(() => {
    if (activeTab !== "render" || !paginatedMode) return;
    const contentWidth = Math.max(
      1,
      pageWidthPx - baseGeometry.marginLeft - baseGeometry.marginRight,
    );
    const usableHeightForPage = (index: number) => {
      const frame = pageGeometryAt(index);
      return Math.max(20, frame.height - frame.marginTop - frame.marginBottom);
    };
    const entries = htmlToFlowEntries(renderPreviewHtml);
    const result = paginateFlowEntries(entries, {
      usableHeight: usableHeightForPage(0),
      usableHeightForPage,
      contentWidth,
      fontFamily: `'${pageConfig.fontFamily}', serif`,
      fontSize: `${pageConfig.fontSize}pt`,
      lineHeight: String(pageConfig.lineHeight),
      color: "#111111",
      fontWeight: "400",
      letterSpacing: "normal",
      wordSpacing: "normal",
    });
    setRenderPages(result.pages.map((page) => page.join("")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeTab,
    paginatedMode,
    renderPreviewHtml,
    pageWidthPx,
    pageGeometryKey,
    pageConfig.fontFamily,
    pageConfig.fontSize,
    pageConfig.lineHeight,
  ]);

  const quickItems: PaletteItem[] = [];
  for (const table of dataTables ?? []) {
    for (const field of table.fields) {
      if (field.relation && field.relation.columns.length > 0) {
        for (const column of field.relation.columns) {
          quickItems.push({
            key: `var:${table.id}:${field.name}:${column.name}`,
            group: "Data",
            label: `${field.label} · ${column.label}`,
            hint: `Data · ${table.name}`,
            run: () => insertVariable(table, field, undefined, column.name),
          });
        }
      } else {
        const sample = String(table.records[0]?.[field.name] ?? "");
        quickItems.push({
          key: `var:${table.id}:${field.name}`,
          group: "Data",
          label: field.label,
          hint: sample ? `Data · ${table.name} · ${sample}` : `Data · ${table.name}`,
          run: () => insertVariable(table, field),
        });
      }
    }
  }
  for (const component of components ?? []) {
    quickItems.push({
      key: `cmp:${component.id}`,
      group: "Komponen",
      label: component.name,
      hint: `Komponen${component.category ? ` · ${component.category}` : ""}`,
      run: () => insertComponent(component),
    });
  }

  const quickLoopActions: ActionItem[] = [];
  if (wrapSelection) {
    quickLoopActions.push({
      key: "wrap",
      label: "Bungkus blok jadi loop data",
      hint: "Pilih tabel, format, filter, dan urutan",
      run: openLoopWrapDialog,
    });
  }
  if (editor && findLoopAtSelection(editor)) {
    quickLoopActions.push(
      {
        key: "open",
        label: "Buka pengaturan loop",
        hint: "Ubah tabel, filter, atau urutan",
        run: () => setTab("loop"),
      },
      {
        key: "unwrap",
        label: "Keluarkan isi dari loop",
        run: () => unwrapLoop(editor),
      },
      {
        key: "delete",
        label: "Hapus loop",
        danger: true,
        run: () => deleteLoop(editor),
      },
    );
  }

  return (
    <div
      onContextMenu={onEditorContextMenu}
      onMouseOver={(event) => {
        if (!editor || readOnly) return;
        const target = event.target as HTMLElement;
        if (!target.closest(".ProseMirror")) return;
        const pos = loopPosAtTarget(target);
        if (pos !== null) {
          if (loopHoverTimerRef.current) clearTimeout(loopHoverTimerRef.current);
          if (loopHoverRef.current !== pos) {
            loopHoverRef.current = pos;
            setLoopHoverPos(pos);
          }
        } else if (loopHoverRef.current !== null) {
          clearLoopHover();
        }
      }}
      onMouseLeave={() => {
        if (loopHoverRef.current !== null) clearLoopHover();
      }}
      className={cn(
        variant === "page"
          ? "relative flex min-h-0 flex-1 flex-col"
          : cn(
              "relative flex flex-col rounded-[6px] border border-line bg-canvas transition-[border-color,box-shadow] duration-100 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/15",
              readOnly && "cursor-default bg-warm",
            ),
        className,
      )}
    >
      {!readOnly ? (
        <div ref={toolbarRef} className={variant === "page" ? "shrink-0 bg-canvas" : "rounded-t-[6px]"}>
          <div
            role="tablist"
            aria-label="Alat editor"
            className="flex items-center gap-1 overflow-x-auto border-b border-line bg-warm/60 px-2 pt-1.5"
          >
            <button
              type="button"
              role="tab"
              id="rte-tab-home"
              aria-selected={tab === "home"}
              aria-controls="rte-panel-home"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setTab("home");
                setOpenMenu(null);
              }}
              className={cn(
                "shrink-0 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                tab === "home"
                  ? "border border-b-0 border-line bg-canvas text-brand"
                  : "text-muted hover:text-ink",
              )}
            >
              Beranda
            </button>
            {inTable ? (
              <button
                type="button"
                role="tab"
                id="rte-tab-table"
                aria-selected={tab === "table"}
                aria-controls="rte-panel-table"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setTab("table");
                  setOpenMenu(null);
                }}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                  tab === "table"
                    ? "border border-b-0 border-line bg-canvas text-brand"
                    : "text-muted hover:text-ink",
                )}
              >
                <Table2 className="h-3 w-3" />
                Tabel
              </button>
            ) : null}
            {inImage ? (
              <button
                type="button"
                role="tab"
                id="rte-tab-image"
                aria-selected={tab === "image"}
                aria-controls="rte-panel-image"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setTab("image");
                  setOpenMenu(null);
                }}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                  tab === "image"
                    ? "border border-b-0 border-line bg-canvas text-brand"
                    : "text-muted hover:text-ink",
                )}
              >
                <ImageIcon className="h-3 w-3" />
                Gambar
              </button>
            ) : null}
            {variableTabOpen ? (
              <button
                type="button"
                role="tab"
                id="rte-tab-variable"
                aria-selected={tab === "variable"}
                aria-controls="rte-panel-variable"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setTab("variable");
                  setOpenMenu(null);
                }}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                  tab === "variable"
                    ? "border border-b-0 border-line bg-canvas text-brand"
                    : "text-muted hover:text-ink",
                )}
              >
                <Database className="h-3 w-3" />
                Variabel
              </button>
            ) : null}
            {showLoopTab ? (
              <button
                type="button"
                role="tab"
                id="rte-tab-loop"
                aria-selected={activeTab === "loop"}
                aria-controls="rte-panel-loop"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (!activeLoop && loopHoverRef.current !== null) {
                    moveSelection(loopHoverRef.current + 2);
                  }
                  setTab("loop");
                  setOpenMenu(null);
                }}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                  activeTab === "loop"
                    ? "border border-b-0 border-line bg-canvas text-brand"
                    : "text-muted hover:text-ink",
                )}
              >
                <Repeat className="h-3 w-3" />
                Loop
              </button>
            ) : null}
            {showConditionTab ? (
              <button
                type="button"
                role="tab"
                id="rte-tab-condition"
                aria-selected={activeTab === "condition"}
                aria-controls="rte-panel-condition"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setTab("condition");
                  setOpenMenu(null);
                }}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                  activeTab === "condition"
                    ? "border border-b-0 border-line bg-canvas text-brand"
                    : "text-muted hover:text-ink",
                )}
              >
                <GitBranch className="h-3 w-3" />
                Kondisi
              </button>
            ) : null}
            {allowLayout ? (
              <button
                type="button"
                role="tab"
                id="rte-tab-layout"
                aria-selected={activeTab === "layout"}
                aria-controls="rte-panel-layout"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setTab("layout");
                  setOpenMenu(null);
                }}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                  activeTab === "layout"
                    ? "border border-b-0 border-line bg-canvas text-brand"
                    : "text-muted hover:text-ink",
                )}
              >
                <Settings2 className="h-3 w-3" />
                Layout
              </button>
            ) : null}
            {allowLayout && hfEditing ? (
              <button
                type="button"
                role="tab"
                id="rte-tab-headerfooter"
                aria-selected={activeTab === "headerFooter"}
                aria-controls="rte-panel-headerfooter"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setTab("headerFooter");
                  setOpenMenu(null);
                }}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                  activeTab === "headerFooter"
                    ? "border border-b-0 border-line bg-canvas text-brand"
                    : "text-muted hover:text-ink",
                )}
              >
                <PanelTop className="h-3 w-3" />
                Header &amp; Footer
              </button>
            ) : null}
            <button
              type="button"
              role="tab"
              id="rte-tab-render"
              aria-selected={activeTab === "render"}
              aria-controls="rte-panel-render"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setTab("render");
                setOpenMenu(null);
                setRenderNonce((value) => value + 1);
              }}
              className={cn(
                "flex shrink-0 items-center gap-1 rounded-t-[5px] px-3 py-1.5 text-[12px] font-medium transition-colors",
                activeTab === "render"
                  ? "border border-b-0 border-line bg-canvas text-brand"
                  : "text-muted hover:text-ink",
              )}
            >
              <Eye className="h-3 w-3" />
              Render
            </button>
          </div>

          {activeTab === "home" ? (
            <div
              id="rte-panel-home"
              role="tabpanel"
              aria-labelledby="rte-tab-home"
              className="relative flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
            >
                <ToolButton
                  title={`Format blok: ${BLOCK_FORMAT_LABELS[blockFormat]} (klik untuk ${BLOCK_FORMAT_LABELS[nextBlockFormat]})`}
                  active={blockFormat !== "p"}
                  disabled={!activeEditor}
                  onClick={() => setHeading(nextBlockFormat)}
                >
                  <BlockFormatIcon className="h-3.5 w-3.5" />
                </ToolButton>
                <select
                  aria-label="Jenis font"
                  title="Jenis font"
                  value={state?.fontFamily ?? ""}
                  disabled={!activeEditor}
                  onChange={(event) => {
                    const font = event.target.value;
                    if (!activeEditor) return;
                    if (font) activeEditor.chain().focus().setFontFamily(font).run();
                    else activeEditor.chain().focus().unsetFontFamily().run();
                  }}
                  className="h-7 w-[9rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
                >
                  <option value="">Font default</option>
                  {state?.fontFamily && !FONT_FAMILIES.includes(state.fontFamily) ? (
                    <option value={state.fontFamily}>{state.fontFamily}</option>
                  ) : null}
                  {FONT_FAMILIES.map((font) => (
                    <option key={font} value={font} style={{ fontFamily: font }}>
                      {font}
                    </option>
                  ))}
                </select>
                <div
                  ref={fontSizeBoxRef}
                  title="Ukuran font"
                  className="relative flex h-7 w-[5rem] items-stretch overflow-visible rounded-[4px] border border-line bg-canvas focus-within:border-brand"
                >
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label="Ukuran font"
                    title="Ukuran font (6-72 pt). Ketik ukuran custom atau pilih dari daftar."
                    placeholder="Ukuran"
                    value={customFontSize}
                    disabled={!activeEditor}
                    onChange={(event) => setCustomFontSize(event.target.value)}
                    onBlur={(event) => {
                      if (fontSizeBoxRef.current?.contains(event.relatedTarget as Node | null)) return;
                      commitCustomFontSize();
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowDown") {
                        event.preventDefault();
                        setFontSizeMenuOpen(true);
                        return;
                      }
                      if (event.key === "Escape") {
                        setFontSizeMenuOpen(false);
                        return;
                      }
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      setFontSizeMenuOpen(false);
                      commitCustomFontSize();
                    }}
                    className="h-full min-w-0 flex-1 rounded-l-[3px] bg-transparent pl-1.5 pr-0.5 text-[11px] text-ink outline-none disabled:opacity-40"
                  />
                  <span className="pointer-events-none self-center pr-0.5 text-[9px] text-muted">pt</span>
                  <button
                    type="button"
                    aria-label="Pilih ukuran font"
                    title="Pilih ukuran font"
                    aria-expanded={fontSizeMenuOpen}
                    aria-haspopup="listbox"
                    disabled={!activeEditor}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setFontSizeMenuOpen((open) => !open)}
                    className="flex w-5 shrink-0 items-center justify-center rounded-r-[3px] text-muted hover:bg-warm hover:text-ink disabled:opacity-40"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                  {fontSizeMenuOpen ? (
                    <div
                      role="listbox"
                      aria-label="Daftar ukuran font"
                      onMouseDown={(event) => event.preventDefault()}
                      className="absolute left-0 top-full z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-[4px] border border-line bg-canvas p-1 shadow-[var(--shadow-float)]"
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={!state?.fontSize}
                        onClick={() => {
                          applyFontSize("");
                          setFontSizeMenuOpen(false);
                        }}
                        className={cn(
                          "block w-full rounded-[3px] px-1.5 py-1 text-left text-[11px] hover:bg-warm",
                          !state?.fontSize ? "bg-warm font-medium text-ink" : "text-ink",
                        )}
                      >
                        Default
                      </button>
                      {FONT_SIZE_OPTIONS.map((size) => (
                        <button
                          key={size}
                          type="button"
                          role="option"
                          aria-selected={state?.fontSize === size}
                          onClick={() => {
                            applyFontSize(size);
                            setFontSizeMenuOpen(false);
                          }}
                          className={cn(
                            "block w-full rounded-[3px] px-1.5 py-1 text-left text-[11px] hover:bg-warm",
                            state?.fontSize === size ? "bg-warm font-medium text-ink" : "text-ink",
                          )}
                        >
                          {size.replace("pt", "")}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              <ToolButton
                title="Tebal"
                active={state?.bold}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleBold().run()}
              >
                <Bold className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Miring"
                active={state?.italic}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleItalic().run()}
              >
                <Italic className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Garis bawah"
                active={state?.underline}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleUnderline().run()}
              >
                <Underline className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Coret"
                active={state?.strike}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleStrike().run()}
              >
                <Strikethrough className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Kode inline"
                active={state?.code}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleCode().run()}
              >
                <Code className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Rata kiri"
                active={state?.align === "left"}
                disabled={!activeEditor}
                onClick={() => chooseAlign("left")}
              >
                <AlignLeft className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata tengah"
                active={state?.align === "center"}
                disabled={!activeEditor}
                onClick={() => chooseAlign("center")}
              >
                <AlignCenter className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kanan"
                active={state?.align === "right"}
                disabled={!activeEditor}
                onClick={() => chooseAlign("right")}
              >
                <AlignRight className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kiri-kanan"
                active={state?.align === "justify"}
                disabled={!activeEditor}
                onClick={() => setAlign("justify")}
              >
                <AlignJustify className="h-3.5 w-3.5" />
              </ToolButton>

              <div ref={lineSpacingAnchorRef} className="relative">
                <ToolButton
                  title="Spasi baris dan spasi paragraf"
                  active={openMenu === "lineSpacing" || currentLineHeight !== null}
                  disabled={!activeEditor}
                  onClick={toggleLineSpacingMenu}
                >
                  <LineSpacingIcon className="h-3.5 w-3.5" />
                </ToolButton>
                {openMenu === "lineSpacing" && typeof document !== "undefined"
                  ? createPortal(
                      <div
                        ref={popoverRef}
                        style={popoverStyle}
                        onMouseDown={(event) => event.preventDefault()}
                        className="animate-fade fixed w-[16rem] rounded-[6px] border border-line bg-canvas p-2 shadow-float"
                      >
                        <div className="flex flex-col gap-0.5">
                          {LINE_SPACING_OPTIONS.map((option) => {
                            const active =
                              currentLineHeight !== null &&
                              Math.abs(currentLineHeight - Number(option.value)) < 0.005;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="menuitemradio"
                                aria-checked={active}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => applyLineSpacing(option.value)}
                                className={cn(
                                  "flex w-full items-center justify-between rounded-[4px] px-2 py-1.5 text-left text-[11px] transition-colors hover:bg-warm",
                                  active ? "bg-warm font-medium text-ink" : "text-ink",
                                )}
                              >
                                <span>{option.label}</span>
                                {active ? <Check className="h-3.5 w-3.5 text-brand" /> : null}
                              </button>
                            );
                          })}
                        </div>
                        <div className="my-1.5 h-px bg-line" />
                        <button
                          type="button"
                          role="menuitem"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={openLineSpacingOptions}
                          className="flex w-full items-center rounded-[4px] px-2 py-1.5 text-left text-[11px] text-ink transition-colors hover:bg-warm"
                        >
                          Line Spacing Options...
                        </button>
                        <div className="my-1.5 h-px bg-line" />
                        <div className="flex flex-col gap-0.5">
                          <button
                            type="button"
                            role="menuitem"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={addSpaceBeforeParagraph}
                            className="flex w-full items-center rounded-[4px] px-2 py-1.5 text-left text-[11px] text-ink transition-colors hover:bg-warm"
                          >
                            Add Space Before Paragraph
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={addSpaceAfterParagraph}
                            className="flex w-full items-center rounded-[4px] px-2 py-1.5 text-left text-[11px] text-ink transition-colors hover:bg-warm"
                          >
                            Add Space After Paragraph
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={removeSpaceBeforeParagraph}
                            className="flex w-full items-center rounded-[4px] px-2 py-1.5 text-left text-[11px] text-ink transition-colors hover:bg-warm"
                          >
                            Remove Space Before Paragraph
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={removeSpaceAfterParagraph}
                            className="flex w-full items-center rounded-[4px] px-2 py-1.5 text-left text-[11px] text-ink transition-colors hover:bg-warm"
                          >
                            Remove Space After Paragraph
                          </button>
                        </div>
                      </div>,
                      document.body,
                    )
                  : null}
              </div>

              <ToolbarDivider />

              <ToolButton
                title="List tak berurut"
                active={state?.bulletList}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleBulletList().run()}
              >
                <List className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="List berurut"
                active={state?.orderedList}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleOrderedList().run()}
              >
                <ListOrdered className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Kutipan"
                active={state?.blockquote}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleBlockquote().run()}
              >
                <Quote className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Blok kode"
                active={state?.codeBlock}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleCodeBlock().run()}
              >
                <Code className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Sorot teks"
                active={state?.highlight}
                disabled={!activeEditor}
                onClick={() =>
                  activeEditor
                    ?.chain()
                    .focus()
                    .toggleHighlight({ color: HIGHLIGHT_COLOR })
                    .run()
                }
              >
                <Highlighter className="h-3.5 w-3.5" />
              </ToolButton>
              <label
                title="Warna teks"
                className="relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-[4px] text-muted transition-colors hover:bg-warm hover:text-ink"
              >
                <span className="pointer-events-none flex flex-col items-center text-[11px] font-semibold leading-none">
                  A
                  <span
                    className="mt-0.5 h-1 w-3 rounded-sm"
                    style={{ backgroundColor: state?.color ?? "#000000" }}
                  />
                </span>
                <input
                  type="color"
                  aria-label="Warna teks"
                  title="Warna teks"
                  disabled={!activeEditor}
                  value={state?.color ?? "#000000"}
                  onChange={(event) =>
                    activeEditor?.chain().focus().setColor(event.target.value).run()
                  }
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
                />
              </label>
              <ToolButton
                title="Hapus format"
                disabled={!activeEditor}
                onClick={() =>
                  activeEditor?.chain().focus().unsetAllMarks().clearNodes().run()
                }
              >
                <Eraser className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <div ref={linkBoxRef} className="flex items-center gap-1">
                <ToolButton
                  title={linkInputOpen ? "Tutup input tautan" : "Tautan"}
                  active={state?.link || linkInputOpen}
                  disabled={!activeEditor}
                  onClick={toggleLinkInput}
                >
                  <LinkIcon className="h-3.5 w-3.5" />
                </ToolButton>
                {linkInputOpen ? (
                  <input
                    autoFocus
                    type="url"
                    aria-label="URL tautan"
                    title="URL tautan — tekan Enter untuk menerapkan, kosongkan untuk menghapus"
                    placeholder="https://..."
                    value={linkUrl}
                    onChange={(event) => setLinkUrl(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        applyLink();
                      }
                    }}
                    className="h-7 w-[13rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
                  />
                ) : null}
              </div>
              <ToolButton
                title="Hapus tautan"
                disabled={!activeEditor || !state?.link}
                onClick={() =>
                  activeEditor?.chain().focus().extendMarkRange("link").unsetLink().run()
                }
              >
                <Unlink className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Garis pemisah"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().setHorizontalRule().run()}
              >
                <Minus className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Sisipkan kondisi (jika/maka)"
                disabled={!editor || Boolean(hfEditing)}
                onClick={insertConditional}
              >
                <GitBranch className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              {/* Insert table */}
              <div ref={tableAnchorRef} className="relative">
                <ToolButton
                  title="Sisipkan tabel"
                  active={openMenu === "table" || inTable}
                  disabled={!activeEditor}
                  onClick={toggleTableMenu}
                >
                                    <Table2 className="h-3.5 w-3.5" />
                </ToolButton>
                {openMenu === "table" && typeof document !== "undefined"
                  ? createPortal(
                      <div
                        ref={popoverRef}
                        style={popoverStyle}
                        className="animate-fade fixed w-[16rem] rounded-[6px] border border-line bg-canvas p-2.5 shadow-float"
                      >
                    <p className="mb-1.5 text-[11px] font-medium text-ink">Pilih ukuran tabel</p>
                    <div
                      role="grid"
                      aria-label="Pilih jumlah baris dan kolom"
                      className="inline-grid grid-cols-8 gap-0.5"
                      onMouseLeave={() => setGridHover(null)}
                    >
                      {Array.from({ length: GRID_ROWS }).map((_, rowIndex) =>
                        Array.from({ length: GRID_COLS }).map((__, colIndex) => {
                          const rows = rowIndex + 1;
                          const cols = colIndex + 1;
                          const active =
                            gridHover !== null &&
                            rows <= gridHover.rows &&
                            cols <= gridHover.cols;
                          return (
                            <button
                              key={`${rows}-${cols}`}
                              type="button"
                              title={`${rows} baris x ${cols} kolom`}
                              aria-label={`${rows} baris ${cols} kolom`}
                              onMouseDown={(event) => event.preventDefault()}
                              onMouseEnter={() => setGridHover({ rows, cols })}
                              onClick={() => insertTable(rows, cols)}
                              className={cn(
                                "h-4 w-4 rounded-[2px] border transition-colors",
                                active
                                  ? "border-brand bg-brand/25"
                                  : "border-line bg-warm/50 hover:border-brand/60",
                              )}
                            />
                          );
                        }),
                      )}
                    </div>
                    <p className="mt-1 text-[10.5px] text-faint">
                      {gridHover
                        ? `${gridHover.rows} baris x ${gridHover.cols} kolom`
                        : "Arahkan kursor untuk memilih ukuran"}
                    </p>

                    <div className="mt-2.5 grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1 text-[11px] text-muted">
                        Baris
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={tableRows}
                          onChange={(event) =>
                            setTableRows(Math.max(1, Math.min(30, Number(event.target.value) || 1)))
                          }
                          className="h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[11px] text-muted">
                        Kolom
                        <input
                          type="number"
                          min={1}
                          max={12}
                          value={tableCols}
                          onChange={(event) =>
                            setTableCols(Math.max(1, Math.min(12, Number(event.target.value) || 1)))
                          }
                          className="h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                    </div>
                    <label className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
                      <input
                        type="checkbox"
                        checked={tableHeaderRow}
                        onChange={(event) => setTableHeaderRow(event.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0075de]"
                      />
                      Baris judul (header)
                    </label>
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => insertTable(tableRows, tableCols)}
                      className="mt-2.5 h-7 w-full rounded-[4px] bg-brand text-[11px] font-medium text-white transition-colors hover:bg-brand-strong"
                    >
                      Sisipkan tabel
                    </button>
                      </div>,
                      document.body,
                    )
                  : null}
              </div>

              {/* Insert image */}
              <div ref={imageAnchorRef} className="relative">
                <ToolButton
                  title="Sisipkan gambar"
                  active={openMenu === "image"}
                  disabled={!activeEditor}
                  onClick={toggleImageMenu}
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                </ToolButton>
                {openMenu === "image" && typeof document !== "undefined"
                  ? createPortal(
                      <div
                        ref={popoverRef}
                        style={popoverStyle}
                        className="animate-fade fixed w-[16rem] rounded-[6px] border border-line bg-canvas p-2.5 shadow-float"
                      >
                    <p className="mb-1.5 text-[11px] font-medium text-ink">Unggah gambar</p>
                    <label className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[4px] border border-dashed border-line-strong bg-warm/40 text-[11px] text-muted transition-colors hover:border-brand hover:text-brand">
                      <Upload className="h-3.5 w-3.5" />
                      Pilih file gambar
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={onPickImageFile}
                      />
                    </label>
                    <p className="mt-1 text-[10.5px] text-faint">
                      Format gambar, maksimal 2 MB. Gambar disimpan di dalam dokumen.
                    </p>

                    <p className="mt-2.5 mb-1.5 text-[11px] font-medium text-ink">
                      Atau tempel URL gambar
                    </p>
                    <div className="flex items-center gap-1">
                      <input
                        type="url"
                        placeholder="https://..."
                        value={imageUrl}
                        onChange={(event) => setImageUrl(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            insertImage(imageUrl);
                          }
                        }}
                        className="h-7 min-w-0 flex-1 rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
                      />
                      <button
                        type="button"
                        disabled={!imageUrl.trim()}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => insertImage(imageUrl)}
                        className="h-7 rounded-[4px] bg-brand px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-brand-strong disabled:opacity-40"
                      >
                        Sisipkan
                      </button>
                    </div>
                      </div>,
                      document.body,
                    )
                  : null}
              </div>

              {components ? (
                <div ref={componentAnchorRef} className="relative">
                  <ToolButton
                    title="Sisipkan component"
                    active={openMenu === "component"}
                    disabled={!editor || Boolean(hfEditing)}
                    onClick={toggleComponentMenu}
                  >
                    <Boxes className="h-3.5 w-3.5" />
                  </ToolButton>
                  {openMenu === "component" && typeof document !== "undefined"
                    ? createPortal(
                        <div
                          ref={popoverRef}
                          style={popoverStyle}
                          className="animate-fade fixed w-[16rem] rounded-[6px] border border-line bg-canvas p-2.5 shadow-float"
                        >
                          <p className="mb-1.5 text-[11px] font-medium text-ink">
                            Sisipkan component
                          </p>
                          {components.length === 0 ? (
                            <p className="text-[11px] text-muted">Belum ada component lain.</p>
                          ) : (
                            <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
                              {components.map((component) => (
                                <button
                                  key={component.id}
                                  type="button"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => insertComponent(component)}
                                  className="rounded-[5px] border border-line bg-canvas px-2 py-1.5 text-left transition-colors hover:border-brand/40 hover:bg-brand-soft"
                                >
                                  <span className="block text-[12px] font-medium text-ink">
                                    {component.name}
                                  </span>
                                  {component.category ? (
                                    <span className="block text-[10.5px] text-faint">
                                      {component.category}
                                    </span>
                                  ) : null}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>,
                        document.body,
                      )
                    : null}
                </div>
              ) : null}

              {dataTables ? (
                <div ref={dataAnchorRef} className="relative">
                  <ToolButton
                    title="Sisipkan data global"
                    active={openMenu === "data"}
                    disabled={!editor || Boolean(hfEditing)}
                    onClick={toggleDataMenu}
                  >
                    <Database className="h-3.5 w-3.5" />
                  </ToolButton>
                  {openMenu === "data" && typeof document !== "undefined"
                    ? createPortal(
                        <div
                          ref={popoverRef}
                          style={popoverStyle}
                          className="animate-fade fixed w-[20rem] rounded-[6px] border border-line bg-canvas p-2.5 shadow-float"
                        >
                          <GlobalDataPopover
                            tables={dataTables}
                            connections={connectionList}
                            rows={rows}
                            onShiftRow={shiftRow}
                            onSetRow={(rowKey, next) => variableStore.setRow(rowKey, next)}
                            onInsertField={(connection, table, field, relationColumn) =>
                              insertVariable(table, field, connection, relationColumn)
                            }
                            onCreateConnection={createConnection}
                          />
                        </div>,
                        document.body,
                      )
                    : null}
                </div>
              ) : null}

              {dataTables ? (
                <div ref={loopAnchorRef} className="relative">
                  <ToolButton
                    title="Sisipkan loop data"
                    active={openMenu === "loop" || activeLoop !== null}
                    disabled={!editor || Boolean(hfEditing)}
                    onClick={toggleLoopMenu}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                  </ToolButton>
                  {openMenu === "loop" && typeof document !== "undefined"
                    ? createPortal(
                        <div
                          ref={popoverRef}
                          style={popoverStyle}
                          className="animate-fade fixed max-h-[70vh] w-[20rem] overflow-y-auto rounded-[6px] border border-line bg-canvas p-2.5 shadow-float"
                        >
                          <LoopInsertPopover
                            tables={dataTables}
                            connections={connectionList}
                            onInsert={insertLoop}
                          />
                        </div>,
                        document.body,
                      )
                    : null}
                </div>
              ) : null}

              {allowLayout ? (
                <div className="relative">
                  <ToolButton
                    title="Header & Footer: sunting header, footer, dan nomor halaman"
                    active={openMenu === "headerFooter" || hfEditing !== null}
                    disabled={!editor || readOnly}
                    onClick={() =>
                      setOpenMenu((current) =>
                        current === "headerFooter" ? null : "headerFooter",
                      )
                    }
                  >
                    <PanelTop className="h-3.5 w-3.5" />
                  </ToolButton>
                  {openMenu === "headerFooter" && typeof document !== "undefined"
                    ? createPortal(
                        <div
                          ref={popoverRef}
                          style={popoverStyle}
                          className="animate-fade fixed w-[17rem] rounded-[6px] border border-line bg-canvas p-2.5 shadow-float"
                        >
                          <p className="mb-1.5 text-[11px] font-semibold text-ink">
                            Header &amp; Footer
                          </p>
                          <div className="flex flex-col gap-1">
                            <button
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                startHfEdit("header", variantForPage(0, headerFooter), 0);
                                setOpenMenu(null);
                              }}
                              className="flex items-center gap-1.5 rounded-[4px] border border-line bg-warm/40 px-2 py-1.5 text-left text-[11px] text-ink transition-colors hover:border-brand/40 hover:bg-brand-soft"
                            >
                              <PanelTop className="h-3.5 w-3.5 text-muted" />
                              Sunting Header
                            </button>
                            <button
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                startHfEdit("footer", variantForPage(0, headerFooter), 0);
                                setOpenMenu(null);
                              }}
                              className="flex items-center gap-1.5 rounded-[4px] border border-line bg-warm/40 px-2 py-1.5 text-left text-[11px] text-ink transition-colors hover:border-brand/40 hover:bg-brand-soft"
                            >
                              <PanelTop className="h-3.5 w-3.5 rotate-180 text-muted" />
                              Sunting Footer
                            </button>
                          </div>
                          <p className="mt-1.5 text-[10px] leading-relaxed text-faint">
                            Klik dua kali area kepala atau kaki halaman untuk membuka tab Header
                            &amp; Footer.
                          </p>
                        </div>,
                        document.body,
                      )
                    : null}
                </div>
              ) : null}

              <ToolbarDivider />

              <ToolButton
                title="Urungkan"
                disabled={!activeEditor || !state?.canUndo}
                onClick={() => activeEditor?.chain().focus().undo().run()}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Ulangi"
                disabled={!activeEditor || !state?.canRedo}
                onClick={() => activeEditor?.chain().focus().redo().run()}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </ToolButton>
            </div>
          ) : activeTab === "condition" && activeCondition && editor ? (
            <div
              id="rte-panel-condition"
              role="tabpanel"
              aria-labelledby="rte-tab-condition"
              className="flex flex-col gap-2 border-b border-line bg-canvas p-2"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted">
                  Cabang Maka tampil saat kondisi terpenuhi; cabang Lainnya tampil jika tidak.
                </span>
                <ToolbarDivider />
                <ToolButton
                  title="Keluarkan isi dari blok kondisi"
                  disabled={!editor}
                  onClick={() => {
                    unwrapConditional(editor);
                    setActiveCondition(null);
                    setTab("home");
                  }}
                >
                  <span className="text-[11px]">Keluarkan isi</span>
                </ToolButton>
                <ToolButton
                  title="Hapus blok kondisi"
                  disabled={!editor}
                  onClick={() => {
                    deleteConditional(editor);
                    setActiveCondition(null);
                    setTab("home");
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span className="text-[11px]">Hapus</span>
                </ToolButton>
              </div>
              <ConditionEditor
                conditions={activeCondition.conditions}
                match={activeCondition.match}
                variables={conditionVariables}
                onChange={(conditions) => {
                  updateConditionalAttrs(editor, { conditions });
                  setActiveCondition({ ...activeCondition, conditions });
                }}
                onMatchChange={(match) => {
                  updateConditionalAttrs(editor, { match });
                  setActiveCondition({ ...activeCondition, match });
                }}
              />
            </div>
          ) : activeTab === "headerFooter" && allowLayout && hfEditing ? (
            <HeaderFooterPanel
              config={headerFooter}
              editing={hfEditing}
              pageCount={pageCount}
              onChange={updateHeaderFooter}
              onChangePart={updateHfPart}
              onChangePageNumber={updateHfPageNumber}
              onStartEdit={startHfEdit}
              onInsertText={(text) => hfEditor?.chain().focus().insertContent(text).run()}
              onInsertToken={hfInsertToken}
              onAddSection={hfAddSection}
              onRemoveSection={hfRemoveSection}
              onClose={closeHfEdit}
            />
          ) : activeTab === "layout" && allowLayout ? (
            <div
              id="rte-panel-layout"
              role="tabpanel"
              aria-labelledby="rte-tab-layout"
              className="relative flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
            >
              <div ref={layoutSettingsRef} className="relative">
                <ToolButton
                  title="Pengaturan halaman (ukuran, orientasi, margin)"
                  active={layoutSettingsOpen}
                  disabled={!editor || readOnly}
                  onClick={() => setLayoutSettingsOpen((open) => !open)}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </ToolButton>
                {layoutSettingsOpen ? (
                  <div className="animate-fade absolute left-0 top-full z-50 mt-1 w-[18rem] rounded-[6px] border border-line bg-canvas p-3 shadow-float">
                    <p className="mb-2 text-[11px] font-semibold text-ink">
                      Pengaturan halaman
                      <span className="ml-1 font-normal text-faint">
                        {layoutTargetInfo.sectionIndex > 0
                          ? `· Bagian ${layoutTargetInfo.sectionIndex + 1} (mulai hlm. ${sectionStartPage(headerFooter, layoutTargetInfo.sectionIndex)})`
                          : "· Semua halaman"}
                      </span>
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1 text-[10.5px] text-muted">
                        Ukuran
                        <select
                          aria-label="Ukuran kertas"
                          disabled={readOnly}
                          value={layoutTargetInfo.setup.paper}
                          onChange={(event) =>
                            updateLayoutSetup({ paper: event.target.value as PaperSize })
                          }
                          className="h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
                        >
                          {(Object.keys(PAPER_LABELS) as PaperSize[]).map((paper) => (
                            <option key={paper} value={paper}>
                              {PAPER_LABELS[paper]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="flex flex-col gap-1 text-[10.5px] text-muted">
                        Orientasi
                        <select
                          aria-label="Orientasi halaman"
                          disabled={readOnly}
                          value={layoutTargetInfo.setup.orientation}
                          onChange={(event) =>
                            updateLayoutSetup({
                              orientation:
                                event.target.value === "landscape" ? "landscape" : "portrait",
                            })
                          }
                          className="h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
                        >
                          <option value="portrait">Potret</option>
                          <option value="landscape">Lanskap</option>
                        </select>
                      </label>
                    </div>
                    <p className="mb-1 mt-2.5 text-[10.5px] text-muted">Margin (cm)</p>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          ["top", "Atas"],
                          ["right", "Kanan"],
                          ["bottom", "Bawah"],
                          ["left", "Kiri"],
                        ] as Array<[keyof PageConfig["margins"], string]>
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          className="flex flex-col gap-1 text-[10.5px] text-muted"
                          title={`Margin ${label}`}
                        >
                          {label}
                          <input
                            type="number"
                            aria-label={`Margin ${label}`}
                            disabled={readOnly}
                            min={0.5}
                            max={6}
                            step={0.01}
                            value={Number((layoutTargetInfo.setup.margins[key] / 10).toFixed(2))}
                            onChange={(event) => setPageMargin(key, event.target.value)}
                            className="h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={!editor || readOnly}
                      onClick={() =>
                        updateLayoutSetup({
                          paper: DEFAULT_PAGE.paper,
                          orientation: DEFAULT_PAGE.orientation,
                          margins: { ...DEFAULT_PAGE.margins },
                        })
                      }
                      className="mt-3 flex h-7 w-full items-center justify-center gap-1 rounded-[4px] border border-line bg-warm text-[11px] text-muted transition-colors hover:bg-line hover:text-ink disabled:opacity-40"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset ke default
                    </button>
                  </div>
                ) : null}
              </div>
              <ToolbarDivider />
              <ToolButton
                title="Halaman berikutnya baru: header, footer, dan pengaturan kertas sendiri mulai halaman berikutnya"
                disabled={!editor || readOnly || !canAddFreshSection}
                onClick={addFreshSection}
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Halaman berikutnya baru</span>
              </ToolButton>
              <ToolbarDivider />
              <ToolButton
                title="Sisipkan pemisah halaman"
                disabled={!editor || readOnly}
                onClick={insertPageBreak}
              >
                <FilePlus className="h-3.5 w-3.5" />
              </ToolButton>
              <span className="ml-auto text-[11px] text-faint">
                {layoutTargetInfo.sectionIndex > 0
                  ? `Bagian ${layoutTargetInfo.sectionIndex + 1} (mulai hlm. ${sectionStartPage(headerFooter, layoutTargetInfo.sectionIndex)}) · `
                  : "Semua halaman · "}
                {pageCount} halaman
              </span>
            </div>
          ) : activeTab === "render" ? (
            <div
              id="rte-panel-render"
              role="tabpanel"
              aria-labelledby="rte-tab-render"
              className="flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
            >
              <span className="text-[11px] text-muted">
                Pratinjau bersih tanpa penanda komponen, data, dan loop.
              </span>
              <ToolbarDivider />
              <ToolButton
                title="Segarkan pratinjau"
                disabled={!editor}
                onClick={() => setRenderNonce((value) => value + 1)}
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span className="text-[11px]">Segarkan</span>
              </ToolButton>
              <ToolButton
                title="Kembali ke editor"
                disabled={!editor}
                onClick={() => setTab("home")}
              >
                <span className="text-[11px]">Kembali ke editor</span>
              </ToolButton>
            </div>
          ) : tab === "image" ? (
            <ImageToolbarPanel
              editor={activeEditor}
              attrs={state?.image ?? normalizeImageAttrs(null)}
            />
          ) : activeTab === "loop" && activeLoop ? (
            <LoopPanel
              tables={dataTables ?? []}
              loop={activeLoop}
              onUpdate={(patch) => {
                if (editor) updateLoopAttrs(editor, patch);
              }}
              onUnwrap={() => {
                if (editor) unwrapLoop(editor);
              }}
              onDelete={() => {
                if (editor) deleteLoop(editor);
              }}
              onInsertField={(table, field, relationColumn) =>
                insertLoopVariable(table, field, relationColumn)
              }
              onPreview={() => {
                if (!editor) return;
                const found = findLoopAtSelection(editor);
                if (!found) return;
                setLoopPreviewHtml(
                  renderLoopNodeHtml(found.node, editor.schema, dataTablesRef.current ?? []),
                );
              }}
            />
          ) : tab === "variable" ? (
            <div
              id="rte-panel-variable"
              role="tabpanel"
              aria-labelledby="rte-tab-variable"
              className="flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
            >
              <select
                aria-label="Pilih tabel data"
                title="Pilih tabel data"
                value={activeTableId ?? ""}
                disabled={!editor || (dataTables ?? []).length === 0}
                onChange={(event) => {
                  setFocusedConnectionId(null);
                  setFocusedTableId(event.target.value || null);
                }}
                className="h-7 max-w-[11rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
              >
                {(dataTables ?? []).length === 0 ? <option value="">Belum ada tabel</option> : null}
                {(dataTables ?? []).map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.name}
                  </option>
                ))}
              </select>

              {activeTable ? (
                <>
                  <ToolbarDivider />
                  <ToolButton
                    title="Baris sebelumnya"
                    disabled={!editor || !activeConnection || activeRowCount <= 0 || activeRowIndex <= 0}
                    onClick={() => activeConnection && shiftRow(activeConnection.id, -1)}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </ToolButton>
                  <span className="min-w-[5.5rem] text-center text-[11px] text-muted">
                    {activeRowCount > 0
                      ? `Baris ${activeRowIndex + 1} / ${activeRowCount}`
                      : "Kosong"}
                  </span>
                  <ToolButton
                    title="Baris berikutnya"
                    disabled={
                      !editor ||
                      !activeConnection ||
                      activeRowCount <= 0 ||
                      activeRowIndex >= activeRowCount - 1
                    }
                    onClick={() => activeConnection && shiftRow(activeConnection.id, 1)}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </ToolButton>

                  <ToolbarDivider />
                  <select
                    aria-label="Sisipkan field data"
                    title="Sisipkan field data"
                    value=""
                    disabled={!editor || activeTable.fields.length === 0}
                    onChange={(event) => {
                      const raw = event.target.value;
                      if (!raw) return;
                      const [fieldName, column] = raw.split("::");
                      const field = activeTable.fields.find((item) => item.name === fieldName);
                      if (field) insertVariable(activeTable, field, activeConnection ?? undefined, column);
                    }}
                    className="h-7 max-w-[11rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
                  >
                    <option value="">Pilih field…</option>
                    {activeTable.fields.flatMap((field) =>
                      field.relation && field.relation.columns.length > 0
                        ? field.relation.columns.map((column) => (
                            <option
                              key={`${field.name}.${column.name}`}
                              value={`${field.name}::${column.name}`}
                            >
                              {field.label} · {column.label}
                            </option>
                          ))
                        : [
                            <option key={field.name} value={field.name}>
                              {field.label}
                            </option>,
                          ],
                    )}
                  </select>
                </>
              ) : (
                <span className="text-[11px] text-faint">Belum ada global table.</span>
              )}

              <ToolbarDivider />

              <ToolButton
                title="Panel koneksi tabel"
                active={variableDrawerOpen}
                disabled={!editor}
                onClick={() => setVariableDrawerOpen((open) => !open)}
              >
                <Database className="h-3.5 w-3.5" />
                <span className="text-[11px]">Panel koneksi</span>
              </ToolButton>
            </div>
          ) : (
            <div
              id="rte-panel-table"
              role="tabpanel"
              aria-labelledby="rte-tab-table"
              className="flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
            >
              <ToolButton
                title="Sisipkan baris di atas"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().addRowBefore().run()}
              >
                <ArrowUpToLine className="h-3.5 w-3.5" />
                <span className="text-[11px]">Di atas</span>
              </ToolButton>
              <ToolButton
                title="Sisipkan baris di bawah"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().addRowAfter().run()}
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span className="text-[11px]">Di bawah</span>
              </ToolButton>
              <ToolButton
                title="Hapus baris"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().deleteRow().run()}
              >
                <Rows3 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Hapus baris</span>
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Sisipkan kolom di kiri"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().addColumnBefore().run()}
              >
                <ArrowLeftToLine className="h-3.5 w-3.5" />
                <span className="text-[11px]">Di kiri</span>
              </ToolButton>
              <ToolButton
                title="Sisipkan kolom di kanan"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().addColumnAfter().run()}
              >
                <ArrowRightToLine className="h-3.5 w-3.5" />
                <span className="text-[11px]">Di kanan</span>
              </ToolButton>
              <ToolButton
                title="Hapus kolom"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().deleteColumn().run()}
              >
                <Columns3 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Hapus kolom</span>
              </ToolButton>

              <div className="flex items-center gap-0.5 rounded-[5px] border border-line bg-canvas px-1 py-0.5">
                <span className="pl-0.5 text-[10.5px] text-muted">Lebar kolom</span>
                <button
                  type="button"
                  title="Kurangi lebar kolom"
                  aria-label="Kurangi lebar kolom"
                  disabled={!activeEditor}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => stepActiveColumnWidth(-24)}
                  className="flex h-6 w-6 items-center justify-center rounded-[4px] text-muted transition-colors hover:bg-warm hover:text-ink disabled:opacity-40"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <input
                  type="number"
                  aria-label="Lebar kolom dalam piksel"
                  title="Lebar kolom dalam piksel (kosongkan untuk otomatis)"
                  min={36}
                  max={1600}
                  value={columnWidthDraft}
                  placeholder="Auto"
                  disabled={!activeEditor}
                  onChange={(event) => setColumnWidthDraft(event.target.value)}
                  onBlur={commitColumnWidthDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitColumnWidthDraft();
                    } else if (event.key === "Escape") {
                      setColumnWidthDraft(state?.columnWidth != null ? String(state.columnWidth) : "");
                      event.currentTarget.blur();
                    }
                  }}
                  className="h-6 w-14 rounded-[4px] border border-line bg-canvas px-1 text-center text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
                />
                <span className="text-[10px] text-faint">px</span>
                <button
                  type="button"
                  title="Tambah lebar kolom"
                  aria-label="Tambah lebar kolom"
                  disabled={!activeEditor}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => stepActiveColumnWidth(24)}
                  className="flex h-6 w-6 items-center justify-center rounded-[4px] text-muted transition-colors hover:bg-warm hover:text-ink disabled:opacity-40"
                >
                  <Plus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="Lebar kolom otomatis"
                  aria-label="Lebar kolom otomatis"
                  disabled={!activeEditor || state?.columnWidth == null}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setColumnWidthDraft("");
                    updateActiveColumnWidth(null);
                  }}
                  className="h-6 rounded-[4px] px-1.5 text-[10.5px] text-muted transition-colors hover:bg-warm hover:text-ink disabled:opacity-40"
                >
                  Auto
                </button>
              </div>

              <ToolbarDivider />

              <div ref={borderAnchorRef} className="relative">
                <ToolButton
                  title="Border tabel"
                  active={openMenu === "border"}
                  disabled={!activeEditor}
                  onClick={toggleBorderMenu}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  <span className="text-[11px]">Border</span>
                  <ChevronDown className="h-3 w-3 opacity-60" />
                </ToolButton>
                {openMenu === "border" && typeof document !== "undefined"
                  ? createPortal(
                      <div
                        ref={popoverRef}
                        style={popoverStyle}
                        className="animate-fade fixed max-h-[70vh] w-[15.5rem] overflow-y-auto rounded-[6px] border border-line bg-canvas p-1.5 shadow-float"
                      >
                        <p className="px-1.5 pt-0.5 pb-1 text-[10.5px] font-medium tracking-wide text-faint uppercase">
                          Border tabel
                        </p>
                        {TABLE_BORDER_OPTIONS.map((option) => (
                          <div key={option.action}>
                            {option.dividerBefore ? <div className="my-1 h-px bg-line" /> : null}
                            <button
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                if (!activeEditor) return;
                                applyTableBorderAction(activeEditor, option.action);
                                setOpenMenu(null);
                              }}
                              className="flex w-full items-center gap-2 rounded-[4px] px-1.5 py-1.5 text-left text-[11.5px] text-ink transition-colors hover:bg-warm"
                            >
                              <BorderActionIcon action={option.action} />
                              <span className="truncate">{option.label}</span>
                            </button>
                          </div>
                        ))}
                      </div>,
                      document.body,
                    )
                  : null}
              </div>

              <ToolbarDivider />

              <ToolButton
                title="Gabung sel"
                disabled={!activeEditor || !state?.canMergeCells}
                onClick={() => activeEditor?.chain().focus().mergeCells().run()}
              >
                <Merge className="h-3.5 w-3.5" />
                <span className="text-[11px]">Gabung</span>
              </ToolButton>
              <ToolButton
                title="Pisah sel"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().splitCell().run()}
              >
                <Split className="h-3.5 w-3.5" />
                <span className="text-[11px]">Pisah</span>
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Jadikan / batalkan baris judul"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleHeaderRow().run()}
              >
                <PanelTop className="h-3.5 w-3.5" />
                <span className="text-[11px]">Baris judul</span>
              </ToolButton>
              <ToolButton
                title="Jadikan / batalkan kolom judul"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleHeaderColumn().run()}
              >
                <PanelLeft className="h-3.5 w-3.5" />
                <span className="text-[11px]">Kolom judul</span>
              </ToolButton>
              <ToolButton
                title="Jadikan / batalkan sel judul"
                active={state?.headerCell}
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().toggleHeaderCell().run()}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Sel judul</span>
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Rata kiri sel"
                active={state?.cellAlign === "left"}
                disabled={!activeEditor}
                onClick={() =>
                  activeEditor?.chain().focus().setCellAttribute("align", "left").run()
                }
              >
                <AlignLeft className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata tengah sel"
                active={state?.cellAlign === "center"}
                disabled={!activeEditor}
                onClick={() =>
                  activeEditor?.chain().focus().setCellAttribute("align", "center").run()
                }
              >
                <AlignCenter className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kanan sel"
                active={state?.cellAlign === "right"}
                disabled={!activeEditor}
                onClick={() =>
                  activeEditor?.chain().focus().setCellAttribute("align", "right").run()
                }
              >
                <AlignRight className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kiri-kanan sel"
                active={state?.cellAlign === "justify"}
                disabled={!activeEditor}
                onClick={() =>
                  activeEditor?.chain().focus().setCellAttribute("align", "justify").run()
                }
              >
                <AlignJustify className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Hapus tabel"
                disabled={!activeEditor}
                onClick={() => activeEditor?.chain().focus().deleteTable().run()}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Hapus tabel</span>
              </ToolButton>
            </div>
          )}
        </div>
      ) : null}

      {variant === "page" ? (
        paginatedMode ? (
          <div
            className="rte-page-viewport min-h-0 flex-1 overflow-auto bg-warm-deep/50 px-4 py-6 sm:px-8"
            ref={viewportRef}
          >
            {activeTab === "render" ? (
              <div
                className="rte-page-frame"
                style={{
                  width: renderWidthPx * zoomScale,
                  height: renderStageHeightPx * zoomScale,
                }}
              >
                <div
                  className="rte-page-stage"
                  style={{
                    width: renderWidthPx,
                    minHeight: renderStageHeightPx,
                    transform: `scale(${zoomScale})`,
                    transformOrigin: "top left",
                  }}
                >
                  {(renderPages.length > 0 ? renderPages : [""]).map(
                    (pageHtml, index, list) => {
                      const geo = renderGeometryAt(index);
                      return (
                      <div
                        key={index}
                        className="rte-page-sheet doc-body"
                        style={
                          {
                            position: "relative",
                            left: 0,
                            top: 0,
                            width: geo.width,
                            height: "auto",
                            minHeight: geo.height,
                            marginBottom: index < list.length - 1 ? PAGE_GAP_PX : 0,
                            paddingTop: geo.marginTop,
                            paddingRight: geo.marginRight,
                            paddingBottom: geo.marginBottom,
                            paddingLeft: geo.marginLeft,
                            "--doc-font": pageConfig.fontFamily,
                            "--doc-font-size": pageConfig.fontSize,
                            "--doc-line-height": pageConfig.lineHeight,
                          } as CSSProperties
                        }
                      >
                        <div
                          className="doc-richtext rte-content"
                          dangerouslySetInnerHTML={{ __html: pageHtml }}
                        />
                        <HeaderFooterSheetMarks
                          config={headerFooter}
                          pageIndex={index}
                          pageCount={Math.max(1, renderPages.length)}
                          geometry={geo}
                          renderInfo={hfRenderInfo}
                          fontFamily={`'${pageConfig.fontFamily}', serif`}
                          fontSize={`${Math.max(8, pageConfig.fontSize - 2)}pt`}
                        />
                      </div>
                      );
                    },
                  )}
                </div>
              </div>
            ) : null}
            <div
              className={cn("rte-page-frame", activeTab === "render" && "hidden")}
              style={{
                width: stageWidthPx * zoomScale,
                height: stageHeightPx * zoomScale,
              }}
            >
              <div
                className="rte-page-stage"
                style={{
                  width: stageWidthPx,
                  minHeight: stageHeightPx,
                  transform: `scale(${zoomScale})`,
                  transformOrigin: "top left",
                }}
              >
                <div className="rte-page-sheets" aria-hidden="true">
                  {Array.from({ length: pageCount }).map((_, index) => {
                    const geo = pageGeometryAt(index);
                    return (
                      <div
                        key={index}
                        className="rte-page-sheet"
                        style={{
                          top: geo.top,
                          width: geo.width,
                          height: geo.height,
                        }}
                      />
                    );
                  })}
                </div>
                <div
                  className="rte-page-content"
                  onDoubleClick={() => {
                    if (hfEditing) closeHfEdit();
                  }}
                  style={{
                    paddingTop: baseGeometry.marginTop,
                    fontFamily: `'${pageConfig.fontFamily}', serif`,
                    fontSize: `${pageConfig.fontSize}pt`,
                    lineHeight: pageConfig.lineHeight,
                    opacity: hfEditing && !headerFooter.showDocumentText ? 0.18 : 1,
                    transition: "opacity 150ms ease",
                  }}
                >
                  <EditorContent editor={editor} />
                </div>
                {allowLayout ? (
                  <HeaderFooterLayer
                    config={headerFooter}
                    pageCount={pageCount}
                    pages={pageGeometries}
                    editing={hfEditing}
                    editor={hfEditor}
                    onStartEdit={startHfEdit}
                    renderInfo={hfRenderInfo}
                    fontFamily={`'${pageConfig.fontFamily}', serif`}
                    fontSize={`${Math.max(8, pageConfig.fontSize - 2)}pt`}
                  />
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto bg-warm-deep/50 px-4 py-6 sm:px-8">
            <div className={activeTab === "render" ? "hidden" : undefined}>
              <EditorContent editor={editor} />
            </div>
            {activeTab === "render" ? (
              <div
                className={cn(PAPER_CONTENT_CLASS, "rte-render-preview")}
                dangerouslySetInnerHTML={{ __html: renderPreviewHtml }}
              />
            ) : null}
          </div>
        )
      ) : (
        <>
          <div className={activeTab === "render" ? "hidden" : undefined}>
            <EditorContent editor={editor} />
          </div>
          {activeTab === "render" ? (
            <div
              className={cn(COMPACT_CONTENT_CLASS, "rte-render-preview")}
              dangerouslySetInnerHTML={{ __html: renderPreviewHtml }}
            />
          ) : null}
        </>
      )}

      {paginatedMode ? (
        <div className="absolute bottom-3 right-3 z-30 flex items-center gap-0.5 rounded-[6px] border border-line bg-canvas/95 p-1 shadow-float">
          <button
            type="button"
            title="Perkecil tampilan"
            aria-label="Perkecil tampilan"
            disabled={zoom <= 50}
            onClick={() => setZoom((current) => Math.max(50, current - 10))}
            className="flex h-7 w-7 items-center justify-center rounded-[4px] text-muted transition-colors hover:bg-warm hover:text-ink disabled:opacity-40"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Kembalikan zoom ke 100%"
            aria-label="Kembalikan zoom ke 100%"
            onClick={() => setZoom(100)}
            className="h-7 min-w-12 rounded-[4px] px-1.5 text-[11px] font-medium text-ink transition-colors hover:bg-warm"
          >
            {zoom}%
          </button>
          <button
            type="button"
            title="Perbesar tampilan"
            aria-label="Perbesar tampilan"
            disabled={zoom >= 200}
            onClick={() => setZoom((current) => Math.min(200, current + 10))}
            className="flex h-7 w-7 items-center justify-center rounded-[4px] text-muted transition-colors hover:bg-warm hover:text-ink disabled:opacity-40"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(enableEditTarget)}
        title="Aktifkan edit component?"
        description={`Component "${enableEditTarget?.componentName || enableEditTarget?.componentId || ""}" akan diubah menjadi konten biasa. Component ini tidak lagi terhubung ke component sumber, dan perubahan pada component sumber tidak akan memengaruhinya. Anda dapat mengedit isinya secara bebas.`}
        confirmLabel="Aktifkan edit"
        onConfirm={() => {
          if (!editor || !enableEditTarget) return;
          const entry = componentPreviewsRef.current.get(enableEditTarget.componentId);
          const html = entry?.editHtml?.trim() ?? "";
          const docSize = editor.state.doc.content.size;
          const from = Math.min(enableEditTarget.from, docSize);
          const to = Math.min(enableEditTarget.to, docSize);
          const chain = editor.chain().focus();
          if (html) chain.insertContentAt({ from, to }, html).run();
          else chain.deleteRange({ from, to }).run();
          setEnableEditTarget(null);
        }}
        onClose={() => setEnableEditTarget(null)}
      />

      <GlobalDataDrawer
        open={variableDrawerOpen}
        onClose={() => setVariableDrawerOpen(false)}
        view={drawerView}
        onViewChange={setDrawerView}
        entries={connectionEntries}
        tables={dataTables ?? []}
        store={variableStore}
        activeConnectionId={activeConnection?.id ?? null}
        onFocusConnection={(connection) => {
          setFocusedConnectionId(connection.id);
          setFocusedTableId(connection.tableId);
        }}
        rows={rows}
        onShiftRow={shiftRow}
        onSetRow={(rowKey, next) => variableStore.setRow(rowKey, next)}
        onInsertField={(connection, table, field) => insertVariable(table, field, connection)}
      />

      {contextMenu ? (
        <GlobalDataContextMenu
          top={contextMenu.top}
          left={contextMenu.left}
          menuRef={contextMenuRef}
          tables={dataTables ?? []}
          components={components}
          expandedTableId={contextTableId}
          onToggleTable={setContextTableId}
          onInsertComponent={insertComponent}
          onInsertField={(table, field, relationColumn) =>
            insertVariable(table, field, undefined, relationColumn)
          }
          onWrapLoop={wrapSelection ? openLoopWrapDialog : undefined}
        />
      ) : null}

      <LoopWrapDialog
        open={wrapDialogOpen}
        tables={dataTables ?? []}
        initial={
          wrapSelection
            ? {
                tableId: wrapSelection.tableId,
                format: wrapSelection.format,
                marker: wrapSelection.marker,
              }
            : null
        }
        onConfirm={confirmWrapLoop}
        onClose={() => setWrapDialogOpen(false)}
      />

      {activeEditor && state?.inImage && !readOnly ? (
        <ImageResizeOverlay key={hfEditing ? "hf" : "main"} editor={activeEditor} />
      ) : null}

      {quickInsert ? (
        <InsertPalette
          top={quickInsert.top}
          left={quickInsert.left}
          items={quickItems}
          onClose={() => {
            setQuickInsert(null);
            editor?.commands.focus();
          }}
        />
      ) : null}

      {quickLoopMenu ? (
        <ActionMenu
          top={quickLoopMenu.top}
          left={quickLoopMenu.left}
          title="Aksi loop"
          items={quickLoopActions}
          onClose={() => setQuickLoopMenu(null)}
        />
      ) : null}

      <Dialog
        open={lineSpacingOptionsOpen}
        onClose={() => setLineSpacingOptionsOpen(false)}
        title="Line Spacing Options"
        description="Atur spasi baris serta jarak sebelum dan sesudah paragraf yang dipilih."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setLineSpacingOptionsOpen(false)}
              className="h-8 rounded-[5px] border border-line bg-canvas px-3 text-[12px] text-muted transition-colors hover:bg-warm hover:text-ink"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={applyLineSpacingOptions}
              className="h-8 rounded-[5px] bg-brand px-3 text-[12px] font-medium text-white transition-colors hover:bg-brand-strong"
            >
              Terapkan
            </button>
          </>
        }
      >
        <div className="grid grid-cols-3 gap-3">
          <label className="flex flex-col gap-1 text-[11px] text-muted">
            Line spacing
            <input
              type="number"
              min={1}
              max={3}
              step={0.05}
              value={lineSpacingDraft.lineHeight}
              onChange={(event) =>
                setLineSpacingDraft((draft) => ({ ...draft, lineHeight: event.target.value }))
              }
              className="h-8 w-full rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted">
            Before (pt)
            <input
              type="number"
              min={0}
              step={1}
              placeholder="0"
              value={lineSpacingDraft.before}
              onChange={(event) =>
                setLineSpacingDraft((draft) => ({ ...draft, before: event.target.value }))
              }
              className="h-8 w-full rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted">
            After (pt)
            <input
              type="number"
              min={0}
              step={1}
              placeholder="0"
              value={lineSpacingDraft.after}
              onChange={(event) =>
                setLineSpacingDraft((draft) => ({ ...draft, after: event.target.value }))
              }
              className="h-8 w-full rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
            />
          </label>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-faint">
          Line spacing berupa kelipatan (1,0 sampai 3,0). Jarak Before/After dalam satuan poin (pt),
          isi 0 untuk menghapus jarak.
        </p>
      </Dialog>

      <Dialog
        open={loopPreviewHtml !== null}
        onClose={() => setLoopPreviewHtml(null)}
        title="Pratinjau hasil loop"
        description="Hasil render loop saja untuk semua baris sesuai filter dan format."
        size="lg"
        footer={
          <button
            type="button"
            onClick={() => setLoopPreviewHtml(null)}
            className="h-8 rounded-[5px] border border-line bg-canvas px-3 text-[12px] text-muted transition-colors hover:bg-warm hover:text-ink"
          >
            Tutup
          </button>
        }
      >
        <div
          className="rte-content max-h-[60vh] overflow-auto text-ink"
          dangerouslySetInnerHTML={{ __html: loopPreviewHtml ?? "" }}
        />
      </Dialog>
    </div>
  );
}
