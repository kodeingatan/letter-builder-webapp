"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { TextAlign } from "@tiptap/extension-text-align";
import { Highlight } from "@tiptap/extension-highlight";
import { TextStyle } from "@tiptap/extension-text-style";
import { Color } from "@tiptap/extension-color";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Image as TiptapImage } from "@tiptap/extension-image";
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
  CaseSensitive,
  ChevronLeft,
  ChevronRight,
  Code,
  Columns3,
  Database,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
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
  Quote,
  Redo2,
  Replace,
  RotateCcw,
  RotateCw,
  Rows3,
  Split,
  Strikethrough,
  Table2,
  Trash2,
  Underline,
  Undo2,
  Unlink,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "@/components/ui/dialog";
import { DrawerEmpty, RightDrawer } from "@/components/ui/drawer";
import type { EditorDataTable } from "./types";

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
}

const HIGHLIGHT_COLOR = "#fef08a";
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const GRID_ROWS = 8;
const GRID_COLS = 8;
const POPOVER_WIDTH = 256;
const POPOVER_Z_INDEX = 9999;

type ToolbarTab = "home" | "table" | "image" | "variable";
type ToolbarMenu = "table" | "image" | "component" | "data";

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

function normalizeHexColor(value: unknown): string {
  const color = String(value ?? "");
  return /^#[0-9a-f]{6}$/i.test(color) ? color : "#000000";
}

const IMAGE_BORDERS: Record<string, string> = {
  thin: "1px solid #c9c4bc",
  medium: "2px solid #8a837a",
  thick: "4px solid #2f2a24",
};

function parsePixelNumber(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)(px)?$/i.exec(value.trim());
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function normalizeRotation(value: unknown): number {
  const num = Number(value) || 0;
  return ((num % 360) + 360) % 360;
}

/**
 * Image node with formatting attributes used by the contextual "Gambar" tab:
 * size, alignment, rotation, flip, border, rounded corners, shadow and opacity.
 * All formatting is stored as inline styles so it also shows in the preview.
 */
const ResizableImage = TiptapImage.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) =>
          parsePixelNumber(element.style.width || element.getAttribute("width")),
        renderHTML: () => ({}),
      },
      height: {
        default: null,
        parseHTML: (element) =>
          parsePixelNumber(element.style.height || element.getAttribute("height")),
        renderHTML: () => ({}),
      },
      align: {
        default: "left",
        parseHTML: (element) => {
          const value = element.getAttribute("data-align");
          return value === "center" || value === "right" ? value : "left";
        },
        renderHTML: () => ({}),
      },
      rotate: {
        default: 0,
        parseHTML: (element) => normalizeRotation(element.getAttribute("data-rotate")),
        renderHTML: () => ({}),
      },
      flipH: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-flip-h") === "true",
        renderHTML: () => ({}),
      },
      flipV: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-flip-v") === "true",
        renderHTML: () => ({}),
      },
      border: {
        default: "none",
        parseHTML: (element) => {
          const value = element.getAttribute("data-border");
          return value && value in IMAGE_BORDERS ? value : "none";
        },
        renderHTML: () => ({}),
      },
      rounded: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-rounded") === "true",
        renderHTML: () => ({}),
      },
      shadow: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-shadow") === "true",
        renderHTML: () => ({}),
      },
      opacity: {
        default: 100,
        parseHTML: (element) => {
          const value = Number(element.getAttribute("data-opacity"));
          return Number.isFinite(value) && value >= 10 && value <= 100 ? value : 100;
        },
        renderHTML: () => ({}),
      },
    };
  },
  renderHTML({ node, HTMLAttributes }) {
    const attrs = node.attrs as Record<string, unknown>;
    const width = typeof attrs.width === "number" ? attrs.width : null;
    const height = typeof attrs.height === "number" ? attrs.height : null;
    const align = attrs.align === "center" || attrs.align === "right" ? attrs.align : "left";
    const rotate = normalizeRotation(attrs.rotate);
    const flipH = Boolean(attrs.flipH);
    const flipV = Boolean(attrs.flipV);
    const border = typeof attrs.border === "string" ? IMAGE_BORDERS[attrs.border] : undefined;
    const borderKey = border ? attrs.border : "none";
    const rounded = Boolean(attrs.rounded);
    const shadow = Boolean(attrs.shadow);
    const rawOpacity = Number(attrs.opacity);
    const opacity = Number.isFinite(rawOpacity) && rawOpacity >= 10 && rawOpacity <= 100 ? rawOpacity : 100;

    const styles: string[] = [
      "display:block",
      "max-width:100%",
      `margin:${align === "center" ? "6px auto" : align === "right" ? "6px 0 6px auto" : "6px auto 6px 0"}`,
      `border-radius:${rounded ? "16px" : "4px"}`,
    ];
    if (width) styles.push(`width:${width}px`);
    if (height) styles.push(`height:${height}px`);
    if (border) styles.push(`border:${border}`);
    if (shadow) styles.push("box-shadow:0 4px 12px rgba(0,0,0,0.22)");
    if (rotate !== 0 || flipH || flipV) {
      const scaleX = flipH ? -1 : 1;
      const scaleY = flipV ? -1 : 1;
      styles.push(`transform:rotate(${rotate}deg) scale(${scaleX}, ${scaleY})`);
    }
    if (opacity !== 100) styles.push(`opacity:${opacity / 100}`);

    // Only write non-default data attributes so the saved HTML stays lean.
    return [
      "img",
      mergeAttributes(HTMLAttributes, {
        style: styles.join("; "),
        "data-align": align !== "left" ? align : null,
        "data-border": border ? borderKey : null,
        "data-rotate": rotate !== 0 ? String(rotate) : null,
        "data-flip-h": flipH ? "true" : null,
        "data-flip-v": flipV ? "true" : null,
        "data-rounded": rounded ? "true" : null,
        "data-shadow": shadow ? "true" : null,
        "data-opacity": opacity !== 100 ? String(opacity) : null,
      }),
    ];
  },
});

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

interface ResolvedVariable {
  path: string;
  tableId: string;
  tableName: string;
  field: string;
  fieldLabel: string;
  text: string;
  rowIndex: number;
  rowCount: number;
}

/** Shared state for inserted global table variables: tables, active row, listeners. */
interface VariableStore {
  tables: Map<string, EditorDataTable>;
  rows: Record<string, number>;
  listeners: Set<() => void>;
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
  findBySlug: (slug: string) => EditorDataTable | undefined;
  tableIdForPath: (path: string) => string;
  resolve: (path: string) => ResolvedVariable;
}

function clampRow(value: number, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, value));
}

function createVariableStore(): VariableStore {
  const store: VariableStore = {
    tables: new Map(),
    rows: {},
    listeners: new Set(),
    subscribe(listener) {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    notify() {
      store.listeners.forEach((listener) => listener());
    },
    findBySlug(slug) {
      for (const table of store.tables.values()) {
        if (table.slug === slug) return table;
      }
      return undefined;
    },
    tableIdForPath(path) {
      const segments = path.split(".");
      if (segments.length < 2) return "";
      return store.findBySlug(segments[0])?.id ?? "";
    },
    resolve(path) {
      const segments = path.split(".");
      const table = segments.length >= 2 ? store.findBySlug(segments[0]) : undefined;
      const field = segments.length >= 2 ? segments.slice(1).join(".") : path;
      if (!table) {
        return {
          path,
          tableId: "",
          tableName: "",
          field,
          fieldLabel: field,
          text: `{{${path}}}`,
          rowIndex: 0,
          rowCount: 0,
        };
      }
      const meta = table.fields.find((item) => item.name === field);
      const rowCount = table.records.length;
      const rowIndex = clampRow(store.rows[table.id] ?? 0, rowCount);
      const raw = rowCount > 0 ? table.records[rowIndex]?.[field] : undefined;
      const text = raw != null && raw !== "" ? String(raw) : "—";
      return {
        path,
        tableId: table.id,
        tableName: table.name,
        field,
        fieldLabel: meta?.label ?? field,
        text,
        rowIndex,
        rowCount,
      };
    },
  };
  return store;
}

interface TableConnection {
  tableId: string;
  fieldPaths: string[];
}

function collectTableConnections(editor: Editor | null, store: VariableStore): TableConnection[] {
  if (!editor) return [];
  const map = new Map<string, TableConnection>();
  editor.state.doc.descendants((node) => {
    if (node.type.name !== "variableRef") return;
    const path = String(node.attrs.path ?? "");
    const tableId = store.tableIdForPath(path);
    if (!tableId) return;
    const entry = map.get(tableId) ?? { tableId, fieldPaths: [] };
    if (!entry.fieldPaths.includes(path)) entry.fieldPaths.push(path);
    map.set(tableId, entry);
  });
  return Array.from(map.values());
}

interface VariableActivatePayload {
  tableId: string;
  path: string;
  from: number;
}

interface VariableNodeOptions {
  store: VariableStore;
  requestActivate: (payload: VariableActivatePayload) => void;
  requestHover: (tableId: string) => void;
  requestLeave: () => void;
}

/**
 * Inline variable token for global table data. Saved HTML keeps the
 * `{{path}}` text, so the render engine resolves it per record.
 */
const VariableRef = TiptapNode.create<VariableNodeOptions>({
  name: "variableRef",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,
  addOptions() {
    return {
      store: createVariableStore(),
      requestActivate: () => {},
      requestHover: () => {},
      requestLeave: () => {},
    };
  },
  addAttributes() {
    return {
      path: {
        default: "",
        parseHTML: (element) =>
          element.getAttribute("data-rte-variable") ?? element.getAttribute("data-path") ?? "",
        renderHTML: (attributes) => ({ "data-rte-variable": attributes.path }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-rte-variable]" }];
  },
  renderHTML({ node }) {
    const path = String(node.attrs.path ?? "");
    return [
      "span",
      {
        class: "rte-variable",
        "data-rte-variable": path,
        "data-path": path,
      },
      `{{${path}}}`,
    ];
  },
  addNodeView() {
    const store = this.options.store;
    const requestActivate = this.options.requestActivate;
    const requestHover = this.options.requestHover;
    const requestLeave = this.options.requestLeave;
    return ({ node, getPos }) => {
      const dom = document.createElement("span");
      dom.className = "rte-variable-view";
      dom.setAttribute("contenteditable", "false");
      let currentNode = node;
      let currentTableId = "";

      const render = (current: typeof node) => {
        currentNode = current;
        const path = String(current.attrs.path ?? "");
        const info = store.resolve(path);
        currentTableId = info.tableId;
        dom.setAttribute("data-path", path);
        dom.setAttribute("data-table-id", info.tableId);
        dom.setAttribute(
          "data-label",
          info.tableName ? `${info.tableName} · ${info.fieldLabel}` : path,
        );
        dom.setAttribute(
          "title",
          info.tableName
            ? `${info.tableName} · ${info.fieldLabel}${info.rowCount ? ` (baris ${info.rowIndex + 1}/${info.rowCount})` : ""}`
            : path,
        );
        dom.textContent = info.text;
      };

      const unsubscribe = store.subscribe(() => render(currentNode));
      render(node);

      const onMouseDown = (event: MouseEvent) => event.preventDefault();
      const onClick = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        const pos = getPos();
        if (typeof pos !== "number") return;
        requestActivate({
          tableId: currentTableId,
          path: String(currentNode.attrs.path ?? ""),
          from: pos,
        });
      };
      const onMouseEnter = () => {
        if (currentTableId) requestHover(currentTableId);
      };
      const onMouseLeave = () => requestLeave();
      dom.addEventListener("mousedown", onMouseDown);
      dom.addEventListener("click", onClick);
      dom.addEventListener("mouseenter", onMouseEnter);
      dom.addEventListener("mouseleave", onMouseLeave);

      return {
        dom,
        update: (updated) => {
          if (updated.type.name !== "variableRef") return false;
          render(updated);
          return true;
        },
        destroy: () => {
          unsubscribe();
          dom.removeEventListener("mousedown", onMouseDown);
          dom.removeEventListener("click", onClick);
          dom.removeEventListener("mouseenter", onMouseEnter);
          dom.removeEventListener("mouseleave", onMouseLeave);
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
}: RichTextEditorProps) {
  const [tab, setTab] = useState<ToolbarTab>("home");
  const [openMenu, setOpenMenu] = useState<ToolbarMenu | null>(null);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [tableHeaderRow, setTableHeaderRow] = useState(true);
  const [gridHover, setGridHover] = useState<{ rows: number; cols: number } | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [imgWidthDraft, setImgWidthDraft] = useState("");
  const [imgHeightDraft, setImgHeightDraft] = useState("");
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [enableEditTarget, setEnableEditTarget] = useState<EnableEditPayload | null>(null);
  const [variableTabOpen, setVariableTabOpen] = useState(false);
  const [focusedTableId, setFocusedTableId] = useState<string | null>(null);
  const [variableDrawerOpen, setVariableDrawerOpen] = useState(false);
  const [drawerView, setDrawerView] = useState<"connections" | "all">("connections");
  const [rowByTable, setRowByTable] = useState<Record<string, number>>({});
  const [connections, setConnections] = useState<TableConnection[]>([]);
  const [dataMenuTableId, setDataMenuTableId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    left: number;
    top: number;
    tableId: string | null;
  } | null>(null);
  const [contextTableId, setContextTableId] = useState<string | null>(null);
  const enableEditRef = useRef<(payload: EnableEditPayload) => void>(() => {});
  enableEditRef.current = (payload) => setEnableEditTarget(payload);
  const activateVariableRef = useRef<(payload: VariableActivatePayload) => void>(() => {});
  const hoverVariableRef = useRef<(tableId: string) => void>(() => {});
  const leaveVariableRef = useRef<() => void>(() => {});
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readyRef = useRef(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const tableAnchorRef = useRef<HTMLDivElement>(null);
  const imageAnchorRef = useRef<HTMLDivElement>(null);
  const componentAnchorRef = useRef<HTMLDivElement>(null);
  const dataAnchorRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const componentPreviewsRef = useRef(new Map<string, ComponentPreviewEntry>());
  const variableStoreRef = useRef<VariableStore | null>(null);
  if (!variableStoreRef.current) variableStoreRef.current = createVariableStore();
  const variableStore = variableStoreRef.current;
  variableStore.tables.clear();
  for (const table of dataTables ?? []) variableStore.tables.set(table.id, table);
  variableStore.rows = rowByTable;
  componentPreviewsRef.current.clear();
  for (const component of components ?? []) {
    componentPreviewsRef.current.set(component.id, {
      name: component.name,
      html: component.previewHtml ?? "",
      editHtml: component.editHtml ?? component.previewHtml ?? "",
    });
  }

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
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Table.configure({ resizable: true, lastColumnResizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      ResizableImage.configure({ allowBase64: true }),
      ComponentPlaceholder.configure({
        previews: componentPreviewsRef.current,
        requestEnableEdit: (payload: EnableEditPayload) => enableEditRef.current(payload),
      }),
      VariableRef.configure({
        store: variableStore,
        requestActivate: (payload: VariableActivatePayload) => activateVariableRef.current(payload),
        requestHover: (tableId: string) => hoverVariableRef.current(tableId),
        requestLeave: () => leaveVariableRef.current(),
      }),
      Placeholder.configure({ placeholder: placeholder ?? "Tulis konten..." }),
    ],
    content: value,
    editable: !readOnly,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: variant === "page" ? PAPER_CONTENT_CLASS : COMPACT_CONTENT_CLASS,
        role: "textbox",
        "aria-multiline": "true",
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      },
    },
    onUpdate: ({ editor: current }) => {
      // Ignore the initial update Tiptap emits while mounting content,
      // so opening a record is not marked as changed.
      if (!readyRef.current) return;
      onChange(current.isEmpty ? "" : current.getHTML());
      setConnections(collectTableConnections(current, variableStore));
    },
  });

  const state = useEditorState({
    editor,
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
      const rawImageOpacity = Number(imageAttrs.opacity);
      const imageBorder =
        typeof imageAttrs.border === "string" && imageAttrs.border in IMAGE_BORDERS
          ? imageAttrs.border
          : "none";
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
        imageWidth: typeof imageAttrs.width === "number" ? imageAttrs.width : null,
        imageHeight: typeof imageAttrs.height === "number" ? imageAttrs.height : null,
        imageAlign:
          imageAttrs.align === "center" || imageAttrs.align === "right"
            ? imageAttrs.align
            : "left",
        imageRotate: normalizeRotation(imageAttrs.rotate),
        imageFlipH: Boolean(imageAttrs.flipH),
        imageFlipV: Boolean(imageAttrs.flipV),
        imageBorder,
        imageRounded: Boolean(imageAttrs.rounded),
        imageShadow: Boolean(imageAttrs.shadow),
        imageOpacity:
          Number.isFinite(rawImageOpacity) && rawImageOpacity >= 10 && rawImageOpacity <= 100
            ? rawImageOpacity
            : 100,
        headerCell: current.isActive("tableHeader"),
        canMergeCells: current.can().mergeCells(),
        cellAlign,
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
        canUndo: current.can().undo(),
        canRedo: current.can().redo(),
      };
    },
  });

  const inTable = Boolean(state?.inTable);
  const inImage = Boolean(state?.inImage);

  activateVariableRef.current = (payload) => {
    if (!editor) return;
    setVariableTabOpen(true);
    setTab("variable");
    if (payload.tableId) setFocusedTableId(payload.tableId);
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
  hoverVariableRef.current = (tableId) => {
    if (readOnly) return;
    if (tableId) setFocusedTableId(tableId);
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

  // Hide a contextual tab when the selection no longer matches it.
  useEffect(() => {
    if (tab === "table" && !inTable) setTab("home");
    else if (tab === "image" && !inImage) setTab("home");
  }, [inTable, inImage, tab]);

  // Read the table connections from the current document on mount.
  useEffect(() => {
    if (!editor) return;
    setConnections(collectTableConnections(editor, variableStore));
  }, [editor]);

  useEffect(
    () => () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    },
    [],
  );

  // Keep the size inputs in sync with the selected image without
  // overwriting what the user is typing.
  useEffect(() => {
    setImgWidthDraft(state?.imageWidth != null ? String(state.imageWidth) : "");
    setImgHeightDraft(state?.imageHeight != null ? String(state.imageHeight) : "");
  }, [state?.imageWidth, state?.imageHeight, inImage]);

  // Close tool popovers on outside click, Escape, scroll or resize.
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (toolbarRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpenMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    const onScrollOrResize = () => setOpenMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [openMenu]);

  // Close the right-click menu on outside click, Escape, scroll or resize.
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (contextMenuRef.current?.contains(target)) return;
      setContextMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    const onScrollOrResize = () => setContextMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [contextMenu]);

  const setLink = () => {
    if (!editor) return;
    const previous = (editor.getAttributes("link").href as string | undefined) ?? "";
    const input = window.prompt("Masukkan URL tautan:", previous || "https://");
    if (input === null) return;
    const url = input.trim();
    if (!url) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  };

  const setHeading = (block: string) => {
    if (!editor) return;
    const level = block === "h1" ? 1 : block === "h2" ? 2 : block === "h3" ? 3 : null;
    const chain = editor.chain().focus();
    if (level === null) chain.setParagraph().run();
    else chain.setHeading({ level }).run();
  };

  const setAlign = (align: "left" | "center" | "right" | "justify") => {
    if (!editor) return;
    editor.chain().focus().setTextAlign(align).run();
  };

  const insertTable = (rows: number, cols: number) => {
    if (!editor) return;
    const safeRows = Math.min(30, Math.max(1, rows));
    const safeCols = Math.min(12, Math.max(1, cols));
    editor
      .chain()
      .focus()
      .insertTable({ rows: safeRows, cols: safeCols, withHeaderRow: tableHeaderRow })
      .run();
    setOpenMenu(null);
    setGridHover(null);
  };

  const insertImage = (src: string, alt?: string) => {
    const url = src.trim();
    if (!editor || !url) return;
    editor.chain().focus().setImage({ src: url, alt }).run();
    setOpenMenu(null);
    setImageUrl("");
  };

  const updateImage = (attrs: Record<string, unknown>) => {
    if (!editor) return;
    editor.chain().updateAttributes("image", attrs).run();
  };

  const parseSizeInput = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    if (!Number.isFinite(num)) return null;
    return Math.max(16, Math.min(2000, Math.round(num)));
  };

  const applyImageSize = () => {
    if (!editor || !inImage) return;
    if (imgWidthDraft.trim() && !Number.isFinite(Number(imgWidthDraft))) return;
    if (imgHeightDraft.trim() && !Number.isFinite(Number(imgHeightDraft))) return;
    const width = parseSizeInput(imgWidthDraft);
    const height = parseSizeInput(imgHeightDraft);
    if (width === (state?.imageWidth ?? null) && height === (state?.imageHeight ?? null)) return;
    setImgWidthDraft(width != null ? String(width) : "");
    setImgHeightDraft(height != null ? String(height) : "");
    updateImage({ width, height });
  };

  const hasPendingImageSize = () => {
    const widthDraft = imgWidthDraft.trim();
    const heightDraft = imgHeightDraft.trim();
    const width = state?.imageWidth != null ? String(state.imageWidth) : "";
    const height = state?.imageHeight != null ? String(state.imageHeight) : "";
    return widthDraft !== width || heightDraft !== height;
  };

  const resetImageSize = () => {
    setImgWidthDraft("");
    setImgHeightDraft("");
    updateImage({ width: null, height: null });
  };

  const setImageAlt = () => {
    if (!editor) return;
    const previous = String(editor.getAttributes("image").alt ?? "");
    const input = window.prompt("Masukkan teks alternatif gambar:", previous);
    if (input === null) return;
    updateImage({ alt: input.trim() || null });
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

  const onReplaceImageFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    readImageFile(file, (dataUrl) => {
      updateImage({ src: dataUrl });
    });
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

  const insertVariable = (table: EditorDataTable, field: { name: string; label: string }) => {
    if (!editor) return;
    editor
      .chain()
      .focus()
      .insertContent({
        type: "variableRef",
        attrs: { path: `${table.slug}.${field.name}` },
      })
      .run();
    setFocusedTableId(table.id);
    setVariableTabOpen(true);
    setOpenMenu(null);
    setContextMenu(null);
  };

  const setRowForTable = (tableId: string, next: number) => {
    const table = variableStore.tables.get(tableId);
    const count = table?.records.length ?? 0;
    if (!table || count <= 0) return;
    const current = clampRow(rowByTable[tableId] ?? 0, count);
    const target = clampRow(next, count);
    if (target === current && rowByTable[tableId] !== undefined) return;
    const nextMap = { ...rowByTable, [tableId]: target };
    variableStore.rows = nextMap;
    setRowByTable(nextMap);
    variableStore.notify();
  };

  const shiftRow = (tableId: string, delta: number) => {
    const table = variableStore.tables.get(tableId);
    const count = table?.records.length ?? 0;
    if (!table || count <= 0) return;
    const current = clampRow(rowByTable[tableId] ?? 0, count);
    setRowForTable(tableId, current + delta);
  };

  const toggleDataMenu = () => {
    if (openMenu === "data") {
      setOpenMenu(null);
      return;
    }
    setDataMenuTableId(focusedTableId ?? dataTables?.[0]?.id ?? null);
    openMenuAt("data");
  };

  const onEditorContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (readOnly || !editor) return;
    const target = event.target as HTMLElement;
    if (!target.closest(".ProseMirror")) return;
    event.preventDefault();
    setOpenMenu(null);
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
    const width = 272;
    const height = 380;
    setContextTableId(null);
    setContextMenu({
      left: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
      tableId: null,
    });
  };

  const openMenuAt = (menu: ToolbarMenu) => {
    const anchor =
      menu === "table"
        ? tableAnchorRef.current
        : menu === "image"
          ? imageAnchorRef.current
          : menu === "component"
            ? componentAnchorRef.current
            : dataAnchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const left = Math.max(8, Math.min(rect.left, viewportWidth - POPOVER_WIDTH - 8));
    const estimatedHeight =
      menu === "table" ? 270 : menu === "image" ? 215 : menu === "component" ? 300 : 330;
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

  const toggleImageMenu = () => {
    if (openMenu === "image") {
      setOpenMenu(null);
      return;
    }
    openMenuAt("image");
  };

  const popoverStyle = menuPos
    ? { top: menuPos.top, left: menuPos.left, zIndex: POPOVER_Z_INDEX }
    : undefined;

  const tableById = new Map((dataTables ?? []).map((table) => [table.id, table]));
  const activeTableId =
    (focusedTableId && tableById.has(focusedTableId) ? focusedTableId : null) ??
    connections.find((item) => tableById.has(item.tableId))?.tableId ??
    dataTables?.[0]?.id ??
    null;
  const activeTable = activeTableId ? tableById.get(activeTableId) ?? null : null;
  const activeRowCount = activeTable?.records.length ?? 0;
  const activeRowIndex = activeTable ? clampRow(rowByTable[activeTable.id] ?? 0, activeRowCount) : 0;

  const renderTableCard = (
    table: EditorDataTable,
    usedPaths?: string[],
    showFields = false,
  ) => {
    const count = table.records.length;
    const index = clampRow(rowByTable[table.id] ?? 0, count);
    const row = count > 0 ? table.records[index] ?? {} : {};
    const focused = activeTableId === table.id;
    return (
      <div
        key={table.id}
        className={cn(
          "mx-3.5 my-2 rounded-[6px] border p-2.5",
          focused ? "border-brand/50 bg-brand-soft/50" : "border-line bg-canvas",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setFocusedTableId(table.id)}
            className="truncate text-left text-[12.5px] font-semibold text-ink"
          >
            {table.name}
          </button>
          <span className="shrink-0 text-[10.5px] text-faint">
            {count > 0 ? `Baris ${index + 1} / ${count}` : "Belum ada baris"}
          </span>
        </div>

        <div className="mt-2 flex items-center gap-1">
          <button
            type="button"
            aria-label={`Baris sebelumnya ${table.name}`}
            title="Baris sebelumnya"
            disabled={count <= 0 || index <= 0}
            onClick={() => shiftRow(table.id, -1)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-line text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <input
            type="range"
            aria-label={`Geser baris ${table.name}`}
            title="Geser baris"
            min={0}
            max={Math.max(0, count - 1)}
            step={1}
            value={index}
            disabled={count <= 0}
            onChange={(event) => setRowForTable(table.id, Number(event.target.value))}
            className="h-7 min-w-0 flex-1 accent-[#0075de] disabled:opacity-40"
          />
          <button
            type="button"
            aria-label={`Baris berikutnya ${table.name}`}
            title="Baris berikutnya"
            disabled={count <= 0 || index >= count - 1}
            onClick={() => shiftRow(table.id, 1)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-line text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {usedPaths && usedPaths.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {usedPaths.map((path) => {
              const info = variableStore.resolve(path);
              return (
                <span
                  key={path}
                  className="inline-flex max-w-full items-center gap-1 rounded-[4px] border border-line bg-warm/70 px-1.5 py-0.5 text-[10.5px] text-muted"
                >
                  <span className="font-medium text-ink">{info.fieldLabel}</span>
                  <span className="max-w-[7rem] truncate">{info.text}</span>
                </span>
              );
            })}
          </div>
        ) : null}

        {showFields && table.fields.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {table.fields.map((field) => (
              <button
                key={field.name}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insertVariable(table, field)}
                title={row[field.name] || field.label}
                className="max-w-full rounded-[4px] border border-line bg-canvas px-1.5 py-0.5 text-left text-[10.5px] text-muted transition-colors hover:border-brand/40 hover:bg-brand-soft hover:text-brand"
              >
                <span className="font-medium">{field.label}</span>
                <span className="ml-1 text-faint">{row[field.name] || "—"}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div
      onContextMenu={onEditorContextMenu}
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
          </div>

          {tab === "home" ? (
            <div
              id="rte-panel-home"
              role="tabpanel"
              aria-labelledby="rte-tab-home"
              className="relative flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
            >
              <select
                aria-label="Format blok"
                title="Format blok"
                value={state?.block ?? "p"}
                disabled={!editor}
                onChange={(event) => setHeading(event.target.value)}
                className="h-7 rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
              >
                <option value="p">Paragraf</option>
                <option value="h1">Judul 1</option>
                <option value="h2">Judul 2</option>
                <option value="h3">Judul 3</option>
              </select>

              <ToolbarDivider />

              <ToolButton
                title="Tebal"
                active={state?.bold}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleBold().run()}
              >
                <Bold className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Miring"
                active={state?.italic}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleItalic().run()}
              >
                <Italic className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Garis bawah"
                active={state?.underline}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleUnderline().run()}
              >
                <Underline className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Coret"
                active={state?.strike}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleStrike().run()}
              >
                <Strikethrough className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Kode inline"
                active={state?.code}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleCode().run()}
              >
                <Code className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Rata kiri"
                active={state?.align === "left"}
                disabled={!editor}
                onClick={() => setAlign("left")}
              >
                <AlignLeft className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata tengah"
                active={state?.align === "center"}
                disabled={!editor}
                onClick={() => setAlign("center")}
              >
                <AlignCenter className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kanan"
                active={state?.align === "right"}
                disabled={!editor}
                onClick={() => setAlign("right")}
              >
                <AlignRight className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kiri-kanan"
                active={state?.align === "justify"}
                disabled={!editor}
                onClick={() => setAlign("justify")}
              >
                <AlignJustify className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="List tak berurut"
                active={state?.bulletList}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleBulletList().run()}
              >
                <List className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="List berurut"
                active={state?.orderedList}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleOrderedList().run()}
              >
                <ListOrdered className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Kutipan"
                active={state?.blockquote}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleBlockquote().run()}
              >
                <Quote className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Blok kode"
                active={state?.codeBlock}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
              >
                <Code className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Sorot teks"
                active={state?.highlight}
                disabled={!editor}
                onClick={() =>
                  editor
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
                  disabled={!editor}
                  value={state?.color ?? "#000000"}
                  onChange={(event) =>
                    editor?.chain().focus().setColor(event.target.value).run()
                  }
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
                />
              </label>
              <ToolButton
                title="Hapus format"
                disabled={!editor}
                onClick={() =>
                  editor?.chain().focus().unsetAllMarks().clearNodes().run()
                }
              >
                <Eraser className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Tautan"
                active={state?.link}
                disabled={!editor}
                onClick={setLink}
              >
                <LinkIcon className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Hapus tautan"
                disabled={!editor || !state?.link}
                onClick={() =>
                  editor?.chain().focus().extendMarkRange("link").unsetLink().run()
                }
              >
                <Unlink className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Garis pemisah"
                disabled={!editor}
                onClick={() => editor?.chain().focus().setHorizontalRule().run()}
              >
                <Minus className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              {/* Insert table */}
              <div ref={tableAnchorRef} className="relative">
                <ToolButton
                  title="Sisipkan tabel"
                  active={openMenu === "table" || inTable}
                  disabled={!editor}
                  onClick={toggleTableMenu}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  <span className="text-[11px]">Tabel</span>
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
                  disabled={!editor}
                  onClick={toggleImageMenu}
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  <span className="text-[11px]">Gambar</span>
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
                    disabled={!editor}
                    onClick={toggleComponentMenu}
                  >
                    <Boxes className="h-3.5 w-3.5" />
                    <span className="text-[11px]">Component</span>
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
                    disabled={!editor}
                    onClick={toggleDataMenu}
                  >
                    <Database className="h-3.5 w-3.5" />
                    <span className="text-[11px]">Data</span>
                  </ToolButton>
                  {openMenu === "data" && typeof document !== "undefined"
                    ? createPortal(
                        <div
                          ref={popoverRef}
                          style={popoverStyle}
                          className="animate-fade fixed w-[18rem] rounded-[6px] border border-line bg-canvas p-2.5 shadow-float"
                        >
                          <p className="mb-1.5 text-[11px] font-medium text-ink">
                            Sisipkan data global table
                          </p>
                          {dataTables.length === 0 ? (
                            <p className="text-[11px] text-muted">Belum ada global table.</p>
                          ) : (
                            (() => {
                              const table =
                                dataTables.find((item) => item.id === dataMenuTableId) ??
                                dataTables.find((item) => item.id === activeTableId) ??
                                dataTables[0];
                              if (!table) return null;
                              const count = table.records.length;
                              const index = clampRow(rowByTable[table.id] ?? 0, count);
                              const row = count > 0 ? table.records[index] ?? {} : {};
                              return (
                                <>
                                  <select
                                    aria-label="Pilih tabel data"
                                    value={table.id}
                                    onChange={(event) => setDataMenuTableId(event.target.value)}
                                    className="h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
                                  >
                                    {dataTables.map((item) => (
                                      <option key={item.id} value={item.id}>
                                        {item.name}
                                      </option>
                                    ))}
                                  </select>
                                  <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] text-faint">
                                    <span>
                                      {count > 0
                                        ? `Baris ${index + 1} / ${count}`
                                        : "Belum ada baris"}
                                    </span>
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        aria-label="Baris sebelumnya"
                                        title="Baris sebelumnya"
                                        disabled={count <= 0 || index <= 0}
                                        onMouseDown={(event) => event.preventDefault()}
                                        onClick={() => shiftRow(table.id, -1)}
                                        className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-line text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
                                      >
                                        <ChevronLeft className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        aria-label="Baris berikutnya"
                                        title="Baris berikutnya"
                                        disabled={count <= 0 || index >= count - 1}
                                        onMouseDown={(event) => event.preventDefault()}
                                        onClick={() => shiftRow(table.id, 1)}
                                        className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-line text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
                                      >
                                        <ChevronRight className="h-3 w-3" />
                                      </button>
                                    </div>
                                  </div>
                                  {table.fields.length === 0 ? (
                                    <p className="mt-2 text-[11px] text-muted">
                                      Tabel ini belum punya field.
                                    </p>
                                  ) : (
                                    <div className="mt-2 flex max-h-56 flex-wrap gap-1 overflow-y-auto">
                                      {table.fields.map((field) => (
                                        <button
                                          key={field.name}
                                          type="button"
                                          onMouseDown={(event) => event.preventDefault()}
                                          onClick={() => insertVariable(table, field)}
                                          title={row[field.name] || field.label}
                                          className="max-w-full rounded-[5px] border border-line bg-canvas px-2 py-1 text-left text-[11px] text-ink transition-colors hover:border-brand/40 hover:bg-brand-soft"
                                        >
                                          <span className="block max-w-[9rem] truncate font-medium">
                                            {field.label}
                                          </span>
                                          <span className="block max-w-[9rem] truncate text-[10px] text-faint">
                                            {row[field.name] || "—"}
                                          </span>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </>
                              );
                            })()
                          )}
                        </div>,
                        document.body,
                      )
                    : null}
                </div>
              ) : null}

              <ToolbarDivider />

              <ToolButton
                title="Urungkan"
                disabled={!editor || !state?.canUndo}
                onClick={() => editor?.chain().focus().undo().run()}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Ulangi"
                disabled={!editor || !state?.canRedo}
                onClick={() => editor?.chain().focus().redo().run()}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </ToolButton>
            </div>
          ) : tab === "image" ? (
            <div
              id="rte-panel-image"
              role="tabpanel"
              aria-labelledby="rte-tab-image"
              className="flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
              onMouseDownCapture={(event) => {
                // Tool buttons keep focus in the size inputs (mousedown is
                // prevented), so commit a pending size before any button action.
                if (
                  (event.target as HTMLElement).closest("button") &&
                  hasPendingImageSize()
                ) {
                  applyImageSize();
                }
              }}
            >
              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Perataan
              </span>
              <ToolButton
                title="Rata kiri gambar"
                active={state?.imageAlign === "left"}
                disabled={!editor}
                onClick={() => updateImage({ align: "left" })}
              >
                <AlignLeft className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata tengah gambar"
                active={state?.imageAlign === "center"}
                disabled={!editor}
                onClick={() => updateImage({ align: "center" })}
              >
                <AlignCenter className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kanan gambar"
                active={state?.imageAlign === "right"}
                disabled={!editor}
                onClick={() => updateImage({ align: "right" })}
              >
                <AlignRight className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Ukuran (px)
              </span>
              <input
                type="number"
                aria-label="Lebar gambar"
                title="Lebar gambar (px)"
                min={16}
                max={2000}
                placeholder="Lebar"
                value={imgWidthDraft}
                disabled={!editor}
                onChange={(event) => setImgWidthDraft(event.target.value)}
                onBlur={applyImageSize}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyImageSize();
                  }
                }}
                className="h-7 w-[4.5rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
              />
              <span className="text-[10px] text-faint">x</span>
              <input
                type="number"
                aria-label="Tinggi gambar"
                title="Tinggi gambar (px)"
                min={16}
                max={2000}
                placeholder="Tinggi"
                value={imgHeightDraft}
                disabled={!editor}
                onChange={(event) => setImgHeightDraft(event.target.value)}
                onBlur={applyImageSize}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyImageSize();
                  }
                }}
                className="h-7 w-[4.5rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
              />
              <ToolButton
                title="Reset ukuran gambar"
                disabled={!editor}
                onClick={resetImageSize}
              >
                <Eraser className="h-3.5 w-3.5" />
                <span className="text-[11px]">Reset</span>
              </ToolButton>

              <ToolbarDivider />

              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Putar & balik
              </span>
              <ToolButton
                title="Putar 90 derajat ke kiri"
                disabled={!editor}
                onClick={() =>
                  updateImage({ rotate: normalizeRotation((state?.imageRotate ?? 0) - 90) })
                }
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Putar 90 derajat ke kanan"
                disabled={!editor}
                onClick={() =>
                  updateImage({ rotate: normalizeRotation((state?.imageRotate ?? 0) + 90) })
                }
              >
                <RotateCw className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Balik horizontal"
                active={state?.imageFlipH}
                disabled={!editor}
                onClick={() => updateImage({ flipH: !state?.imageFlipH })}
              >
                <FlipHorizontal2 className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Balik vertikal"
                active={state?.imageFlipV}
                disabled={!editor}
                onClick={() => updateImage({ flipV: !state?.imageFlipV })}
              >
                <FlipVertical2 className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Gaya
              </span>
              <select
                aria-label="Bingkai gambar"
                title="Bingkai gambar"
                value={state?.imageBorder ?? "none"}
                disabled={!editor}
                onChange={(event) => updateImage({ border: event.target.value })}
                className="h-7 rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
              >
                <option value="none">Tanpa bingkai</option>
                <option value="thin">Bingkai tipis</option>
                <option value="medium">Bingkai sedang</option>
                <option value="thick">Bingkai tebal</option>
              </select>
              <ToolButton
                title="Sudut membulat"
                active={state?.imageRounded}
                disabled={!editor}
                onClick={() => updateImage({ rounded: !state?.imageRounded })}
              >
                <span className="text-[11px]">Membulat</span>
              </ToolButton>
              <ToolButton
                title="Bayangan gambar"
                active={state?.imageShadow}
                disabled={!editor}
                onClick={() => updateImage({ shadow: !state?.imageShadow })}
              >
                <span className="text-[11px]">Bayangan</span>
              </ToolButton>

              <ToolbarDivider />

              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Transparansi
              </span>
              <input
                type="range"
                aria-label="Transparansi gambar"
                title="Transparansi gambar"
                min={10}
                max={100}
                step={5}
                value={state?.imageOpacity ?? 100}
                disabled={!editor}
                onChange={(event) => updateImage({ opacity: Number(event.target.value) })}
                className="h-7 w-24 accent-[#0075de] disabled:opacity-40"
              />
              <span className="w-9 text-[10px] text-muted">{state?.imageOpacity ?? 100}%</span>

              <ToolbarDivider />

              <ToolButton title="Teks alternatif gambar" disabled={!editor} onClick={setImageAlt}>
                <CaseSensitive className="h-3.5 w-3.5" />
                <span className="text-[11px]">Alt</span>
              </ToolButton>
              <label
                title="Ganti gambar"
                className="flex h-7 cursor-pointer items-center justify-center gap-1 rounded-[4px] px-1.5 text-muted transition-colors hover:bg-warm hover:text-ink"
              >
                <Replace className="h-3.5 w-3.5" />
                <span className="text-[11px]">Ganti</span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={!editor}
                  className="sr-only"
                  onChange={onReplaceImageFile}
                />
              </label>
              <ToolButton
                title="Hapus gambar"
                disabled={!editor}
                onClick={() => editor?.chain().focus().deleteSelection().run()}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Hapus gambar</span>
              </ToolButton>
            </div>
          ) : tab === "variable" ? (
            <div
              id="rte-panel-variable"
              role="tabpanel"
              aria-labelledby="rte-tab-variable"
              className="flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
            >
              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Data global
              </span>
              <select
                aria-label="Pilih tabel data"
                title="Pilih tabel data"
                value={activeTableId ?? ""}
                disabled={!editor || (dataTables ?? []).length === 0}
                onChange={(event) => setFocusedTableId(event.target.value || null)}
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
                  <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                    Baris
                  </span>
                  <ToolButton
                    title="Baris sebelumnya"
                    disabled={!editor || activeRowCount <= 0 || activeRowIndex <= 0}
                    onClick={() => shiftRow(activeTable.id, -1)}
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
                      !editor || activeRowCount <= 0 || activeRowIndex >= activeRowCount - 1
                    }
                    onClick={() => shiftRow(activeTable.id, 1)}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </ToolButton>

                  <ToolbarDivider />
                  <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                    Sisipkan
                  </span>
                  <select
                    aria-label="Sisipkan field data"
                    title="Sisipkan field data"
                    value=""
                    disabled={!editor || activeTable.fields.length === 0}
                    onChange={(event) => {
                      const field = activeTable.fields.find(
                        (item) => item.name === event.target.value,
                      );
                      if (field) insertVariable(activeTable, field);
                    }}
                    className="h-7 max-w-[11rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
                  >
                    <option value="">Pilih field…</option>
                    {activeTable.fields.map((field) => (
                      <option key={field.name} value={field.name}>
                        {field.label}
                      </option>
                    ))}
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
              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Baris
              </span>
              <ToolButton
                title="Sisipkan baris di atas"
                disabled={!editor}
                onClick={() => editor?.chain().focus().addRowBefore().run()}
              >
                <ArrowUpToLine className="h-3.5 w-3.5" />
                <span className="text-[11px]">Di atas</span>
              </ToolButton>
              <ToolButton
                title="Sisipkan baris di bawah"
                disabled={!editor}
                onClick={() => editor?.chain().focus().addRowAfter().run()}
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span className="text-[11px]">Di bawah</span>
              </ToolButton>
              <ToolButton
                title="Hapus baris"
                disabled={!editor}
                onClick={() => editor?.chain().focus().deleteRow().run()}
              >
                <Rows3 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Hapus baris</span>
              </ToolButton>

              <ToolbarDivider />

              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Kolom
              </span>
              <ToolButton
                title="Sisipkan kolom di kiri"
                disabled={!editor}
                onClick={() => editor?.chain().focus().addColumnBefore().run()}
              >
                <ArrowLeftToLine className="h-3.5 w-3.5" />
                <span className="text-[11px]">Di kiri</span>
              </ToolButton>
              <ToolButton
                title="Sisipkan kolom di kanan"
                disabled={!editor}
                onClick={() => editor?.chain().focus().addColumnAfter().run()}
              >
                <ArrowRightToLine className="h-3.5 w-3.5" />
                <span className="text-[11px]">Di kanan</span>
              </ToolButton>
              <ToolButton
                title="Hapus kolom"
                disabled={!editor}
                onClick={() => editor?.chain().focus().deleteColumn().run()}
              >
                <Columns3 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Hapus kolom</span>
              </ToolButton>

              <ToolbarDivider />

              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Sel
              </span>
              <ToolButton
                title="Gabung sel"
                disabled={!editor || !state?.canMergeCells}
                onClick={() => editor?.chain().focus().mergeCells().run()}
              >
                <Merge className="h-3.5 w-3.5" />
                <span className="text-[11px]">Gabung</span>
              </ToolButton>
              <ToolButton
                title="Pisah sel"
                disabled={!editor}
                onClick={() => editor?.chain().focus().splitCell().run()}
              >
                <Split className="h-3.5 w-3.5" />
                <span className="text-[11px]">Pisah</span>
              </ToolButton>

              <ToolbarDivider />

              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Judul
              </span>
              <ToolButton
                title="Jadikan / batalkan baris judul"
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleHeaderRow().run()}
              >
                <PanelTop className="h-3.5 w-3.5" />
                <span className="text-[11px]">Baris judul</span>
              </ToolButton>
              <ToolButton
                title="Jadikan / batalkan kolom judul"
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleHeaderColumn().run()}
              >
                <PanelLeft className="h-3.5 w-3.5" />
                <span className="text-[11px]">Kolom judul</span>
              </ToolButton>
              <ToolButton
                title="Jadikan / batalkan sel judul"
                active={state?.headerCell}
                disabled={!editor}
                onClick={() => editor?.chain().focus().toggleHeaderCell().run()}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Sel judul</span>
              </ToolButton>

              <ToolbarDivider />

              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Perataan sel
              </span>
              <ToolButton
                title="Rata kiri sel"
                active={state?.cellAlign === "left"}
                disabled={!editor}
                onClick={() =>
                  editor?.chain().focus().setCellAttribute("align", "left").run()
                }
              >
                <AlignLeft className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata tengah sel"
                active={state?.cellAlign === "center"}
                disabled={!editor}
                onClick={() =>
                  editor?.chain().focus().setCellAttribute("align", "center").run()
                }
              >
                <AlignCenter className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kanan sel"
                active={state?.cellAlign === "right"}
                disabled={!editor}
                onClick={() =>
                  editor?.chain().focus().setCellAttribute("align", "right").run()
                }
              >
                <AlignRight className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Rata kiri-kanan sel"
                active={state?.cellAlign === "justify"}
                disabled={!editor}
                onClick={() =>
                  editor?.chain().focus().setCellAttribute("align", "justify").run()
                }
              >
                <AlignJustify className="h-3.5 w-3.5" />
              </ToolButton>

              <ToolbarDivider />

              <ToolButton
                title="Hapus tabel"
                disabled={!editor}
                onClick={() => editor?.chain().focus().deleteTable().run()}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="text-[11px]">Hapus tabel</span>
              </ToolButton>
            </div>
          )}
        </div>
      ) : null}

      {variant === "page" ? (
        <div className="min-h-0 flex-1 overflow-y-auto bg-warm-deep/50 px-4 py-6 sm:px-8">
          <EditorContent editor={editor} />
        </div>
      ) : (
        <EditorContent editor={editor} />
      )}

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

      <RightDrawer
        open={variableDrawerOpen}
        onClose={() => setVariableDrawerOpen(false)}
        title="Data Global Table"
        subtitle="Koneksi tabel dan perpindahan baris"
        actions={
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setDrawerView("connections")}
              className={cn(
                "h-7 flex-1 rounded-[4px] px-2 text-[11px] font-medium transition-colors",
                drawerView === "connections"
                  ? "bg-brand text-white"
                  : "bg-warm text-muted hover:text-ink",
              )}
            >
              Koneksi component
            </button>
            <button
              type="button"
              onClick={() => setDrawerView("all")}
              className={cn(
                "h-7 flex-1 rounded-[4px] px-2 text-[11px] font-medium transition-colors",
                drawerView === "all"
                  ? "bg-brand text-white"
                  : "bg-warm text-muted hover:text-ink",
              )}
            >
              Semua tabel
            </button>
          </div>
        }
        footer={
          activeTable ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={activeRowCount <= 0 || activeRowIndex <= 0}
                onClick={() => shiftRow(activeTable.id, -1)}
                className="h-7 rounded-[4px] border border-line bg-canvas px-2 text-[11px] font-medium text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
              >
                Mundur
              </button>
              <span className="min-w-0 flex-1 truncate text-center text-[11px] text-muted">
                {activeTable.name} · Baris {activeRowCount > 0 ? activeRowIndex + 1 : 0} /{" "}
                {activeRowCount}
              </span>
              <button
                type="button"
                disabled={activeRowCount <= 0 || activeRowIndex >= activeRowCount - 1}
                onClick={() => shiftRow(activeTable.id, 1)}
                className="h-7 rounded-[4px] border border-line bg-canvas px-2 text-[11px] font-medium text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
              >
                Maju
              </button>
            </div>
          ) : null
        }
      >
        {drawerView === "connections" ? (
          connections.length === 0 ? (
            <DrawerEmpty>
              Belum ada data global yang disisipkan. Pilih tabel di tab Variabel atau klik kanan di
              konten untuk menyisipkan data.
            </DrawerEmpty>
          ) : (
            <div className="py-1">
              <p className="px-3.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Koneksi tabel di component
              </p>
              {connections.map((connection) => {
                const table = tableById.get(connection.tableId);
                if (!table) return null;
                return renderTableCard(table, connection.fieldPaths);
              })}
            </div>
          )
        ) : (dataTables ?? []).length === 0 ? (
          <DrawerEmpty>Belum ada global table.</DrawerEmpty>
        ) : (
          <div className="py-1">
            <p className="px-3.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
              Semua tabel global
            </p>
            {(dataTables ?? []).map((table) => renderTableCard(table, undefined, true))}
          </div>
        )}
      </RightDrawer>

      {contextMenu && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={contextMenuRef}
              style={{
                top: contextMenu.top,
                left: contextMenu.left,
                zIndex: POPOVER_Z_INDEX + 1,
              }}
              className="animate-fade fixed max-h-[70vh] w-[17rem] overflow-y-auto rounded-[6px] border border-line bg-canvas p-2 shadow-float"
            >
              <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
                Sisipkan data global
              </p>
              {(dataTables ?? []).length === 0 ? (
                <p className="px-1 py-1 text-[11px] text-muted">Belum ada global table.</p>
              ) : (
                (dataTables ?? []).map((table) => {
                  const expanded = contextTableId === table.id;
                  return (
                    <div key={table.id}>
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setContextTableId(expanded ? null : table.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-[4px] px-1.5 py-1 text-left text-[12px] text-ink transition-colors hover:bg-warm"
                      >
                        <span className="truncate">{table.name}</span>
                        <span className="shrink-0 text-[10px] text-faint">
                          {table.records.length} baris {expanded ? "▴" : "▾"}
                        </span>
                      </button>
                      {expanded ? (
                        <div className="mb-1 ml-1 flex flex-wrap gap-1 border-l border-line py-1 pl-2 pr-1">
                          {table.fields.length === 0 ? (
                            <span className="text-[10.5px] text-faint">Tabel tanpa field.</span>
                          ) : (
                            table.fields.map((field) => (
                              <button
                                key={field.name}
                                type="button"
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => insertVariable(table, field)}
                                className="rounded-[4px] border border-line bg-canvas px-1.5 py-0.5 text-[10.5px] text-muted transition-colors hover:border-brand/40 hover:bg-brand-soft hover:text-brand"
                              >
                                {field.label}
                              </button>
                            ))
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}

              {components && components.length > 0 ? (
                <>
                  <div className="my-1.5 h-px bg-line" />
                  <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
                    Sisipkan component
                  </p>
                  {components.map((component) => (
                    <button
                      key={component.id}
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => insertComponent(component)}
                      className="flex w-full items-center justify-between gap-2 rounded-[4px] px-1.5 py-1 text-left text-[12px] text-ink transition-colors hover:bg-warm"
                    >
                      <span className="truncate">{component.name}</span>
                      {component.category ? (
                        <span className="shrink-0 text-[10px] text-faint">
                          {component.category}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
