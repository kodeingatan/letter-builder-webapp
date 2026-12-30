"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Check, Trash2, Workflow } from "lucide-react";
import { cn, formatRelative } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { SelectionCheckbox } from "@/components/ui/selection-checkbox";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { NewAdministrasiButton } from "@/features/administrasi/new-administrasi-button";

const STATUS_TONE = { active: "green", draft: "amber", archived: "neutral" } as const;
const STATUS_LABEL = { active: "Aktif", draft: "Draft", archived: "Arsip" } as const;

export interface AdministrasiListCard {
  id: string;
  name: string;
  description: string;
  status: string;
  updatedAt: string;
  stepCount: number;
  letterCount: number;
}

export function AdministrasiIndex({
  items,
  canCreate = false,
  canDelete = false,
}: {
  items: AdministrasiListCard[];
  canCreate?: boolean;
  canDelete?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const selectableIds = useMemo(
    () => items.filter((item) => item.letterCount === 0).map((item) => item.id),
    [items],
  );
  const selectedIds = useMemo(
    () => items.filter((item) => selected.has(item.id)).map((item) => item.id),
    [items, selected],
  );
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
      const response = await fetch("/api/administrasi/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const payload = (await response.json()) as { deleted?: number; error?: string };
      if (!response.ok) {
        toast.error(payload.error ?? "Gagal menghapus administrasi.");
        return;
      }
      const count = payload.deleted ?? selectedIds.length;
      setSelected(new Set());
      setDeleteOpen(false);
      toast.success(`${count} administrasi dihapus`);
      router.refresh();
    } catch {
      toast.error("Koneksi gagal", "Periksa jaringan lalu coba lagi.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Administrasi"
        description="Paket alur surat: beberapa step berurutan, masing-masing memakai satu Documents."
        actions={canCreate ? <NewAdministrasiButton /> : null}
      />

      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {items.length === 0 ? (
          <EmptyState
            icon={<Workflow className="h-4 w-4" />}
            title="Belum ada administrasi"
            description="Susun alur seperti SPPD: surat perintah, laporan, lalu berita acara."
            action={canCreate ? <NewAdministrasiButton /> : null}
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
                  ariaLabel="Pilih semua administrasi yang tidak memiliki surat"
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
                      ? "Semua administrasi memiliki surat terkait."
                      : "Pilih administrasi untuk menghapus sekaligus."}
                  </span>
                )}
              </div>
            ) : null}

            <div className="grid gap-2 lg:grid-cols-2">
              {items.map((item) => {
                const blocked = item.letterCount > 0;
                const isSelected = selected.has(item.id);
                const tone = STATUS_TONE[item.status as keyof typeof STATUS_TONE] ?? "neutral";
                const label = STATUS_LABEL[item.status as keyof typeof STATUS_LABEL] ?? item.status;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "group relative rounded-[10px] border border-line bg-canvas p-4 transition-[background-color,border-color,box-shadow] duration-150 hover:border-line-strong hover:bg-warm/30",
                      isSelected &&
                        "border-brand/50 bg-brand-soft/50 ring-1 ring-inset ring-brand/45 hover:bg-brand-soft/60",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {canDelete ? (
                          <SelectionCheckbox
                            checked={isSelected}
                            disabled={blocked}
                            onChange={() => toggleSelected(item.id)}
                            ariaLabel={`Pilih administrasi ${item.name}`}
                            title={
                              blocked
                                ? "Administrasi yang memiliki surat tidak dapat dihapus"
                                : isSelected
                                  ? "Batalkan pilihan"
                                  : "Pilih administrasi"
                            }
                            className="relative z-10"
                          />
                        ) : null}
                        <Badge tone={tone} dot>
                          {label}
                        </Badge>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                    <Link
                      href={`/app/administrasi/${item.id}`}
                      className="mt-2.5 block text-[13.5px] font-semibold text-ink after:absolute after:inset-0 focus-visible:outline-none"
                    >
                      {item.name}
                    </Link>
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-muted">
                      {item.description || "Tanpa deskripsi."}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10.5px] text-faint">
                      <Badge tone="neutral">{item.stepCount ?? 0} step</Badge>
                      <Badge tone="blue">{item.letterCount ?? 0} surat</Badge>
                      <span className="ml-auto">{formatRelative(item.updatedAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="Hapus administrasi terpilih?"
        description={`${selectedIds.length} administrasi beserta step alurnya akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel={`Hapus ${selectedIds.length} administrasi`}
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
