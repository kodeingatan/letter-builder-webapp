import { jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { updateRecordOperationOverride } from "@/features/global-tables/server";
import { recordOperationOverrideSchema } from "@/features/global-tables/schema";

export const PATCH = withApi(async (request, context) => {
  await requireAdmin();
  const { id, recordId } = await context.params;
  const input = await readJson(request, recordOperationOverrideSchema);
  return jsonOk({ record: updateRecordOperationOverride(id, recordId, input) });
});
