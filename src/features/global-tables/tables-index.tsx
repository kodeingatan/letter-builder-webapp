"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  FileDown,
  FileSpreadsheet,
  Table2,
  Trash2,
} from "lucide-react";
import type { GlobalTable } from "@/lib/entities";
import { cn, downloadBlob, formatRelative } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { SelectionCheckbox } from "@/components/ui/selection-checkbox";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { NewTableButton } from "@/features/global-tables/new-table-button";
import { ImportExcelButton } from "@/features/global-tables/import-excel-button";

function safeExportName(name: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|\r\n]+/g, "-")
    .replace(/[^\w .-]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .trim()
    .replace(/^[.-]+|[.-]+$/g, "");
  return clean.slice(0, 80) || "tabel";
}

export function TablesIndex({
  tables,
  canManage = false,
}: {
  tables: GlobalTable[];
  canManage?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const selectedIds = useMemo(
    () => tables.filter((table) => selected.has(table.id)).map((table) => table.id),
    [tables, selected],
  );
  const allSelected = tables.length > 0 && tables.every((table) => selected.has(table.id));
  const someSelected = selectedIds.length > 0 && !allSelected;

  const toggleSelected = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((current) => {
      const next = new Set(current);
      if (allSelected) {
        tables.forEach((table) => next.delete(table.id));
      } else {
        tables.forEach((table) => next.add(table.id));
      }
      return next;
    });
  };

  const exportSelected = async () => {
    if (selectedIds.length === 0) return;
    setExporting(true);
    try {
      const response = await fetch("/api/tables/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tableIds: selectedIds }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        toast.error(payload?.error ?? "Gagal mengekspor tabel.");
        return;
      }
      const blob = await response.blob();
      const single = selectedIds.length === 1
        ? tables.find((table) => table.id === selectedIds[0])
        : null;
      const filename = single
        ? `${safeExportName(single.name)}.xlsx`
        : `global-tables-${new Date().toISOString().slice(0, 10)}.xlsx`;
      downloadBlob(blob, filename);
      toast.success(
        "Excel berhasil dibuat",
        selectedIds.length === 1
          ? `Tabel "${single?.name ?? ""}" diekspor.`
          : `${selectedIds.length} tabel diekspor ke sheet terpisah.`,
      );
    } catch {
      toast.error("Koneksi gagal", "Periksa jaringan lalu coba lagi.");
    } finally {
      setExporting(false);
    }
  };

  const deleteSelected = async () => {
    if (selectedIds.length === 0) return;
    setDeleting(true);
    try {
      const response = await fetch("/api/tables/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const payload = (await response.json()) as { count?: number; error?: string };
      if (!response.ok) {
        toast.error(payload.error ?? "Gagal menghapus tabel.");
        setDeleteOpen(false);
        return;
      }
      const count = payload.count ?? selectedIds.length;
      setSelected(new Set());
      setDeleteOpen(false);
      toast.success(`${count} tabel dihapus`);
      router.refresh();
    } catch {
      toast.error("Koneksi gagal", "Periksa jaringan lalu coba lagi.");
      setDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const managementActions = canManage ? (
    <>
      <ImportExcelButton />
      <NewTableButton />
    </>
  ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Global Tables"
        description="Sumber data dinamis. Setiap field menjadi variabel yang dapat disisipkan ke Documents."
        actions={managementActions}
      />

      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {tables.length === 0 ? (
          <EmptyState
            icon={<Table2 className="h-4 w-4" />}
            title="Belum ada tabel data"
            description="Mulai dengan tabel data induk seperti Pegawai atau Kegiatan, atau impor dari Excel."
            action={
              canManage ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <ImportExcelButton />
                  <NewTableButton />
                </div>
              ) : null
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            <div
              className={cn(
                "flex flex-wrap items-center gap-2 rounded-[10px] border px-3 py-2 transition-colors",
                selectedIds.length > 0
                  ? "border-brand/30 bg-brand-soft/60"
                  : "border-line bg-canvas",
              )}
            >
              <SelectionCheckbox
                checked={allSelected}
                indeterminate={someSelected}
                onChange={toggleAll}
                ariaLabel="Pilih semua tabel"
                className="py-0.5 text-[12px] font-medium text-ink"
                label={
                  <>
                    Pilih semua{" "}
                    <span className="font-normal text-muted">({tables.length})</span>
                  </>
                }
              />
              {selectedIds.length > 0 ? (
                <div className="ml-auto flex flex-wrap items-center gap-2 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/20 bg-canvas px-2.5 py-1 text-[11px] font-semibold text-brand">
                    <Check className="h-3 w-3" strokeWidth={2.5} />
                    {selectedIds.length} dipilih
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={exportSelected}
                    loading={exporting}
                  >
                    {!exporting ? <FileDown className="h-3 w-3" /> : null}
                    Export Excel
                  </Button>
                  {canManage ? (
                    <Button
                      size="xs"
                      variant="danger"
                      onClick={() => setDeleteOpen(true)}
                    >
                      <Trash2 className="h-3 w-3" />
                      Hapus terpilih
                    </Button>
                  ) : null}
                  <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>
                    Bersihkan
                  </Button>
                </div>
              ) : (
                <span className="ml-auto text-[11px] text-faint">
                  Pilih tabel untuk {canManage ? "diekspor atau dihapus sekaligus." : "diekspor ke Excel."}
                </span>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {tables.map((table) => {
                const isSelected = selected.has(table.id);
                return (
                  <div
                    key={table.id}
                    className={cn(
                      "group relative rounded-[10px] border border-line bg-canvas p-3.5 transition-[background-color,border-color,box-shadow] duration-150 hover:border-line-strong hover:bg-warm/30",
                      isSelected &&
                        "border-brand/50 bg-brand-soft/50 ring-1 ring-inset ring-brand/45 hover:bg-brand-soft/60",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SelectionCheckbox
                          checked={isSelected}
                          onChange={() => toggleSelected(table.id)}
                          ariaLabel={`Pilih tabel ${table.name}`}
                          title={isSelected ? "Batalkan pilihan" : "Pilih tabel"}
                          className="relative z-10"
                        />
                        <span className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-line bg-warm text-muted">
                          <Table2 className="h-4 w-4" strokeWidth={1.8} />
                        </span>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                    <Link
                      href={`/app/tables/${table.id}/structure`}
                      className="mt-2.5 block text-[13.5px] font-semibold text-ink after:absolute after:inset-0 focus-visible:outline-none"
                    >
                      {table.name}
                    </Link>
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-muted">
                      {table.description || "Tanpa deskripsi."}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">{table.fieldCount ?? 0} field</Badge>
                      <Badge tone="blue">{table.recordCount ?? 0} baris</Badge>
                      <span className="ml-auto text-[10px] text-faint">
                        {formatRelative(table.updatedAt)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-6 rounded-[10px] border border-line bg-warm/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
            <FileSpreadsheet className="h-3.5 w-3.5 text-muted" />
            Cara kerja singkat
          </p>
          <p className="mt-1 max-w-3xl text-[11.5px] leading-relaxed text-muted">
            Field tabel dipakai sebagai variabel{" "}
            <code className="rounded bg-canvas px-1">{"{{pegawai.nama}}"}</code> atau{" "}
            <code className="rounded bg-canvas px-1">{"{{nama}}"}</code> di dalam loop. Nama field
            sebaiknya tidak diubah setelah Documents memakainya, kecuali ekspresi ikut diperbarui.
            Import Excel membuat tabel dari setiap sheet; export beberapa tabel menghasilkan satu
            sheet per tabel.
          </p>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="Hapus tabel terpilih?"
        description={`${selectedIds.length} tabel beserta seluruh field dan baris datanya akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel={`Hapus ${selectedIds.length} tabel`}
        destructive
        loading={deleting}
        onConfirm={deleteSelected}
        onClose={() => {
          if (!deleting) setDeleteOpen(false);
        }}
      />
    </div>
  );
}
