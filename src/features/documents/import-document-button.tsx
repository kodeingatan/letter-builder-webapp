"use client";

import { useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { FileUp, UploadCloud } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = [".doc", ".docx", ".pdf"];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function hasAcceptedExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export function ImportDocumentButton({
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
    if (!hasAcceptedExtension(selected.name)) {
      setError("Format file harus .doc, .docx, atau .pdf.");
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (selected.size === 0) {
      setError("File kosong tidak dapat diimpor.");
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (selected.size > MAX_FILE_SIZE) {
      setError("Ukuran file maksimal 20 MB.");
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
      setError("Pilih file dokumen terlebih dahulu.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/documents/import", {
        method: "POST",
        body: formData,
      });
      const payload = (await response.json().catch(() => null)) as {
        document?: { id: string; name: string };
        format?: string;
        warnings?: string[];
        stats?: { images: number; words: number };
        error?: string;
      } | null;
      if (!response.ok || !payload?.document) {
        setError(payload?.error ?? "Gagal mengimpor dokumen.");
        return;
      }
      const document = payload.document;
      const stats = payload.stats;
      const summary = [
        payload.format ? payload.format.toUpperCase() : null,
        stats ? `${stats.words} kata` : null,
        stats && stats.images > 0 ? `${stats.images} gambar` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      toast.success(
        "Dokumen berhasil diimpor",
        summary ? `${document.name} · ${summary}` : document.name,
      );
      if (payload.warnings && payload.warnings.length > 0) {
        toast.info("Catatan impor", payload.warnings.slice(0, 3).join(" "));
      }
      setOpen(false);
      reset();
      router.push(`/app/documents/${document.id}`);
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
        <FileUp className="h-3.5 w-3.5" />
        Import Dokumen
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title="Import Dokumen"
        description="Impor file Word atau PDF. Ukuran halaman, margin, font, warna, tabel, daftar, dan gambar akan disesuaikan otomatis."
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={close} disabled={loading}>
              Batal
            </Button>
            <Button variant="primary" onClick={submit} loading={loading} disabled={!file}>
              Impor Dokumen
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
              {file ? file.name : "Pilih atau tarik file dokumen ke sini"}
            </span>
            <span className="mt-0.5 text-[11px] text-faint">
              {file
                ? `${formatFileSize(file.size)} · klik untuk mengganti`
                : ".doc, .docx, atau .pdf · maks. 20 MB"}
            </span>
            <input
              ref={inputRef}
              type="file"
              accept=".doc,.docx,.pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
              disabled={loading}
              onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
              className="sr-only"
            />
          </label>

          <div className="rounded-[8px] border border-line bg-canvas px-3 py-2.5">
            <p className="text-[11.5px] font-medium text-ink">Yang ikut terbawa</p>
            <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-muted">
              <li>• Ukuran kertas, orientasi, margin, font, dan spasi baris.</li>
              <li>• Judul, paragraf, daftar, tabel, gambar, serta header dan footer Word.</li>
              <li>• File .doc lama membutuhkan Microsoft Word atau LibreOffice agar gayanya terbawa.</li>
              <li>• PDF dengan banyak kolom atau grafik vektor dapat memiliki susunan yang sedikit berbeda.</li>
            </ul>
          </div>

          {loading ? (
            <p className="rounded-[6px] border border-line bg-warm/50 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
              Sedang membaca dan menyusun dokumen. Proses ini bisa memerlukan beberapa detik…
            </p>
          ) : null}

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
