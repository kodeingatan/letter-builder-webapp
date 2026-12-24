"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Columns3,
  Eye,
  Files,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Table2,
  Trash2,
} from "lucide-react";
import type { GlobalField, GlobalFieldType, GlobalRecord, GlobalTable } from "@/lib/entities";
import { formatDateTime, formatRelative } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Textarea, TextField, TextareaField } from "@/components/ui/input";

import { DropdownMenu } from "@/components/ui/menu";
import { DrawerEmpty, DrawerItem, RightDrawer } from "@/components/ui/drawer";
import { EmptyState, PageHeader, SearchInput, Tabs } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { NewTableButton } from "./new-table-button";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import DOMPurify from "isomorphic-dompurify";

type Tab = "structure" | "data" | "recycle";
type BulkAction = "delete" | "restore" | "purge";
type SortState = { columnId: string; direction: "asc" | "desc" } | null;

type DataColumn =
  | { id: string; kind: "field"; field: GlobalField; label: string }
  | { id: string; kind: "meta"; key: "created_at" | "updated_at"; label: string };

function columnCellValue(
  record: GlobalRecord,
  column: DataColumn,
): string | number | boolean | null {
  if (column.kind === "meta") {
    return column.key === "created_at" ? record.createdAt : record.updatedAt;
  }
  return record.data[column.field.name] ?? null;
}

function columnSearchText(record: GlobalRecord, column: DataColumn): string {
  const value = columnCellValue(record, column);
  if (column.kind === "meta") {
    return `${formatDateTime(String(value ?? ""))} ${String(value ?? "")}`.toLowerCase();
  }
  if (column.field.type === "boolean") {
    return value ? "ya true 1" : "tidak false 0";
  }
  return String(value ?? "").toLowerCase();
}

function compareRecords(
  a: GlobalRecord,
  b: GlobalRecord,
  column: DataColumn,
  direction: "asc" | "desc",
): number {
  const rawA = columnCellValue(a, column);
  const rawB = columnCellValue(b, column);
  const emptyA = rawA === null || rawA === "";
  const emptyB = rawB === null || rawB === "";
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1;
  if (emptyB) return -1;

  if (column.kind === "meta") {
    const timeA = Date.parse(String(rawA));
    const timeB = Date.parse(String(rawB));
    const diff = (Number.isNaN(timeA) ? 0 : timeA) - (Number.isNaN(timeB) ? 0 : timeB);
    return direction === "asc" ? diff : -diff;
  }

  if (column.field.type === "number") {
    const diff = Number(rawA) - Number(rawB);
    return direction === "asc" ? diff : -diff;
  }
  if (column.field.type === "boolean") {
    const numA = rawA ? 1 : 0;
    const numB = rawB ? 1 : 0;
    return direction === "asc" ? numA - numB : numB - numA;
  }

  const textA = String(rawA);
  const textB = String(rawB);
  const result = textA.localeCompare(textB, "id-ID", { numeric: true, sensitivity: "base" });
  return direction === "asc" ? result : -result;
}

const FIELD_TYPES: Array<{ value: GlobalFieldType; label: string }> = [
  { value: "text", label: "Teks" },
  { value: "longtext", label: "Teks panjang" },
  { value: "number", label: "Angka" },
  { value: "date", label: "Tanggal" },
  { value: "select", label: "Pilihan" },
  { value: "boolean", label: "Ya / Tidak" },
  { value: "email", label: "Surel" },
  { value: "rich_text", label: "Rich text" },
];

export function TableWorkspace({
  table,
  fields: initialFields,
  records: initialRecords,
  deletedRecords: initialDeletedRecords,
  tables,
  canEdit,
}: {
  table: GlobalTable;
  fields: GlobalField[];
  records: GlobalRecord[];
  deletedRecords: GlobalRecord[];
  tables: GlobalTable[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();

  const [name, setName] = useState(table.name);
  const [description, setDescription] = useState(table.description);
  const [fields, setFields] = useState(initialFields);
  const [records, setRecords] = useState(initialRecords);
  const [deletedRecords, setDeletedRecords] = useState(initialDeletedRecords);
  const [tab, setTab] = useState<Tab>("structure");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerQuery, setDrawerQuery] = useState("");
  const [recordQuery, setRecordQuery] = useState("");
  const [recycleQuery, setRecycleQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deletedSelectedIds, setDeletedSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDialog, setBulkDialog] = useState<{ action: BulkAction; ids: string[] } | null>(null);
  const [sort, setSort] = useState<SortState>(null);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(new Set());
  const [columnDialogOpen, setColumnDialogOpen] = useState(false);
  const [detailRecord, setDetailRecord] = useState<GlobalRecord | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fieldDialog, setFieldDialog] = useState<{ open: boolean; field: GlobalField | null }>({
    open: false,
    field: null,
  });
  const [deleteField, setDeleteField] = useState<GlobalField | null>(null);
  const [deleteRecord, setDeleteRecord] = useState<GlobalRecord | null>(null);
  const [deleteTableOpen, setDeleteTableOpen] = useState(false);
  const [recordDialogOpen, setRecordDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const dataColumns = useMemo<DataColumn[]>(
    () => [
      ...fields.map((field) => ({
        id: `field:${field.id}`,
        kind: "field" as const,
        field,
        label: field.label,
      })),
      { id: "meta:created_at", kind: "meta", key: "created_at", label: "Dibuat" },
      { id: "meta:updated_at", kind: "meta", key: "updated_at", label: "Diperbarui" },
    ],
    [fields],
  );

  const visibleColumns = useMemo(
    () => dataColumns.filter((column) => !hiddenColumns.has(column.id)),
    [dataColumns, hiddenColumns],
  );

  const filteredRecords = useMemo(() => {
    const term = recordQuery.trim().toLowerCase();
    const activeFilters = dataColumns
      .map((column) => [column, (columnFilters[column.id] ?? "").trim().toLowerCase()] as const)
      .filter(([, value]) => value.length > 0);

    let result = records.filter((record) => {
      if (
        term &&
        !Object.values(record.data).some((value) => String(value ?? "").toLowerCase().includes(term))
      ) {
        return false;
      }
      return activeFilters.every(([column, value]) =>
        columnSearchText(record, column).includes(value),
      );
    });

    if (sort) {
      const column = dataColumns.find((item) => item.id === sort.columnId);
      if (column) {
        result = [...result].sort((a, b) => compareRecords(a, b, column, sort.direction));
      }
    }

    return result;
  }, [records, recordQuery, dataColumns, columnFilters, sort]);

  const cycleSort = (columnId: string) => {
    setSort((current) => {
      if (!current || current.columnId !== columnId) return { columnId, direction: "asc" };
      if (current.direction === "asc") return { columnId, direction: "desc" };
      return null;
    });
  };

  const setColumnFilter = (columnId: string, value: string) => {
    setColumnFilters((current) => ({ ...current, [columnId]: value }));
    setSelectedIds(new Set());
  };

  const toggleColumnVisibility = (columnId: string, visible: boolean) => {
    setHiddenColumns((current) => {
      const next = new Set(current);
      if (visible) next.delete(columnId);
      else next.add(columnId);
      return next;
    });
    if (!visible) {
      setColumnFilters((current) => {
        if (!(columnId in current)) return current;
        const next = { ...current };
        delete next[columnId];
        return next;
      });
      setSort((current) => (current?.columnId === columnId ? null : current));
    }
  };

  const hasActiveColumnFilters = Object.values(columnFilters).some((value) => value.trim() !== "");

  const filteredDeletedRecords = useMemo(() => {
    const term = recycleQuery.trim().toLowerCase();
    if (!term) return deletedRecords;
    return deletedRecords.filter((record) =>
      Object.values(record.data).some((value) =>
        String(value ?? "").toLowerCase().includes(term),
      ),
    );
  }, [deletedRecords, recycleQuery]);

  const selectedVisibleIds = useMemo(
    () => filteredRecords.filter((record) => selectedIds.has(record.id)).map((record) => record.id),
    [filteredRecords, selectedIds],
  );

  const deletedSelectedVisibleIds = useMemo(
    () =>
      filteredDeletedRecords
        .filter((record) => deletedSelectedIds.has(record.id))
        .map((record) => record.id),
    [filteredDeletedRecords, deletedSelectedIds],
  );

  const allVisibleSelected =
    filteredRecords.length > 0 && selectedVisibleIds.length === filteredRecords.length;
  const someVisibleSelected = selectedVisibleIds.length > 0 && !allVisibleSelected;

  const allDeletedVisibleSelected =
    filteredDeletedRecords.length > 0 &&
    deletedSelectedVisibleIds.length === filteredDeletedRecords.length;
  const someDeletedVisibleSelected =
    deletedSelectedVisibleIds.length > 0 && !allDeletedVisibleSelected;

  const toggleSelected = (id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleDeletedSelected = (id: string, checked: boolean) => {
    setDeletedSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleAllVisible = (checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const record of filteredRecords) {
        if (checked) next.add(record.id);
        else next.delete(record.id);
      }
      return next;
    });
  };

  const toggleAllDeletedVisible = (checked: boolean) => {
    setDeletedSelectedIds((current) => {
      const next = new Set(current);
      for (const record of filteredDeletedRecords) {
        if (checked) next.add(record.id);
        else next.delete(record.id);
      }
      return next;
    });
  };

  const filteredTables = tables.filter(
    (item) => !drawerQuery || item.name.toLowerCase().includes(drawerQuery.toLowerCase()),
  );

  const saveTableSettings = async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/tables/${table.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description, icon: table.icon }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error ?? "Gagal menyimpan tabel.");
        return;
      }
      setSettingsOpen(false);
      toast.success("Tabel diperbarui");
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const removeTable = async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/tables/${table.id}`, { method: "DELETE" });
      const payload = (await response.json()) as {
        error?: string;
        details?: Array<{ name: string; kind: string }>;
      };
      if (!response.ok) {
        toast.error(
          payload.error ?? "Gagal menghapus tabel.",
          payload.details?.map((item) => item.name).join(", "),
        );
        return;
      }
      toast.success("Tabel dihapus");
      router.push("/app/tables");
    } finally {
      setBusy(false);
    }
  };

  const saveRecord = async (record: GlobalRecord, data: Record<string, string | number | boolean | null>) => {
    const previous = records;
    setRecords((current) =>
      current.map((item) => (item.id === record.id ? { ...item, data } : item)),
    );
    try {
      const response = await fetch(`/api/tables/${table.id}/records/${record.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data }),
      });
      const payload = (await response.json()) as { error?: string; record?: GlobalRecord };
      if (!response.ok) {
        setRecords(previous);
        toast.error(payload.error ?? "Gagal menyimpan baris.");
      } else if (payload.record) {
        setRecords((current) =>
          current.map((item) =>
            item.id === record.id
              ? { ...item, updatedAt: payload.record?.updatedAt ?? item.updatedAt }
              : item,
          ),
        );
      }
    } catch {
      setRecords(previous);
      toast.error("Koneksi gagal", "Perubahan baris dibatalkan.");
    }
  };

  const removeRecord = async () => {
    if (!deleteRecord) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/tables/${table.id}/records/${deleteRecord.id}`, {
        method: "DELETE",
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error ?? "Gagal menghapus baris.");
        return;
      }
      const removed = deleteRecord;
      setRecords((current) => current.filter((item) => item.id !== removed.id));
      setDeletedRecords((current) => [
        { ...removed, deletedAt: new Date().toISOString() },
        ...current,
      ]);
      setSelectedIds((current) => {
        if (!current.has(removed.id)) return current;
        const next = new Set(current);
        next.delete(removed.id);
        return next;
      });
      setDeleteRecord(null);
      toast.success("Baris dipindahkan ke Recycle Bin");
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const runBulkAction = async () => {
    if (!bulkDialog) return;
    const { action, ids } = bulkDialog;
    const idSet = new Set(ids);
    setBusy(true);
    try {
      const response = await fetch(`/api/tables/${table.id}/records/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ids }),
      });
      const payload = (await response.json()) as { error?: string; count?: number };
      if (!response.ok) {
        toast.error(payload.error ?? "Gagal memproses baris yang dipilih.");
        setBulkDialog(null);
        return;
      }

      if (action === "delete") {
        const moved = records.filter((record) => idSet.has(record.id));
        const now = new Date().toISOString();
        setRecords((current) => current.filter((record) => !idSet.has(record.id)));
        setDeletedRecords((current) => [
          ...moved.map((record) => ({ ...record, deletedAt: now })),
          ...current,
        ]);
        setSelectedIds(new Set());
        toast.success(`${payload.count ?? ids.length} baris dipindahkan ke Recycle Bin`);
      } else if (action === "restore") {
        const restored = deletedRecords.filter((record) => idSet.has(record.id));
        setDeletedRecords((current) => current.filter((record) => !idSet.has(record.id)));
        setRecords((current) =>
          [...current, ...restored.map((record) => ({ ...record, deletedAt: null }))].sort(
            (a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt),
          ),
        );
        setDeletedSelectedIds(new Set());
        toast.success(`${payload.count ?? ids.length} baris dipulihkan`);
      } else {
        setDeletedRecords((current) => current.filter((record) => !idSet.has(record.id)));
        setDeletedSelectedIds(new Set());
        toast.success(`${payload.count ?? ids.length} baris dihapus permanen`);
      }

      setBulkDialog(null);
      router.refresh();
    } catch {
      toast.error("Koneksi gagal", "Perubahan baris dibatalkan.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-56px)] min-h-0 flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {name}
            <Badge tone="neutral">{fields.length} field</Badge>
            <Badge tone="blue">{records.length} baris</Badge>
          </span>
        }
        description={description || "Tabel data dinamis."}
        breadcrumb={<span>Global Tables / {table.name}</span>}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDrawerOpen(true)}>
              <Files className="h-3.5 w-3.5" />
              Daftar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSettingsOpen(true)} disabled={!canEdit}>
              <Settings2 className="h-3.5 w-3.5" />
              Pengaturan
            </Button>
            {canEdit ? (
              <DropdownMenu
                align="right"
                minWidth={180}
                trigger={<MoreHorizontal className="h-4 w-4 text-muted" />}
                triggerClassName="rounded-[5px] p-1.5 hover:bg-warm"
                items={[
                  {
                    label: "Hapus tabel",
                    icon: Trash2,
                    danger: true,
                    onSelect: () => setDeleteTableOpen(true),
                  },
                ]}
              />
            ) : null}
          </>
        }
      />

      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "structure", label: "Struktur", count: fields.length },
            { value: "data", label: "Data", count: records.length },
            { value: "recycle", label: "Recycle Bin", count: deletedRecords.length },
          ]}
        />
        {tab === "structure" ? (
          <Button
            size="xs"
            variant="secondary"
            disabled={!canEdit}
            onClick={() => setFieldDialog({ open: true, field: null })}
          >
            <Plus className="h-3 w-3" />
            Field
          </Button>
        ) : tab === "data" ? (
          <div className="flex items-center gap-1.5">
            <SearchInput
              value={recordQuery}
              onChange={(value) => {
                setRecordQuery(value);
                setSelectedIds(new Set());
              }}
              placeholder="Cari baris…"
              className="w-36 sm:w-56"
            />
            <Button
              size="xs"
              variant="secondary"
              onClick={() => setColumnDialogOpen(true)}
            >
              <Columns3 className="h-3 w-3" />
              Kolom
            </Button>
            <Button
              size="xs"
              variant="secondary"
              disabled={!canEdit || fields.length === 0}
              onClick={() => setRecordDialogOpen(true)}
            >
              <Plus className="h-3 w-3" />
              Baris
            </Button>
          </div>
        ) : (
          <SearchInput
            value={recycleQuery}
            onChange={(value) => {
              setRecycleQuery(value);
              setDeletedSelectedIds(new Set());
            }}
            placeholder="Cari di recycle bin…"
            className="w-40 sm:w-56"
          />
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "structure" ? (
          fields.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={Table2}
                compact
                title="Belum ada field"
                description="Tambahkan field seperti nama, nip, atau unit_kerja."
                action={
                  canEdit ? (
                    <Button size="sm" onClick={() => setFieldDialog({ open: true, field: null })}>
                      <Plus className="h-3.5 w-3.5" /> Tambah field
                    </Button>
                  ) : null
                }
              />
            </div>
          ) : (
            <table className="w-full border-collapse text-[12px]">
              <thead className="sticky top-0 z-10 bg-warm/95 text-left text-[10.5px] uppercase tracking-[0.05em] text-faint backdrop-blur">
                <tr>
                  <th className="border-b border-line px-3 py-2 font-medium">Label</th>
                  <th className="border-b border-line px-3 py-2 font-medium">Nama variabel</th>
                  <th className="border-b border-line px-3 py-2 font-medium">Tipe</th>
                  <th className="border-b border-line px-3 py-2 font-medium">Wajib</th>
                  <th className="border-b border-line px-3 py-2 font-medium">Pilihan</th>
                  <th className="border-b border-line px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {fields.map((field) => (
                  <tr key={field.id} className="group hover:bg-warm/40">
                    <td className="border-b border-line px-3 py-1.5 font-medium text-ink">
                      {field.label}
                    </td>
                    <td className="border-b border-line px-3 py-1.5">
                      <code className="rounded-[3px] bg-warm px-1 py-0.5 text-[11px] text-muted">
                        {field.name}
                      </code>
                    </td>
                    <td className="border-b border-line px-3 py-1.5 text-muted">
                      {FIELD_TYPES.find((type) => type.value === field.type)?.label ?? field.type}
                    </td>
                    <td className="border-b border-line px-3 py-1.5 text-muted">
                      {field.required ? "Ya" : "—"}
                    </td>
                    <td className="max-w-[220px] truncate border-b border-line px-3 py-1.5 text-[11px] text-faint">
                      {field.options.length > 0 ? field.options.join(", ") : "—"}
                    </td>
                    <td className="border-b border-line px-2 py-1.5 text-right">
                      {canEdit ? (
                        <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => setFieldDialog({ open: true, field })}
                            className="rounded-[3px] p-1 text-faint hover:bg-warm hover:text-ink"
                            aria-label={`Ubah ${field.label}`}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteField(field)}
                            className="rounded-[3px] p-1 text-faint hover:bg-danger-soft hover:text-danger"
                            aria-label={`Hapus ${field.label}`}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : fields.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={Table2}
              compact
              title="Struktur belum siap"
              description="Tambahkan field terlebih dahulu sebelum mengisi data."
            />
          </div>
        ) : tab === "data" ? (
          <>
            {canEdit && selectedVisibleIds.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-warm/60 px-3 py-1.5">
                <span className="text-[11.5px] font-medium text-ink">
                  {selectedVisibleIds.length} baris dipilih
                </span>
                <div className="flex items-center gap-1.5">
                  <Button size="xs" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                    Batal pilih
                  </Button>
                  <Button
                    size="xs"
                    variant="danger"
                    onClick={() =>
                      setBulkDialog({ action: "delete", ids: selectedVisibleIds })
                    }
                  >
                    <Trash2 className="h-3 w-3" />
                    Hapus ({selectedVisibleIds.length})
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[12px]">
                <thead className="sticky top-0 z-10 bg-warm/95 text-left text-[10.5px] uppercase tracking-[0.05em] text-faint backdrop-blur">
                  <tr>
                    {canEdit ? (
                      <th className="w-8 border-b border-line px-2 py-2 text-center align-top font-medium">
                        <Checkbox
                          checked={allVisibleSelected}
                          ref={(element) => {
                            if (element) element.indeterminate = someVisibleSelected;
                          }}
                          onChange={(event) => toggleAllVisible(event.target.checked)}
                          disabled={filteredRecords.length === 0}
                          aria-label="Pilih semua baris"
                        />
                      </th>
                    ) : null}
                    <th className="w-10 border-b border-line px-2 py-2 text-center align-top font-medium">
                      #
                    </th>
                    {visibleColumns.map((column) => {
                      const activeSort = sort?.columnId === column.id ? sort.direction : null;
                      const SortIcon =
                        activeSort === "asc"
                          ? ArrowUp
                          : activeSort === "desc"
                            ? ArrowDown
                            : ArrowUpDown;
                      return (
                        <th
                          key={column.id}
                          className="min-w-[160px] border-b border-line px-2 py-1.5 align-top font-medium"
                        >
                          <button
                            type="button"
                            onClick={() => cycleSort(column.id)}
                            className="inline-flex max-w-full items-center gap-1 rounded-[3px] px-0.5 py-0.5 text-left text-[10.5px] uppercase tracking-[0.05em] text-faint hover:bg-warm hover:text-ink"
                            aria-label={`Urutkan berdasarkan ${column.label}`}
                            title="Klik untuk mengurutkan"
                          >
                            <span className="truncate">
                              {column.label}
                              {column.kind === "field" && column.field.required ? (
                                <span className="ml-0.5 text-danger">*</span>
                              ) : null}
                            </span>
                            <SortIcon
                              className={`h-3 w-3 shrink-0 ${activeSort ? "text-brand" : ""}`}
                            />
                          </button>
                          <input
                            type="search"
                            value={columnFilters[column.id] ?? ""}
                            onChange={(event) => setColumnFilter(column.id, event.target.value)}
                            placeholder={`Cari ${column.label.toLowerCase()}…`}
                            aria-label={`Cari pada kolom ${column.label}`}
                            className="mt-1 h-6 w-full rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] font-normal normal-case tracking-normal text-ink placeholder:text-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
                          />
                        </th>
                      );
                    })}
                    <th className="w-16 border-b border-line px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {filteredRecords.map((record, index) => {
                    const selected = selectedIds.has(record.id);
                    return (
                      <tr
                        key={record.id}
                        className={`group hover:bg-warm/30 ${selected ? "bg-brand/5" : ""}`}
                      >
                        {canEdit ? (
                          <td className="border-b border-line px-2 py-1 text-center align-top">
                            <Checkbox
                              checked={selected}
                              onChange={(event) => toggleSelected(record.id, event.target.checked)}
                              aria-label={`Pilih baris ${index + 1}`}
                            />
                          </td>
                        ) : null}
                        <td className="border-b border-line px-2 py-1 text-center text-[10.5px] text-faint">
                          {index + 1}
                        </td>
                        {visibleColumns.map((column) => {
                          if (column.kind === "meta") {
                            const value = columnCellValue(record, column);
                            return (
                              <td
                                key={column.id}
                                className="whitespace-nowrap border-b border-line px-2 py-1 align-top text-[11px] text-muted"
                                title={String(value ?? "")}
                              >
                                {value ? formatDateTime(String(value)) : "—"}
                              </td>
                            );
                          }
                          return (
                            <td
                              key={column.id}
                              className="border-b border-line px-1 py-1 align-top"
                            >
                              <RecordCell
                                field={column.field}
                                value={record.data[column.field.name] ?? null}
                                readOnly={!canEdit}
                                onSave={(value) =>
                                  saveRecord(record, { ...record.data, [column.field.name]: value })
                                }
                              />
                            </td>
                          );
                        })}
                        <td className="border-b border-line px-1 py-1 text-right">
                          <div className="flex items-center justify-end gap-0.5">
                            <button
                              type="button"
                              onClick={() => setDetailRecord(record)}
                              className="rounded-[3px] p-1 text-faint hover:bg-warm hover:text-ink"
                              aria-label={`Lihat detail baris ${index + 1}`}
                              title="Lihat detail"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {canEdit ? (
                              <button
                                type="button"
                                onClick={() => setDeleteRecord(record)}
                                className="rounded-[3px] p-1 text-faint opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                                aria-label="Hapus baris"
                                title="Pindahkan ke Recycle Bin"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td
                        colSpan={visibleColumns.length + 2 + (canEdit ? 1 : 0)}
                        className="px-3 py-10 text-center text-[12px] text-faint"
                      >
                        Tidak ada baris yang cocok.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[10.5px] text-faint">
              <span>
                {filteredRecords.length} dari {records.length} baris · perubahan sel tersimpan otomatis
              </span>
              <div className="flex items-center gap-2">
                {hasActiveColumnFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setColumnFilters({});
                      setSelectedIds(new Set());
                    }}
                    className="rounded-[3px] px-1.5 py-0.5 font-medium text-brand hover:bg-warm"
                  >
                    Reset filter kolom
                  </button>
                ) : null}
                <span>Diperbarui {formatRelative(table.updatedAt)}</span>
              </div>
            </div>
          </>
        ) : deletedRecords.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={Trash2}
              compact
              title="Recycle Bin kosong"
              description="Baris data yang dihapus akan muncul di sini dan dapat dipulihkan kembali."
            />
          </div>
        ) : (
          <>
            {canEdit && deletedSelectedVisibleIds.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-warm/60 px-3 py-1.5">
                <span className="text-[11.5px] font-medium text-ink">
                  {deletedSelectedVisibleIds.length} baris dipilih
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setDeletedSelectedIds(new Set())}
                  >
                    Batal pilih
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() =>
                      setBulkDialog({ action: "restore", ids: deletedSelectedVisibleIds })
                    }
                  >
                    <RotateCcw className="h-3 w-3" />
                    Pulihkan ({deletedSelectedVisibleIds.length})
                  </Button>
                  <Button
                    size="xs"
                    variant="danger"
                    onClick={() =>
                      setBulkDialog({ action: "purge", ids: deletedSelectedVisibleIds })
                    }
                  >
                    <Trash2 className="h-3 w-3" />
                    Hapus permanen
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[12px]">
                <thead className="sticky top-0 z-10 bg-warm/95 text-left text-[10.5px] uppercase tracking-[0.05em] text-faint backdrop-blur">
                  <tr>
                    {canEdit ? (
                      <th className="w-8 border-b border-line px-2 py-2 text-center font-medium">
                        <Checkbox
                          checked={allDeletedVisibleSelected}
                          ref={(element) => {
                            if (element) element.indeterminate = someDeletedVisibleSelected;
                          }}
                          onChange={(event) => toggleAllDeletedVisible(event.target.checked)}
                          disabled={filteredDeletedRecords.length === 0}
                          aria-label="Pilih semua baris di recycle bin"
                        />
                      </th>
                    ) : null}
                    {fields.map((field) => (
                      <th key={field.id} className="min-w-[140px] border-b border-line px-2 py-2 font-medium">
                        {field.label}
                      </th>
                    ))}
                    <th className="min-w-[110px] border-b border-line px-2 py-2 font-medium">
                      Dihapus
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDeletedRecords.map((record) => {
                    const selected = deletedSelectedIds.has(record.id);
                    return (
                      <tr
                        key={record.id}
                        className={`group hover:bg-warm/30 ${selected ? "bg-brand/5" : ""}`}
                      >
                        {canEdit ? (
                          <td className="border-b border-line px-2 py-1 text-center align-top">
                            <Checkbox
                              checked={selected}
                              onChange={(event) =>
                                toggleDeletedSelected(record.id, event.target.checked)
                              }
                              aria-label="Pilih baris di recycle bin"
                            />
                          </td>
                        ) : null}
                        {fields.map((field) => (
                          <td key={field.id} className="border-b border-line px-1 py-1 align-top">
                            <RecordCell
                              field={field}
                              value={record.data[field.name] ?? null}
                              readOnly
                              onSave={() => {}}
                            />
                          </td>
                        ))}
                        <td className="border-b border-line px-2 py-2 align-top text-[11px] text-faint">
                          {record.deletedAt ? formatRelative(record.deletedAt) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredDeletedRecords.length === 0 ? (
                    <tr>
                      <td
                        colSpan={fields.length + 1 + (canEdit ? 1 : 0)}
                        className="px-3 py-10 text-center text-[12px] text-faint"
                      >
                        Tidak ada baris yang cocok.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between px-3 py-2 text-[10.5px] text-faint">
              <span>
                {filteredDeletedRecords.length} dari {deletedRecords.length} baris terhapus
              </span>
              <span>Pulihkan atau hapus permanen dari recycle bin</span>
            </div>
          </>
        )}
      </div>

      <RightDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Global Tables"
        subtitle={`${tables.length} tabel`}
        filters={<SearchInput value={drawerQuery} onChange={setDrawerQuery} placeholder="Cari tabel…" />}
        footer={<NewTableButton />}
      >
        {filteredTables.length === 0 ? (
          <DrawerEmpty>Tidak ada tabel yang cocok.</DrawerEmpty>
        ) : (
          filteredTables.map((item) => (
            <DrawerItem
              key={item.id}
              active={item.id === table.id}
              onClick={() => item.id !== table.id && router.push(`/app/tables/${item.id}`)}
              title={item.name}
              meta={`${item.fieldCount ?? 0} field · ${item.recordCount ?? 0} baris`}
            />
          ))
        )}
      </RightDrawer>

      <Dialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Pengaturan tabel"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSettingsOpen(false)}>
              Batal
            </Button>
            <Button variant="primary" onClick={saveTableSettings} loading={busy}>
              Simpan
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <TextField label="Nama tabel" value={name} onChange={(event) => setName(event.target.value)} />
          <TextareaField
            label="Deskripsi"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
          />
        </div>
      </Dialog>

      <Dialog
        open={columnDialogOpen}
        onClose={() => setColumnDialogOpen(false)}
        title="Atur kolom"
        description="Pilih kolom yang ditampilkan pada tabel data."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setHiddenColumns(new Set())}>
              Tampilkan semua
            </Button>
            <Button variant="primary" onClick={() => setColumnDialogOpen(false)}>
              Selesai
            </Button>
          </>
        }
      >
        <div className="flex max-h-[50vh] flex-col gap-0.5 overflow-y-auto">
          {dataColumns.map((column) => (
            <label
              key={column.id}
              className="flex cursor-pointer items-center gap-2 rounded-[5px] px-1.5 py-1.5 text-[12.5px] text-ink hover:bg-warm"
            >
              <Checkbox
                checked={!hiddenColumns.has(column.id)}
                onChange={(event) => toggleColumnVisibility(column.id, event.target.checked)}
              />
              <span className="flex-1 truncate">{column.label}</span>
              <span className="text-[10.5px] text-faint">
                {column.kind === "meta" ? "sistem" : "field"}
              </span>
            </label>
          ))}
        </div>
      </Dialog>

      <Dialog
        open={Boolean(detailRecord)}
        onClose={() => setDetailRecord(null)}
        title="Detail baris data"
        description="Semua nilai field dan metadata baris."
        size="lg"
        footer={
          <Button variant="secondary" onClick={() => setDetailRecord(null)}>
            Tutup
          </Button>
        }
      >
        {detailRecord ? (
          <div className="max-h-[56vh] overflow-y-auto pr-1">
            <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
              {fields.map((field) => (
                <div
                  key={field.id}
                  className={
                    field.type === "rich_text" || field.type === "longtext"
                      ? "min-w-0 sm:col-span-2"
                      : "min-w-0"
                  }
                >
                  <dt className="text-[11px] font-medium uppercase tracking-[0.04em] text-faint">
                    {field.label}
                  </dt>
                  <dd className="mt-1 min-w-0 rounded-[6px] border border-line bg-warm/40 px-1 py-1 text-[12px] text-ink">
                    <RecordCell
                      field={field}
                      value={detailRecord.data[field.name] ?? null}
                      readOnly
                      onSave={() => {}}
                    />
                  </dd>
                </div>
              ))}
              <div className="min-w-0">
                <dt className="text-[11px] font-medium uppercase tracking-[0.04em] text-faint">
                  Dibuat
                </dt>
                <dd className="mt-1 text-[12px] text-muted">
                  {formatDateTime(detailRecord.createdAt)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] font-medium uppercase tracking-[0.04em] text-faint">
                  Diperbarui
                </dt>
                <dd className="mt-1 text-[12px] text-muted">
                  {formatDateTime(detailRecord.updatedAt)}
                </dd>
              </div>
            </dl>
          </div>
        ) : null}
      </Dialog>

      <FieldDialog
        open={fieldDialog.open}
        field={fieldDialog.field}
        tableId={table.id}
        onClose={() => setFieldDialog({ open: false, field: null })}
        onSaved={(field, mode) => {
          setFields((current) =>
            mode === "create"
              ? [...current, field]
              : current.map((item) => (item.id === field.id ? field : item)),
          );
          setFieldDialog({ open: false, field: null });
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteField)}
        title={`Hapus field ${deleteField?.label ?? ""}?`}
        description="Nilai field pada semua baris ikut dihapus. Ekspresi template yang masih memakai field ini akan tampil sebagai penanda merah."
        confirmLabel="Hapus field"
        destructive
        loading={busy}
        onConfirm={async () => {
          if (!deleteField) return;
          setBusy(true);
          try {
            const response = await fetch(`/api/tables/${table.id}/fields/${deleteField.id}`, {
              method: "DELETE",
            });
            const payload = (await response.json()) as { error?: string; usage?: number };
            if (!response.ok) {
              toast.error(payload.error ?? "Gagal menghapus field.");
              return;
            }
            setFields((current) => current.filter((item) => item.id !== deleteField.id));
            setRecords((current) =>
              current.map((record) => {
                const data = { ...record.data };
                delete data[deleteField.name];
                return { ...record, data };
              }),
            );
            toast.success(
              "Field dihapus",
              payload.usage ? `${payload.usage} dokumen masih mereferensikan field ini.` : undefined,
            );
            router.refresh();
          } finally {
            setBusy(false);
            setDeleteField(null);
          }
        }}
        onClose={() => setDeleteField(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteRecord)}
        title="Pindahkan baris ke Recycle Bin?"
        description="Baris dapat dipulihkan kembali dari tab Recycle Bin. Baris yang sudah dipakai surat tidak dapat dihapus."
        confirmLabel="Pindahkan"
        destructive
        loading={busy}
        onConfirm={removeRecord}
        onClose={() => setDeleteRecord(null)}
      />

      <ConfirmDialog
        open={Boolean(bulkDialog)}
        title={
          bulkDialog?.action === "delete"
            ? `Pindahkan ${bulkDialog.ids.length} baris ke Recycle Bin?`
            : bulkDialog?.action === "restore"
              ? `Pulihkan ${bulkDialog.ids.length} baris?`
              : `Hapus permanen ${bulkDialog?.ids.length ?? 0} baris?`
        }
        description={
          bulkDialog?.action === "delete"
            ? "Baris dapat dipulihkan kembali dari tab Recycle Bin. Baris yang sudah dipakai surat akan ditolak."
            : bulkDialog?.action === "restore"
              ? "Baris akan kembali muncul di tab Data."
              : "Tindakan ini tidak dapat dibatalkan. Data yang dihapus permanen tidak dapat dipulihkan lagi."
        }
        confirmLabel={
          bulkDialog?.action === "delete"
            ? "Pindahkan"
            : bulkDialog?.action === "restore"
              ? "Pulihkan"
              : "Hapus permanen"
        }
        destructive={bulkDialog?.action === "purge"}
        loading={busy}
        onConfirm={runBulkAction}
        onClose={() => setBulkDialog(null)}
      />

      <ConfirmDialog
        open={deleteTableOpen}
        title={`Hapus tabel ${name}?`}
        description="Seluruh field, baris, dan referensi akan dihapus. Tabel yang masih dipakai component, template, atau administrasi akan ditolak."
        confirmLabel="Hapus tabel"
        destructive
        loading={busy}
        onConfirm={removeTable}
        onClose={() => setDeleteTableOpen(false)}
      />

      <AddRecordDialog
        open={recordDialogOpen}
        fields={fields}
        onClose={() => setRecordDialogOpen(false)}
        onCreated={(record) => {
          setRecords((current) => [...current, record]);
          setRecordDialogOpen(false);
          router.refresh();
        }}
        tableId={table.id}
      />
    </div>
  );
}

function RecordCell({
  field,
  value,
  readOnly,
  onSave,
}: {
  field: GlobalField;
  value: string | number | boolean | null;
  readOnly: boolean;
  onSave: (value: string | number | boolean | null) => void;
}) {
  const [local, setLocal] = useState(value);
  const [richTextOpen, setRichTextOpen] = useState(false);
  const [richTextDraft, setRichTextDraft] = useState(String(value ?? ""));
  const baseClass =
    "w-full rounded-[3px] border border-transparent bg-transparent px-1.5 py-1 text-[12px] hover:border-line focus:border-brand focus:bg-canvas focus:outline-none";

  if (field.type === "rich_text") {
    const html = String(value ?? "");
    const preview = html ? (
      <div
        className="max-h-40 overflow-y-auto px-1.5 py-1 text-[12px] text-muted [&_a]:text-brand [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-2 [&_code]:rounded [&_code]:bg-warm [&_code]:px-1 [&_code]:font-mono [&_h1]:my-1 [&_h1]:text-[15px] [&_h1]:font-semibold [&_h2]:my-1 [&_h2]:text-[14px] [&_h2]:font-semibold [&_h3]:my-1 [&_h3]:text-[13px] [&_h3]:font-semibold [&_hr]:my-2 [&_mark]:rounded [&_mark]:px-0.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_pre]:my-1 [&_pre]:overflow-x-auto [&_pre]:rounded-[4px] [&_pre]:bg-ink [&_pre]:p-2 [&_pre]:text-canvas [&_ul]:list-disc [&_ul]:pl-4"
        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }}
      />
    ) : (
      <span className="block px-1.5 py-1 text-[12px] text-faint">—</span>
    );

    if (readOnly) return preview;

    return (
      <>
        <button
          type="button"
          onClick={() => {
            setRichTextDraft(html);
            setRichTextOpen(true);
          }}
          className="block w-full rounded-[3px] border border-transparent text-left hover:border-line focus:border-brand focus:outline-none"
          aria-label={`Edit ${field.label}`}
        >
          {preview}
        </button>
        <Dialog
          open={richTextOpen}
          onClose={() => setRichTextOpen(false)}
          title={`Edit ${field.label}`}
          size="lg"
          footer={
            <>
              <Button variant="ghost" onClick={() => setRichTextOpen(false)}>
                Batal
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  if (richTextDraft !== String(value ?? "")) onSave(richTextDraft);
                  setRichTextOpen(false);
                }}
              >
                Simpan
              </Button>
            </>
          }
        >
          <RichTextEditor
            value={richTextDraft}
            onChange={setRichTextDraft}
            placeholder={`Tulis ${field.label.toLowerCase()}...`}
            ariaLabel={field.label}
          />
        </Dialog>
      </>
    );
  }

  if (readOnly) {
    return (
      <span
        className={`block px-1.5 py-1 text-[12px] text-muted${
          field.type === "longtext" ? " whitespace-pre-wrap" : ""
        }`}
      >
        {field.type === "boolean" ? (value ? "Ya" : "Tidak") : String(value ?? "—")}
      </span>
    );
  }

  if (field.type === "select") {
    return (
      <select
        className={baseClass}
        value={String(value ?? "")}
        onChange={(event) => {
          setLocal(event.target.value);
          onSave(event.target.value);
        }}
        aria-label={field.label}
      >
        <option value="">—</option>
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }

  if (field.type === "boolean") {
    return (
      <label className="flex items-center justify-center py-1">
        <Checkbox
          checked={Boolean(value)}
          onChange={(event) => {
            setLocal(event.target.checked);
            onSave(event.target.checked);
          }}
          aria-label={field.label}
        />
      </label>
    );
  }

  if (field.type === "longtext") {
    return (
      <textarea
        className={`${baseClass} min-h-[64px] resize-y`}
        defaultValue={String(value ?? "")}
        onBlur={(event) => {
          const next = event.target.value;
          if (String(local ?? "") === next) return;
          setLocal(next);
          onSave(next);
        }}
        aria-label={field.label}
      />
    );
  }

  return (
    <input
      type={field.type === "date" ? "date" : field.type === "number" ? "number" : field.type === "email" ? "email" : "text"}
      className={baseClass}
      defaultValue={String(value ?? "")}
      onBlur={(event) => {
        const next = event.target.value;
        if (String(local ?? "") === next) return;
        setLocal(next);
        onSave(next);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      aria-label={field.label}
    />
  );
}

function FieldDialog({
  open,
  field,
  tableId,
  onClose,
  onSaved,
}: {
  open: boolean;
  field: GlobalField | null;
  tableId: string;
  onClose: () => void;
  onSaved: (field: GlobalField, mode: "create" | "update") => void;
}) {
  const toast = useToast();
  const [label, setLabel] = useState(field?.label ?? "");
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<GlobalFieldType>(field?.type ?? "text");
  const [options, setOptions] = useState(field?.options.join(", ") ?? "");
  const [required, setRequired] = useState(field?.required ?? false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoName, setAutoName] = useState(!field);

  // Reset the form when a different field is opened.
  const [lastKey, setLastKey] = useState(`${open}:${field?.id ?? "new"}`);
  const currentKey = `${open}:${field?.id ?? "new"}`;
  if (currentKey !== lastKey) {
    setLastKey(currentKey);
    setLabel(field?.label ?? "");
    setName(field?.name ?? "");
    setType(field?.type ?? "text");
    setOptions(field?.options.join(", ") ?? "");
    setRequired(field?.required ?? false);
    setAutoName(!field);
    setError(null);
  }

  const submit = async () => {
    const finalName = autoName
      ? label
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 40)
      : name.trim();

    if (label.trim().length < 2) {
      setError("Label minimal 2 karakter.");
      return;
    }
    if (!/^[a-z][a-z0-9_]*$/.test(finalName)) {
      setError("Nama variabel harus huruf kecil, angka, atau garis bawah.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        field ? `/api/tables/${tableId}/fields/${field.id}` : `/api/tables/${tableId}/fields`,
        {
          method: field ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: finalName,
            label: label.trim(),
            type,
            required,
            options: options
              .split(",")
              .map((option) => option.trim())
              .filter(Boolean),
          }),
        },
      );
      const payload = (await response.json()) as { field?: GlobalField; error?: string };
      if (!response.ok || !payload.field) {
        setError(payload.error ?? "Gagal menyimpan field.");
        return;
      }
      onSaved(payload.field, field ? "update" : "create");
      toast.success(field ? "Field diperbarui" : "Field ditambahkan");
    } catch {
      setError("Koneksi gagal. Coba lagi.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={field ? "Ubah field" : "Field baru"}
      description="Nama variabel dipakai pada ekspresi dokumen, mis. {{pegawai.nama}}."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" onClick={submit} loading={loading}>
            <Check className="h-3.5 w-3.5" />
            Simpan
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <TextField
          label="Label"
          required
          value={label}
          autoFocus
          onChange={(event) => {
            setLabel(event.target.value);
            if (autoName) {
              setName(
                event.target.value
                  .toLowerCase()
                  .normalize("NFD")
                  .replace(/[\u0300-\u036f]/g, "")
                  .replace(/[^a-z0-9]+/g, "_")
                  .replace(/^_+|_+$/g, "")
                  .slice(0, 40),
              );
            }
          }}
          placeholder="Nama Lengkap"
          error={error}
        />
        <div>
          <label className="text-[12px] font-medium text-muted">Nama variabel</label>
          <Input
            value={name}
            onChange={(event) => {
              setAutoName(false);
              setName(event.target.value);
            }}
            placeholder="nama"
            className="mt-1.5 font-mono text-[12px]"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[12px] font-medium text-muted">Tipe</label>
            <Select
              value={type}
              onChange={(event) => setType(event.target.value as GlobalFieldType)}
              className="mt-1.5"
            >
              {FIELD_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-[12px] text-muted">
              <Checkbox checked={required} onChange={(event) => setRequired(event.target.checked)} />
              Wajib diisi
            </label>
          </div>
        </div>
        {type === "select" ? (
          <Field label="Pilihan (pisahkan dengan koma)" hint="mis. PNS, PPPK, Honorer">
            <Input value={options} onChange={(event) => setOptions(event.target.value)} />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

function AddRecordDialog({
  open,
  fields,
  tableId,
  onClose,
  onCreated,
}: {
  open: boolean;
  fields: GlobalField[];
  tableId: string;
  onClose: () => void;
  onCreated: (record: GlobalRecord) => void;
}) {
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/tables/${tableId}/records`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: values }),
      });
      const payload = (await response.json()) as { record?: GlobalRecord; error?: string };
      if (!response.ok || !payload.record) {
        setError(payload.error ?? "Gagal menambah baris.");
        return;
      }
      setValues({});
      onCreated(payload.record);
      toast.success("Baris ditambahkan");
    } catch {
      setError("Koneksi gagal. Coba lagi.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Baris data baru"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" onClick={submit} loading={loading}>
            Simpan baris
          </Button>
        </>
      }
    >
      <div className="grid max-h-[52vh] gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
        {fields.map((field) => (
          <div
            key={field.id}
            className={field.type === "rich_text" || field.type === "longtext" ? "sm:col-span-2" : undefined}
          >
            <label className="text-[12px] font-medium text-muted">
              {field.label}
              {field.required ? <span className="ml-0.5 text-danger">*</span> : null}
            </label>
            {field.type === "select" ? (
              <Select
                value={values[field.name] ?? ""}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [field.name]: event.target.value }))
                }
                className="mt-1.5"
              >
                <option value="">—</option>
                {field.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            ) : field.type === "boolean" ? (
              <label className="mt-2 flex items-center gap-2 text-[12px] text-muted">
                <Checkbox
                  checked={values[field.name] === "true"}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      [field.name]: event.target.checked ? "true" : "false",
                    }))
                  }
                />
                Ya
              </label>
            ) : field.type === "longtext" ? (
              <Textarea
                value={values[field.name] ?? ""}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [field.name]: event.target.value }))
                }
                rows={3}
                className="mt-1.5"
              />
            ) : field.type === "rich_text" ? (
              <RichTextEditor
                value={values[field.name] ?? ""}
                onChange={(html) =>
                  setValues((current) => ({ ...current, [field.name]: html }))
                }
                placeholder={`Tulis ${field.label.toLowerCase()}...`}
                ariaLabel={field.label}
                className="mt-1.5"
              />
            ) : (
              <Input
                type={field.type === "date" ? "date" : field.type === "number" ? "number" : field.type === "email" ? "email" : "text"}
                value={values[field.name] ?? ""}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [field.name]: event.target.value }))
                }
                className="mt-1.5"
              />
            )}
          </div>
        ))}
      </div>
      {error ? <p className="mt-2 text-[11.5px] text-danger">{error}</p> : null}
    </Dialog>
  );
}
