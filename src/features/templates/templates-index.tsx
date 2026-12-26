"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Trash2 } from "lucide-react";
import { formatRelative } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/input";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { NewTemplateButton } from "@/features/templates/new-template-button";

export interface TemplateListCard {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  usageCount: number;
  paper: string;
}

export function TemplatesIndex({
  templates,
  canDelete = false,
}: {
  templates: TemplateListCard[];
  canDelete?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const selectableIds = useMemo(
    () => templates.filter((template) => template.usageCount === 0).map((template) => template.id),
    [templates],
  );
  const selectedIds = Array.from(selected);
  const allSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));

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
      const response = await fetch("/api/templates/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const payload = (await response.json()) as { deleted?: number; error?: string };
      if (!response.ok) {
        toast.error(payload.error ?? "Gagal menghapus template.");
        return;
      }
      const count = payload.deleted ?? selectedIds.length;
      setSelected(new Set());
      setDeleteOpen(false);
      toast.success(`${count} template dihapus`);
      router.refresh();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Templates"
        description="Dokumen lengkap yang menyusun teks, variabel, dan component. Dipakai oleh step administrasi."
        actions={<NewTemplateButton />}
      />

      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {templates.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-4 w-4" />}
            title="Belum ada template"
            description="Buat template pertama, lalu susun kop surat, isi, dan blok tanda tangan."
            action={<NewTemplateButton />}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {canDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                  <Checkbox
                    checked={allSelected}
                    onChange={toggleAll}
                    disabled={selectableIds.length === 0}
                    aria-label="Pilih semua template yang belum dipakai"
                  />
                  Pilih semua ({selectableIds.length})
                </label>
                {selectedIds.length > 0 ? (
                  <div className="ml-auto flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="font-medium text-ink">
                      {selectedIds.length} template dipilih
                    </span>
                    <Button
                      size="xs"
                      variant="danger"
                      onClick={() => setDeleteOpen(true)}
                    >
                      <Trash2 className="h-3 w-3" />
                      Hapus
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>
                      Bersihkan
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="grid gap-px overflow-hidden rounded-[10px] border border-line bg-line sm:grid-cols-2 xl:grid-cols-3">
              {templates.map((template) => {
                const used = template.usageCount > 0;
                return (
                  <div
                    key={template.id}
                    className="group relative flex flex-col gap-3 bg-canvas p-4 transition-colors hover:bg-warm/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {canDelete ? (
                          <Checkbox
                            checked={selected.has(template.id)}
                            disabled={used}
                            onChange={() => toggleSelected(template.id)}
                            aria-label={`Pilih template ${template.name}`}
                            title={used ? "Template yang dipakai administrasi tidak dapat dihapus" : undefined}
                            className="relative z-10 disabled:cursor-not-allowed disabled:opacity-40"
                          />
                        ) : null}
                        <span className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-line bg-warm text-muted">
                          <FileText className="h-4 w-4" strokeWidth={1.8} />
                        </span>
                      </div>
                      {used ? (
                        <Badge tone="blue">{template.usageCount} step</Badge>
                      ) : (
                        <Badge tone="neutral">Belum dipakai</Badge>
                      )}
                    </div>
                    <div>
                      <Link
                        href={`/app/templates/${template.id}`}
                        className="text-[13.5px] font-semibold text-ink after:absolute after:inset-0 focus-visible:outline-none"
                      >
                        {template.name}
                      </Link>
                      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted">
                        {template.description || "Tanpa deskripsi."}
                      </p>
                    </div>
                    <p className="mt-auto text-[10.5px] text-faint">
                      Diperbarui {formatRelative(template.updatedAt)} · {template.paper}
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
        title="Hapus template terpilih?"
        description={`${selectedIds.length} template beserta riwayat versinya akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel={`Hapus ${selectedIds.length} template`}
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
