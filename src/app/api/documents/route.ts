import { jsonOk, readJson, requireAdmin, requireUser, withApi } from "@/lib/http";
import { createDocument, listDocuments } from "@/features/documents/server";
import { documentInputSchema } from "@/features/documents/schema";

export const GET = withApi(async () => {
  await requireUser();
  return jsonOk({ documents: listDocuments() });
});

export const POST = withApi(async (request) => {
  const user = await requireAdmin();
  const input = await readJson(request, documentInputSchema);
  return jsonOk({ document: createDocument(input, user.id) }, { status: 201 });
});
