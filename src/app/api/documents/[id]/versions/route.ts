import { jsonOk, readJson, requireAdmin, requireUser, withApi } from "@/lib/http";
import { listVersions, restoreVersion } from "@/features/documents/server";
import { documentVersionInputSchema } from "@/features/documents/schema";

export const GET = withApi(async (_request, context) => {
  await requireUser();
  const { id } = await context.params;
  return jsonOk({ versions: listVersions(id) });
});

export const POST = withApi(async (request, context) => {
  const user = await requireAdmin();
  const { id } = await context.params;
  const { version } = await readJson(request, documentVersionInputSchema);
  const document = restoreVersion(id, version, user.id);
  return jsonOk({ document, versions: listVersions(id) });
});
