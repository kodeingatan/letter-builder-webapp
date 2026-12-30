import { ApiError, jsonOk, readJson, requireAdmin, requireUser, withApi } from "@/lib/http";
import {
  deleteDocument,
  getDocument,
  listVersions,
  updateDocument,
} from "@/features/documents/server";
import { documentInputSchema } from "@/features/documents/schema";

export const GET = withApi(async (_request, context) => {
  await requireUser();
  const { id } = await context.params;
  const document = getDocument(id);
  if (!document) throw new ApiError(404, "Documents tidak ditemukan.");
  return jsonOk({ document, versions: listVersions(id) });
});

export const PATCH = withApi(async (request, context) => {
  const user = await requireAdmin();
  const { id } = await context.params;
  const input = await readJson(request, documentInputSchema);
  return jsonOk({ document: updateDocument(id, input, user.id) });
});

export const DELETE = withApi(async (_request, context) => {
  await requireAdmin();
  const { id } = await context.params;
  deleteDocument(id);
  return jsonOk({ ok: true });
});
