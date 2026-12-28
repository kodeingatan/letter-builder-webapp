import { jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { deleteTablesMany } from "@/features/global-tables/server";
import { tableIdsSchema } from "@/features/global-tables/schema";

export const POST = withApi(async (request) => {
  await requireAdmin();
  const { ids } = await readJson(request, tableIdsSchema);
  const result = deleteTablesMany(ids);
  return jsonOk({ ok: true, ...result });
});
