import * as XLSX from "xlsx";
import { ApiError } from "@/lib/http";
import type { GlobalFieldType } from "@/lib/entities";

export const MAX_EXCEL_BYTES = 10 * 1024 * 1024;
const MAX_ROWS_PER_SHEET = 20000;

export type ImportFieldType = Extract<
  GlobalFieldType,
  "text" | "longtext" | "number" | "date" | "boolean" | "email"
>;

export interface ImportedField {
  name: string;
  label: string;
  type: ImportFieldType;
}

export type ImportedValue = string | number | boolean | null;

export interface ImportedTableSheet {
  sheetName: string;
  tableName: string;
  fields: ImportedField[];
  records: Array<Record<string, ImportedValue>>;
}

export interface ParsedExcelWorkbook {
  sheets: ImportedTableSheet[];
  skippedSheets: string[];
}

export interface ExportSheet {
  name: string;
  headers: string[];
  rows: Array<Array<string | number | boolean | Date | null>>;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isEmptyCell(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  return false;
}

function isoDateFromString(value: string): string | null {
  const match = ISO_DATE.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function toIsoDate(value: unknown): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    const day = String(value.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  if (typeof value === "string") return isoDateFromString(value);
  return null;
}

function isBooleanLike(value: unknown): boolean {
  if (typeof value === "boolean") return true;
  return typeof value === "string" && /^(true|false)$/i.test(value.trim());
}

function toBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return null;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return toIsoDate(value) ?? "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "string") return value.trim();
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return String(value);
  }
}

function inferFieldType(values: unknown[]): ImportFieldType {
  if (values.length === 0) return "text";
  if (values.every((value) => typeof value === "number" && Number.isFinite(value))) {
    return "number";
  }
  if (values.every((value) => toIsoDate(value) !== null)) return "date";
  if (values.every((value) => isBooleanLike(value))) return "boolean";
  if (
    values.every(
      (value) => typeof value === "string" && EMAIL_PATTERN.test(value.trim()),
    )
  ) {
    return "email";
  }
  const texts = values.map(cellText);
  if (texts.some((text) => text.length > 200 || text.includes("\n"))) return "longtext";
  return "text";
}

function normalizeValue(type: ImportFieldType, raw: unknown): ImportedValue {
  if (isEmptyCell(raw)) return null;
  switch (type) {
    case "number":
      return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
    case "date":
      return toIsoDate(raw);
    case "boolean":
      return toBoolean(raw);
    case "email":
    case "longtext":
    case "text":
      return cellText(raw);
    default:
      return cellText(raw);
  }
}

function sanitizeFieldName(header: string, columnIndex: number, used: Set<string>): string {
  let base = header
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!base) base = `kolom_${columnIndex + 1}`;
  if (!/^[a-z]/.test(base)) base = `kolom_${base}`;
  if (base.length < 2) base = `${base}_${columnIndex + 1}`;
  base = base.slice(0, 40).replace(/_+$/g, "");
  if (base.length < 2) base = `kolom_${columnIndex + 1}`;

  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    const tail = `_${suffix}`;
    candidate = `${base.slice(0, 40 - tail.length).replace(/_+$/g, "")}${tail}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function sanitizeFieldLabel(header: string, columnIndex: number, used: Set<string>): string {
  let base = header.trim().slice(0, 60) || `Kolom ${columnIndex + 1}`;
  if (base.length < 2) base = `Kolom ${columnIndex + 1}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tail = ` (${suffix})`;
    candidate = `${base.slice(0, 60 - tail.length)}${tail}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function hasExcelSignature(buffer: Buffer): boolean {
  if (buffer.length >= 4) {
    const zip =
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
        (buffer[2] === 0x05 && buffer[3] === 0x06) ||
        (buffer[2] === 0x07 && buffer[3] === 0x08));
    if (zip) return true;
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    return true;
  }
  const head = buffer.subarray(0, 200).toString("utf8").trimStart();
  return head.startsWith("<?xml") || head.startsWith("<Workbook");
}

export function parseExcelWorkbook(buffer: Buffer): ParsedExcelWorkbook {
  if (buffer.byteLength === 0) {
    throw new ApiError(422, "File Excel kosong.");
  }
  if (buffer.byteLength > MAX_EXCEL_BYTES) {
    throw new ApiError(422, "Ukuran file Excel maksimal 10 MB.");
  }
  if (!hasExcelSignature(buffer)) {
    throw new ApiError(422, "File bukan workbook Excel yang valid. Gunakan file .xlsx atau .xls.");
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellNF: true });
  } catch {
    throw new ApiError(422, "File Excel tidak dapat dibaca. Pastikan formatnya .xlsx atau .xls.");
  }
  if (!workbook.SheetNames.length) {
    throw new ApiError(422, "Workbook Excel tidak memiliki sheet.");
  }
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);

  const sheets: ImportedTableSheet[] = [];
  const skippedSheets: string[] = [];

  workbook.SheetNames.forEach((sheetName, sheetIndex) => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) {
      skippedSheets.push(sheetName);
      return;
    }
    const range = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : null;
    const dateCells = new Map<string, string>();
    if (range) {
      for (let r = range.s.r; r <= range.e.r; r += 1) {
        for (let c = range.s.c; c <= range.e.c; c += 1) {
          const cell = sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
          if (
            !cell ||
            cell.t !== "n" ||
            typeof cell.v !== "number" ||
            !Number.isFinite(cell.v) ||
            !cell.z ||
            !XLSX.SSF.is_date(cell.z)
          ) {
            continue;
          }
          const parsed = XLSX.SSF.parse_date_code(cell.v, { date1904 });
          if (!parsed) continue;
          dateCells.set(
            `${r - range.s.r},${c - range.s.c}`,
            `${String(parsed.y).padStart(4, "0")}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`,
          );
        }
      }
    }
    let rawRows: unknown[][];
    try {
      rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: null,
        raw: true,
        blankrows: true,
      });
    } catch {
      throw new ApiError(422, `Sheet "${sheetName}" tidak dapat dibaca.`);
    }
    const rows = rawRows.map((row, rowIndex) =>
      (Array.isArray(row) ? row : []).map(
        (value, columnIndex) => dateCells.get(`${rowIndex},${columnIndex}`) ?? value,
      ),
    );
    const headerIndex = rows.findIndex((row) => row.some((cell) => !isEmptyCell(cell)));
    if (headerIndex === -1) {
      skippedSheets.push(sheetName);
      return;
    }

    const headerRow = rows[headerIndex];
    const dataRows = rows
      .slice(headerIndex + 1)
      .filter((row) => row.some((cell) => !isEmptyCell(cell)));
    if (dataRows.length > MAX_ROWS_PER_SHEET) {
      throw new ApiError(
        422,
        `Sheet "${sheetName}" memiliki lebih dari ${MAX_ROWS_PER_SHEET} baris data. Pecah file lalu impor ulang.`,
      );
    }

    const maxColumns = Math.max(
      headerRow.length,
      ...dataRows.map((row) => row.length),
      0,
    );
    const columnIndexes = Array.from({ length: maxColumns }, (_, index) => index).filter(
      (index) =>
        !isEmptyCell(headerRow[index]) ||
        dataRows.some((row) => !isEmptyCell(row[index])),
    );
    if (columnIndexes.length === 0) {
      skippedSheets.push(sheetName);
      return;
    }

    const usedNames = new Set<string>();
    const usedLabels = new Set<string>();
    const fields: ImportedField[] = columnIndexes.map((columnIndex, position) => {
      const header = cellText(headerRow[columnIndex]);
      const values = dataRows
        .map((row) => row[columnIndex])
        .filter((value) => !isEmptyCell(value));
      return {
        name: sanitizeFieldName(header, position, usedNames),
        label: sanitizeFieldLabel(header, position, usedLabels),
        type: inferFieldType(values),
      };
    });

    const records = dataRows.map((row) => {
      const record: Record<string, ImportedValue> = {};
      fields.forEach((field, position) => {
        record[field.name] = normalizeValue(field.type, row[columnIndexes[position]]);
      });
      return record;
    });

    const baseName = sheetName.trim() || `Sheet ${sheetIndex + 1}`;
    const tableName =
      baseName.length < 2 ? `Sheet ${sheetIndex + 1}` : baseName.slice(0, 60);
    sheets.push({ sheetName, tableName, fields, records });
  });

  if (sheets.length === 0) {
    throw new ApiError(422, "Tidak ada data yang dapat diimpor dari sheet Excel.");
  }

  return { sheets, skippedSheets };
}

function safeSheetName(name: string, index: number, used: Set<string>): string {
  let base = name
    .replace(/[\\/?*\[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^'+|'+$/g, "");
  if (!base) base = `Tabel ${index + 1}`;
  base = base.slice(0, 31);

  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tail = ` (${suffix})`;
    candidate = `${base.slice(0, 31 - tail.length)}${tail}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function displayLength(value: string | number | boolean | Date | null): number {
  if (value === null) return 0;
  if (value instanceof Date) return 10;
  return String(value).length;
}

export function buildExcelWorkbook(sheets: ExportSheet[]): Buffer {
  const workbook = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>();

  sheets.forEach((sheet, index) => {
    const matrix =
      sheet.headers.length > 0 ? [sheet.headers, ...sheet.rows] : sheet.rows;
    const worksheet = XLSX.utils.aoa_to_sheet(
      matrix.length > 0 ? matrix : [[""]],
      { cellDates: true },
    );
    for (const key of Object.keys(worksheet)) {
      if (key.startsWith("!")) continue;
      const cell = worksheet[key] as XLSX.CellObject | undefined;
      if (cell?.t === "d" && !cell.z) cell.z = "yyyy-mm-dd";
    }
    worksheet["!cols"] = sheet.headers.map((header, columnIndex) => {
      let width = displayLength(header);
      for (const row of sheet.rows) {
        width = Math.max(width, displayLength(row[columnIndex] ?? null));
      }
      return { wch: Math.min(48, Math.max(10, width + 2)) };
    });
    XLSX.utils.book_append_sheet(
      workbook,
      worksheet,
      safeSheetName(sheet.name, index, usedSheetNames),
    );
  });

  return XLSX.write(workbook, {
    type: "buffer",
    bookType: "xlsx",
    cellDates: true,
  }) as Buffer;
}

export function safeExportFileName(value: string): string {
  const clean = value
    .replace(/[\\/:*?"<>|\r\n]+/g, "-")
    .replace(/[^\w .-]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .trim()
    .replace(/^[.-]+|[.-]+$/g, "");
  return clean.slice(0, 80) || "tabel";
}
