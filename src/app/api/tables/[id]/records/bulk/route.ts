import { jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import {
  bulkDeleteRecords,
  permanentlyDeleteRecords,
  restoreRecords,
} from "@/features/global-tables/server";
import { bulkRecordActionSchema } from "@/features/global-tables/schema";

export const POST = withApi(async (request, context) => {
  await requireAdmin();
  const { id } = await context.params;
  const input = await readJson(request, bulkRecordActionSchema);
  const result =
    input.action === "delete"
      ? bulkDeleteRecords(id, input.ids)
      : input.action === "restore"
        ? restoreRecords(id, input.ids)
        : permanentlyDeleteRecords(id, input.ids);
  return jsonOk({ ok: true, ...result });
});
