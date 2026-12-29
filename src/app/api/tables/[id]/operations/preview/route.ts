import { jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { previewOperationFields } from "@/features/global-tables/operations";
import { operationPreviewSchema } from "@/features/global-tables/schema";

export const POST = withApi(async (request, context) => {
  await requireAdmin();
  const { id } = await context.params;
  const input = await readJson(request, operationPreviewSchema);
  return jsonOk(previewOperationFields(id, input.data, input.override));
});
