import { ApiError, jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { deleteAdministrasiMany } from "@/features/administrasi/server";
import { bulkDeleteAdministrasiSchema } from "@/features/administrasi/schema";

export const POST = withApi(async (request) => {
  await requireAdmin();
  const { ids } = await readJson(request, bulkDeleteAdministrasiSchema);
  const deleted = deleteAdministrasiMany(ids);
  if (deleted === 0) throw new ApiError(404, "Administrasi yang dipilih tidak ditemukan.");
  return jsonOk({ ok: true, deleted });
});
