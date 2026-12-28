"use client";

import { useRef, useState, type ReactNode } from "react";
import { mergeAttributes, Node as TiptapNode, type Editor } from "@tiptap/core";
import { DOMSerializer, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import {
  ArrowUpDown,
  Database,
  Eye,
  Filter,
  Plus,
  Repeat,
  Settings2,
  Trash2,
  Unlink,
} from "lucide-react";
import { useDismissOnOutside } from "./global-data";
import { cn } from "@/lib/utils";
import { escapeHtml } from "@/lib/documents/blocks";
import { renderRichText } from "@/lib/documents/engine";
import { parseLoopFilter } from "@/lib/documents/loop-filter";
import type { Condition, RenderContext, RenderRecord } from "@/lib/documents/types";
import { Dialog } from "@/components/ui/dialog";
import type { EditorDataTable, TableFieldOption } from "./types";

export type LoopFormat = "table" | "list" | "custom";
export type LoopMarker = "bullet" | "number";
export type LoopFilterMode = "include" | "exclude";

export interface LoopAttrs {
  tableId: string;
  slug: string;
  tableName: string;
  format: LoopFormat;
  marker: LoopMarker;
  numbering: boolean;
  numberStart: number;
  filter: Condition[];
  filterMatch: "all" | "any";
  filterMode: LoopFilterMode;
  orderBy: string;
  orderDir: "asc" | "desc";
  emptyText: string;
}

export const LOOP_OPERATORS: Array<{ value: string; label: string }> = [
  { value: "eq", label: "sama dengan" },
  { value: "neq", label: "tidak sama dengan" },
  { value: "contains", label: "mengandung" },
  { value: "notContains", label: "tidak mengandung" },
  { value: "gt", label: "lebih besar" },
  { value: "gte", label: "lebih besar / sama" },
  { value: "lt", label: "lebih kecil" },
  { value: "lte", label: "lebih kecil / sama" },
  { value: "empty", label: "kosong" },
  { value: "notEmpty", label: "tidak kosong" },
];

interface LoopBlockOptions {
  getTables: () => EditorDataTable[];
}

/** Render context with every table row, used only for the editor preview. */
export function createLoopPreviewContext(tables: EditorDataTable[]): RenderContext {
  const sources: Record<string, RenderRecord[]> = {};
  const sourceAliases: Record<string, string> = {};
  for (const table of tables) {
    sourceAliases[table.id] = table.slug;
    sources[table.id] = table.records.map((row, index) => {
      const record: Record<string, unknown> = { ...row };
      for (const field of table.fields) {
        if (!field.relation) continue;
        const related = table.relationRows?.[field.name]?.[index];
        if (related) record[field.name] = { __text: row[field.name] ?? "", ...related };
      }
      return record as RenderRecord;
    });
  }
  return { letter: {}, record: {}, aliases: {}, sources, sourceAliases };
}

const LOOP_DOM_ATTRS: Array<[string, string]> = [
  ["tableId", "data-table-id"],
  ["slug", "data-slug"],
  ["tableName", "data-table-name"],
  ["format", "data-format"],
  ["marker", "data-marker"],
  ["numbering", "data-numbering"],
  ["numberStart", "data-number-start"],
  ["orderBy", "data-order-by"],
  ["orderDir", "data-order-dir"],
  ["emptyText", "data-empty"],
];

/** Renders one loop node with all table rows, without editor markers. */
export function renderLoopNodeHtml(
  node: ProseMirrorNode,
  schema: Schema,
  tables: EditorDataTable[],
): string {
  const serializer = DOMSerializer.fromSchema(schema);
  const serialized = serializer.serializeNode(node) as HTMLElement;
  return renderRichText(serialized.outerHTML, createLoopPreviewContext(tables)).trim();
}

/**
 * Loop wrapper saved inside rich text: repeats its content for every row of a
 * global table when the document is rendered. The inner content is normal
 * editable rich text (table, list, or any custom format); a read-only preview
 * below it shows the result for all rows and the active filter.
 */
export const LoopBlock = TiptapNode.create<LoopBlockOptions>({
  name: "loopBlock",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  selectable: true,
  addOptions() {
    return { getTables: () => [] };
  },
  addAttributes() {
    return {
      tableId: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-table-id") ?? "",
        renderHTML: (attributes) =>
          attributes.tableId ? { "data-table-id": attributes.tableId } : {},
      },
      slug: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-slug") ?? "",
        renderHTML: (attributes) =>
          attributes.slug ? { "data-slug": attributes.slug } : {},
      },
      tableName: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-table-name") ?? "",
        renderHTML: (attributes) =>
          attributes.tableName ? { "data-table-name": attributes.tableName } : {},
      },
      format: {
        default: "custom" as LoopFormat,
        parseHTML: (element) => {
          const value = element.getAttribute("data-format");
          return value === "table" || value === "list" ? value : "custom";
        },
        renderHTML: (attributes) => ({ "data-format": attributes.format ?? "custom" }),
      },
      marker: {
        default: "bullet" as LoopMarker,
        parseHTML: (element) =>
          element.getAttribute("data-marker") === "number" ? "number" : "bullet",
        renderHTML: (attributes) => ({ "data-marker": attributes.marker ?? "bullet" }),
      },
      filter: {
        default: [] as Condition[],
        parseHTML: (element) => parseLoopFilter(element.getAttribute("data-filter")),
        renderHTML: (attributes) => {
          const list = Array.isArray(attributes.filter) ? attributes.filter : [];
          if (list.length === 0) return {};
          try {
            return { "data-filter": JSON.stringify(list) };
          } catch {
            return {};
          }
        },
      },
      filterMatch: {
        default: "all" as "all" | "any",
        parseHTML: (element) =>
          element.getAttribute("data-filter-match") === "any" ? "any" : "all",
        renderHTML: (attributes) => ({
          "data-filter-match": attributes.filterMatch === "any" ? "any" : "all",
        }),
      },
      filterMode: {
        default: "include" as LoopFilterMode,
        parseHTML: (element) =>
          element.getAttribute("data-filter-mode") === "exclude" ? "exclude" : "include",
        renderHTML: (attributes) => ({
          "data-filter-mode": attributes.filterMode === "exclude" ? "exclude" : "include",
        }),
      },
      orderBy: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-order-by") ?? "",
        renderHTML: (attributes) =>
          attributes.orderBy ? { "data-order-by": attributes.orderBy } : {},
      },
      orderDir: {
        default: "asc" as "asc" | "desc",
        parseHTML: (element) =>
          element.getAttribute("data-order-dir") === "desc" ? "desc" : "asc",
        renderHTML: (attributes) => ({
          "data-order-dir": attributes.orderDir === "desc" ? "desc" : "asc",
        }),
      },
      numbering: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-numbering") === "true",
        renderHTML: (attributes) => ({ "data-numbering": attributes.numbering ? "true" : "false" }),
      },
      numberStart: {
        default: 1,
        parseHTML: (element) => {
          const value = Number(element.getAttribute("data-number-start"));
          return Number.isFinite(value) && value >= 1 ? Math.round(value) : 1;
        },
        renderHTML: (attributes) => ({
          "data-number-start": String(attributes.numberStart ?? 1),
        }),
      },
      emptyText: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-empty") ?? "",
        renderHTML: (attributes) =>
          attributes.emptyText ? { "data-empty": attributes.emptyText } : {},
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-rte-loop]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        class: "rte-loop-block",
        "data-rte-loop": "1",
      }),
      0,
    ];
  },
  addNodeView() {
    const getTables = this.options.getTables;
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("div");
      dom.className = "rte-loop-block";
      dom.setAttribute("data-rte-loop", "1");
      const contentDOM = document.createElement("div");
      contentDOM.className = "rte-loop-template";
      const preview = document.createElement("div");
      preview.className = "rte-loop-preview";
      preview.setAttribute("contenteditable", "true");
      preview.setAttribute("aria-label", "Pratinjau loop, dapat diedit");
      dom.append(contentDOM, preview);

      const serializer = DOMSerializer.fromSchema(editor.schema);
      let tables = getTables();
      let context = createLoopPreviewContext(tables);
      let lastTemplateHtml = "";
      let lastTables = tables;

      const previewFocused = () => preview.contains(document.activeElement);

      const loopAtPos = (): { pos: number; node: ProseMirrorNode } | null => {
        const pos = getPos();
        if (typeof pos !== "number") return null;
        const node = editor.state.doc.nodeAt(pos);
        return node && node.type.name === "loopBlock" ? { pos, node } : null;
      };

      const syncDomAttrs = (attrs: Record<string, unknown>) => {
        for (const [key, attr] of LOOP_DOM_ATTRS) {
          const raw = attrs[key];
          const value =
            raw === true ? "true" : raw === false || raw == null ? "" : String(raw);
          if (value !== "") dom.setAttribute(attr, value);
          else dom.removeAttribute(attr);
        }
      };

      /** Wraps every static text node with a source index so edits in the
       *  preview can be written back to the loop template. */
      const markTemplateText = (serialized: HTMLElement): string => {
        const walker = document.createTreeWalker(serialized, NodeFilter.SHOW_TEXT);
        const texts: Text[] = [];
        let current: Node | null;
        while ((current = walker.nextNode())) {
          const text = current as Text;
          if (text.parentElement?.closest("[data-rte-variable]")) continue;
          texts.push(text);
        }
        texts.forEach((text, index) => {
          const span = document.createElement("span");
          span.setAttribute("data-loop-src", String(index));
          text.parentNode?.replaceChild(span, text);
          span.appendChild(text);
        });
        return serialized.outerHTML;
      };

      const render = (current: typeof node, force = false) => {
        const attrs = current.attrs as Record<string, unknown>;
        syncDomAttrs(attrs);
        const latestTables = getTables();
        if (latestTables !== tables) {
          tables = latestTables;
          context = createLoopPreviewContext(tables);
        }
        const serialized = serializer.serializeNode(current) as HTMLElement;
        const templateHtml = serialized.outerHTML;
        // Serialized HTML already contains every attribute.
        if (!force && templateHtml === lastTemplateHtml && lastTables === latestTables) {
          return;
        }
        lastTemplateHtml = templateHtml;
        lastTables = latestTables;
        const html = renderRichText(markTemplateText(serialized), context).trim();
        preview.innerHTML =
          html || '<p class="rte-loop-preview-empty">Tidak ada data untuk ditampilkan.</p>';
        preview
          .querySelectorAll("[data-rte-variable]")
          .forEach((element) => element.setAttribute("contenteditable", "false"));
      };

      /** Writes edited preview text back into the matching template text node. */
      const handlePreviewInput = (event: Event) => {
        if (!editor.isEditable) return;
        const target = event.target as HTMLElement | null;
        const source = target?.closest("[data-loop-src]") as HTMLElement | null;
        if (!source) return;
        const index = Number(source.getAttribute("data-loop-src"));
        if (!Number.isInteger(index) || index < 0) return;
        const found = loopAtPos();
        if (!found) return;
        const textNodes: Array<{ pos: number; node: ProseMirrorNode }> = [];
        editor.state.doc.descendants((child, childPos) => {
          if (childPos < found.pos + 1 || childPos >= found.pos + found.node.nodeSize - 1) return;
          if (child.isText) textNodes.push({ pos: childPos, node: child });
          return true;
        });
        const targetText = textNodes[index];
        if (!targetText) return;
        const nextText = source.textContent ?? "";
        if (nextText === targetText.node.text) return;
        const { schema, tr } = editor.state;
        tr.replaceWith(
          targetText.pos,
          targetText.pos + targetText.node.nodeSize,
          nextText ? schema.text(nextText, targetText.node.marks) : [],
        );
        if (tr.docChanged) editor.view.dispatch(tr);
      };

      preview.addEventListener("input", handlePreviewInput);
      preview.addEventListener("keydown", (event) => {
        if (event.key === "Enter") event.preventDefault();
      });
      preview.addEventListener("focusout", () => {
        window.setTimeout(() => {
          if (previewFocused()) return;
          const current = loopAtPos()?.node;
          if (current) render(current, true);
        }, 0);
      });

      const onEditorUpdate = () => {
        if (previewFocused()) return;
        const current = loopAtPos()?.node;
        if (current) render(current);
      };
      editor.on("update", onEditorUpdate);

      render(node, true);

      return {
        dom,
        contentDOM,
        update: (updated) => {
          if (updated.type.name !== "loopBlock") return false;
          if (previewFocused()) {
            syncDomAttrs(updated.attrs as Record<string, unknown>);
            return true;
          }
          render(updated);
          return true;
        },
        stopEvent: (event) => {
          const target = event.target as Node | null;
          return Boolean(target && preview.contains(target));
        },
        ignoreMutation: (mutation) => {
          const target = mutation.target as Node;
          if (target === dom) return true;
          return target !== contentDOM && !contentDOM.contains(target);
        },
        destroy: () => {
          editor.off("update", onEditorUpdate);
        },
      };
    };
  },
});

export function readLoopAttrs(raw: Record<string, unknown>): LoopAttrs {
  const rawStart = Number(raw.numberStart);
  return {
    tableId: typeof raw.tableId === "string" ? raw.tableId : "",
    slug: typeof raw.slug === "string" ? raw.slug : "",
    tableName: typeof raw.tableName === "string" ? raw.tableName : "",
    format: raw.format === "table" || raw.format === "list" ? raw.format : "custom",
    marker: raw.marker === "number" ? "number" : "bullet",
    numbering: raw.numbering === true,
    numberStart: Number.isFinite(rawStart) && rawStart >= 1 ? Math.round(rawStart) : 1,
    filter: Array.isArray(raw.filter) ? (raw.filter as Condition[]) : [],
    filterMatch: raw.filterMatch === "any" ? "any" : "all",
    filterMode: raw.filterMode === "exclude" ? "exclude" : "include",
    orderBy: typeof raw.orderBy === "string" ? raw.orderBy : "",
    orderDir: raw.orderDir === "desc" ? "desc" : "asc",
    emptyText: typeof raw.emptyText === "string" ? raw.emptyText : "",
  };
}

export function findLoopAtSelection(
  editor: Editor,
): { pos: number; node: ProseMirrorNode } | null {
  const selection = editor.state.selection;
  if (selection instanceof NodeSelection && selection.node.type.name === "loopBlock") {
    return { pos: selection.from, node: selection.node };
  }
  const $from = selection.$from;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === "loopBlock") {
      return { pos: $from.before(depth), node };
    }
  }
  return null;
}

export function updateLoopAttrs(editor: Editor, patch: Partial<LoopAttrs>): void {
  const found = findLoopAtSelection(editor);
  if (!found) return;
  const tr = editor.state.tr.setNodeMarkup(found.pos, undefined, {
    ...found.node.attrs,
    ...patch,
  });
  editor.view.dispatch(tr);
}

export function unwrapLoop(editor: Editor): void {
  const found = findLoopAtSelection(editor);
  if (!found) return;
  const content = found.node.content.toJSON() as unknown[];
  if (content.length === 0) {
    editor.chain().focus().deleteRange({ from: found.pos, to: found.pos + found.node.nodeSize }).run();
    return;
  }
  editor
    .chain()
    .focus()
    .insertContentAt({ from: found.pos, to: found.pos + found.node.nodeSize }, content as never)
    .run();
}

export function deleteLoop(editor: Editor): void {
  const found = findLoopAtSelection(editor);
  if (!found) return;
  editor.chain().focus().deleteRange({ from: found.pos, to: found.pos + found.node.nodeSize }).run();
}

function variableHtml(path: string, connectionId?: string): string {
  const safe = escapeHtml(path);
  return `<span data-rte-variable="${safe}" data-path="${safe}"${
    connectionId ? ` data-connection-id="${escapeHtml(connectionId)}"` : ""
  }>{{${safe}}}</span>`;
}

function loopAttrsHtml(attrs: LoopAttrs, connectionId?: string): string {
  const list: Array<[string, string | null]> = [
    ["data-rte-loop", "1"],
    ["class", "rte-loop-block"],
    ["data-table-id", attrs.tableId],
    ["data-slug", attrs.slug],
    ["data-table-name", attrs.tableName],
    ["data-format", attrs.format],
    ["data-marker", attrs.marker],
    ["data-numbering", attrs.numbering ? "true" : null],
    ["data-number-start", attrs.numbering ? String(attrs.numberStart) : null],
    ["data-filter", attrs.filter.length > 0 ? JSON.stringify(attrs.filter) : null],
    ["data-filter-match", attrs.filterMatch],
    ["data-filter-mode", attrs.filterMode],
    ["data-order-by", attrs.orderBy || null],
    ["data-order-dir", attrs.orderBy ? attrs.orderDir : null],
    ["data-empty", attrs.emptyText || null],
    ["data-connection-id", connectionId || null],
  ];
  return list
    .filter((entry): entry is [string, string] => entry[1] !== null && entry[1] !== "")
    .map(([name, value]) => `${name}="${escapeHtml(value)}"`)
    .join(" ");
}

/** Builds HTML for a new loop with a starter format the admin can edit. */
export function buildLoopHtml(
  attrs: LoopAttrs,
  table: EditorDataTable,
  fields: TableFieldOption[],
  connectionId?: string,
): string {
  const vars = fields.map((field) => variableHtml(`${table.slug}.${field.name}`, connectionId));
  const open = `<div ${loopAttrsHtml(attrs, connectionId)}>`;
  if (attrs.format === "table") {
    const numberHeader = attrs.numbering ? `<th><p>No</p></th>` : "";
    const numberCell = attrs.numbering
      ? `<td><p>${variableHtml(`${table.slug}._number`, connectionId)}</p></td>`
      : "";
    const header = fields
      .map((field) => `<th><p>${escapeHtml(field.label)}</p></th>`)
      .join("");
    const row = vars.map((item) => `<td><p>${item}</p></td>`).join("");
    return `${open}<table><tbody><tr>${numberHeader}${header}</tr><tr>${numberCell}${row}</tr></tbody></table></div>`;
  }
  if (attrs.format === "list") {
    const tag = attrs.marker === "number" ? "ol" : "ul";
    return `${open}<${tag}><li><p>${vars.join(" · ")}</p></li></${tag}></div>`;
  }
  return `${open}<p>${vars.join(" ")}</p></div>`;
}

/* ------------------------------------------------------------- UI building blocks */

const fieldClass =
  "h-7 rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40";

function FilterEditor({
  fields,
  conditions,
  mode,
  match,
  onChange,
}: {
  fields: TableFieldOption[];
  conditions: Condition[];
  mode: LoopFilterMode;
  match: "all" | "any";
  onChange: (next: { conditions: Condition[]; mode: LoopFilterMode; match: "all" | "any" }) => void;
}) {
  const update = (index: number, patch: Partial<Condition>) => {
    onChange({
      conditions: conditions.map((item, i) => (i === index ? { ...item, ...patch } : item)),
      mode,
      match,
    });
  };
  return (
    <div className="flex flex-col gap-1.5 rounded-[5px] border border-line bg-warm/30 p-2">
      <div className="flex items-center gap-1">
        <select
          aria-label="Mode kondisi data"
          title="Mode kondisi data"
          value={mode}
          onChange={(event) =>
            onChange({ conditions, mode: event.target.value === "exclude" ? "exclude" : "include", match })
          }
          className={cn(fieldClass, "min-w-0 flex-1")}
        >
          <option value="include">Tampilkan baris yang cocok</option>
          <option value="exclude">Sembunyikan baris yang cocok</option>
        </select>
        <select
          aria-label="Gabungan kondisi"
          title="Gabungan kondisi"
          value={match}
          onChange={(event) =>
            onChange({ conditions, mode, match: event.target.value === "any" ? "any" : "all" })
          }
          className={cn(fieldClass, "shrink-0")}
        >
          <option value="all">Semua (DAN)</option>
          <option value="any">Salah satu (ATAU)</option>
        </select>
      </div>
      {conditions.map((condition, index) => (
        <div key={index} className="flex items-center gap-1">
          <select
            aria-label={`Field kondisi ${index + 1}`}
            value={condition.field}
            onChange={(event) => update(index, { field: event.target.value })}
            className={cn(fieldClass, "min-w-0 flex-1")}
          >
            {fields.map((field) => (
              <option key={field.name} value={field.name}>
                {field.label}
              </option>
            ))}
          </select>
          <select
            aria-label={`Operator kondisi ${index + 1}`}
            value={condition.operator}
            onChange={(event) =>
              update(index, { operator: event.target.value as Condition["operator"] })
            }
            className={cn(fieldClass, "shrink-0")}
          >
            {LOOP_OPERATORS.map((operator) => (
              <option key={operator.value} value={operator.value}>
                {operator.label}
              </option>
            ))}
          </select>
          {condition.operator !== "empty" && condition.operator !== "notEmpty" ? (
            <input
              type="text"
              aria-label={`Nilai kondisi ${index + 1}`}
              value={condition.value}
              onChange={(event) => update(index, { value: event.target.value.slice(0, 200) })}
              className={cn(fieldClass, "w-[4.5rem] shrink-0")}
            />
          ) : null}
          <button
            type="button"
            aria-label={`Hapus kondisi ${index + 1}`}
            title="Hapus kondisi"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() =>
              onChange({
                conditions: conditions.filter((_, i) => i !== index),
                mode,
                match,
              })
            }
            className="flex h-7 w-6 shrink-0 items-center justify-center rounded-[4px] text-muted transition-colors hover:bg-warm hover:text-danger"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        disabled={fields.length === 0}
        onClick={() =>
          onChange({
            conditions: [
              ...conditions,
              { field: fields[0]?.name ?? "", operator: "neq", value: "" },
            ],
            mode,
            match,
          })
        }
        className="flex h-6 w-fit items-center gap-1 rounded-[4px] border border-line bg-canvas px-1.5 text-[10.5px] text-muted transition-colors hover:border-brand/40 hover:text-brand disabled:opacity-40"
      >
        <Plus className="h-3 w-3" />
        Tambah kondisi
      </button>
    </div>
  );
}

function OrderEditor({
  fields,
  orderBy,
  orderDir,
  onChange,
  className,
}: {
  fields: TableFieldOption[];
  orderBy: string;
  orderDir: "asc" | "desc";
  onChange: (next: { orderBy: string; orderDir: "asc" | "desc" }) => void;
  className?: string;
}) {
  const hasField = fields.some((field) => field.name === orderBy);
  return (
    <div className={cn("flex items-center gap-1", className)}>
      <select
        aria-label="Urutkan loop berdasarkan kolom"
        title="Urutkan berdasarkan kolom"
        value={orderBy}
        onChange={(event) => onChange({ orderBy: event.target.value, orderDir })}
        className={cn(fieldClass, "min-w-0 flex-1")}
      >
        <option value="">Tanpa urutan</option>
        {orderBy && !hasField ? <option value={orderBy}>{orderBy}</option> : null}
        {fields.map((field) => (
          <option key={field.name} value={field.name}>
            Urut: {field.label}
          </option>
        ))}
      </select>
      <select
        aria-label="Arah urutan loop"
        title="Arah urutan"
        value={orderDir}
        disabled={!orderBy}
        onChange={(event) =>
          onChange({ orderBy, orderDir: event.target.value === "desc" ? "desc" : "asc" })
        }
        className={cn(fieldClass, "shrink-0")}
      >
        <option value="asc">Naik (A-Z, 1-9)</option>
        <option value="desc">Turun (Z-A, 9-1)</option>
      </select>
    </div>
  );
}

/** Popover content to insert a new loop from the Beranda toolbar. */
export function LoopInsertPopover({
  tables,
  connections,
  onInsert,
}: {
  tables: EditorDataTable[];
  connections?: Array<{ id: string; tableId: string; name: string }>;
  onInsert: (payload: {
    table: EditorDataTable;
    attrs: LoopAttrs;
    fields: TableFieldOption[];
    connectionId?: string;
  }) => void;
}) {
  const [tableId, setTableId] = useState<string>(tables[0]?.id ?? "");
  const [format, setFormat] = useState<LoopFormat>("table");
  const [marker, setMarker] = useState<LoopMarker>("bullet");
  const [numbering, setNumbering] = useState(false);
  const [numberStart, setNumberStart] = useState(1);
  const [excluded, setExcluded] = useState<Record<string, boolean>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [mode, setMode] = useState<LoopFilterMode>("include");
  const [match, setMatch] = useState<"all" | "any">("all");
  const [orderBy, setOrderBy] = useState("");
  const [orderDir, setOrderDir] = useState<"asc" | "desc">("asc");
  const [emptyText, setEmptyText] = useState("");

  const table = tables.find((item) => item.id === tableId) ?? tables[0] ?? null;
  if (!table) {
    return <p className="text-[11px] text-muted">Belum ada global table.</p>;
  }
  const fields = table.fields;
  const selected = fields.filter((field) => !excluded[field.name]);
  const connection = connections?.find((item) => item.tableId === table.id);

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[11px] font-medium text-ink">Sisipkan loop data</p>
      <label className="flex items-center gap-1.5 text-[10.5px] text-muted">
        <span className="w-14 shrink-0">Tabel</span>
        <select
          aria-label="Tabel loop"
          value={table.id}
          onChange={(event) => {
            setTableId(event.target.value);
            setExcluded({});
            setConditions([]);
            setOrderBy("");
          }}
          className={cn(fieldClass, "min-w-0 flex-1")}
        >
          {tables.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} ({item.records.length} baris)
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5 text-[10.5px] text-muted">
        <span className="w-14 shrink-0">Format</span>
        <select
          aria-label="Format tampilan loop"
          value={format}
          onChange={(event) => setFormat(event.target.value as LoopFormat)}
          className={cn(fieldClass, "min-w-0 flex-1")}
        >
          <option value="table">Tabel (header + baris)</option>
          <option value="list">List</option>
          <option value="custom">Format sendiri</option>
        </select>
      </label>
      {format === "list" ? (
        <label className="flex items-center gap-1.5 text-[10.5px] text-muted">
          <span className="w-14 shrink-0">Marker</span>
          <select
            aria-label="Marker list"
            value={marker}
            onChange={(event) => setMarker(event.target.value === "number" ? "number" : "bullet")}
            className={cn(fieldClass, "min-w-0 flex-1")}
          >
            <option value="bullet">Bullet (•)</option>
            <option value="number">Nomor (1, 2, 3)</option>
          </select>
        </label>
      ) : null}
      <div className="flex items-center gap-2 text-[10.5px] text-muted">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={numbering}
            onChange={(event) => setNumbering(event.target.checked)}
            className="h-3 w-3 accent-[#0075de]"
          />
          Penomoran otomatis
        </label>
        {numbering ? (
          <label className="flex items-center gap-1">
            <span>Mulai</span>
            <input
              type="number"
              min={1}
              max={9999}
              aria-label="Nomor mulai"
              value={numberStart}
              onChange={(event) =>
                setNumberStart(Math.max(1, Math.min(9999, Number(event.target.value) || 1)))
              }
              className={cn(fieldClass, "w-[3.5rem]")}
            />
          </label>
        ) : null}
      </div>
      {numbering && format === "table" ? (
        <p className="text-[10px] text-faint">Kolom "No" ditambahkan di awal tabel.</p>
      ) : null}

      <div>
        <p className="mb-1 text-[10.5px] text-muted">Field yang ditampilkan</p>
        <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto overscroll-contain">
          {fields.length === 0 ? (
            <span className="text-[10.5px] text-faint">Tabel ini belum punya field.</span>
          ) : (
            fields.map((field) => {
              const checked = !excluded[field.name];
              return (
                <label
                  key={field.name}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[10.5px]",
                    checked
                      ? "border-brand/40 bg-brand-soft text-brand"
                      : "border-line bg-canvas text-muted",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) =>
                      setExcluded((current) => ({
                        ...current,
                        [field.name]: !event.target.checked,
                      }))
                    }
                    className="h-3 w-3 accent-[#0075de]"
                  />
                  {field.label}
                </label>
              );
            })
          )}
        </div>
      </div>

      <div>
        <p className="mb-1 text-[10.5px] text-muted">Kondisi data</p>
        <FilterEditor
          fields={fields}
          conditions={conditions}
          mode={mode}
          match={match}
          onChange={(next) => {
            setConditions(next.conditions);
            setMode(next.mode);
            setMatch(next.match);
          }}
        />
      </div>

      <div>
        <p className="mb-1 text-[10.5px] text-muted">Urutan data</p>
        <OrderEditor
          fields={fields}
          orderBy={orderBy}
          orderDir={orderDir}
          onChange={(next) => {
            setOrderBy(next.orderBy);
            setOrderDir(next.orderDir);
          }}
        />
      </div>

      <input
        type="text"
        aria-label="Teks jika data kosong"
        placeholder="Teks jika data kosong (opsional)"
        value={emptyText}
        onChange={(event) => setEmptyText(event.target.value.slice(0, 200))}
        className={cn(fieldClass, "w-full")}
      />

      <button
        type="button"
        disabled={selected.length === 0}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() =>
          onInsert({
            table,
            fields: selected,
            connectionId: connection?.id,
            attrs: {
              tableId: table.id,
              slug: table.slug,
              tableName: table.name,
              format,
              marker,
              numbering,
              numberStart,
              filter: conditions.filter((item) => item.field),
              filterMatch: match,
              filterMode: mode,
              orderBy,
              orderDir,
              emptyText: emptyText.trim(),
            },
          })
        }
        className="mt-0.5 flex h-7 w-full items-center justify-center gap-1 rounded-[4px] bg-brand text-[11px] font-medium text-white transition-colors hover:bg-brand-strong disabled:opacity-40"
      >
        <Repeat className="h-3 w-3" />
        Sisipkan loop
      </button>
      {selected.length === 0 ? (
        <p className="text-[10px] text-faint">Pilih minimal satu field.</p>
      ) : null}
    </div>
  );
}

function LoopIconButton({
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
  onClick?: () => void;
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
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border transition-colors disabled:opacity-40",
        active
          ? "border-brand/40 bg-brand-soft text-brand"
          : danger
            ? "border-transparent text-muted hover:border-danger/40 hover:bg-warm hover:text-danger"
            : "border-transparent text-muted hover:bg-warm hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

/** Contextual "Loop" tab toolbar shown while a loop block is active. */
export function LoopPanel({
  tables,
  loop,
  onUpdate,
  onUnwrap,
  onDelete,
  onInsertField,
  onPreview,
}: {
  tables: EditorDataTable[];
  loop: LoopAttrs;
  onUpdate: (patch: Partial<LoopAttrs>) => void;
  onUnwrap: () => void;
  onDelete: () => void;
  onInsertField: (table: EditorDataTable, field: TableFieldOption, relationColumn?: string) => void;
  onPreview?: () => void;
}) {
  const table = tables.find((item) => item.id === loop.tableId) ?? null;
  const fields = table?.fields ?? [];
  const [open, setOpen] = useState<"data" | "order" | "filter" | "field" | null>(null);
  const dataRef = useRef<HTMLDivElement>(null);
  const orderRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const toggle = (key: "data" | "order" | "filter" | "field") =>
    setOpen((current) => (current === key ? null : key));
  useDismissOnOutside(open === "data", () => setOpen(null), [dataRef]);
  useDismissOnOutside(open === "order", () => setOpen(null), [orderRef]);
  useDismissOnOutside(open === "filter", () => setOpen(null), [filterRef]);
  useDismissOnOutside(open === "field", () => setOpen(null), [fieldRef]);
  const popoverClass =
    "animate-fade absolute left-0 top-full z-50 mt-1 rounded-[6px] border border-line bg-canvas p-2.5 shadow-float";
  const labelClass = "flex flex-col gap-1 text-[10.5px] text-muted";
  const selectClass = cn(fieldClass, "w-full");
  return (
    <div
      id="rte-panel-loop"
      role="tabpanel"
      aria-labelledby="rte-tab-loop"
      className="relative flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2"
    >

      <div ref={dataRef} className="relative">
        <LoopIconButton
          title="Sumber data dan format loop"
          active={open === "data"}
          onClick={() => toggle("data")}
        >
          <Database className="h-3.5 w-3.5" />
        </LoopIconButton>
        {open === "data" ? (
          <div className={cn(popoverClass, "w-[16rem]")}>
            <p className="mb-2 text-[11px] font-semibold text-ink">Sumber data dan format</p>
            <div className="flex flex-col gap-2">
              <label className={labelClass}>
                Tabel sumber
                <select
                  aria-label="Sumber tabel loop"
                  title="Sumber tabel loop"
                  value={loop.tableId}
                  onChange={(event) => {
                    const next = tables.find((item) => item.id === event.target.value);
                    if (!next) return;
                    onUpdate({
                      tableId: next.id,
                      slug: next.slug,
                      tableName: next.name,
                      filter: loop.filter.filter((item) =>
                        next.fields.some((field) => field.name === item.field),
                      ),
                      orderBy: next.fields.some((field) => field.name === loop.orderBy)
                        ? loop.orderBy
                        : "",
                    });
                  }}
                  className={selectClass}
                >
                  {!table ? <option value={loop.tableId}>{loop.tableName || "Tabel"}</option> : null}
                  {tables.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                Format tampilan
                <select
                  aria-label="Format tampilan loop"
                  title="Format tampilan loop"
                  value={loop.format}
                  onChange={(event) => onUpdate({ format: event.target.value as LoopFormat })}
                  className={selectClass}
                >
                  <option value="table">Tabel</option>
                  <option value="list">List</option>
                  <option value="custom">Format sendiri</option>
                </select>
              </label>
              {loop.format === "list" ? (
                <label className={labelClass}>
                  Marker list
                  <select
                    aria-label="Marker list loop"
                    title="Marker list loop"
                    value={loop.marker}
                    onChange={(event) =>
                      onUpdate({ marker: event.target.value === "number" ? "number" : "bullet" })
                    }
                    className={selectClass}
                  >
                    <option value="bullet">Bullet (•)</option>
                    <option value="number">Nomor (1, 2)</option>
                  </select>
                </label>
              ) : null}
              <div className="flex items-center gap-2 text-[10.5px] text-muted">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    aria-label="Penomoran otomatis"
                    title="Penomoran otomatis"
                    checked={loop.numbering}
                    onChange={(event) => onUpdate({ numbering: event.target.checked })}
                    className="h-3 w-3 accent-[#0075de]"
                  />
                  Penomoran otomatis
                </label>
                {loop.numbering ? (
                  <label className="flex items-center gap-1">
                    Mulai
                    <input
                      type="number"
                      min={1}
                      max={9999}
                      aria-label="Nomor mulai"
                      title="Nomor mulai"
                      value={loop.numberStart}
                      onChange={(event) =>
                        onUpdate({
                          numberStart: Math.max(1, Math.min(9999, Number(event.target.value) || 1)),
                        })
                      }
                      className={cn(fieldClass, "w-[3.5rem]")}
                    />
                  </label>
                ) : null}
              </div>
              <label className={labelClass}>
                Teks jika data kosong
                <input
                  type="text"
                  aria-label="Teks jika data kosong"
                  title="Teks jika data kosong"
                  placeholder="Jika kosong…"
                  value={loop.emptyText}
                  onChange={(event) => onUpdate({ emptyText: event.target.value.slice(0, 200) })}
                  className={cn(fieldClass, "w-full")}
                />
              </label>
            </div>
          </div>
        ) : null}
      </div>

      <div ref={fieldRef} className="relative">
        <LoopIconButton
          title="Sisipkan field data ke dalam loop"
          active={open === "field"}
          disabled={!table || fields.length === 0}
          onClick={() => toggle("field")}
        >
          <Plus className="h-3.5 w-3.5" />
        </LoopIconButton>
        {open === "field" ? (
          <div className={cn(popoverClass, "w-[15rem]")}>
            <p className="mb-2 text-[11px] font-semibold text-ink">Sisipkan field</p>
            <select
              aria-label="Sisipkan field loop"
              title="Sisipkan field data ke dalam loop"
              value=""
              disabled={!table || fields.length === 0}
              onChange={(event) => {
                const raw = event.target.value;
                if (!raw || !table) return;
                const [fieldName, column] = raw.split("::");
                if (fieldName === "_number") {
                  onInsertField(table, { name: "_number", label: "Nomor urut", type: "number" });
                  return;
                }
                const field = fields.find((item) => item.name === fieldName);
                if (field) onInsertField(table, field, column);
              }}
              className={cn(fieldClass, "w-full")}
            >
              <option value="">Sisipkan field…</option>
              <option value="_number">Nomor urut</option>
              {fields.flatMap((field) =>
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
                      </option>
                    ],
              )}
            </select>
          </div>
        ) : null}
      </div>

      <div ref={orderRef} className="relative">
        <LoopIconButton
          title="Urutan data loop"
          active={open === "order" || Boolean(loop.orderBy)}
          onClick={() => toggle("order")}
        >
          <ArrowUpDown className="h-3.5 w-3.5" />
        </LoopIconButton>
        {open === "order" ? (
          <div className={cn(popoverClass, "w-[17rem]")}>
            <p className="mb-2 text-[11px] font-semibold text-ink">Urutan data</p>
            <OrderEditor
              fields={fields}
              orderBy={loop.orderBy}
              orderDir={loop.orderDir}
              onChange={onUpdate}
            />
          </div>
        ) : null}
      </div>

      <div ref={filterRef} className="relative">
        <LoopIconButton
          title={
            loop.filter.length > 0
              ? `Kondisi data (${loop.filter.length} kondisi aktif)`
              : "Kondisi data"
          }
          active={open === "filter" || loop.filter.length > 0}
          onClick={() => toggle("filter")}
        >
          <Filter className="h-3.5 w-3.5" />
        </LoopIconButton>
        {open === "filter" ? (
          <div className={cn(popoverClass, "w-[24rem] max-w-[calc(100vw-2rem)]")}>
            <p className="mb-2 text-[11px] font-semibold text-ink">Kondisi data</p>
            <FilterEditor
              fields={fields}
              conditions={loop.filter}
              mode={loop.filterMode}
              match={loop.filterMatch}
              onChange={(next) =>
                onUpdate({
                  filter: next.conditions,
                  filterMode: next.mode,
                  filterMatch: next.match,
                })
              }
            />
          </div>
        ) : null}
      </div>

      <ToolbarDivider />

      {onPreview ? (
        <LoopIconButton title="Pratinjau hasil render loop saja" onClick={onPreview}>
          <Eye className="h-3.5 w-3.5" />
        </LoopIconButton>
      ) : null}
      <LoopIconButton title="Lepas loop, isi tetap ada" onClick={onUnwrap}>
        <Unlink className="h-3.5 w-3.5" />
      </LoopIconButton>
      <LoopIconButton title="Hapus loop beserta isinya" danger onClick={onDelete}>
        <Trash2 className="h-3.5 w-3.5" />
      </LoopIconButton>
    </div>
  );
}

function ToolbarDivider() {
  return <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden />;
}

/** Dialog to wrap the selected block(s) into a loop using the same format. */
export function LoopWrapDialog({
  open,
  tables,
  initial,
  onConfirm,
  onClose,
}: {
  open: boolean;
  tables: EditorDataTable[];
  initial: { tableId: string; format: LoopFormat; marker: LoopMarker } | null;
  onConfirm: (payload: {
    table: EditorDataTable;
    attrs: Omit<LoopAttrs, "tableId" | "slug" | "tableName">;
  }) => void;
  onClose: () => void;
}) {
  const [tableId, setTableId] = useState(initial?.tableId ?? tables[0]?.id ?? "");
  const [format, setFormat] = useState<LoopFormat>(initial?.format ?? "custom");
  const [marker, setMarker] = useState<LoopMarker>(initial?.marker ?? "bullet");
  const [numbering, setNumbering] = useState(false);
  const [numberStart, setNumberStart] = useState(1);
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [mode, setMode] = useState<LoopFilterMode>("include");
  const [match, setMatch] = useState<"all" | "any">("all");
  const [orderBy, setOrderBy] = useState("");
  const [orderDir, setOrderDir] = useState<"asc" | "desc">("asc");
  const [emptyText, setEmptyText] = useState("");
  const [lastInitial, setLastInitial] = useState(initial);
  if (initial !== lastInitial) {
    setLastInitial(initial);
    if (initial) {
      setTableId(initial.tableId || tables[0]?.id || "");
      setFormat(initial.format);
      setMarker(initial.marker);
    }
    setNumbering(false);
    setNumberStart(1);
    setConditions([]);
    setMode("include");
    setMatch("all");
    setOrderBy("");
    setOrderDir("asc");
    setEmptyText("");
  }
  const table = tables.find((item) => item.id === tableId) ?? tables[0] ?? null;
  const fields = table?.fields ?? [];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Loop dari blok terpilih"
      description="Blok yang dipilih diulang untuk setiap baris tabel dengan format yang sama."
      size="sm"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[5px] border border-line bg-canvas px-3 text-[12px] text-muted transition-colors hover:bg-warm hover:text-ink"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!table}
            onClick={() => {
              if (!table) return;
              onConfirm({
                table,
                attrs: {
                  format,
                  marker,
                  numbering,
                  numberStart,
                  filter: conditions.filter((item) => item.field),
                  filterMatch: match,
                  filterMode: mode,
                  orderBy,
                  orderDir,
                  emptyText: emptyText.trim(),
                },
              });
            }}
            className="flex h-8 items-center gap-1 rounded-[5px] bg-brand px-3 text-[12px] font-medium text-white transition-colors hover:bg-brand-strong disabled:opacity-40"
          >
            <Repeat className="h-3.5 w-3.5" />
            Buat loop
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5">
        <label className="flex flex-col gap-1 text-[11px] text-muted">
          Tabel sumber data
          <select
            aria-label="Tabel sumber loop"
            value={tableId}
            onChange={(event) => {
              setTableId(event.target.value);
              setConditions([]);
              setOrderBy("");
            }}
            className={fieldClass}
          >
            {tables.length === 0 ? <option value="">Belum ada tabel</option> : null}
            {tables.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.records.length} baris)
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex flex-col gap-1 text-[11px] text-muted">
            Format
            <select
              aria-label="Format loop"
              value={format}
              onChange={(event) => setFormat(event.target.value as LoopFormat)}
              className={fieldClass}
            >
              <option value="table">Tabel</option>
              <option value="list">List</option>
              <option value="custom">Format sendiri</option>
            </select>
          </label>
          {format === "list" ? (
            <label className="flex flex-col gap-1 text-[11px] text-muted">
              Marker
              <select
                aria-label="Marker list"
                value={marker}
                onChange={(event) =>
                  setMarker(event.target.value === "number" ? "number" : "bullet")
                }
                className={fieldClass}
              >
                <option value="bullet">Bullet (•)</option>
                <option value="number">Nomor (1, 2)</option>
              </select>
            </label>
          ) : null}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-muted">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={numbering}
              onChange={(event) => setNumbering(event.target.checked)}
              className="h-3.5 w-3.5 accent-[#0075de]"
            />
            Penomoran otomatis
          </label>
          {numbering ? (
            <label className="flex items-center gap-1">
              Mulai
              <input
                type="number"
                min={1}
                max={9999}
                value={numberStart}
                onChange={(event) =>
                  setNumberStart(Math.max(1, Math.min(9999, Number(event.target.value) || 1)))
                }
                className={cn(fieldClass, "w-[4rem]")}
              />
            </label>
          ) : null}
        </div>
        {numbering ? (
          <p className="text-[10.5px] text-faint">
            Sisipkan field "Nomor urut" di tab Loop untuk menampilkan nomor di dalam blok.
          </p>
        ) : null}
        <div>
          <p className="mb-1 text-[11px] text-muted">Kondisi data</p>
          <FilterEditor
            fields={fields}
            conditions={conditions}
            mode={mode}
            match={match}
            onChange={(next) => {
              setConditions(next.conditions);
              setMode(next.mode);
              setMatch(next.match);
            }}
          />
        </div>
        <div>
          <p className="mb-1 text-[11px] text-muted">Urutan data</p>
          <OrderEditor
            fields={fields}
            orderBy={orderBy}
            orderDir={orderDir}
            onChange={(next) => {
              setOrderBy(next.orderBy);
              setOrderDir(next.orderDir);
            }}
          />
        </div>
        <label className="flex flex-col gap-1 text-[11px] text-muted">
          Teks jika data kosong
          <input
            type="text"
            value={emptyText}
            onChange={(event) => setEmptyText(event.target.value.slice(0, 200))}
            className={fieldClass}
          />
        </label>
      </div>
    </Dialog>
  );
}
