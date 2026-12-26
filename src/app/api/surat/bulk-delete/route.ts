import { ApiError, jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { deleteSuratMany } from "@/features/surat/server";
import { bulkDeleteSuratSchema } from "@/features/surat/schema";

export const POST = withApi(async (request) => {
  await requireAdmin();
  const { ids } = await readJson(request, bulkDeleteSuratSchema);
  const deleted = deleteSuratMany(ids);
  if (deleted === 0) throw new ApiError(404, "Surat yang dipilih tidak ditemukan.");
  return jsonOk({ ok: true, deleted });
});
