"use client";

import { useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, Check, GripVertical, Layers } from "lucide-react";
import type {
  FieldGroup,
  GlobalField,
  GlobalTable,
  RecordInputMode,
} from "@/lib/entities";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

export function StructureSettingsDialog({
  open,
  onClose,
  tableId,
  inputMode,
  groups,
  fields,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  tableId: string;
  inputMode: RecordInputMode;
  groups: FieldGroup[];
  fields: GlobalField[];
  onSaved: (table: GlobalTable, groups: FieldGroup[]) => void;
}) {
  const toast = useToast();
  const sortedInitial = [...groups].sort(
    (a, b) => a.position - b.position || a.name.localeCompare(b.name),
  );
  const settingsKey = `${open}:${inputMode}:${sortedInitial
    .map((group) => `${group.id}:${group.position}`)
    .join(",")}`;
  const [mode, setMode] = useState<RecordInputMode>(inputMode);
  const [orderedGroups, setOrderedGroups] = useState<FieldGroup[]>(sortedInitial);
  const [dragGroupId, setDragGroupId] = useState<string | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);
  const [lastKey, setLastKey] = useState(settingsKey);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (settingsKey !== lastKey) {
    setLastKey(settingsKey);
    setMode(inputMode);
    setOrderedGroups(sortedInitial);
    setDragGroupId(null);
    setDragOverGroupId(null);
    setLoading(false);
    setError(null);
  }

  const fieldCountByGroup = new Map<string, number>();
  let ungroupedCount = 0;
  const knownIds = new Set(groups.map((group) => group.id));
  for (const field of fields) {
    if (!field.groupId || !knownIds.has(field.groupId)) ungroupedCount += 1;
    else fieldCountByGroup.set(field.groupId, (fieldCountByGroup.get(field.groupId) ?? 0) + 1);
  }

  const moveGroup = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    setOrderedGroups((current) => {
      const sourceIndex = current.findIndex((group) => group.id === sourceId);
      const targetIndex = current.findIndex((group) => group.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0) return current;
      const next = [...current];
      const [moved] = next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  const shiftGroup = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= orderedGroups.length) return;
    setOrderedGroups((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  const handleDragStart = (event: DragEvent<HTMLLIElement>, groupId: string) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", groupId);
    setDragGroupId(groupId);
  };

  const handleDragOver = (event: DragEvent<HTMLLIElement>, groupId: string) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverGroupId !== groupId) setDragOverGroupId(groupId);
  };

  const handleDrop = (event: DragEvent<HTMLLIElement>, groupId: string) => {
    event.preventDefault();
    const sourceId = dragGroupId ?? event.dataTransfer.getData("text/plain");
    setDragGroupId(null);
    setDragOverGroupId(null);
    if (sourceId) moveGroup(sourceId, groupId);
  };

  const save = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/tables/${tableId}/structure`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordInputMode: mode,
          groupIds: orderedGroups.map((group) => group.id),
        }),
      });
      const payload = (await response.json()) as {
        table?: GlobalTable;
        groups?: FieldGroup[];
        error?: string;
      };
      if (!response.ok || !payload.table || !payload.groups) {
        setError(payload.error ?? "Gagal menyimpan pengaturan struktur.");
        return;
      }
      toast.success("Pengaturan struktur disimpan");
      onSaved(payload.table, payload.groups);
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
      title="Pengaturan struktur"
      description="Atur cara pengisian baris dan urutan kelompok field."
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={loading}>
            Batal
          </Button>
          <Button type="button" variant="primary" onClick={save} loading={loading}>
            <Check className="h-3.5 w-3.5" />
            Simpan
          </Button>
        </>
      }
    >
      <div className="flex max-h-[64vh] flex-col gap-4 overflow-y-auto pr-1">
        <div>
          <p className="text-[12px] font-medium text-muted">Jenis penginputan data</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {(
              [
                {
                  value: "all",
                  title: "Input keseluruhan",
                  description: "Semua kelompok field tampil dalam satu form bergulir.",
                },
                {
                  value: "steps",
                  title: "Step by step per grup",
                  description: "Setiap kelompok field menjadi satu langkah pengisian.",
                },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={mode === option.value}
                onClick={() => setMode(option.value)}
                className={cn(
                  "rounded-[8px] border px-3 py-2.5 text-left transition-colors",
                  mode === option.value
                    ? "border-brand bg-brand/5"
                    : "border-line bg-canvas hover:bg-warm/40",
                )}
              >
                <span className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
                  <span
                    className={cn(
                      "inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border",
                      mode === option.value ? "border-brand" : "border-line-strong",
                    )}
                  >
                    {mode === option.value ? (
                      <span className="h-2 w-2 rounded-full bg-brand" />
                    ) : null}
                  </span>
                  {option.title}
                </span>
                <span className="mt-1 block pl-[22px] text-[11px] leading-relaxed text-faint">
                  {option.description}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[12px] font-medium text-muted">Urutan grup inputan</p>
              <p className="mt-0.5 text-[11px] text-faint">
                Seret atau gunakan tombol panah untuk menentukan grup yang diisi lebih dahulu.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[10.5px] text-faint">
              <Layers className="h-3 w-3" />
              {orderedGroups.length} grup
            </span>
          </div>
          {orderedGroups.length === 0 ? (
            <div className="mt-2 rounded-[6px] border border-dashed border-line bg-warm/30 px-3 py-5 text-center text-[11.5px] text-faint">
              Belum ada grup. Buat nama grup saat menambah atau mengubah field.
            </div>
          ) : (
            <ol className="mt-2 flex flex-col gap-1.5">
              {orderedGroups.map((group, index) => (
                <li
                  key={group.id}
                  draggable
                  onDragStart={(event) => handleDragStart(event, group.id)}
                  onDragOver={(event) => handleDragOver(event, group.id)}
                  onDrop={(event) => handleDrop(event, group.id)}
                  onDragEnd={() => {
                    setDragGroupId(null);
                    setDragOverGroupId(null);
                  }}
                  className={cn(
                    "flex items-center gap-2 rounded-[6px] border border-line bg-canvas px-2 py-1.5",
                    dragGroupId === group.id ? "opacity-45" : "",
                    dragOverGroupId === group.id && dragGroupId !== group.id
                      ? "bg-brand/5"
                      : "",
                  )}
                >
                  <span
                    className="inline-flex cursor-grab items-center text-faint active:cursor-grabbing"
                    title="Seret untuk mengubah urutan grup"
                    aria-hidden="true"
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                  </span>
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] bg-warm text-[10px] font-semibold text-muted">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">
                    {group.name}
                  </span>
                  <span className="shrink-0 text-[10.5px] text-faint">
                    {fieldCountByGroup.get(group.id) ?? 0} field
                  </span>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => shiftGroup(index, -1)}
                      disabled={index === 0}
                      className="rounded-[3px] p-1 text-faint hover:bg-warm hover:text-ink disabled:opacity-30"
                      aria-label={`Naikkan grup ${group.name}`}
                      title="Naikkan"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => shiftGroup(index, 1)}
                      disabled={index === orderedGroups.length - 1}
                      className="rounded-[3px] p-1 text-faint hover:bg-warm hover:text-ink disabled:opacity-30"
                      aria-label={`Turunkan grup ${group.name}`}
                      title="Turunkan"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {ungroupedCount > 0 ? (
            <p className="mt-2 text-[11px] text-faint">
              {ungroupedCount} field belum memiliki grup dan selalu tampil di bagian akhir.
            </p>
          ) : null}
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
