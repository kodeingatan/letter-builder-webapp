import { ApiError, jsonOk, requireAdmin, withApi } from "@/lib/http";
import {
  convertUploadToDocument,
  MAX_IMPORT_BYTES,
} from "@/features/documents-import/convert";
import { createTemplate } from "@/features/templates/server";

export const runtime = "nodejs";
export const maxDuration = 120;

export const POST = withApi(async (request) => {
  const user = await requireAdmin();

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    throw new ApiError(400, "Format upload file tidak valid.");
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    throw new ApiError(422, "Pilih file dokumen yang akan diimpor.");
  }
  const fileName = file.name.split(/[\\/]/).pop()?.trim() || "dokumen";
  const lowerName = fileName.toLowerCase();
  if (!lowerName.endsWith(".doc") && !lowerName.endsWith(".docx") && !lowerName.endsWith(".pdf")) {
    throw new ApiError(422, "Format file harus .doc, .docx, atau .pdf.");
  }
  if (file.size === 0) {
    throw new ApiError(422, "File kosong tidak dapat diimpor.");
  }
  if (file.size > MAX_IMPORT_BYTES) {
    throw new ApiError(422, "Ukuran file maksimal 20 MB.");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  let converted;
  try {
    converted = await convertUploadToDocument(buffer, fileName);
  } catch (error) {
    const message =
      error instanceof Error && error.message
        ? error.message
        : "Dokumen tidak dapat dibaca.";
    throw new ApiError(422, message);
  }

  const description = `Diimpor dari ${fileName} (${converted.format.toUpperCase()}).`.slice(0, 240);
  const template = createTemplate(
    {
      name: converted.title,
      description,
      content: converted.content,
      page: converted.page,
    },
    user.id,
  );

  return jsonOk(
    {
      template,
      format: converted.format,
      warnings: converted.warnings,
      stats: converted.stats,
    },
    { status: 201 },
  );
});
