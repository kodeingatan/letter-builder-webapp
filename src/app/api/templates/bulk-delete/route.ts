import { ApiError, jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { deleteTemplatesMany } from "@/features/templates/server";
import { bulkDeleteTemplateSchema } from "@/features/templates/schema";

export const POST = withApi(async (request) => {
  await requireAdmin();
  const { ids } = await readJson(request, bulkDeleteTemplateSchema);
  const deleted = deleteTemplatesMany(ids);
  if (deleted === 0) throw new ApiError(404, "Documents yang dipilih tidak ditemukan.");
  return jsonOk({ ok: true, deleted });
});
