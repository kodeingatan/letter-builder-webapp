import { ApiError, requireUser, withApi } from "@/lib/http";
import { mimeTypeForImage, readImportedImage } from "@/features/documents-import/storage";

export const runtime = "nodejs";

export const GET = withApi(async (_request, context) => {
  await requireUser();
  const { filename } = await context.params;
  const name = filename?.trim();
  if (!name) throw new ApiError(404, "Berkas tidak ditemukan.");
  const mime = mimeTypeForImage(name);
  if (!mime) throw new ApiError(404, "Berkas tidak ditemukan.");
  const data = await readImportedImage(name);
  if (!data) throw new ApiError(404, "Berkas tidak ditemukan.");

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Length": String(data.length),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
});
