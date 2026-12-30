import { ApiError, jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { deleteDocumentsMany } from "@/features/documents/server";
import { bulkDeleteDocumentSchema } from "@/features/documents/schema";

export const POST = withApi(async (request) => {
  await requireAdmin();
  const { ids } = await readJson(request, bulkDeleteDocumentSchema);
  const deleted = deleteDocumentsMany(ids);
  if (deleted === 0) throw new ApiError(404, "Documents yang dipilih tidak ditemukan.");
  return jsonOk({ ok: true, deleted });
});
