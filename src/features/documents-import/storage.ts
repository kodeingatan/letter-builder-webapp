import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

export const UPLOAD_DIR = path.join(process.cwd(), "data", "uploads");

const MIME_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
};

export function normalizeImageExtension(ext: string): string | null {
  const cleaned = ext.toLowerCase().replace(/^\./, "");
  const normalized = cleaned === "jpe" ? "jpg" : cleaned;
  return normalized in MIME_TYPES ? normalized : null;
}

export function mimeTypeForImage(name: string): string | null {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_TYPES[ext] ?? null;
}

export async function saveImportedImage(
  data: Uint8Array,
  ext: string,
): Promise<string | null> {
  const normalized = normalizeImageExtension(ext);
  if (!normalized) return null;
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const fileName = `${randomUUID()}.${normalized}`;
  await fs.writeFile(path.join(UPLOAD_DIR, fileName), data);
  return `/api/files/${fileName}`;
}

export async function readImportedImage(name: string): Promise<Buffer | null> {
  if (!/^[a-zA-Z0-9_-]+\.(png|jpe?g|gif|webp|bmp|svg|tiff?)$/i.test(name)) return null;
  try {
    return await fs.readFile(path.join(UPLOAD_DIR, name));
  } catch {
    return null;
  }
}
