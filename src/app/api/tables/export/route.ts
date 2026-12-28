import { readJson, requireUser, withApi } from "@/lib/http";
import { exportTablesWorkbook } from "@/features/global-tables/server";
import { tableExportSchema } from "@/features/global-tables/schema";

export const runtime = "nodejs";

export const POST = withApi(async (request) => {
  await requireUser();
  const { tableIds } = await readJson(request, tableExportSchema);
  const result = exportTablesWorkbook(tableIds);
  const body = new Uint8Array(result.buffer);
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "Content-Length": String(body.byteLength),
      "Cache-Control": "no-store",
    },
  });
});
