"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Node as TiptapNode, type Editor } from "@tiptap/core";
import { ChevronLeft, ChevronRight, Repeat } from "lucide-react";
import { cn } from "@/lib/utils";
import { DrawerEmpty, RightDrawer } from "@/components/ui/drawer";
import type {
  EditorConnection,
  EditorDataTable,
  TableFieldOption,
} from "./types";

export type { EditorConnection };

export function clampRow(value: number, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, value));
}

export const LEGACY_CONNECTION_PREFIX = "legacy:";

export function createConnectionId(): string {
  return `conn_${Math.random().toString(36).slice(2, 10)}`;
}

const NAME_SUFFIXES = ["Utama", "Pendukung", "Tambahan", "Cadangan", "Khusus", "Ringkas"];

/** Relevant random default name, e.g. "Pegawai Pendukung". */
export function defaultConnectionName(
  tableName: string,
  existing: EditorConnection[],
): string {
  const base = `${tableName} ${NAME_SUFFIXES[Math.floor(Math.random() * NAME_SUFFIXES.length)]}`;
  if (!existing.some((connection) => connection.name === base)) return base;
  return `${base} ${Math.floor(10 + Math.random() * 90)}`;
}

export function legacyConnection(table: EditorDataTable): EditorConnection {
  return { id: `${LEGACY_CONNECTION_PREFIX}${table.id}`, name: table.name, tableId: table.id };
}

interface ResolvedVariable {
  tableId: string;
  tableName: string;
  connectionId: string;
  connectionName: string;
  fieldLabel: string;
  text: string;
  rowIndex: number;
  rowCount: number;
}

/** Shared state for inserted global table variables: tables, connections, rows. */
export interface VariableStore {
  tables: Map<string, EditorDataTable>;
  connections: EditorConnection[];
  rows: Record<string, number>;
  listeners: Set<() => void>;
  setTables: (tables: EditorDataTable[]) => void;
  setConnections: (connections: EditorConnection[]) => void;
  setRow: (rowKey: string, next: number) => void;
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
  findBySlug: (slug: string) => EditorDataTable | undefined;
  tableIdForPath: (path: string) => string;
  tableForRowKey: (rowKey: string) => EditorDataTable | undefined;
  connectionForTable: (tableId: string) => EditorConnection | undefined;
  rowKeyFor: (
    path: string,
    connectionId?: string,
  ) => { rowKey: string; table?: EditorDataTable; connection?: EditorConnection };
  resolve: (path: string, connectionId?: string) => ResolvedVariable;
}

function resolveTableForRowKey(store: VariableStore, rowKey: string): EditorDataTable | undefined {
  const connection = store.connections.find((item) => item.id === rowKey);
  if (connection) return store.tables.get(connection.tableId);
  if (rowKey.startsWith(LEGACY_CONNECTION_PREFIX)) {
    return store.tables.get(rowKey.slice(LEGACY_CONNECTION_PREFIX.length));
  }
  return store.tables.get(rowKey);
}

export function createVariableStore(): VariableStore {
  const store: VariableStore = {
    tables: new Map(),
    connections: [],
    rows: {},
    listeners: new Set(),
    setTables(tables) {
      store.tables.clear();
      for (const table of tables) store.tables.set(table.id, table);
    },
    setConnections(connections) {
      store.connections = connections;
    },
    setRow(rowKey, next) {
      const table = resolveTableForRowKey(store, rowKey);
      const count = table?.records.length ?? 0;
      if (!table || count <= 0) return;
      const current = clampRow(store.rows[rowKey] ?? 0, count);
      const target = clampRow(next, count);
      if (target === current && store.rows[rowKey] !== undefined) return;
      store.rows = { ...store.rows, [rowKey]: target };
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
    tableForRowKey(rowKey) {
      return resolveTableForRowKey(store, rowKey);
    },
    connectionForTable(tableId) {
      return store.connections.find((connection) => connection.tableId === tableId);
    },
    rowKeyFor(path, connectionId) {
      const segments = path.split(".");
      const table = segments.length >= 2 ? store.findBySlug(segments[0]) : undefined;
      if (!table) return { rowKey: "", table: undefined, connection: undefined };
      const connection =
        (connectionId
          ? store.connections.find(
              (item) => item.id === connectionId && item.tableId === table.id,
            )
          : undefined) ?? store.connections.find((item) => item.tableId === table.id);
      return {
        rowKey: connection?.id ?? `${LEGACY_CONNECTION_PREFIX}${table.id}`,
        table,
        connection,
      };
    },
    resolve(path, connectionId) {
      const segments = path.split(".");
      const table = segments.length >= 2 ? store.findBySlug(segments[0]) : undefined;
      const field = segments.length >= 2 ? segments[1] : path;
      const column = segments.length >= 3 ? segments.slice(2).join(".") : "";
      if (!table) {
        return {
          tableId: "",
          tableName: "",
          connectionId: "",
          connectionName: "",
          fieldLabel: field,
          text: `{{${path}}}`,
          rowIndex: 0,
          rowCount: 0,
        };
      }
      const connection =
        (connectionId
          ? store.connections.find(
              (item) => item.id === connectionId && item.tableId === table.id,
            )
          : undefined) ?? store.connections.find((item) => item.tableId === table.id);
      const rowKey = connection?.id ?? `${LEGACY_CONNECTION_PREFIX}${table.id}`;
      const meta = table.fields.find((item) => item.name === field);
      const rowCount = table.records.length;
      const rowIndex = clampRow(store.rows[rowKey] ?? 0, rowCount);
      let fieldLabel = meta?.label ?? field;
      let text = "—";
      if (column) {
        const columnLabel =
          meta?.relation?.columns.find((item) => item.name === column)?.label ?? column;
        fieldLabel = `${fieldLabel} · ${columnLabel}`;
        const related = table.relationRows?.[field]?.[rowIndex]?.[column];
        if (related != null && related !== "") text = related;
      } else {
        const raw = rowCount > 0 ? table.records[rowIndex]?.[field] : undefined;
        if (raw != null && raw !== "") text = String(raw);
      }
      return {
        tableId: table.id,
        tableName: table.name,
        connectionId: connection?.id ?? `${LEGACY_CONNECTION_PREFIX}${table.id}`,
        connectionName: connection?.name ?? table.name,
        fieldLabel,
        text,
        rowIndex,
        rowCount,
      };
    },
  };
  return store;
}

/** Reads the active row per connection from the store and re-renders on change. */
export function useVariableRows(store: VariableStore): Record<string, number> {
  return useSyncExternalStore(
    store.subscribe,
    () => store.rows,
    () => store.rows,
  );
}

export interface ConnectionEntry {
  connection: EditorConnection;
  paths: string[];
}

export function collectConnectionUsage(
  editor: Editor | null,
  store: VariableStore,
): ConnectionEntry[] {
  if (!editor) {
    return store.connections.map((connection) => ({ connection, paths: [] }));
  }
  const entries = new Map<string, ConnectionEntry>();
  for (const connection of store.connections) {
    entries.set(connection.id, { connection, paths: [] });
  }
  editor.state.doc.descendants((node) => {
    if (node.type.name !== "variableRef") return;
    const path = String(node.attrs.path ?? "");
    const connectionId = String(node.attrs.connectionId ?? "");
    const resolved = store.rowKeyFor(path, connectionId);
    if (!resolved.table) return;
    const connection =
      resolved.connection ?? legacyConnection(resolved.table);
    const entry = entries.get(connection.id) ?? { connection, paths: [] };
    if (!entry.paths.includes(path)) entry.paths.push(path);
    entries.set(connection.id, entry);
  });
  return Array.from(entries.values());
}

export interface VariableActivatePayload {
  tableId: string;
  connectionId: string;
  from: number;
}

interface VariableNodeOptions {
  store: VariableStore;
  requestActivate: (payload: VariableActivatePayload) => void;
  requestHover: (payload: { tableId: string; connectionId: string }) => void;
  requestLeave: () => void;
}

/**
 * Inline variable token for global table data. Saved HTML keeps the
 * `{{path}}` text, so the render engine resolves it per record. A relation
 * column is stored as a third path segment (`table.relation.column`).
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
      connectionId: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-connection-id") ?? "",
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-rte-variable]" }];
  },
  renderHTML({ node }) {
    const path = String(node.attrs.path ?? "");
    const connectionId = String(node.attrs.connectionId ?? "");
    return [
      "span",
      {
        class: "rte-variable",
        "data-rte-variable": path,
        "data-path": path,
        ...(connectionId ? { "data-connection-id": connectionId } : {}),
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
      let currentConnectionId = "";

      const render = (current: typeof node) => {
        currentNode = current;
        const path = String(current.attrs.path ?? "");
        const connectionId = String(current.attrs.connectionId ?? "");
        const info = store.resolve(path, connectionId);
        currentTableId = info.tableId;
        currentConnectionId = info.connectionId;
        dom.setAttribute("data-path", path);
        dom.setAttribute("data-table-id", info.tableId);
        if (info.connectionId) dom.setAttribute("data-connection-id", info.connectionId);
        dom.setAttribute(
          "data-label",
          info.tableName ? `${info.connectionName} · ${info.fieldLabel}` : path,
        );
        dom.setAttribute(
          "title",
          info.tableName
            ? `${info.connectionName} · ${info.fieldLabel}${
                info.rowCount ? ` (baris ${info.rowIndex + 1}/${info.rowCount})` : ""
              }`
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
        requestActivate({ tableId: currentTableId, connectionId: currentConnectionId, from: pos });
      };
      const onMouseEnter = () => {
        if (currentTableId) {
          requestHover({ tableId: currentTableId, connectionId: currentConnectionId });
        }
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
    // Scroll inside the popup (e.g. a long table list) must not close it.
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && latest.current.anchors.some((ref) => ref.current?.contains(target))) return;
      dismiss();
    };
    const onResize = () => dismiss();
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [active]);
}

type RowHandler = {
  rows: Record<string, number>;
  onShiftRow: (rowKey: string, delta: number) => void;
  onSetRow: (rowKey: string, next: number) => void;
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
  connection,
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
  connection: EditorConnection;
  table: EditorDataTable;
  usedPaths?: string[];
  showFields?: boolean;
  focused: boolean;
  store: VariableStore;
  onFocus: () => void;
  onInsertField: (connection: EditorConnection, table: EditorDataTable, field: TableFieldOption) => void;
}) {
  const count = table.records.length;
  const index = clampRow(rows[connection.id] ?? 0, count);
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
          className="min-w-0 truncate text-left text-[12.5px] font-semibold text-ink"
          title={`${connection.name} · ${table.name}`}
        >
          {connection.name}
          {connection.name !== table.name ? (
            <span className="ml-1 text-[10.5px] font-normal text-faint">{table.name}</span>
          ) : null}
        </button>
        <span className="shrink-0 text-[10.5px] text-faint">
          {count > 0 ? `Baris ${index + 1} / ${count}` : "Belum ada baris"}
        </span>
      </div>

      <div className="mt-2 flex items-center gap-1">
        <StepButton
          label={`Baris sebelumnya ${connection.name}`}
          disabled={count <= 0 || index <= 0}
          onClick={() => onShiftRow(connection.id, -1)}
          className="h-7 w-7"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </StepButton>
        <input
          type="range"
          aria-label={`Geser baris ${connection.name}`}
          title="Geser baris"
          min={0}
          max={Math.max(0, count - 1)}
          step={1}
          value={index}
          disabled={count <= 0}
          onChange={(event) => onSetRow(connection.id, Number(event.target.value))}
          className="h-7 min-w-0 flex-1 accent-[#0075de] disabled:opacity-40"
        />
        <StepButton
          label={`Baris berikutnya ${connection.name}`}
          disabled={count <= 0 || index >= count - 1}
          onClick={() => onShiftRow(connection.id, 1)}
          className="h-7 w-7"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </StepButton>
      </div>

      {usedPaths && usedPaths.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {usedPaths.map((path) => {
            const info = store.resolve(path, connection.id);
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
              onClick={() => onInsertField(connection, table, field)}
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

type PopoverStep = "choose" | "existing" | "newTable" | "newName" | "fields";

function BackButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="mb-1.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-muted transition-colors hover:text-ink"
    >
      <ChevronLeft className="h-3 w-3" />
      {label}
    </button>
  );
}

export function GlobalDataPopover({
  tables,
  connections,
  rows,
  onShiftRow,
  onSetRow,
  onInsertField,
  onCreateConnection,
}: {
  tables: EditorDataTable[];
  connections: EditorConnection[];
  onInsertField: (
    connection: EditorConnection,
    table: EditorDataTable,
    field: TableFieldOption,
    relationColumn?: string,
  ) => void;
  onCreateConnection: (table: EditorDataTable, name: string) => EditorConnection;
} & RowHandler) {
  const [step, setStep] = useState<PopoverStep>("choose");
  const [connectionId, setConnectionId] = useState<string | null>(null);
  const [pendingTableId, setPendingTableId] = useState<string | null>(null);
  const [defaultName, setDefaultName] = useState("");
  const [customName, setCustomName] = useState("");
  const [nameEnabled, setNameEnabled] = useState(false);
  const [relationChoice, setRelationChoice] = useState<Record<string, string>>({});

  const tableById = new Map(tables.map((table) => [table.id, table]));
  const validConnections = connections.filter((connection) => tableById.has(connection.tableId));
  const activeConnection =
    validConnections.find((connection) => connection.id === connectionId) ?? null;
  const activeTable = activeConnection ? tableById.get(activeConnection.tableId) ?? null : null;
  const activeIndex =
    activeConnection && activeTable
      ? clampRow(rows[activeConnection.id] ?? 0, activeTable.records.length)
      : 0;
  const pendingTable = pendingTableId ? tableById.get(pendingTableId) ?? null : null;

  const header = (title: string, back?: { label: string; to: PopoverStep }) => (
    <div className="mb-1.5">
      {back ? <BackButton onClick={() => setStep(back.to)} label={back.label} /> : null}
      <p className="text-[11px] font-medium text-ink">{title}</p>
    </div>
  );

  const optionClass =
    "w-full rounded-[5px] border border-line bg-canvas px-2.5 py-2 text-left transition-colors hover:border-brand/40 hover:bg-brand-soft disabled:pointer-events-none disabled:opacity-45";

  if (tables.length === 0) {
    return (
      <>
        {header("Sisipkan data global table")}
        <p className="text-[11px] text-muted">Belum ada global table.</p>
      </>
    );
  }

  if (step === "choose") {
    return (
      <>
        {header("Sisipkan data global table")}
        <p className="mb-2 text-[10.5px] text-muted">
          Pakai koneksi yang sudah terhubung atau buat koneksi baru.
        </p>
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            disabled={validConnections.length === 0}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setStep("existing")}
            className={optionClass}
          >
            <span className="block text-[11.5px] font-medium text-ink">
              Gunakan koneksi yang sudah ada
            </span>
            <span className="block text-[10px] text-faint">
              {validConnections.length > 0
                ? `${validConnections.length} koneksi terhubung`
                : "Belum ada koneksi terhubung"}
            </span>
          </button>
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setStep("newTable")}
            className={optionClass}
          >
            <span className="block text-[11.5px] font-medium text-ink">Buat koneksi baru</span>
            <span className="block text-[10px] text-faint">
              Hubungkan tabel baru atau tabel yang sama dengan nama lain
            </span>
          </button>
        </div>
      </>
    );
  }

  if (step === "existing") {
    return (
      <>
        {header("Pilih koneksi", { label: "Kembali", to: "choose" })}
        <div className="flex flex-col gap-1">
          {validConnections.map((connection) => {
            const table = tableById.get(connection.tableId)!;
            return (
              <button
                key={connection.id}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setConnectionId(connection.id);
                  setStep("fields");
                }}
                className={optionClass}
              >
                <span className="block truncate text-[11.5px] font-medium text-ink">
                  {connection.name}
                </span>
                <span className="block truncate text-[10px] text-faint">
                  {table.name} · {table.records.length} baris
                </span>
              </button>
            );
          })}
        </div>
      </>
    );
  }

  if (step === "newTable") {
    return (
      <>
        {header("Pilih tabel untuk koneksi baru", { label: "Kembali", to: "choose" })}
        <div className="flex max-h-64 flex-col gap-1 overflow-y-auto overscroll-contain">
          {tables.map((table) => (
            <button
              key={table.id}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setPendingTableId(table.id);
                const generated = defaultConnectionName(table.name, connections);
                setDefaultName(generated);
                setCustomName(generated);
                setNameEnabled(false);
                setStep("newName");
              }}
              className={optionClass}
            >
              <span className="block truncate text-[11.5px] font-medium text-ink">
                {table.name}
              </span>
              <span className="block text-[10px] text-faint">
                {table.fields.length} field · {table.records.length} baris
              </span>
            </button>
          ))}
        </div>
      </>
    );
  }

  if (step === "newName") {
    const finalName = (nameEnabled ? customName.trim() : defaultName) || defaultName;
    return (
      <>
        {header("Nama koneksi", { label: "Pilih tabel lain", to: "newTable" })}
        <p className="mb-1.5 text-[10.5px] text-muted">
          Tabel: <span className="font-medium text-ink">{pendingTable?.name}</span>
        </p>
        <label className="flex items-center justify-between gap-2 rounded-[5px] border border-line bg-warm/40 px-2 py-1.5 text-[11px] text-ink">
          <span>Beri nama koneksi</span>
          <input
            type="checkbox"
            checked={nameEnabled}
            onChange={(event) => setNameEnabled(event.target.checked)}
            className="h-3.5 w-3.5 accent-[#0075de]"
          />
        </label>
        {nameEnabled ? (
          <input
            type="text"
            aria-label="Nama koneksi"
            value={customName}
            autoFocus
            onChange={(event) => setCustomName(event.target.value.slice(0, 80))}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            className="mt-1.5 h-7 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand"
          />
        ) : (
          <p className="mt-1.5 rounded-[4px] border border-dashed border-line px-2 py-1.5 text-[10.5px] text-muted">
            Nama default: <span className="font-medium text-ink">{defaultName}</span>
          </p>
        )}
        <button
          type="button"
          disabled={!pendingTable}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!pendingTable) return;
            const created = onCreateConnection(pendingTable, finalName);
            setConnectionId(created.id);
            setStep("fields");
          }}
          className="mt-2 h-7 w-full rounded-[4px] bg-brand text-[11px] font-medium text-white transition-colors hover:bg-brand-strong disabled:opacity-40"
        >
          Hubungkan & pilih data
        </button>
      </>
    );
  }

  if (!activeConnection || !activeTable) return null;
  const count = activeTable.records.length;
  const row = count > 0 ? activeTable.records[activeIndex] ?? {} : {};

  return (
    <>
      {header("Pilih data", { label: "Ganti koneksi", to: "choose" })}
      <p className="truncate text-[10.5px] text-muted">
        <span className="font-medium text-ink">{activeConnection.name}</span>
        {activeConnection.name !== activeTable.name ? ` · ${activeTable.name}` : ""}
      </p>
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-faint">
        <span>{count > 0 ? `Baris ${activeIndex + 1} / ${count}` : "Belum ada baris"}</span>
        <div className="flex items-center gap-1">
          <StepButton
            label="Baris sebelumnya"
            disabled={count <= 0 || activeIndex <= 0}
            onClick={() => onShiftRow(activeConnection.id, -1)}
            className="h-6 w-6"
          >
            <ChevronLeft className="h-3 w-3" />
          </StepButton>
          <StepButton
            label="Baris berikutnya"
            disabled={count <= 0 || activeIndex >= count - 1}
            onClick={() => onShiftRow(activeConnection.id, 1)}
            className="h-6 w-6"
          >
            <ChevronRight className="h-3 w-3" />
          </StepButton>
        </div>
      </div>
      {activeTable.fields.length === 0 ? (
        <p className="mt-2 text-[11px] text-muted">Tabel ini belum punya field.</p>
      ) : (
        <div className="mt-2 flex max-h-56 flex-col gap-1 overflow-y-auto">
          {activeTable.fields.map((field) => {
            if (field.relation && field.relation.columns.length > 0) {
              const key = `${activeConnection.id}:${field.name}`;
              const selected = relationChoice[key] ?? field.relation.columns[0].name;
              const preview =
                activeTable.relationRows?.[field.name]?.[activeIndex]?.[selected] || "—";
              return (
                <div
                  key={field.name}
                  className="rounded-[5px] border border-line bg-canvas px-2 py-1.5"
                >
                  <p className="truncate text-[11px] font-medium text-ink">{field.label}</p>
                  <p className="text-[10px] text-faint">
                    Relasi: {field.relation.targetTableName} · {preview}
                  </p>
                  <div className="mt-1 flex items-center gap-1">
                    <select
                      aria-label={`Kolom relasi ${field.label}`}
                      value={selected}
                      onChange={(event) =>
                        setRelationChoice((current) => ({ ...current, [key]: event.target.value }))
                      }
                      className="h-6 min-w-0 flex-1 rounded-[4px] border border-line bg-canvas px-1 text-[10.5px] text-ink outline-none focus:border-brand"
                    >
                      {field.relation.columns.map((column) => (
                        <option key={column.name} value={column.name}>
                          {column.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => onInsertField(activeConnection, activeTable, field, selected)}
                      className="h-6 shrink-0 rounded-[4px] bg-brand px-2 text-[10.5px] font-medium text-white transition-colors hover:bg-brand-strong"
                    >
                      Sisipkan
                    </button>
                  </div>
                </div>
              );
            }
            return (
              <button
                key={field.name}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onInsertField(activeConnection, activeTable, field)}
                title={row[field.name] || field.label}
                className="w-full rounded-[5px] border border-line bg-canvas px-2 py-1 text-left text-[11px] text-ink transition-colors hover:border-brand/40 hover:bg-brand-soft"
              >
                <span className="block max-w-[12rem] truncate font-medium">{field.label}</span>
                <span className="block max-w-[12rem] truncate text-[10px] text-faint">
                  {row[field.name] || "—"}
                </span>
              </button>
            );
          })}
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
  onInsertField,
  onWrapLoop,
}: {
  top: number;
  left: number;
  menuRef: RefObject<HTMLDivElement | null>;
  tables: EditorDataTable[];
  components?: Array<{ id: string; name: string; category?: string }>;
  expandedTableId: string | null;
  onToggleTable: (tableId: string | null) => void;
  onInsertComponent: (component: { id: string; name: string }) => void;
  onInsertField: (table: EditorDataTable, field: TableFieldOption, relationColumn?: string) => void;
  /** Shown when a block is selected: wrap that block into a data loop. */
  onWrapLoop?: () => void;
}) {
  return createPortal(
    <div
      ref={menuRef}
      style={{ top, left, zIndex: 10000 }}
      className="animate-fade fixed max-h-[70vh] w-[17rem] overflow-y-auto rounded-[6px] border border-line bg-canvas p-2 shadow-float"
    >
      {onWrapLoop ? (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onWrapLoop}
          className="mb-1.5 flex w-full items-center gap-1.5 rounded-[4px] border border-line bg-canvas px-2 py-1.5 text-left text-[11.5px] font-medium text-ink transition-colors hover:border-brand/40 hover:bg-brand-soft"
        >
          <Repeat className="h-3.5 w-3.5 text-brand" />
          Loop data dari blok terpilih
        </button>
      ) : null}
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
                <div className="mb-1 ml-1 flex flex-col gap-1 border-l border-line py-1 pl-2 pr-1">
                  {table.fields.length === 0 ? (
                    <span className="text-[10.5px] text-faint">Tabel tanpa field.</span>
                  ) : (
                    table.fields.map((field) =>
                      field.relation && field.relation.columns.length > 0 ? (
                        <div key={field.name}>
                          <p className="text-[10px] font-medium text-muted">
                            {field.label}{" "}
                            <span className="font-normal text-faint">
                              ({field.relation.targetTableName})
                            </span>
                          </p>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {field.relation.columns.map((column) => (
                              <button
                                key={column.name}
                                type="button"
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => onInsertField(table, field, column.name)}
                                className="rounded-[4px] border border-line bg-canvas px-1.5 py-0.5 text-[10.5px] text-muted transition-colors hover:border-brand/40 hover:bg-brand-soft hover:text-brand"
                              >
                                {column.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <button
                          key={field.name}
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => onInsertField(table, field)}
                          className="w-fit rounded-[4px] border border-line bg-canvas px-1.5 py-0.5 text-[10.5px] text-muted transition-colors hover:border-brand/40 hover:bg-brand-soft hover:text-brand"
                        >
                          {field.label}
                        </button>
                      ),
                    )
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
  entries,
  tables,
  store,
  activeConnectionId,
  onFocusConnection,
  rows,
  onShiftRow,
  onSetRow,
  onInsertField,
}: RowHandler & {
  open: boolean;
  onClose: () => void;
  view: "connections" | "all";
  onViewChange: (view: "connections" | "all") => void;
  entries: ConnectionEntry[];
  tables: EditorDataTable[];
  store: VariableStore;
  activeConnectionId: string | null;
  onFocusConnection: (connection: EditorConnection) => void;
  onInsertField: (connection: EditorConnection, table: EditorDataTable, field: TableFieldOption) => void;
}) {
  const tableById = new Map(tables.map((table) => [table.id, table]));
  const activeEntry = entries.find((entry) => entry.connection.id === activeConnectionId);
  const activeTable = activeEntry ? tableById.get(activeEntry.connection.tableId) ?? null : null;
  const activeCount = activeTable?.records.length ?? 0;
  const activeIndex =
    activeEntry && activeTable
      ? clampRow(rows[activeEntry.connection.id] ?? 0, activeCount)
      : 0;
  const activeConnection = activeEntry?.connection ?? null;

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
        activeTable && activeConnection ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={activeCount <= 0 || activeIndex <= 0}
              onClick={() => onShiftRow(activeConnection.id, -1)}
              className="h-7 rounded-[4px] border border-line bg-canvas px-2 text-[11px] font-medium text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
            >
              Mundur
            </button>
            <span className="min-w-0 flex-1 truncate text-center text-[11px] text-muted">
              {activeConnection.name} · Baris {activeCount > 0 ? activeIndex + 1 : 0} / {activeCount}
            </span>
            <button
              type="button"
              disabled={activeCount <= 0 || activeIndex >= activeCount - 1}
              onClick={() => onShiftRow(activeConnection.id, 1)}
              className="h-7 rounded-[4px] border border-line bg-canvas px-2 text-[11px] font-medium text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-35"
            >
              Maju
            </button>
          </div>
        ) : null
      }
    >
      {view === "connections" ? (
        entries.length === 0 ? (
          <DrawerEmpty>
            Belum ada koneksi tabel. Klik Data di toolbar, pilih koneksi yang ada atau buat koneksi
            baru.
          </DrawerEmpty>
        ) : (
          <div className="py-1">
            <p className="px-3.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
              Koneksi tabel di component
            </p>
            {entries.map((entry) => {
              const table = tableById.get(entry.connection.tableId);
              if (!table) return null;
              return (
                <TableCard
                  key={entry.connection.id}
                  connection={entry.connection}
                  table={table}
                  usedPaths={entry.paths}
                  focused={activeConnectionId === entry.connection.id}
                  store={store}
                  onFocus={() => onFocusConnection(entry.connection)}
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
          {tables.map((table) => {
            const connection = store.connectionForTable(table.id) ?? legacyConnection(table);
            return (
              <TableCard
                key={table.id}
                connection={connection}
                table={table}
                showFields
                focused={activeConnectionId === connection.id}
                store={store}
                onFocus={() => onFocusConnection(connection)}
                rows={rows}
                onShiftRow={onShiftRow}
                onSetRow={onSetRow}
                onInsertField={onInsertField}
              />
            );
          })}
        </div>
      )}
    </RightDrawer>
  );
}
