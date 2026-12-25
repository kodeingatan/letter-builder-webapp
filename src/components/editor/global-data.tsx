"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Node as TiptapNode, type Editor } from "@tiptap/core";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { DrawerEmpty, RightDrawer } from "@/components/ui/drawer";
import type { EditorDataTable, TableFieldOption } from "./types";

export function clampRow(value: number, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, value));
}

interface ResolvedVariable {
  tableId: string;
  tableName: string;
  fieldLabel: string;
  text: string;
  rowIndex: number;
  rowCount: number;
}

/** Shared state for inserted global table variables: tables, active row, listeners. */
export interface VariableStore {
  tables: Map<string, EditorDataTable>;
  rows: Record<string, number>;
  listeners: Set<() => void>;
  setTables: (tables: EditorDataTable[]) => void;
  setRow: (tableId: string, next: number) => void;
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
  findBySlug: (slug: string) => EditorDataTable | undefined;
  tableIdForPath: (path: string) => string;
  resolve: (path: string) => ResolvedVariable;
}

export function createVariableStore(): VariableStore {
  const store: VariableStore = {
    tables: new Map(),
    rows: {},
    listeners: new Set(),
    setTables(tables) {
      store.tables.clear();
      for (const table of tables) store.tables.set(table.id, table);
    },
    setRow(tableId, next) {
      const table = store.tables.get(tableId);
      const count = table?.records.length ?? 0;
      if (!table || count <= 0) return;
      const current = clampRow(store.rows[tableId] ?? 0, count);
      const target = clampRow(next, count);
      if (target === current && store.rows[tableId] !== undefined) return;
      store.rows = { ...store.rows, [tableId]: target };
      store.notify();
    },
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
          tableId: "",
          tableName: "",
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
        tableId: table.id,
        tableName: table.name,
        fieldLabel: meta?.label ?? field,
        text,
        rowIndex,
        rowCount,
      };
    },
  };
  return store;
}

/** Reads the active row per table from the store and re-renders on row change. */
export function useVariableRows(store: VariableStore): Record<string, number> {
  return useSyncExternalStore(
    store.subscribe,
    () => store.rows,
    () => store.rows,
  );
}

export interface TableConnection {
  tableId: string;
  fieldPaths: string[];
}

export function collectTableConnections(
  editor: Editor | null,
  store: VariableStore,
): TableConnection[] {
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

export interface VariableActivatePayload {
  tableId: string;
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
export const VariableRef = TiptapNode.create<VariableNodeOptions>({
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
        requestActivate({ tableId: currentTableId, from: pos });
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

/** Closes a popup on outside click, Escape, scroll or resize. */
export function useDismissOnOutside(
  active: boolean,
  onDismiss: () => void,
  anchors: Array<RefObject<HTMLElement | null>>,
) {
  const latest = useRef({ onDismiss, anchors });
  latest.current = { onDismiss, anchors };
  useEffect(() => {
    if (!active) return;
    const dismiss = () => latest.current.onDismiss();
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (latest.current.anchors.some((ref) => ref.current?.contains(target))) return;
      dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    const onScrollOrResize = () => dismiss();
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
  }, [active]);
}

type RowHandler = {
  rows: Record<string, number>;
  onShiftRow: (tableId: string, delta: number) => void;
  onSetRow: (tableId: string, next: number) => void;
  onInsertField: (table: EditorDataTable, field: TableFieldOption) => void;
};

function StepButton({
  label,
  disabled,
  onClick,
  className,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  className: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-[4px] border border-line text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35",
        className,
      )}
    >
      {children}
    </button>
  );
}

function TableCard({
  table,
  usedPaths,
  showFields,
  focused,
  store,
  onFocus,
  rows,
  onShiftRow,
  onSetRow,
  onInsertField,
}: RowHandler & {
  table: EditorDataTable;
  usedPaths?: string[];
  showFields?: boolean;
  focused: boolean;
  store: VariableStore;
  onFocus: () => void;
}) {
  const count = table.records.length;
  const index = clampRow(rows[table.id] ?? 0, count);
  const row = count > 0 ? table.records[index] ?? {} : {};
  return (
    <div
      className={cn(
        "mx-3.5 my-2 rounded-[6px] border p-2.5",
        focused ? "border-brand/50 bg-brand-soft/50" : "border-line bg-canvas",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onFocus}
          className="truncate text-left text-[12.5px] font-semibold text-ink"
        >
          {table.name}
        </button>
        <span className="shrink-0 text-[10.5px] text-faint">
          {count > 0 ? `Baris ${index + 1} / ${count}` : "Belum ada baris"}
        </span>
      </div>

      <div className="mt-2 flex items-center gap-1">
        <StepButton
          label={`Baris sebelumnya ${table.name}`}
          disabled={count <= 0 || index <= 0}
          onClick={() => onShiftRow(table.id, -1)}
          className="h-7 w-7"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </StepButton>
        <input
          type="range"
          aria-label={`Geser baris ${table.name}`}
          title="Geser baris"
          min={0}
          max={Math.max(0, count - 1)}
          step={1}
          value={index}
          disabled={count <= 0}
          onChange={(event) => onSetRow(table.id, Number(event.target.value))}
          className="h-7 min-w-0 flex-1 accent-[#0075de] disabled:opacity-40"
        />
        <StepButton
          label={`Baris berikutnya ${table.name}`}
          disabled={count <= 0 || index >= count - 1}
          onClick={() => onShiftRow(table.id, 1)}
          className="h-7 w-7"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </StepButton>
      </div>

      {usedPaths && usedPaths.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {usedPaths.map((path) => {
            const info = store.resolve(path);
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
              onClick={() => onInsertField(table, field)}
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
}

export function GlobalDataPopover({
  table,
  tables,
  onPickTable,
  rows,
  onShiftRow,
  onInsertField,
}: Pick<RowHandler, "rows" | "onShiftRow" | "onInsertField"> & {
  table: EditorDataTable | null;
  tables: EditorDataTable[];
  onPickTable: (tableId: string) => void;
}) {
  if (!table) {
    return (
      <>
        <p className="mb-1.5 text-[11px] font-medium text-ink">Sisipkan data global table</p>
        <p className="text-[11px] text-muted">Belum ada global table.</p>
      </>
    );
  }
  const count = table.records.length;
  const index = clampRow(rows[table.id] ?? 0, count);
  const row = count > 0 ? table.records[index] ?? {} : {};
  return (
    <>
      <p className="mb-1.5 text-[11px] font-medium text-ink">Sisipkan data global table</p>
      <select
        aria-label="Pilih tabel data"
        value={table.id}
        onChange={(event) => onPickTable(event.target.value)}
        className="h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
      >
        {tables.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] text-faint">
        <span>{count > 0 ? `Baris ${index + 1} / ${count}` : "Belum ada baris"}</span>
        <div className="flex items-center gap-1">
          <StepButton
            label="Baris sebelumnya"
            disabled={count <= 0 || index <= 0}
            onClick={() => onShiftRow(table.id, -1)}
            className="h-6 w-6"
          >
            <ChevronLeft className="h-3 w-3" />
          </StepButton>
          <StepButton
            label="Baris berikutnya"
            disabled={count <= 0 || index >= count - 1}
            onClick={() => onShiftRow(table.id, 1)}
            className="h-6 w-6"
          >
            <ChevronRight className="h-3 w-3" />
          </StepButton>
        </div>
      </div>
      {table.fields.length === 0 ? (
        <p className="mt-2 text-[11px] text-muted">Tabel ini belum punya field.</p>
      ) : (
        <div className="mt-2 flex max-h-56 flex-wrap gap-1 overflow-y-auto">
          {table.fields.map((field) => (
            <button
              key={field.name}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onInsertField(table, field)}
              title={row[field.name] || field.label}
              className="max-w-full rounded-[5px] border border-line bg-canvas px-2 py-1 text-left text-[11px] text-ink transition-colors hover:border-brand/40 hover:bg-brand-soft"
            >
              <span className="block max-w-[9rem] truncate font-medium">{field.label}</span>
              <span className="block max-w-[9rem] truncate text-[10px] text-faint">
                {row[field.name] || "—"}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function GlobalDataContextMenu({
  top,
  left,
  menuRef,
  tables,
  components,
  expandedTableId,
  onToggleTable,
  onInsertComponent,
  rows,
  onInsertField,
}: Pick<RowHandler, "rows" | "onInsertField"> & {
  top: number;
  left: number;
  menuRef: RefObject<HTMLDivElement | null>;
  tables: EditorDataTable[];
  components?: Array<{ id: string; name: string; category?: string }>;
  expandedTableId: string | null;
  onToggleTable: (tableId: string | null) => void;
  onInsertComponent: (component: { id: string; name: string }) => void;
}) {
  return createPortal(
    <div
      ref={menuRef}
      style={{ top, left, zIndex: 10000 }}
      className="animate-fade fixed max-h-[70vh] w-[17rem] overflow-y-auto rounded-[6px] border border-line bg-canvas p-2 shadow-float"
    >
      <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
        Sisipkan data global
      </p>
      {tables.length === 0 ? (
        <p className="px-1 py-1 text-[11px] text-muted">Belum ada global table.</p>
      ) : (
        tables.map((table) => {
          const expanded = expandedTableId === table.id;
          return (
            <div key={table.id}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onToggleTable(expanded ? null : table.id)}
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
                        onClick={() => onInsertField(table, field)}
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
              onClick={() => onInsertComponent(component)}
              className="flex w-full items-center justify-between gap-2 rounded-[4px] px-1.5 py-1 text-left text-[12px] text-ink transition-colors hover:bg-warm"
            >
              <span className="truncate">{component.name}</span>
              {component.category ? (
                <span className="shrink-0 text-[10px] text-faint">{component.category}</span>
              ) : null}
            </button>
          ))}
        </>
      ) : null}
    </div>,
    document.body,
  );
}

export function GlobalDataDrawer({
  open,
  onClose,
  view,
  onViewChange,
  connections,
  tables,
  store,
  activeTable,
  activeTableId,
  onFocusTable,
  rows,
  onShiftRow,
  onSetRow,
  onInsertField,
}: RowHandler & {
  open: boolean;
  onClose: () => void;
  view: "connections" | "all";
  onViewChange: (view: "connections" | "all") => void;
  connections: TableConnection[];
  tables: EditorDataTable[];
  store: VariableStore;
  activeTable: EditorDataTable | null;
  activeTableId: string | null;
  onFocusTable: (tableId: string) => void;
}) {
  const tableById = new Map(tables.map((table) => [table.id, table]));
  const activeCount = activeTable?.records.length ?? 0;
  const activeIndex = activeTable ? clampRow(rows[activeTable.id] ?? 0, activeCount) : 0;
  return (
    <RightDrawer
      open={open}
      onClose={onClose}
      title="Data Global Table"
      subtitle="Koneksi tabel dan perpindahan baris"
      actions={
        <div className="flex items-center gap-1">
          {(["connections", "all"] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onViewChange(item)}
              className={cn(
                "h-7 flex-1 rounded-[4px] px-2 text-[11px] font-medium transition-colors",
                view === item ? "bg-brand text-white" : "bg-warm text-muted hover:text-ink",
              )}
            >
              {item === "connections" ? "Koneksi component" : "Semua tabel"}
            </button>
          ))}
        </div>
      }
      footer={
        activeTable ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={activeCount <= 0 || activeIndex <= 0}
              onClick={() => onShiftRow(activeTable.id, -1)}
              className="h-7 rounded-[4px] border border-line bg-canvas px-2 text-[11px] font-medium text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
            >
              Mundur
            </button>
            <span className="min-w-0 flex-1 truncate text-center text-[11px] text-muted">
              {activeTable.name} · Baris {activeCount > 0 ? activeIndex + 1 : 0} / {activeCount}
            </span>
            <button
              type="button"
              disabled={activeCount <= 0 || activeIndex >= activeCount - 1}
              onClick={() => onShiftRow(activeTable.id, 1)}
              className="h-7 rounded-[4px] border border-line bg-canvas px-2 text-[11px] font-medium text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
            >
              Maju
            </button>
          </div>
        ) : null
      }
    >
      {view === "connections" ? (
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
              return (
                <TableCard
                  key={table.id}
                  table={table}
                  usedPaths={connection.fieldPaths}
                  focused={activeTableId === table.id}
                  store={store}
                  onFocus={() => onFocusTable(table.id)}
                  rows={rows}
                  onShiftRow={onShiftRow}
                  onSetRow={onSetRow}
                  onInsertField={onInsertField}
                />
              );
            })}
          </div>
        )
      ) : tables.length === 0 ? (
        <DrawerEmpty>Belum ada global table.</DrawerEmpty>
      ) : (
        <div className="py-1">
          <p className="px-3.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
            Semua tabel global
          </p>
          {tables.map((table) => (
            <TableCard
              key={table.id}
              table={table}
              showFields
              focused={activeTableId === table.id}
              store={store}
              onFocus={() => onFocusTable(table.id)}
              rows={rows}
              onShiftRow={onShiftRow}
              onSetRow={onSetRow}
              onInsertField={onInsertField}
            />
          ))}
        </div>
      )}
    </RightDrawer>
  );
}
