import { jsonOk, readJson, requireAdmin, withApi } from "@/lib/http";
import { createField, reorderFields } from "@/features/global-tables/server";
import { fieldInputSchema, fieldReorderSchema } from "@/features/global-tables/schema";

export const POST = withApi(async (request, context) => {
  await requireAdmin();
  const { id } = await context.params;
  const input = await readJson(request, fieldInputSchema);
  return jsonOk({ field: createField(id, input) }, { status: 201 });
});

export const PATCH = withApi(async (request, context) => {
  await requireAdmin();
  const { id } = await context.params;
  const input = await readJson(request, fieldReorderSchema);
  return jsonOk({ fields: reorderFields(id, input) });
});
