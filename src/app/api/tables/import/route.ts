import { ApiError, jsonOk, requireAdmin, withApi } from "@/lib/http";
import { MAX_EXCEL_BYTES, parseExcelWorkbook } from "@/features/global-tables/excel";
import { importTablesFromSheets } from "@/features/global-tables/server";

export const runtime = "nodejs";

export const POST = withApi(async (request) => {
  await requireAdmin();

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    throw new ApiError(400, "Format upload file tidak valid.");
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    throw new ApiError(422, "Pilih file Excel yang akan diimpor.");
  }
  const fileName = file.name.trim();
  const lowerName = fileName.toLowerCase();
  if (!lowerName.endsWith(".xlsx") && !lowerName.endsWith(".xls")) {
    throw new ApiError(422, "Format file harus .xlsx atau .xls.");
  }
  if (file.size > MAX_EXCEL_BYTES) {
    throw new ApiError(422, "Ukuran file Excel maksimal 10 MB.");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const parsed = parseExcelWorkbook(buffer);
  const tables = importTablesFromSheets(parsed.sheets, fileName);
  return jsonOk(
    { ok: true, tables, skippedSheets: parsed.skippedSheets },
    { status: 201 },
  );
});
