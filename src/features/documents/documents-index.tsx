"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, FileText, Trash2 } from "lucide-react";
import { cn, formatRelative } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { SelectionCheckbox } from "@/components/ui/selection-checkbox";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { ImportDocumentButton } from "@/features/documents/import-document-button";
import { NewDocumentButton } from "@/features/documents/new-document-button";

export interface DocumentListCard {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  usageCount: number;
  paper: string;
}

export function DocumentsIndex({
  documents,
  canDelete = false,
}: {
  documents: DocumentListCard[];
  canDelete?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const selectableIds = useMemo(
    () => documents.filter((document) => document.usageCount === 0).map((document) => document.id),
    [documents],
  );
  const selectedIds = Array.from(selected);
  const allSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));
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
      if (allSelected) selectableIds.forEach((id) => next.delete(id));
      else selectableIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const deleteSelected = async () => {
    if (selectedIds.length === 0) return;
    setDeleting(true);
    try {
      const response = await fetch("/api/documents/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const payload = (await response.json()) as { deleted?: number; error?: string };
      if (!response.ok) {
        toast.error(payload.error ?? "Gagal menghapus Documents.");
        return;
      }
      const count = payload.deleted ?? selectedIds.length;
      setSelected(new Set());
      setDeleteOpen(false);
      toast.success(`${count} Documents dihapus`);
      router.refresh();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Documents"
        description="Dokumen lengkap yang menyusun teks, variabel, dan component. Dipakai oleh step administrasi."
        actions={
          <>
            <ImportDocumentButton />
            <NewDocumentButton />
          </>
        }
      />

      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {documents.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-4 w-4" />}
            title="Belum ada Documents"
            description="Buat Documents pertama, lalu susun kop surat, isi, dan blok tanda tangan."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <ImportDocumentButton />
                <NewDocumentButton />
              </div>
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            {canDelete ? (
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
                  disabled={selectableIds.length === 0}
                  onChange={toggleAll}
                  ariaLabel="Pilih semua Documents yang belum dipakai"
                  className="py-0.5 text-[12px] font-medium text-ink"
                  label={
                    <>
                      Pilih semua{" "}
                      <span className="font-normal text-muted">({selectableIds.length})</span>
                    </>
                  }
                />
                {selectedIds.length > 0 ? (
                  <div className="ml-auto flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/20 bg-canvas px-2.5 py-1 text-[11px] font-semibold text-brand">
                      <Check className="h-3 w-3" strokeWidth={2.5} />
                      {selectedIds.length} dipilih
                    </span>
                    <Button size="xs" variant="danger" onClick={() => setDeleteOpen(true)}>
                      <Trash2 className="h-3 w-3" />
                      Hapus terpilih
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>
                      Bersihkan
                    </Button>
                  </div>
                ) : (
                  <span className="ml-auto text-[11px] text-faint">
                    {selectableIds.length === 0
                      ? "Semua Documents sedang dipakai."
                      : "Pilih Documents untuk menghapus sekaligus."}
                  </span>
                )}
              </div>
            ) : null}

            <div className="grid gap-px overflow-hidden rounded-[10px] border border-line bg-line sm:grid-cols-2 xl:grid-cols-3">
              {documents.map((document) => {
                const used = document.usageCount > 0;
                const isSelected = selected.has(document.id);
                return (
                  <div
                    key={document.id}
                    className={cn(
                      "group relative flex flex-col gap-3 bg-canvas p-4 transition-[background-color,box-shadow] duration-150 hover:bg-warm/40",
                      isSelected &&
                        "bg-brand-soft/50 ring-1 ring-inset ring-brand/45 hover:bg-brand-soft/60",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {canDelete ? (
                          <SelectionCheckbox
                            checked={isSelected}
                            disabled={used}
                            onChange={() => toggleSelected(document.id)}
                            ariaLabel={`Pilih Documents ${document.name}`}
                            title={
                              used
                                ? "Documents yang dipakai administrasi tidak dapat dihapus"
                                : isSelected
                                  ? "Batalkan pilihan"
                                  : "Pilih Documents"
                            }
                            className="relative z-10"
                          />
                        ) : null}
                        <span className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-line bg-warm text-muted">
                          <FileText className="h-4 w-4" strokeWidth={1.8} />
                        </span>
                      </div>
                      {used ? (
                        <Badge tone="blue">{document.usageCount} step</Badge>
                      ) : (
                        <Badge tone="neutral">Belum dipakai</Badge>
                      )}
                    </div>
                    <div>
                      <Link
                        href={`/app/documents/${document.id}`}
                        className="text-[13.5px] font-semibold text-ink after:absolute after:inset-0 focus-visible:outline-none"
                      >
                        {document.name}
                      </Link>
                      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted">
                        {document.description || "Tanpa deskripsi."}
                      </p>
                    </div>
                    <p className="mt-auto text-[10.5px] text-faint">
                      Diperbarui {formatRelative(document.updatedAt)} · {document.paper}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="Hapus Documents terpilih?"
        description={`${selectedIds.length} Documents beserta riwayat versinya akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel={`Hapus ${selectedIds.length} Documents`}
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
