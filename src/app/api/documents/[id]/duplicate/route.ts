import { jsonOk, requireAdmin, withApi } from "@/lib/http";
import { duplicateDocument } from "@/features/documents/server";

export const POST = withApi(async (_request, context) => {
  await requireAdmin();
  const { id } = await context.params;
  return jsonOk({ document: duplicateDocument(id) }, { status: 201 });
});
