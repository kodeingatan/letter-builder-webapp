"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Columns3,
  Eye,
  Files,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import type {
  FieldGroup,
  FieldRelation,
  FieldValue,
  GlobalField,
  GlobalFieldType,
  GlobalRecord,
  GlobalTable,
  RecordInputMode,
  RelationSourceTable,
} from "@/lib/entities";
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
import { RelationValueInput } from "./relation-picker";
import { RecordFormDialog } from "./record-form-dialog";
import { StructureSettingsDialog } from "./structure-settings-dialog";
import {
  INTERNAL_RELATION_ID_FIELD,
  fieldRelationConfig,
  isRelationFieldType,
  relationDisplayText,
  relationValuesOf,
} from "./relation-helpers";

type Tab = "structure" | "data" | "recycle";
type BulkAction = "delete" | "restore" | "purge";
type SortState = { columnId: string; direction: "asc" | "desc" } | null;

export interface OperationTableDefinition {
  id: string;
  name: string;
  slug: string;
  fields: Array<{ name: string; label: string; type: string }>;
}

type DataColumn =
  | { id: string; kind: "field"; field: GlobalField; label: string }
  | { id: string; kind: "meta"; key: "created_at" | "updated_at"; label: string };

function columnCellValue(
  record: GlobalRecord,
  column: DataColumn,
  relationSources: RelationSourceTable[],
): string | number | boolean | null {
  if (column.kind === "meta") {
    return column.key === "created_at" ? record.createdAt : record.updatedAt;
  }
  const raw = record.data[column.field.name] ?? null;
  if (isRelationFieldType(column.field.type)) {
    return relationDisplayText(column.field, raw, relationSources) || null;
  }
  if (Array.isArray(raw)) return raw.join(", ");
  return raw;
}

function columnSearchText(
  record: GlobalRecord,
  column: DataColumn,
  relationSources: RelationSourceTable[],
): string {
  const value = columnCellValue(record, column, relationSources);
  if (column.kind === "meta") {
    return `${formatDateTime(String(value ?? ""))} ${String(value ?? "")}`.toLowerCase();
  }
  if (column.field.type === "boolean") {
    return value ? "ya true 1" : "tidak false 0";
  }
  if (isRelationFieldType(column.field.type)) {
    const raw = record.data[column.field.name] ?? null;
    return `${relationDisplayText(column.field, raw, relationSources)} ${relationValuesOf(raw).join(" ")}`.toLowerCase();
  }
  return String(value ?? "").toLowerCase();
}

function compareRecords(
  a: GlobalRecord,
  b: GlobalRecord,
  column: DataColumn,
  direction: "asc" | "desc",
  relationSources: RelationSourceTable[],
): number {
  const rawA = columnCellValue(a, column, relationSources);
  const rawB = columnCellValue(b, column, relationSources);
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

  if (
    column.field.type === "number" ||
    (column.field.type === "operation" && typeof rawA === "number" && typeof rawB === "number")
  ) {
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
  { value: "operation", label: "Operasi" },
  { value: "relation", label: "Relation" },
  { value: "relation_multiple", label: "Relation multiple" },
];

export function TableWorkspace({
  table,
  fields: initialFields,
  groups: initialGroups,
  records: initialRecords,
  deletedRecords: initialDeletedRecords,
  tables,
  operationTables,
  relationSources: initialRelationSources,
  canEdit,
}: {
  table: GlobalTable;
  fields: GlobalField[];
  groups: FieldGroup[];
  records: GlobalRecord[];
  deletedRecords: GlobalRecord[];
  tables: GlobalTable[];
  operationTables: OperationTableDefinition[];
  relationSources: RelationSourceTable[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();

  const [name, setName] = useState(table.name);
  const [description, setDescription] = useState(table.description);
  const [fields, setFields] = useState(initialFields);
  const [groups, setGroups] = useState(initialGroups);
  const [inputMode, setInputMode] = useState<RecordInputMode>(table.recordInputMode);
  const [records, setRecords] = useState(initialRecords);
  const [deletedRecords, setDeletedRecords] = useState(initialDeletedRecords);
  const [tab, setTab] = useState<Tab>("structure");

  const relationSources = useMemo<RelationSourceTable[]>(() => {
    return initialRelationSources.map((source) => {
      if (source.id !== table.id) return source;
      return {
        ...source,
        fields: fields.map((field) => ({
          name: field.name,
          label: field.label,
          type: field.type,
        })),
        records: records.map((record) => ({ id: record.id, data: record.data })),
      };
    });
  }, [initialRelationSources, table.id, fields, records]);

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
  const [operationDialog, setOperationDialog] = useState<{
    record: GlobalRecord;
    field: GlobalField;
  } | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [structureSettingsOpen, setStructureSettingsOpen] = useState(false);
  const [fieldDialog, setFieldDialog] = useState<{ open: boolean; field: GlobalField | null }>({
    open: false,
    field: null,
  });
  const [deleteField, setDeleteField] = useState<GlobalField | null>(null);
  const [deleteRecord, setDeleteRecord] = useState<GlobalRecord | null>(null);
  const [draggingFieldId, setDraggingFieldId] = useState<string | null>(null);
  const [dragOverFieldId, setDragOverFieldId] = useState<string | null>(null);
  const [reorderingFields, setReorderingFields] = useState(false);
  const [deleteTableOpen, setDeleteTableOpen] = useState(false);
  const [recordForm, setRecordForm] = useState<{
    open: boolean;
    record: GlobalRecord | null;
  }>({ open: false, record: null });
  const [busy, setBusy] = useState(false);

  const groupNames = useMemo(
    () => new Map(groups.map((group) => [group.id, group.name])),
    [groups],
  );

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
      if (term) {
        const rawMatch = Object.values(record.data).some((value) =>
          String(value ?? "").toLowerCase().includes(term),
        );
        const relationMatch = fields
          .filter((field) => isRelationFieldType(field.type))
          .some((field) =>
            `${relationDisplayText(field, record.data[field.name], relationSources)} ${relationValuesOf(record.data[field.name]).join(" ")}`
              .toLowerCase()
              .includes(term),
          );
        if (!rawMatch && !relationMatch) return false;
      }
      return activeFilters.every(([column, value]) =>
        columnSearchText(record, column, relationSources).includes(value),
      );
    });

    if (sort) {
      const column = dataColumns.find((item) => item.id === sort.columnId);
      if (column) {
        result = [...result].sort((a, b) =>
          compareRecords(a, b, column, sort.direction, relationSources),
        );
      }
    }

    return result;
  }, [records, recordQuery, dataColumns, columnFilters, sort, fields, relationSources]);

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
    return deletedRecords.filter((record) => {
      const rawMatch = Object.values(record.data).some((value) =>
        String(value ?? "").toLowerCase().includes(term),
      );
      if (rawMatch) return true;
      return fields
        .filter((field) => isRelationFieldType(field.type))
        .some((field) =>
          `${relationDisplayText(field, record.data[field.name], relationSources)} ${relationValuesOf(record.data[field.name]).join(" ")}`
            .toLowerCase()
            .includes(term),
        );
    });
  }, [deletedRecords, recycleQuery, fields, relationSources]);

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

  const refreshData = async () => {
    try {
      const response = await fetch(`/api/tables/${table.id}`, { cache: "no-store" });
      if (!response.ok) return;
      const payload = (await response.json()) as {
        table?: GlobalTable;
        fields?: GlobalField[];
        groups?: FieldGroup[];
        records?: GlobalRecord[];
        deletedRecords?: GlobalRecord[];
      };
      if (payload.table) setInputMode(payload.table.recordInputMode);
      if (payload.fields) setFields(payload.fields);
      if (payload.groups) setGroups(payload.groups);
      if (payload.records) setRecords(payload.records);
      if (payload.deletedRecords) setDeletedRecords(payload.deletedRecords);
    } catch {
      // Keep the current state when the refresh fails.
    }
  };

  const moveField = async (sourceId: string, targetId: string) => {
    if (sourceId === targetId || reorderingFields) return;
    const sourceIndex = fields.findIndex((field) => field.id === sourceId);
    const targetIndex = fields.findIndex((field) => field.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const previous = fields;
    const next = [...fields];
    const [moved] = next.splice(sourceIndex, 1);
    next.splice(targetIndex, 0, moved);
    setFields(next.map((field, index) => ({ ...field, position: index })));
    setReorderingFields(true);
    try {
      const response = await fetch(`/api/tables/${table.id}/fields`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fieldIds: next.map((field) => field.id) }),
      });
      const payload = (await response.json()) as { fields?: GlobalField[]; error?: string };
      if (!response.ok || !payload.fields) {
        setFields(previous);
        toast.error(payload.error ?? "Gagal mengubah urutan field.");
        return;
      }
      setFields(payload.fields);
      router.refresh();
    } catch {
      setFields(previous);
      toast.error("Koneksi gagal", "Urutan field dikembalikan.");
    } finally {
      setReorderingFields(false);
    }
  };

  const handleFieldDragStart = (event: DragEvent<HTMLTableRowElement>, fieldId: string) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", fieldId);
    setDraggingFieldId(fieldId);
  };

  const handleFieldDragOver = (event: DragEvent<HTMLTableRowElement>, fieldId: string) => {
    if (!canEdit || reorderingFields) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverFieldId !== fieldId) setDragOverFieldId(fieldId);
  };

  const handleFieldDrop = (event: DragEvent<HTMLTableRowElement>, fieldId: string) => {
    event.preventDefault();
    const sourceId = draggingFieldId ?? event.dataTransfer.getData("text/plain");
    setDraggingFieldId(null);
    setDragOverFieldId(null);
    if (!canEdit || reorderingFields || !sourceId) return;
    void moveField(sourceId, fieldId);
  };

  const handleFieldDragEnd = () => {
    setDraggingFieldId(null);
    setDragOverFieldId(null);
  };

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

  const saveRecord = async (record: GlobalRecord, data: Record<string, FieldValue>) => {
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
        return;
      }
      if (payload.record) {
        setRecords((current) =>
          current.map((item) => (item.id === record.id ? payload.record! : item)),
        );
      }
      await refreshData();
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
      setSelectedIds((current) => {
        if (!current.has(removed.id)) return current;
        const next = new Set(current);
        next.delete(removed.id);
        return next;
      });
      setDeleteRecord(null);
      await refreshData();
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

      const count = payload.count ?? ids.length;
      setSelectedIds(new Set());
      setDeletedSelectedIds(new Set());
      setBulkDialog(null);
      await refreshData();

      if (action === "delete") {
        toast.success(`${count} baris dipindahkan ke Recycle Bin`);
      } else if (action === "restore") {
        toast.success(`${count} baris dipulihkan`);
      } else {
        toast.success(`${count} baris dihapus permanen`);
      }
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
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              disabled={!canEdit}
              onClick={() => setStructureSettingsOpen(true)}
            >
              <Settings2 className="h-3 w-3" />
              Pengaturan struktur
            </Button>
            <Button
              size="xs"
              variant="secondary"
              disabled={!canEdit}
              onClick={() => setFieldDialog({ open: true, field: null })}
            >
              <Plus className="h-3 w-3" />
              Field
            </Button>
          </div>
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
              onClick={() => setRecordForm({ open: true, record: null })}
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
                icon={<Table2 className="h-4 w-4" />}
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
            <>
              {canEdit ? (
                <div className="flex items-center gap-1.5 border-b border-line bg-warm/30 px-3 py-1.5 text-[11px] text-faint">
                  <GripVertical className="h-3.5 w-3.5 shrink-0" />
                  Seret baris untuk mengatur urutan field. Urutan ini dipakai saat menambah dan
                  mengubah baris.
                </div>
              ) : null}
              <table className="w-full border-collapse text-[12px]">
              <thead className="sticky top-0 z-10 bg-warm/95 text-left text-[10.5px] uppercase tracking-[0.05em] text-faint backdrop-blur">
                <tr>
                  <th className="w-8 border-b border-line px-2 py-2 text-center font-medium">
                    <span className="sr-only">Urutan</span>
                  </th>
                  <th className="border-b border-line px-3 py-2 font-medium">Label</th>
                  <th className="border-b border-line px-3 py-2 font-medium">Nama variabel</th>
                  <th className="border-b border-line px-3 py-2 font-medium">Tipe</th>
                  <th className="border-b border-line px-3 py-2 font-medium">Wajib</th>
                  <th className="border-b border-line px-3 py-2 font-medium">Pilihan / Ekspresi</th>
                  <th className="border-b border-line px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {fields.map((field) => (
                  <tr
                    key={field.id}
                    draggable={canEdit && !reorderingFields}
                    onDragStart={(event) => handleFieldDragStart(event, field.id)}
                    onDragOver={(event) => handleFieldDragOver(event, field.id)}
                    onDrop={(event) => handleFieldDrop(event, field.id)}
                    onDragEnd={handleFieldDragEnd}
                    className={`group hover:bg-warm/40 ${
                      draggingFieldId === field.id ? "opacity-45" : ""
                    } ${
                      dragOverFieldId === field.id && draggingFieldId !== field.id
                        ? "bg-brand/5"
                        : ""
                    }`}
                  >
                    <td className="border-b border-line px-2 py-1.5 text-center align-middle text-faint">
                      {canEdit ? (
                        <span
                          className={`inline-flex cursor-grab items-center justify-center active:cursor-grabbing ${
                            reorderingFields ? "cursor-wait opacity-50" : ""
                          }`}
                          title="Seret untuk mengubah urutan field"
                          aria-hidden="true"
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>
                      ) : null}
                    </td>
                    <td className="border-b border-line px-3 py-1.5 font-medium text-ink">
                      {field.label}
                      {field.config.description ? (
                        <p className="mt-0.5 text-[11px] font-normal text-faint">
                          {field.config.description}
                        </p>
                      ) : null}
                      {groups.length > 0 || field.groupId ? (
                        <span className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-[3px] bg-warm px-1.5 py-0.5 text-[10px] font-normal text-faint">
                          {field.groupId
                            ? groupNames.get(field.groupId) ?? "Grup tidak ditemukan"
                            : "Tanpa grup"}
                        </span>
                      ) : null}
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
                    <td className="max-w-[260px] border-b border-line px-3 py-1.5 text-[11px] text-faint">
                      {field.type === "operation" ? (
                        <code
                          className="block truncate rounded-[3px] bg-warm px-1 py-0.5 font-mono text-[10.5px] text-muted"
                          title={field.config.code}
                        >
                          {field.config.code || "—"}
                        </code>
                      ) : isRelationFieldType(field.type) ? (
                        (() => {
                          const config = fieldRelationConfig(field);
                          if (!config) return "Konfigurasi belum lengkap";
                          const target = operationTables.find(
                            (item) => item.id === config.targetTableId,
                          );
                          const display =
                            config.displayField === INTERNAL_RELATION_ID_FIELD
                              ? "ID baris"
                              : target?.fields.find((item) => item.name === config.displayField)
                                  ?.label ?? config.displayField;
                          return `→ ${target?.name ?? "Tabel tidak ditemukan"} · tampil: ${display}`;
                        })()
                      ) : field.options.length > 0 ? (
                        field.options.join(", ")
                      ) : (
                        "—"
                      )}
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
            </>
          )
        ) : fields.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={<Table2 className="h-4 w-4" />}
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
                    <th className="sticky right-0 z-20 w-24 min-w-[96px] border-b border-l border-line bg-warm px-2 py-2 text-right font-medium shadow-[-8px_0_12px_-12px_rgba(0,0,0,0.18)]">
                      <span className="sr-only">Aksi</span>
                    </th>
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
                            const value = columnCellValue(record, column, relationSources);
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
                                relationSources={relationSources}
                                onSave={(value) =>
                                  saveRecord(record, { ...record.data, [column.field.name]: value })
                                }
                                onOperationClick={
                                  canEdit && column.field.type === "operation"
                                    ? () =>
                                        setOperationDialog({
                                          record,
                                          field: column.field,
                                        })
                                    : undefined
                                }
                              />
                            </td>
                          );
                        })}
                        <td
                          className={`sticky right-0 z-[5] border-b border-l border-line px-1 py-1 text-right shadow-[-8px_0_12px_-12px_rgba(0,0,0,0.18)] ${
                            selected
                              ? "bg-brand-soft"
                              : "bg-canvas group-hover:bg-warm"
                          }`}
                        >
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
                              <>
                                <button
                                  type="button"
                                  onClick={() => setRecordForm({ open: true, record })}
                                  className="rounded-[3px] p-1 text-faint opacity-0 transition-opacity hover:bg-warm hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
                                  aria-label={`Edit baris ${index + 1}`}
                                  title="Edit baris"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteRecord(record)}
                                  className="rounded-[3px] p-1 text-faint opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                                  aria-label="Hapus baris"
                                  title="Pindahkan ke Recycle Bin"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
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
              icon={<Trash2 className="h-4 w-4" />}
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
                              relationSources={relationSources}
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
                      relationSources={relationSources}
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
        fields={fields}
        groups={groups}
        tableId={table.id}
        operationTables={operationTables}
        onClose={() => setFieldDialog({ open: false, field: null })}
        onSaved={(field, mode) => {
          setFields((current) =>
            mode === "create"
              ? [...current, field]
              : current.map((item) => (item.id === field.id ? field : item)),
          );
          setFieldDialog({ open: false, field: null });
          void refreshData();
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
            await refreshData();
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

      <StructureSettingsDialog
        open={structureSettingsOpen}
        onClose={() => setStructureSettingsOpen(false)}
        tableId={table.id}
        inputMode={inputMode}
        groups={groups}
        fields={fields}
        onSaved={(updatedTable, updatedGroups) => {
          setInputMode(updatedTable.recordInputMode);
          setGroups(updatedGroups);
          setStructureSettingsOpen(false);
          router.refresh();
        }}
      />

      <RecordFormDialog
        open={recordForm.open}
        mode={recordForm.record ? "edit" : "create"}
        fields={fields}
        groups={groups}
        record={recordForm.record}
        inputMode={inputMode}
        relationSources={relationSources}
        tableId={table.id}
        onClose={() => setRecordForm({ open: false, record: null })}
        onSaved={(saved, mode) => {
          setRecords((current) =>
            mode === "create"
              ? [...current, saved]
              : current.map((item) => (item.id === saved.id ? saved : item)),
          );
          setRecordForm({ open: false, record: null });
          toast.success(mode === "create" ? "Baris ditambahkan" : "Baris diperbarui");
          void refreshData();
          router.refresh();
        }}
      />

      <OperationEditDialog
        open={Boolean(operationDialog?.record && operationDialog?.field)}
        record={operationDialog?.record ?? null}
        field={operationDialog?.field ?? null}
        fields={fields}
        tableId={table.id}
        operationTables={operationTables}
        onClose={() => setOperationDialog(null)}
        onRowSaved={(saved) => {
          setRecords((current) =>
            current.map((item) => (item.id === saved.id ? saved : item)),
          );
          setOperationDialog(null);
          toast.success("Operasi baris diperbarui");
          void refreshData();
          router.refresh();
        }}
        onFieldSaved={(saved) => {
          setFields((current) =>
            current.map((item) => (item.id === saved.id ? saved : item)),
          );
          setOperationDialog(null);
          toast.success("Ekspresi operasi diperbarui untuk semua baris");
          void refreshData();
          router.refresh();
        }}
      />
    </div>
  );
}

function RecordCell({
  field,
  value,
  readOnly,
  relationSources,
  onSave,
  onOperationClick,
}: {
  field: GlobalField;
  value: FieldValue;
  readOnly: boolean;
  relationSources: RelationSourceTable[];
  onSave: (value: FieldValue) => void;
  onOperationClick?: () => void;
}) {
  const [local, setLocal] = useState<FieldValue>(value);
  const [richTextOpen, setRichTextOpen] = useState(false);
  const [richTextDraft, setRichTextDraft] = useState(String(value ?? ""));
  const baseClass =
    "w-full rounded-[3px] border border-transparent bg-transparent px-1.5 py-1 text-[12px] hover:border-line focus:border-brand focus:bg-canvas focus:outline-none";

  if (field.type === "operation") {
    const text =
      value === null || value === undefined || value === ""
        ? "—"
        : Array.isArray(value)
          ? value.join(", ")
          : String(value);
    if (readOnly || !onOperationClick) {
      return (
        <span
          className="block whitespace-pre-wrap break-words px-1.5 py-1 text-[12px] text-muted"
          title={text}
        >
          {text}
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={onOperationClick}
        className="group/op flex w-full items-start gap-1 rounded-[3px] border border-transparent px-1.5 py-1 text-left text-[12px] text-muted hover:border-line hover:bg-warm/50 focus:border-brand focus:outline-none"
        title="Klik untuk mengedit ekspresi operasi"
        aria-label={`Edit operasi ${field.label}`}
      >
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{text}</span>
        <Pencil className="mt-0.5 h-3 w-3 shrink-0 text-faint opacity-0 transition-opacity group-hover/op:opacity-100" />
      </button>
    );
  }

  if (isRelationFieldType(field.type)) {
    return (
      <RelationValueInput
        field={field}
        value={value}
        sources={relationSources}
        readOnly={readOnly}
        compact
        onChange={readOnly ? undefined : (next) => onSave(next)}
      />
    );
  }

  if (field.type === "rich_text") {
    const html = String(value ?? "");
    const preview = html ? (
      <div
        className="max-h-40 overflow-y-auto px-1.5 py-1 text-[12px] text-muted [&_a]:text-brand [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-2 [&_code]:rounded [&_code]:bg-warm [&_code]:px-1 [&_code]:font-mono [&_h1]:my-1 [&_h1]:text-[15px] [&_h1]:font-semibold [&_h2]:my-1 [&_h2]:text-[14px] [&_h2]:font-semibold [&_h3]:my-1 [&_h3]:text-[13px] [&_h3]:font-semibold [&_hr]:my-2 [&_mark]:rounded [&_mark]:px-0.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_pre]:my-1 [&_pre]:overflow-x-auto [&_pre]:rounded-[4px] [&_pre]:bg-ink [&_pre]:p-2 [&_pre]:text-canvas [&_ul]:list-disc [&_ul]:pl-4 [&_table]:my-1 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-line [&_td]:px-1.5 [&_td]:py-1 [&_td]:align-top [&_th]:border [&_th]:border-line [&_th]:bg-warm [&_th]:px-1.5 [&_th]:py-1 [&_th]:text-left [&_th]:align-top [&_img]:my-1 [&_img]:max-w-full [&_img]:rounded"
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

interface OperationSuggestion {
  label: string;
  insert: string;
  detail: string;
  group: string;
  cursorOffset?: number;
}

function getOperationSuggestions(
  query: string,
  currentFields: GlobalField[],
  excludeFieldId: string | undefined,
  tables: OperationTableDefinition[],
  relations: FieldRelation[],
): OperationSuggestion[] {
  const suggestions: OperationSuggestion[] = [];
  const normalizedQuery = query.trim().toLowerCase();
  const localFields = currentFields.filter((item) => item.id !== excludeFieldId);

  for (const field of localFields) {
    if (isRelationFieldType(field.type)) {
      const relationConfig = fieldRelationConfig(field);
      const target = relationConfig
        ? tables.find((item) => item.id === relationConfig.targetTableId) ?? null
        : null;
      const multiple = field.type === "relation_multiple";
      const group = multiple ? "Relasi field (array)" : "Relasi field (objek)";
      suggestions.push({
        label: field.name,
        insert: field.name,
        detail: target
          ? `${multiple ? "Array objek relasi" : "Objek relasi"} → ${target.name}`
          : `Field relasi: ${field.label}`,
        group,
      });
      if (target) {
        if (multiple) {
          suggestions.push({
            label: `${field.name}[0]`,
            insert: `${field.name}[0]`,
            detail: `Objek pertama array relasi → ${target.name}`,
            group,
          });
        }
        for (const targetField of target.fields) {
          suggestions.push({
            label: `${field.name}.${targetField.name}`,
            insert: `${field.name}.${targetField.name}`,
            detail: `${target.name} · ${targetField.label}${multiple ? " (semua baris)" : ""}`,
            group,
          });
        }
      }
      continue;
    }
    suggestions.push({
      label: field.name,
      insert: field.name,
      detail: `Field: ${field.label}${field.type === "operation" ? " · operasi" : ""}`,
      group: "Field tabel ini",
    });
  }
  if (normalizedQuery === "" || normalizedQuery.startsWith("record")) {
    for (const field of localFields) {
      suggestions.push({
        label: `record.${field.name}`,
        insert: `record.${field.name}`,
        detail: `Akses eksplisit: ${field.label}`,
        group: "Record",
      });
    }
  }

  for (const relation of relations) {
    if (!relation.alias.trim()) continue;
    const target = tables.find((item) => item.id === relation.tableId);
    suggestions.push({
      label: `rel.${relation.alias}`,
      insert: `rel.${relation.alias}`,
      detail: target ? `Relasi → ${target.name}` : "Relasi tabel",
      group: "Relasi",
    });
    if (target) {
      for (const field of target.fields) {
        suggestions.push({
          label: `rel.${relation.alias}.${field.name}`,
          insert: `rel.${relation.alias}.${field.name}`,
          detail: `${target.name} · ${field.label}`,
          group: "Relasi",
        });
      }
    }
  }

  const helpers: Array<{ label: string; insert: string; detail: string; cursorOffset?: number }> = [
    { label: "concat(...)", insert: "concat()", detail: "Gabungkan beberapa nilai menjadi teks", cursorOffset: 7 },
    { label: "upper()", insert: "upper()", detail: "Ubah teks menjadi huruf besar", cursorOffset: 6 },
    { label: "lower()", insert: "lower()", detail: "Ubah teks menjadi huruf kecil", cursorOffset: 6 },
    { label: "trim()", insert: "trim()", detail: "Hapus spasi di awal dan akhir teks", cursorOffset: 5 },
    { label: "round(nilai, digit)", insert: "round()", detail: "Bulatkan angka", cursorOffset: 6 },
    { label: "number(nilai)", insert: "number()", detail: "Ubah nilai menjadi angka", cursorOffset: 7 },
    { label: "string(nilai)", insert: "string()", detail: "Ubah nilai menjadi teks", cursorOffset: 7 },
    { label: "coalesce(...)", insert: "coalesce()", detail: "Ambil nilai pertama yang tidak kosong", cursorOffset: 9 },
    { label: "lookup(tabel, kunci, nilai)", insert: 'lookup("", "", )', detail: "Ambil baris dari tabel lain berdasarkan field kunci", cursorOffset: 8 },
  ];
  for (const helper of helpers) {
    suggestions.push({ ...helper, group: "Fungsi" });
  }

  for (const table of tables) {
    if (table.fields.length === 0) continue;
    const keyField =
      table.fields.find((field) => ["kode", "id", "key"].includes(field.name))?.name ??
      table.fields[0].name;
    const valueField =
      table.fields.find((field) => ["nama", "name", "label"].includes(field.name))?.name ??
      table.fields[1]?.name ??
      table.fields[0].name;
    const localKeyCandidate =
      localFields.find((field) => field.name === keyField) ??
      localFields.find((field) => field.name.toLowerCase().includes(keyField.toLowerCase())) ??
      localFields.find(
        (field) => !isRelationFieldType(field.type) && field.type !== "operation",
      ) ??
      localFields[0];
    const keyValueExpr = localKeyCandidate?.name ?? "";
    suggestions.push({
      label: `lookup ${table.name}`,
      insert: keyValueExpr
        ? `lookup("${table.slug}", "${keyField}", ${keyValueExpr})`
        : `lookup("${table.slug}", "${keyField}", )`,
      detail: `Ambil baris ${table.name} berdasarkan ${keyField}`,
      group: "Lookup tabel",
      cursorOffset: keyValueExpr
        ? undefined
        : `lookup("${table.slug}", "${keyField}", `.length,
    });
    if (keyValueExpr) {
      suggestions.push({
        label: `lookup ${table.name}.${valueField}`,
        insert: `lookup("${table.slug}", "${keyField}", ${keyValueExpr}, "${valueField}")`,
        detail: `Ambil ${valueField} dari ${table.name} berdasarkan ${keyField}`,
        group: "Lookup tabel",
      });
    }
  }

  const filtered = normalizedQuery
    ? suggestions.filter(
        (item) =>
          item.label.toLowerCase().includes(normalizedQuery) ||
          item.insert.toLowerCase().includes(normalizedQuery) ||
          item.detail.toLowerCase().includes(normalizedQuery),
      )
    : suggestions;

  const seen = new Set<string>();
  const unique: OperationSuggestion[] = [];
  for (const item of filtered) {
    const key = `${item.group}\u0000${item.insert}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique.slice(0, 120);
}

function OperationCodeEditor({
  value,
  onChange,
  currentFields,
  excludeFieldId,
  tables,
  relations,
}: {
  value: string;
  onChange: (value: string) => void;
  currentFields: GlobalField[];
  excludeFieldId?: string;
  tables: OperationTableDefinition[];
  relations: FieldRelation[];
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const suggestionListRef = useRef<HTMLDivElement>(null);
  const [suggestionState, setSuggestionState] = useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const suggestions = suggestionState
    ? getOperationSuggestions(
        suggestionState.query,
        currentFields,
        excludeFieldId,
        tables,
        relations,
      )
    : [];
  const safeIndex =
    suggestions.length === 0 ? 0 : Math.min(selectedIndex, suggestions.length - 1);

  useEffect(() => {
    if (!suggestionState) return;
    const container = suggestionListRef.current;
    const item = container?.querySelector<HTMLElement>(
      `[data-suggestion-index="${safeIndex}"]`,
    );
    if (!container || !item) return;
    const containerRect = container.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    if (itemRect.top < containerRect.top) {
      container.scrollTop -= containerRect.top - itemRect.top;
    } else if (itemRect.bottom > containerRect.bottom) {
      container.scrollTop += itemRect.bottom - containerRect.bottom;
    }
  }, [safeIndex, suggestionState]);

  const groupedSuggestions = useMemo(() => {
    const groups = new Map<string, Array<{ item: OperationSuggestion; index: number }>>();
    suggestions.forEach((item, index) => {
      const list = groups.get(item.group) ?? [];
      list.push({ item, index });
      groups.set(item.group, list);
    });
    return [...groups.entries()];
  }, [suggestions]);

  const openSuggestionsAtCursor = () => {
    const textarea = textareaRef.current;
    const position = textarea?.selectionStart ?? value.length;
    const end = textarea?.selectionEnd ?? position;
    const before = value.slice(0, position);
    const match = /[A-Za-z_][A-Za-z0-9_.]*$/.exec(before);
    const query = match?.[0] ?? "";
    setSuggestionState({ start: position - query.length, end, query });
    setSelectedIndex(0);
  };

  const insertSuggestion = (suggestion: OperationSuggestion) => {
    if (!suggestionState) return;
    const next =
      value.slice(0, suggestionState.start) +
      suggestion.insert +
      value.slice(suggestionState.end);
    onChange(next);
    setSuggestionState(null);
    setSelectedIndex(0);
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      const cursor = suggestionState.start + (suggestion.cursorOffset ?? suggestion.insert.length);
      textarea.focus();
      textarea.setSelectionRange(cursor, cursor);
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && (event.code === "Space" || event.key === " ")) {
      event.preventDefault();
      openSuggestionsAtCursor();
      return;
    }

    if (!suggestionState || suggestions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((safeIndex + 1) % suggestions.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((safeIndex - 1 + suggestions.length) % suggestions.length);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setSuggestionState(null);
      return;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      insertSuggestion(suggestions[safeIndex]);
    }
  };

  return (
    <div className="mt-1.5">
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          if (suggestionState) setSuggestionState(null);
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => setSuggestionState(null)}
        rows={5}
        spellCheck={false}
        placeholder='concat(nama, " - ", nip)'
        aria-label="Ekspresi operasi"
        className="min-h-[112px] w-full resize-y rounded-[6px] border border-line bg-canvas px-2.5 py-2 font-mono text-[12px] leading-relaxed text-ink placeholder:text-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-faint">
        <span>
          Tekan <kbd className="rounded border border-line bg-warm px-1">Ctrl</kbd>+
          <kbd className="rounded border border-line bg-warm px-1">Spasi</kbd> untuk saran field,
          relasi, dan fungsi.
        </span>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={openSuggestionsAtCursor}
          className="rounded-[3px] px-1.5 py-0.5 font-medium text-brand hover:bg-warm"
        >
          Saran
        </button>
      </div>
      {suggestionState ? (
        <div
          ref={suggestionListRef}
          className="mt-1.5 max-h-56 overflow-y-auto rounded-[6px] border border-line bg-canvas shadow-sm"
        >
          {suggestions.length === 0 ? (
            <p className="px-2.5 py-2 text-[11px] text-faint">Tidak ada saran yang cocok.</p>
          ) : (
            groupedSuggestions.map(([group, items]) => (
              <div key={group} className="border-b border-line last:border-b-0">
                <div className="bg-warm/70 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-faint">
                  {group}
                </div>
                {items.map(({ item, index }) => (
                  <button
                    key={`${group}:${item.insert}`}
                    type="button"
                    data-suggestion-index={index}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseMove={() => setSelectedIndex(index)}
                    onClick={() => insertSuggestion(item)}
                    className={`flex w-full items-center justify-between gap-3 px-2.5 py-1 text-left text-[11.5px] ${
                      index === safeIndex ? "bg-brand/10 text-ink" : "text-muted hover:bg-warm"
                    }`}
                  >
                    <span className="min-w-0 truncate font-mono">{item.label}</span>
                    <span className="shrink-0 truncate text-[10.5px] text-faint">{item.detail}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

const RELATION_VALUE_TYPES = new Set(["text", "longtext", "number", "date", "select", "email"]);

function defaultRelationDisplayField(
  fields: Array<{ name: string; label: string; type: string }>,
): string {
  const preferred = fields.find((item) => ["nama", "name", "label", "judul"].includes(item.name));
  if (preferred) return preferred.name;
  const textField = fields.find((item) => ["text", "longtext", "email", "number"].includes(item.type));
  return textField?.name ?? INTERNAL_RELATION_ID_FIELD;
}

function FieldDialog({
  open,
  field,
  fields: currentFields,
  groups,
  tableId,
  operationTables,
  onClose,
  onSaved,
}: {
  open: boolean;
  field: GlobalField | null;
  fields: GlobalField[];
  groups: FieldGroup[];
  tableId: string;
  operationTables: OperationTableDefinition[];
  onClose: () => void;
  onSaved: (field: GlobalField, mode: "create" | "update") => void;
}) {
  const toast = useToast();
  const [label, setLabel] = useState(field?.label ?? "");
  const [name, setName] = useState(field?.name ?? "");
  const [description, setDescription] = useState(field?.config.description ?? "");
  const [groupName, setGroupName] = useState(
    field?.groupId ? groups.find((group) => group.id === field.groupId)?.name ?? "" : "",
  );
  const [type, setType] = useState<GlobalFieldType>(field?.type ?? "text");
  const [options, setOptions] = useState(field?.options.join(", ") ?? "");
  const [required, setRequired] = useState(field?.required ?? false);
  const [code, setCode] = useState(field?.config.code ?? "");
  const [relations, setRelations] = useState<FieldRelation[]>(
    field?.config.relations.map((relation) => ({ ...relation })) ?? [],
  );
  const [relationTableId, setRelationTableId] = useState(
    field?.config.relation?.targetTableId ?? "",
  );
  const [relationValueField, setRelationValueField] = useState(
    field?.config.relation?.valueField ?? INTERNAL_RELATION_ID_FIELD,
  );
  const [relationDisplayField, setRelationDisplayField] = useState(
    field?.config.relation?.displayField ?? "",
  );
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
    setDescription(field?.config.description ?? "");
    setGroupName(
      field?.groupId ? groups.find((group) => group.id === field.groupId)?.name ?? "" : "",
    );
    setType(field?.type ?? "text");
    setOptions(field?.options.join(", ") ?? "");
    setRequired(field?.required ?? false);
    setCode(field?.config.code ?? "");
    setRelations(field?.config.relations.map((relation) => ({ ...relation })) ?? []);
    setRelationTableId(field?.config.relation?.targetTableId ?? "");
    setRelationValueField(field?.config.relation?.valueField ?? INTERNAL_RELATION_ID_FIELD);
    setRelationDisplayField(field?.config.relation?.displayField ?? "");
    setAutoName(!field);
    setError(null);
  }

  const localFields = currentFields.filter((item) => item.id !== field?.id);
  const relationTarget = operationTables.find((item) => item.id === relationTableId) ?? null;
  const relationValueFields = (relationTarget?.fields ?? []).filter((item) =>
    RELATION_VALUE_TYPES.has(item.type),
  );
  const relationDisplayFields = (relationTarget?.fields ?? []).filter(
    (item) => item.type !== "relation" && item.type !== "relation_multiple",
  );

  const handleRelationTargetTable = (nextTableId: string) => {
    setRelationTableId(nextTableId);
    const target = operationTables.find((item) => item.id === nextTableId);
    setRelationValueField(INTERNAL_RELATION_ID_FIELD);
    setRelationDisplayField(target ? defaultRelationDisplayField(target.fields) : "");
  };

  const updateRelation = (index: number, patch: Partial<FieldRelation>) => {
    setRelations((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
  };

  const addRelation = () => {
    setRelations((current) => [
      ...current,
      {
        alias: "",
        tableId: "",
        localField: localFields[0]?.name ?? "",
        targetField: "",
      },
    ]);
  };

  const handleRelationTable = (index: number, nextTableId: string) => {
    setRelations((current) =>
      current.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        const target = operationTables.find((entry) => entry.id === nextTableId);
        return {
          ...item,
          tableId: nextTableId,
          localField: item.localField || localFields[0]?.name || "",
          targetField:
            target?.fields.find((entry) => entry.name === item.targetField)?.name ??
            target?.fields[0]?.name ??
            "",
        };
      }),
    );
  };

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

    const cleanRelations = relations.map((relation) => ({
      alias: relation.alias.trim(),
      tableId: relation.tableId.trim(),
      localField: relation.localField.trim(),
      targetField: relation.targetField.trim(),
    }));

    if (type === "operation") {
      if (!code.trim()) {
        setError("Kode operasi wajib diisi.");
        return;
      }
      if (
        cleanRelations.some(
          (relation) =>
            !relation.alias || !relation.tableId || !relation.localField || !relation.targetField,
        )
      ) {
        setError("Lengkapi alias, tabel, field lokal, dan field target pada semua relasi.");
        return;
      }
    }

    if (isRelationFieldType(type)) {
      if (!relationTableId || !relationValueField || !relationDisplayField) {
        setError("Lengkapi tabel relasi, kolom nilai relasi, dan kolom tampilan relasi.");
        return;
      }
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
            groupName: groupName.trim(),
            required: type === "operation" ? false : required,
            options:
              type === "select"
                ? options
                    .split(",")
                    .map((option) => option.trim())
                    .filter(Boolean)
                : [],
            config: {
              description: description.trim(),
              ...(type === "operation"
                ? { code: code.trim(), relations: cleanRelations }
                : isRelationFieldType(type)
                  ? {
                      relation: {
                        targetTableId: relationTableId,
                        valueField: relationValueField,
                        displayField: relationDisplayField,
                      },
                    }
                  : {}),
            },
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
      <div className="flex max-h-[68vh] flex-col gap-3 overflow-y-auto pr-1">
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
        <div>
          <label className="text-[12px] font-medium text-muted">
            Deskripsi <span className="font-normal text-faint">(opsional)</span>
          </label>
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Petunjuk singkat untuk field ini"
            rows={2}
            maxLength={240}
            className="mt-1.5"
          />
        </div>
        <div>
          <label className="text-[12px] font-medium text-muted">
            Grup field <span className="font-normal text-faint">(opsional)</span>
          </label>
          <Input
            value={groupName}
            list="field-group-options"
            onChange={(event) => setGroupName(event.target.value)}
            placeholder="Pilih grup yang ada atau ketik nama grup baru"
            maxLength={60}
            className="mt-1.5"
          />
          <datalist id="field-group-options">
            {groups.map((group) => (
              <option key={group.id} value={group.name} />
            ))}
          </datalist>
          {groups.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {groups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => setGroupName(group.name)}
                  className={`rounded-[3px] border px-1.5 py-0.5 text-[10.5px] transition-colors ${
                    groupName.trim().toLowerCase() === group.name.toLowerCase()
                      ? "border-brand bg-brand/10 text-brand"
                      : "border-line bg-warm/40 text-muted hover:bg-warm"
                  }`}
                >
                  {group.name}
                </button>
              ))}
            </div>
          ) : null}
          <p className="mt-1 text-[10.5px] text-faint">
            Kosongkan untuk tanpa grup. Nama grup yang sudah ada akan dipakai ulang secara
            otomatis.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[12px] font-medium text-muted">Tipe</label>
            <Select
              value={type}
              onChange={(event) => {
                const nextType = event.target.value as GlobalFieldType;
                setType(nextType);
                if (nextType === "operation") setRequired(false);
              }}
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
            <label
              className={`flex items-center gap-2 text-[12px] text-muted ${
                type === "operation" ? "cursor-not-allowed opacity-60" : ""
              }`}
            >
              <Checkbox
                checked={type === "operation" ? false : required}
                disabled={type === "operation"}
                onChange={(event) => setRequired(event.target.checked)}
              />
              {type === "operation" ? "Wajib diisi (tidak berlaku)" : "Wajib diisi"}
            </label>
          </div>
        </div>
        {isRelationFieldType(type) ? (
          <div className="flex flex-col gap-2.5 rounded-[6px] border border-line bg-warm/30 p-2.5">
            <div>
              <div className="text-[12px] font-medium text-muted">Konfigurasi relasi</div>
              <p className="text-[10.5px] text-faint">
                Field ini menjadi kolom relasi pada tabel saat ini. Pilih tabel target, kolom
                nilai yang disimpan, dan kolom yang ditampilkan.
              </p>
            </div>
            <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
              Tabel relasi
              <Select
                value={relationTableId}
                onChange={(event) => handleRelationTargetTable(event.target.value)}
                className="h-8 text-[11.5px]"
              >
                <option value="">Pilih tabel…</option>
                {operationTables.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </label>
            {relationTarget ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                  Kolom nilai relasi
                  <Select
                    value={relationValueField}
                    onChange={(event) => setRelationValueField(event.target.value)}
                    className="h-8 text-[11.5px]"
                  >
                    <option value={INTERNAL_RELATION_ID_FIELD}>ID baris (internal)</option>
                    {relationValueFields.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.label} ({item.name})
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                  Kolom tampilan
                  <Select
                    value={relationDisplayField}
                    onChange={(event) => setRelationDisplayField(event.target.value)}
                    className="h-8 text-[11.5px]"
                  >
                    <option value={INTERNAL_RELATION_ID_FIELD}>ID baris (internal)</option>
                    {relationDisplayFields.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.label} ({item.name})
                      </option>
                    ))}
                  </Select>
                </label>
              </div>
            ) : (
              <p className="text-[11px] text-faint">Pilih tabel relasi untuk melihat kolomnya.</p>
            )}
          </div>
        ) : null}
        {type === "operation" ? (
          <div className="flex flex-col gap-2.5">
            <div>
              <label className="text-[12px] font-medium text-muted">Ekspresi operasi</label>
              <OperationCodeEditor
                value={code}
                onChange={setCode}
                currentFields={currentFields}
                excludeFieldId={field?.id}
                tables={operationTables}
                relations={relations}
              />
              <p className="mt-1 text-[10.5px] text-faint">
                Contoh: <code>concat(nama, &quot; - &quot;, nip)</code>,{" "}
                <code>jumlah * harga</code>, <code>unit.nama</code> (objek relasi),{" "}
                <code>anggota.nama</code> (array relasi), atau{" "}
                <code>lookup(&quot;unit_kerja&quot;, &quot;kode&quot;, kode_unit).nama</code>.
              </p>
            </div>
            <div className="rounded-[6px] border border-line bg-warm/30 p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[12px] font-medium text-muted">Relasi tabel</div>
                  <p className="text-[10.5px] text-faint">
                    Field relasi dapat langsung dipakai sebagai objek/array. Blok ini opsional
                    untuk akses manual baris pertama lewat <code>rel.alias.field</code>.
                  </p>
                </div>
                <Button size="xs" variant="secondary" type="button" onClick={addRelation}>
                  <Plus className="h-3 w-3" />
                  Relasi
                </Button>
              </div>
              {relations.length === 0 ? (
                <p className="mt-2 text-[11px] text-faint">
                  Opsional. Tambahkan relasi manual bila perlu mengambil baris dari tabel lain.
                </p>
              ) : (
                <div className="mt-2 flex flex-col gap-2">
                  {relations.map((relation, index) => {
                    const targetTable = operationTables.find(
                      (item) => item.id === relation.tableId,
                    );
                    return (
                      <div
                        key={index}
                        className="rounded-[5px] border border-line bg-canvas p-2"
                      >
                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                            Alias
                            <Input
                              value={relation.alias}
                              onChange={(event) =>
                                updateRelation(index, { alias: event.target.value })
                              }
                              placeholder="unit"
                              className="h-8 font-mono text-[11.5px]"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                            Tabel target
                            <Select
                              value={relation.tableId}
                              onChange={(event) =>
                                handleRelationTable(index, event.target.value)
                              }
                              className="h-8 text-[11.5px]"
                            >
                              <option value="">Pilih tabel…</option>
                              {operationTables.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.name}
                                </option>
                              ))}
                            </Select>
                          </label>
                          <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                            Field tabel ini
                            <Select
                              value={relation.localField}
                              onChange={(event) =>
                                updateRelation(index, { localField: event.target.value })
                              }
                              className="h-8 text-[11.5px]"
                            >
                              <option value="">Pilih field…</option>
                              {localFields.map((item) => (
                                <option key={item.id} value={item.name}>
                                  {item.label} ({item.name})
                                </option>
                              ))}
                            </Select>
                          </label>
                          <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                            Field tabel target
                            <Select
                              value={relation.targetField}
                              onChange={(event) =>
                                updateRelation(index, { targetField: event.target.value })
                              }
                              disabled={!targetTable}
                              className="h-8 text-[11.5px]"
                            >
                              <option value="">Pilih field…</option>
                              {(targetTable?.fields ?? []).map((item) => (
                                <option key={item.name} value={item.name}>
                                  {item.label} ({item.name})
                                </option>
                              ))}
                            </Select>
                          </label>
                        </div>
                        <div className="mt-1.5 flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setRelations((current) =>
                                current.filter((_, itemIndex) => itemIndex !== index),
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-medium text-danger hover:bg-danger-soft"
                          >
                            <Trash2 className="h-3 w-3" />
                            Hapus relasi
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : null}
        {type === "select" ? (
          <Field label="Pilihan (pisahkan dengan koma)" hint="mis. PNS, PPPK, Honorer">
            <Input value={options} onChange={(event) => setOptions(event.target.value)} />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

function OperationEditDialog({
  open,
  record,
  field,
  fields,
  tableId,
  operationTables,
  onClose,
  onRowSaved,
  onFieldSaved,
}: {
  open: boolean;
  record: GlobalRecord | null;
  field: GlobalField | null;
  fields: GlobalField[];
  tableId: string;
  operationTables: OperationTableDefinition[];
  onClose: () => void;
  onRowSaved: (record: GlobalRecord) => void;
  onFieldSaved: (field: GlobalField) => void;
}) {
  const dialogKey = `${open}:${record?.id ?? ""}:${field?.id ?? ""}`;
  const initialCode = useMemo(() => {
    if (!field) return "";
    return record?.operationOverrides?.[field.name] ?? field.config.code ?? "";
  }, [field, record]);

  const [code, setCode] = useState(initialCode);
  const [relations, setRelations] = useState<FieldRelation[]>(
    field?.config.relations.map((relation) => ({ ...relation })) ?? [],
  );
  const [previewValue, setPreviewValue] = useState<string | number | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewDone, setPreviewDone] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [savingRow, setSavingRow] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastKey, setLastKey] = useState(dialogKey);

  if (dialogKey !== lastKey) {
    setLastKey(dialogKey);
    setCode(initialCode);
    setRelations(field?.config.relations.map((relation) => ({ ...relation })) ?? []);
    setPreviewValue(null);
    setPreviewError(null);
    setPreviewDone(false);
    setPreviewLoading(false);
    setSavingRow(false);
    setSavingAll(false);
    setError(null);
  }

  const localFields = useMemo(
    () => (field ? fields.filter((item) => item.id !== field.id) : fields),
    [fields, field],
  );

  const updateRelation = (index: number, patch: Partial<FieldRelation>) => {
    setRelations((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
    setPreviewDone(false);
  };

  const addRelation = () => {
    setRelations((current) => [
      ...current,
      {
        alias: "",
        tableId: "",
        localField: localFields[0]?.name ?? "",
        targetField: "",
      },
    ]);
    setPreviewDone(false);
  };

  const handleRelationTable = (index: number, nextTableId: string) => {
    setRelations((current) =>
      current.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        const target = operationTables.find((entry) => entry.id === nextTableId);
        return {
          ...item,
          tableId: nextTableId,
          localField: item.localField || localFields[0]?.name || "",
          targetField:
            target?.fields.find((entry) => entry.name === item.targetField)?.name ??
            target?.fields[0]?.name ??
            "",
        };
      }),
    );
    setPreviewDone(false);
  };

  const cleanRelations = () =>
    relations.map((relation) => ({
      alias: relation.alias.trim(),
      tableId: relation.tableId.trim(),
      localField: relation.localField.trim(),
      targetField: relation.targetField.trim(),
    }));

  const runPreview = async () => {
    if (!field || !record) return;
    if (!code.trim()) {
      setPreviewError("Ekspresi operasi wajib diisi.");
      setPreviewValue(null);
      setPreviewDone(true);
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewValue(null);
    try {
      const response = await fetch(`/api/tables/${tableId}/operations/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data: record.data,
          override: {
            fieldName: field.name,
            code: code.trim(),
            relations: cleanRelations(),
          },
        }),
      });
      const payload = (await response.json()) as {
        values?: Record<string, string | number>;
        errors?: Record<string, string>;
        error?: string;
      };
      if (!response.ok) {
        setPreviewError(payload.error ?? "Gagal menghitung preview.");
        setPreviewDone(true);
        return;
      }
      if (payload.errors?.[field.name]) {
        setPreviewError(payload.errors[field.name]);
      } else {
        setPreviewValue(payload.values?.[field.name] ?? "");
      }
      setPreviewDone(true);
    } catch {
      setPreviewError("Koneksi gagal. Coba lagi.");
      setPreviewDone(true);
    } finally {
      setPreviewLoading(false);
    }
  };

  const saveRow = async () => {
    if (!field || !record) return;
    if (!code.trim()) {
      setError("Ekspresi operasi wajib diisi.");
      return;
    }
    setSavingRow(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/tables/${tableId}/records/${record.id}/operation`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fieldId: field.id, code: code.trim() }),
        },
      );
      const payload = (await response.json()) as { record?: GlobalRecord; error?: string };
      if (!response.ok || !payload.record) {
        setError(payload.error ?? "Gagal menyimpan operasi untuk baris ini.");
        return;
      }
      onRowSaved(payload.record);
    } catch {
      setError("Koneksi gagal. Coba lagi.");
    } finally {
      setSavingRow(false);
    }
  };

  const saveAll = async () => {
    if (!field) return;
    if (!code.trim()) {
      setError("Ekspresi operasi wajib diisi.");
      return;
    }
    const clean = cleanRelations();
    if (
      clean.some(
        (relation) =>
          !relation.alias || !relation.tableId || !relation.localField || !relation.targetField,
      )
    ) {
      setError("Lengkapi alias, tabel, field lokal, dan field target pada semua relasi.");
      return;
    }
    setSavingAll(true);
    setError(null);
    try {
      const response = await fetch(`/api/tables/${tableId}/fields/${field.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "operation",
          clearOperationOverrides: true,
          config: {
            code: code.trim(),
            relations: clean,
            description: field.config.description,
          },
        }),
      });
      const payload = (await response.json()) as { field?: GlobalField; error?: string };
      if (!response.ok || !payload.field) {
        setError(payload.error ?? "Gagal menyimpan ekspresi operasi.");
        return;
      }
      onFieldSaved(payload.field);
    } catch {
      setError("Koneksi gagal. Coba lagi.");
    } finally {
      setSavingAll(false);
    }
  };

  const busy = previewLoading || savingRow || savingAll;

  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      title={field ? `Edit operasi ${field.label}` : "Edit operasi"}
      description="Ubah ekspresi untuk baris ini saja atau terapkan ke seluruh baris tabel."
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={runPreview}
            loading={previewLoading}
            disabled={!field || !record || savingRow || savingAll}
          >
            <Eye className="h-3.5 w-3.5" />
            Preview
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={saveRow}
            loading={savingRow}
            disabled={!field || !record || previewLoading || savingAll}
          >
            Simpan baris ini
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={saveAll}
            loading={savingAll}
            disabled={!field || previewLoading || savingRow}
          >
            <Check className="h-3.5 w-3.5" />
            Simpan ke semua baris
          </Button>
        </>
      }
    >
      <div className="flex max-h-[68vh] flex-col gap-3 overflow-y-auto pr-1">
        {record ? (
          <div className="rounded-[6px] border border-line bg-warm/30 px-2.5 py-2 text-[11.5px] text-muted">
            Baris data:{" "}
            <span className="font-medium text-ink">
              {(() => {
                const sampleField = fields.find(
                  (item) =>
                    item.type === "text" ||
                    item.type === "email" ||
                    item.type === "number" ||
                    item.type === "longtext",
                );
                const label =
                  sampleField && record.data[sampleField.name]
                    ? String(record.data[sampleField.name])
                    : record.id;
                return label;
              })()}
            </span>
            {field && record.operationOverrides?.[field.name] ? (
              <span className="ml-1.5 rounded-[3px] bg-brand/10 px-1.5 py-0.5 text-[10px] font-medium text-brand">
                ekspresi khusus baris
              </span>
            ) : null}
          </div>
        ) : null}

        <div>
          <label className="text-[12px] font-medium text-muted">Ekspresi operasi</label>
          <OperationCodeEditor
            value={code}
            onChange={(next) => {
              setCode(next);
              setPreviewDone(false);
              setPreviewError(null);
              setError(null);
            }}
            currentFields={fields}
            excludeFieldId={field?.id}
            tables={operationTables}
            relations={relations}
          />
          <p className="mt-1 text-[10.5px] text-faint">
            Tekan Ctrl+Spasi di dalam ekspresi untuk saran field, relasi, dan fungsi.
          </p>
        </div>

        {previewDone || previewLoading ? (
          <div className="rounded-[6px] border border-line bg-warm/30 px-2.5 py-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-faint">
              Hasil preview
            </div>
            {previewLoading ? (
              <div className="mt-1 text-[12px] text-faint">Menghitung…</div>
            ) : previewError ? (
              <div className="mt-1 text-[12px] text-danger">{previewError}</div>
            ) : (
              <div className="mt-1 whitespace-pre-wrap break-words rounded-[5px] border border-line bg-canvas px-2 py-1.5 text-[12px] text-ink">
                {previewValue === null || previewValue === undefined || previewValue === ""
                  ? "—"
                  : String(previewValue)}
              </div>
            )}
          </div>
        ) : null}

        <div className="rounded-[6px] border border-line bg-warm/30 p-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[12px] font-medium text-muted">Relasi tabel</div>
              <p className="text-[10.5px] text-faint">
                Field relasi dapat langsung dipakai sebagai objek/array. Blok ini opsional
                untuk akses manual baris pertama lewat <code>rel.alias.field</code>.
              </p>
            </div>
            <Button size="xs" variant="secondary" type="button" onClick={addRelation}>
              <Plus className="h-3 w-3" />
              Relasi
            </Button>
          </div>

          {relations.length === 0 ? (
            <p className="mt-2 text-[11px] text-faint">
              Opsional. Tambahkan relasi untuk mengambil nilai dari tabel lain.
            </p>
          ) : (
            <div className="mt-2 flex flex-col gap-2">
              {relations.map((relation, index) => {
                const targetTable = operationTables.find(
                  (item) => item.id === relation.tableId,
                );
                return (
                  <div
                    key={index}
                    className="rounded-[5px] border border-line bg-canvas p-2"
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                        Alias
                        <Input
                          value={relation.alias}
                          onChange={(event) =>
                            updateRelation(index, { alias: event.target.value })
                          }
                          placeholder="unit"
                          className="h-8 font-mono text-[11.5px]"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                        Tabel target
                        <Select
                          value={relation.tableId}
                          onChange={(event) =>
                            handleRelationTable(index, event.target.value)
                          }
                          className="h-8 text-[11.5px]"
                        >
                          <option value="">Pilih tabel…</option>
                          {operationTables.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                        Field tabel ini
                        <Select
                          value={relation.localField}
                          onChange={(event) =>
                            updateRelation(index, { localField: event.target.value })
                          }
                          className="h-8 text-[11.5px]"
                        >
                          <option value="">Pilih field…</option>
                          {localFields.map((item) => (
                            <option key={item.id} value={item.name}>
                              {item.label} ({item.name})
                            </option>
                          ))}
                        </Select>
                      </label>
                      <label className="flex flex-col gap-1 text-[10.5px] font-medium text-faint">
                        Field tabel target
                        <Select
                          value={relation.targetField}
                          onChange={(event) =>
                            updateRelation(index, { targetField: event.target.value })
                          }
                          disabled={!targetTable}
                          className="h-8 text-[11.5px]"
                        >
                          <option value="">Pilih field…</option>
                          {(targetTable?.fields ?? []).map((item) => (
                            <option key={item.name} value={item.name}>
                              {item.label} ({item.name})
                            </option>
                          ))}
                        </Select>
                      </label>
                    </div>
                    <div className="mt-1.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setRelations((current) =>
                            current.filter((_, itemIndex) => itemIndex !== index),
                          );
                          setPreviewDone(false);
                        }}
                        className="inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-medium text-danger hover:bg-danger-soft"
                      >
                        <Trash2 className="h-3 w-3" />
                        Hapus relasi
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded-[6px] border border-danger/30 bg-danger-soft px-3 py-2 text-[11.5px] text-danger"
          >
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
