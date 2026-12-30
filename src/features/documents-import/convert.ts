import { convertDocToDocument } from "./doc";
import { convertDocxToDocument } from "./docx";
import { convertPdfToDocument } from "./pdf";
import type { ConvertedDocument, ImportFormat } from "./types";

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

export const IMPORT_ACCEPT =
  ".docx,.doc,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,application/pdf";

export function importFormatFromName(fileName: string): ImportFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".doc")) return "doc";
  if (lower.endsWith(".pdf")) return "pdf";
  return null;
}

function sniffFormat(buffer: Buffer): ImportFormat | null {
  if (buffer.length < 5) return null;
  if (buffer.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) return "docx";
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    return "doc";
  }
  return null;
}

function normalizeTitle(result: ConvertedDocument, fileName: string): string {
  const raw = result.title.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (raw.length >= 2) return raw.slice(0, 100);
  const fallback = fileName
    .replace(/\.(docx?|pdf)$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (fallback.length >= 2 ? fallback : "Dokumen impor").slice(0, 100);
}

export async function convertUploadToDocument(
  buffer: Buffer,
  fileName: string,
): Promise<ConvertedDocument> {
  if (buffer.length === 0) throw new Error("File kosong tidak dapat diimpor.");
  if (buffer.length > MAX_IMPORT_BYTES) {
    throw new Error("Ukuran file maksimal 20 MB.");
  }

  const byName = importFormatFromName(fileName);
  const sniffed = sniffFormat(buffer);
  const format = sniffed ?? byName;
  if (!format) {
    throw new Error("Format file tidak didukung. Gunakan .doc, .docx, atau .pdf.");
  }
  if (byName && sniffed && byName !== sniffed) {
    if (!(byName === "doc" && sniffed === "docx")) {
      throw new Error(
        "Isi file tidak sesuai dengan ekstensi. Pastikan file benar-benar .doc, .docx, atau .pdf.",
      );
    }
  }

  const options = { fileName };
  let result: ConvertedDocument;
  if (format === "pdf") {
    if (!sniffed && byName === "pdf") {
      throw new Error("File PDF rusak atau bukan PDF yang valid.");
    }
    result = await convertPdfToDocument(buffer, options);
  } else if (format === "docx") {
    result = await convertDocxToDocument(buffer, options);
  } else {
    result = await convertDocToDocument(buffer, options);
  }

  result.title = normalizeTitle(result, fileName);
  return result;
}
