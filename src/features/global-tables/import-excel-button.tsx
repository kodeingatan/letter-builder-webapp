"use client";

import { useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheet, UploadCloud } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";

const MAX_FILE_SIZE = 10 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ImportExcelButton({
  variant = "outline",
  size = "sm",
  className,
}: {
  variant?: "outline" | "primary" | "secondary";
  size?: "sm" | "md";
  className?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setError(null);
    setDragging(false);
    if (inputRef.current) inputRef.current.value = "";
  };

  const close = () => {
    if (loading) return;
    setOpen(false);
    reset();
  };

  const chooseFile = (selected: File | null) => {
    setError(null);
    if (!selected) {
      setFile(null);
      return;
    }
    const lower = selected.name.toLowerCase();
    if (!lower.endsWith(".xlsx") && !lower.endsWith(".xls")) {
      setError("Format file harus .xlsx atau .xls.");
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (selected.size > MAX_FILE_SIZE) {
      setError("Ukuran file Excel maksimal 10 MB.");
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setFile(selected);
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files?.[0] ?? null);
  };

  const submit = async () => {
    if (!file) {
      setError("Pilih file Excel terlebih dahulu.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/tables/import", {
        method: "POST",
        body: formData,
      });
      const payload = (await response.json().catch(() => null)) as {
        tables?: Array<{ id: string; name: string; fieldCount: number; recordCount: number }>;
        skippedSheets?: string[];
        error?: string;
      } | null;
      if (!response.ok || !payload?.tables) {
        setError(payload?.error ?? "Gagal mengimpor file Excel.");
        return;
      }
      const tables = payload.tables;
      const skipped = payload.skippedSheets?.length ?? 0;
      toast.success(
        `${tables.length} tabel berhasil diimpor`,
        `${tables.map((table) => table.name).slice(0, 4).join(", ")}${
          tables.length > 4 ? ", …" : ""
        }${skipped > 0 ? ` · ${skipped} sheet kosong dilewati` : ""}`,
      );
      setOpen(false);
      reset();
      router.refresh();
    } catch {
      setError("Koneksi gagal. Periksa jaringan lalu coba lagi.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Button
        size={size}
        variant={variant}
        onClick={() => setOpen(true)}
        className={className}
      >
        <FileSpreadsheet className="h-3.5 w-3.5" />
        Import Excel
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title="Import Excel"
        description="Setiap sheet pada workbook menjadi satu tabel baru. Baris pertama dianggap header, sisanya menjadi data."
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={close} disabled={loading}>
              Batal
            </Button>
            <Button variant="primary" onClick={submit} loading={loading} disabled={!file}>
              Impor Excel
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <label
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center rounded-[8px] border border-dashed px-4 py-7 text-center transition-colors",
              dragging
                ? "border-brand bg-brand-soft/50"
                : "border-line-strong bg-warm/30 hover:border-brand/60 hover:bg-warm/50",
              loading && "pointer-events-none opacity-60",
            )}
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-canvas text-muted">
              <UploadCloud className="h-4 w-4" />
            </span>
            <span className="mt-2 text-[12.5px] font-medium text-ink">
              {file ? file.name : "Pilih atau tarik file Excel ke sini"}
            </span>
            <span className="mt-0.5 text-[11px] text-faint">
              {file ? `${formatFileSize(file.size)} · klik untuk mengganti` : ".xlsx atau .xls · maks. 10 MB"}
            </span>
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              disabled={loading}
              onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
              className="sr-only"
            />
          </label>

          <div className="rounded-[8px] border border-line bg-canvas px-3 py-2.5">
            <p className="text-[11.5px] font-medium text-ink">Aturan otomatis</p>
            <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-muted">
              <li>• Nama tabel mengikuti nama sheet pada workbook.</li>
              <li>• Semua sheet yang memiliki data diimpor sekaligus; sheet kosong dilewati.</li>
              <li>• Tipe field dideteksi dari isi kolom: angka, tanggal, boolean, email, atau teks.</li>
            </ul>
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-[6px] border border-[#f6d8d5] bg-danger-soft px-3 py-2 text-[11.5px] leading-relaxed text-danger"
            >
              {error}
            </p>
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
