import { jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { updateTableStructure } from "@/features/global-tables/server";
import { tableStructureSchema } from "@/features/global-tables/schema";

export const PATCH = withApi(async (request, context) => {
  await requireAdmin();
  const { id } = await context.params;
  const input = await readJson(request, tableStructureSchema);
  return jsonOk(updateTableStructure(id, input));
});
