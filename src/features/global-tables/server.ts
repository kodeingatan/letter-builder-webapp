import "server-only";
import { ApiError } from "@/lib/http";
import { createId, getDb, nowIso, parseJson } from "@database";
import {
  mapField,
  mapGlobalRecord,
  mapTable,
  type GlobalField,
  type GlobalFieldType,
  type GlobalRecord,
  type GlobalTable,
} from "@/lib/entities";
import { slugify } from "@/lib/utils";
import type { z } from "zod";
import type {
  fieldInputSchema,
  fieldUpdateSchema,
  recordInputSchema,
  tableInputSchema,
} from "./schema";
import { FIELD_TYPES } from "./schema";
import {
  findOperationFieldReferences,
  getTableOperationDependencies,
  recomputeOperationsAfterChange,
  validateOperationFieldCandidate,
} from "./operations";

type TableInput = z.infer<typeof tableInputSchema>;
type FieldInput = z.infer<typeof fieldInputSchema>;
type FieldUpdate = z.infer<typeof fieldUpdateSchema>;
type RecordInput = z.infer<typeof recordInputSchema>;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function listTables(): GlobalTable[] {
  const rows = getDb()
    .prepare(
      `SELECT t.*,
        (SELECT COUNT(*) FROM global_fields f WHERE f.table_id = t.id) AS field_count,
        (SELECT COUNT(*) FROM global_records r WHERE r.table_id = t.id AND r.deleted_at IS NULL) AS record_count
       FROM global_tables t
       ORDER BY t.name COLLATE NOCASE`,
    )
    .all() as Record<string, unknown>[];
  return rows.map(mapTable);
}

export function getTable(tableId: string): {
  table: GlobalTable;
  fields: GlobalField[];
  records: GlobalRecord[];
} | null {
  const row = getDb().prepare("SELECT * FROM global_tables WHERE id = ?").get(tableId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const fields = getDb()
    .prepare("SELECT * FROM global_fields WHERE table_id = ? ORDER BY position, label")
    .all(tableId)
    .map((entry) => mapField(entry as Record<string, unknown>));

  const records = getDb()
    .prepare(
      "SELECT * FROM global_records WHERE table_id = ? AND deleted_at IS NULL ORDER BY position, created_at",
    )
    .all(tableId)
    .map((entry) => mapGlobalRecord(entry as Record<string, unknown>));

  return { table: mapTable(row), fields, records };
}

export function listDeletedRecords(tableId: string): GlobalRecord[] {
  return getDb()
    .prepare(
      "SELECT * FROM global_records WHERE table_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, position",
    )
    .all(tableId)
    .map((entry) => mapGlobalRecord(entry as Record<string, unknown>));
}

export function getTableSummary(tableId: string): GlobalTable | null {
  const row = getDb().prepare("SELECT * FROM global_tables WHERE id = ?").get(tableId);
  return row ? mapTable(row as Record<string, unknown>) : null;
}

function uniqueSlug(base: string): string {
  const db = getDb();
  const root = slugify(base) || "tabel";
  let candidate = root;
  let index = 1;
  while (db.prepare("SELECT 1 FROM global_tables WHERE slug = ?").get(candidate)) {
    index += 1;
    candidate = `${root}_${index}`;
  }
  return candidate;
}

export function createTable(input: TableInput): GlobalTable {
  const db = getDb();
  const id = createId("tbl");
  const now = nowIso();
  db.prepare(
    "INSERT INTO global_tables (id, name, slug, description, icon, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(id, input.name, uniqueSlug(input.name), input.description, input.icon, now, now);

  const table = db.prepare("SELECT * FROM global_tables WHERE id = ?").get(id);
  return mapTable(table as Record<string, unknown>);
}

export function updateTable(tableId: string, input: TableInput): GlobalTable {
  const db = getDb();
  const existing = db.prepare("SELECT id FROM global_tables WHERE id = ?").get(tableId);
  if (!existing) throw new ApiError(404, "Tabel tidak ditemukan.");

  db.prepare(
    "UPDATE global_tables SET name = ?, description = ?, icon = ?, updated_at = ? WHERE id = ?",
  ).run(input.name, input.description, input.icon, nowIso(), tableId);

  const table = db.prepare("SELECT * FROM global_tables WHERE id = ?").get(tableId);
  return mapTable(table as Record<string, unknown>);
}

export interface TableDependency {
  id: string;
  name: string;
  kind: "Component" | "Template" | "Administrasi" | "Operasi";
}

export function getTableDependencies(tableId: string): TableDependency[] {
  const db = getDb();
  const like = `%${tableId}%`;
  const dependencies: TableDependency[] = [];

  const components = db
    .prepare("SELECT id, name FROM components WHERE table_id = ? OR content LIKE ?")
    .all(tableId, like) as Array<{ id: string; name: string }>;
  components.forEach((row) =>
    dependencies.push({ id: row.id, name: row.name, kind: "Component" }),
  );

  const templates = db
    .prepare("SELECT id, name FROM templates WHERE content LIKE ?")
    .all(like) as Array<{ id: string; name: string }>;
  templates.forEach((row) =>
    dependencies.push({ id: row.id, name: row.name, kind: "Template" }),
  );

  const administrasi = db
    .prepare("SELECT id, name FROM administrasi WHERE data_source_table_id = ?")
    .all(tableId) as Array<{ id: string; name: string }>;
  administrasi.forEach((row) =>
    dependencies.push({ id: row.id, name: row.name, kind: "Administrasi" }),
  );

  dependencies.push(...getTableOperationDependencies(tableId));

  return dependencies;
}

export function deleteTable(tableId: string): void {
  const db = getDb();
  const dependencies = getTableDependencies(tableId);
  if (dependencies.length > 0) {
    throw new ApiError(
      409,
      "Tabel masih dipakai. Lepaskan referensi terlebih dahulu.",
      dependencies,
    );
  }
  db.prepare("DELETE FROM global_tables WHERE id = ?").run(tableId);
}

export function createField(tableId: string, input: FieldInput): GlobalField {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM global_tables WHERE id = ?").get(tableId)) {
    throw new ApiError(404, "Tabel tidak ditemukan.");
  }
  const exists = db
    .prepare("SELECT 1 FROM global_fields WHERE table_id = ? AND name = ?")
    .get(tableId, input.name);
  if (exists) throw new ApiError(409, `Field "${input.name}" sudah ada pada tabel ini.`);

  const position = (
    db
      .prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM global_fields WHERE table_id = ?")
      .get(tableId) as { next: number }
  ).next;

  const id = createId("fld");
  const isOperation = input.type === "operation";
  const candidate: GlobalField = {
    id,
    tableId,
    name: input.name,
    label: input.label,
    type: input.type,
    options: isOperation ? [] : input.options ?? [],
    required: isOperation ? false : input.required ?? false,
    position,
    config: isOperation
      ? input.config ?? { code: "", relations: [] }
      : { code: "", relations: [] },
  };
  if (isOperation) validateOperationFieldCandidate(candidate);
  const now = nowIso();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO global_fields (id, table_id, name, label, type, options, required, position, config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      tableId,
      candidate.name,
      candidate.label,
      candidate.type,
      JSON.stringify(candidate.options),
      candidate.required ? 1 : 0,
      position,
      JSON.stringify(candidate.config),
    );
    db.prepare("UPDATE global_tables SET updated_at = ? WHERE id = ?").run(now, tableId);
    if (isOperation) recomputeOperationsAfterChange([tableId]);
  })();

  const row = db.prepare("SELECT * FROM global_fields WHERE id = ?").get(id);
  return mapField(row as Record<string, unknown>);
}

export function updateField(fieldId: string, input: FieldUpdate): GlobalField {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM global_fields WHERE id = ?").get(fieldId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new ApiError(404, "Field tidak ditemukan.");
  const existingField = mapField(existing);

  const name = input.name ?? existingField.name;
  if (name !== existingField.name) {
    const conflict = db
      .prepare("SELECT 1 FROM global_fields WHERE table_id = ? AND name = ? AND id <> ?")
      .get(existingField.tableId, name, fieldId);
    if (conflict) throw new ApiError(409, `Field "${name}" sudah ada pada tabel ini.`);

    const references = findOperationFieldReferences(existingField.tableId, existingField.name, fieldId);
    if (references.length > 0) {
      throw new ApiError(
        409,
        `Nama field "${existingField.name}" tidak dapat diubah karena dipakai pada operasi ${references
          .map((item) => `${item.tableName}.${item.fieldLabel}`)
          .join(", ")}.`,
      );
    }
  }

  const type = (input.type ?? existingField.type) as GlobalFieldType;
  if (!(FIELD_TYPES as readonly string[]).includes(type)) {
    throw new ApiError(422, `Tipe field tidak valid: ${type}`);
  }

  if (existingField.type === "operation" && type !== "operation") {
    const references = findOperationFieldReferences(existingField.tableId, existingField.name, fieldId);
    if (references.length > 0) {
      throw new ApiError(
        409,
        `Tipe field "${existingField.name}" tidak dapat diubah karena dipakai pada operasi ${references
          .map((item) => `${item.tableName}.${item.fieldLabel}`)
          .join(", ")}.`,
      );
    }
  }

  const nextConfig =
    type === "operation"
      ? input.config ?? existingField.config
      : { code: "", relations: [] };
  const candidate: GlobalField = {
    id: fieldId,
    tableId: existingField.tableId,
    name,
    label: input.label ?? existingField.label,
    type,
    options: type === "operation" ? [] : input.options ?? existingField.options,
    required: type === "operation" ? false : input.required ?? existingField.required,
    position: input.position ?? existingField.position,
    config: nextConfig,
  };

  if (type === "operation") validateOperationFieldCandidate(candidate);

  const now = nowIso();
  try {
    db.transaction(() => {
      if (name !== existingField.name) {
        const records = db
          .prepare("SELECT id, data FROM global_records WHERE table_id = ?")
          .all(existingField.tableId) as Array<{ id: string; data: string }>;
        const updateRecordData = db.prepare(
          "UPDATE global_records SET data = ?, updated_at = ? WHERE id = ?",
        );
        for (const record of records) {
          const data = parseJson<Record<string, unknown>>(record.data, {});
          if (existingField.name in data) {
            data[name] = data[existingField.name];
            delete data[existingField.name];
            updateRecordData.run(JSON.stringify(data), now, record.id);
          }
        }
      }

      db.prepare(
        `UPDATE global_fields SET name = ?, label = ?, type = ?, options = ?, required = ?, position = ?, config = ?
         WHERE id = ?`,
      ).run(
        candidate.name,
        candidate.label,
        candidate.type,
        JSON.stringify(candidate.options),
        candidate.required ? 1 : 0,
        candidate.position,
        JSON.stringify(candidate.config),
        fieldId,
      );
      db.prepare("UPDATE global_tables SET updated_at = ? WHERE id = ?").run(
        now,
        existingField.tableId,
      );

      if (
        type === "operation" ||
        existingField.type === "operation" ||
        type !== existingField.type ||
        name !== existingField.name
      ) {
        recomputeOperationsAfterChange([existingField.tableId]);
      }
    })();

    const row = db.prepare("SELECT * FROM global_fields WHERE id = ?").get(fieldId);
    return mapField(row as Record<string, unknown>);
  } catch (error) {
    if (error instanceof Error && error.message.includes("CHECK constraint failed")) {
      throw new ApiError(
        422,
        `Tipe field tidak valid: ${type}. Gunakan salah satu dari: ${FIELD_TYPES.join(", ")}`,
      );
    }
    throw error;
  }
}

export function getFieldUsage(fieldName: string, tableId: string): number {
  const table = getTableSummary(tableId);
  if (!table) return 0;
  const patterns = [`%${table.slug}.${fieldName}%`, `%"path":"${fieldName}"%`];
  const db = getDb();
  let count = 0;
  for (const pattern of patterns) {
    const row = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM templates WHERE content LIKE ?) +
          (SELECT COUNT(*) FROM components WHERE content LIKE ?) AS total`,
      )
      .get(pattern, pattern) as { total: number };
    count += row.total;
  }
  return count;
}

export function deleteField(fieldId: string): { usage: number } {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM global_fields WHERE id = ?").get(fieldId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new ApiError(404, "Field tidak ditemukan.");

  const references = findOperationFieldReferences(
    String(existing.table_id),
    String(existing.name),
    fieldId,
  );
  if (references.length > 0) {
    throw new ApiError(
      409,
      `Field "${String(existing.label)}" masih dipakai pada operasi ${references
        .map((item) => `${item.tableName}.${item.fieldLabel}`)
        .join(", ")}.`,
    );
  }

  const usage = getFieldUsage(String(existing.name), String(existing.table_id));
  db.transaction(() => {
    db.prepare("DELETE FROM global_fields WHERE id = ?").run(fieldId);
    const records = db
      .prepare("SELECT id, data FROM global_records WHERE table_id = ?")
      .all(String(existing.table_id)) as Array<{ id: string; data: string }>;
    const update = db.prepare("UPDATE global_records SET data = ?, updated_at = ? WHERE id = ?");
    records.forEach((record) => {
      const data = parseJson<Record<string, unknown>>(record.data, {});
      if (String(existing.name) in data) {
        delete data[String(existing.name)];
        update.run(JSON.stringify(data), nowIso(), record.id);
      }
    });
  })();

  return { usage };
}

function coerceValue(
  field: GlobalField,
  raw: string | number | boolean | null,
): string | number | boolean | null {
  if (raw === null || raw === "") return null;

  switch (field.type) {
    case "number": {
      const numeric = typeof raw === "number" ? raw : Number(String(raw).replace(/[^\d.-]/g, ""));
      if (Number.isNaN(numeric)) {
        throw new ApiError(422, `Field "${field.label}" harus berupa angka.`);
      }
      return numeric;
    }
    case "boolean": {
      if (typeof raw === "boolean") return raw;
      return raw === "true" || raw === "1";
    }
    case "date": {
      const value = String(raw);
      if (!DATE_PATTERN.test(value)) {
        throw new ApiError(422, `Field "${field.label}" harus berformat tanggal YYYY-MM-DD.`);
      }
      return value;
    }
    case "email": {
      const value = String(raw).trim();
      if (!EMAIL_PATTERN.test(value)) {
        throw new ApiError(422, `Field "${field.label}" harus berupa surel yang valid.`);
      }
      return value;
    }
    case "select": {
      const value = String(raw);
      if (field.options.length > 0 && !field.options.includes(value)) {
        throw new ApiError(422, `Nilai "${value}" tidak ada pada pilihan ${field.label}.`);
      }
      return value;
    }
    case "rich_text": {
      // Sanitasi HTML sederhana: trim whitespace, tidak memotong teks
      const value = String(raw).trim();
      return value || null;
    }
    case "longtext": {
      const value = String(raw).trim();
      return value || null;
    }
    default:
      return String(raw).slice(0, 2000);
  }
}

export function validateRecordData(
  fields: GlobalField[],
  input: Record<string, string | number | boolean | null>,
): Record<string, string | number | boolean | null> {
  const data: Record<string, string | number | boolean | null> = {};
  for (const field of fields) {
    if (field.type === "operation") continue;
    const value = coerceValue(field, input[field.name] ?? null);
    if (field.required && (value === null || value === "")) {
      throw new ApiError(422, `Field "${field.label}" wajib diisi.`);
    }
    data[field.name] = value;
  }
  return data;
}

export function createRecord(tableId: string, input: RecordInput): GlobalRecord {
  const table = getTable(tableId);
  if (!table) throw new ApiError(404, "Tabel tidak ditemukan.");

  const data = validateRecordData(table.fields, input.data);
  const id = createId("rec");
  const now = nowIso();
  const db = getDb();
  const position = (
    db
      .prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM global_records WHERE table_id = ?")
      .get(tableId) as { next: number }
  ).next;

  db.transaction(() => {
    db.prepare(
      "INSERT INTO global_records (id, table_id, data, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(id, tableId, JSON.stringify(data), position, now, now);
    recomputeOperationsAfterChange([tableId], { directRecordId: id, directThrow: true });
  })();

  const row = db.prepare("SELECT * FROM global_records WHERE id = ?").get(id);
  return mapGlobalRecord(row as Record<string, unknown>);
}

export function updateRecord(recordId: string, input: RecordInput): GlobalRecord {
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM global_records WHERE id = ? AND deleted_at IS NULL")
    .get(recordId) as Record<string, unknown> | undefined;
  if (!existing) throw new ApiError(404, "Record tidak ditemukan.");

  const table = getTable(String(existing.table_id));
  if (!table) throw new ApiError(404, "Tabel tidak ditemukan.");

  const data = validateRecordData(table.fields, input.data);
  const now = nowIso();
  db.transaction(() => {
    db.prepare("UPDATE global_records SET data = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(data),
      now,
      recordId,
    );
    recomputeOperationsAfterChange([String(existing.table_id)], {
      directRecordId: recordId,
      directThrow: true,
    });
  })();

  const row = db.prepare("SELECT * FROM global_records WHERE id = ?").get(recordId);
  return mapGlobalRecord(row as Record<string, unknown>);
}

function assertNotUsedBySurat(db: ReturnType<typeof getDb>, recordIds: string[]): void {
  if (recordIds.length === 0) return;
  const placeholders = recordIds.map(() => "?").join(",");
  const used = db
    .prepare(`SELECT DISTINCT record_id FROM surat WHERE record_id IN (${placeholders})`)
    .all(...recordIds) as Array<{ record_id: string }>;
  if (used.length > 0) {
    throw new ApiError(
      409,
      "Sebagian baris sudah dipakai pada surat. Surat selesai menyimpan snapshot, namun riwayat tetap perlu dijaga. Hapus surat terkait terlebih dahulu.",
      { recordIds: used.map((row) => row.record_id) },
    );
  }
}

export function deleteRecord(recordId: string): void {
  const db = getDb();
  const existing = db
    .prepare("SELECT id, table_id FROM global_records WHERE id = ? AND deleted_at IS NULL")
    .get(recordId) as { id: string; table_id: string } | undefined;
  if (!existing) throw new ApiError(404, "Record tidak ditemukan.");

  db.transaction(() => {
    assertNotUsedBySurat(db, [recordId]);
    const now = nowIso();
    db.prepare("UPDATE global_records SET deleted_at = ?, updated_at = ? WHERE id = ?").run(
      now,
      now,
      recordId,
    );
    recomputeOperationsAfterChange([existing.table_id]);
  })();
}

function uniqueIds(ids: string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

function assertRecordsInTable(
  tableId: string,
  ids: string[],
  state: "active" | "deleted",
): void {
  const db = getDb();
  const placeholders = ids.map(() => "?").join(",");
  const clause = state === "active" ? "deleted_at IS NULL" : "deleted_at IS NOT NULL";
  const found = db
    .prepare(
      `SELECT id FROM global_records WHERE table_id = ? AND ${clause} AND id IN (${placeholders})`,
    )
    .all(tableId, ...ids) as Array<{ id: string }>;
  if (found.length !== ids.length) {
    throw new ApiError(404, "Sebagian baris tidak ditemukan pada tabel ini.");
  }
}

export function bulkDeleteRecords(tableId: string, rawIds: string[]): { count: number } {
  const ids = uniqueIds(rawIds);
  if (ids.length === 0) return { count: 0 };
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM global_tables WHERE id = ?").get(tableId)) {
    throw new ApiError(404, "Tabel tidak ditemukan.");
  }
  assertRecordsInTable(tableId, ids, "active");
  assertNotUsedBySurat(db, ids);

  const now = nowIso();
  const update = db.prepare(
    "UPDATE global_records SET deleted_at = ?, updated_at = ? WHERE table_id = ? AND id = ? AND deleted_at IS NULL",
  );
  db.transaction(() => {
    for (const id of ids) update.run(now, now, tableId, id);
    recomputeOperationsAfterChange([tableId]);
  })();

  return { count: ids.length };
}

export function restoreRecords(tableId: string, rawIds: string[]): { count: number } {
  const ids = uniqueIds(rawIds);
  if (ids.length === 0) return { count: 0 };
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM global_tables WHERE id = ?").get(tableId)) {
    throw new ApiError(404, "Tabel tidak ditemukan.");
  }
  assertRecordsInTable(tableId, ids, "deleted");

  const now = nowIso();
  const update = db.prepare(
    "UPDATE global_records SET deleted_at = NULL, updated_at = ? WHERE table_id = ? AND id = ? AND deleted_at IS NOT NULL",
  );
  db.transaction(() => {
    for (const id of ids) update.run(now, tableId, id);
    recomputeOperationsAfterChange([tableId]);
  })();

  return { count: ids.length };
}

export function permanentlyDeleteRecords(tableId: string, rawIds: string[]): { count: number } {
  const ids = uniqueIds(rawIds);
  if (ids.length === 0) return { count: 0 };
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM global_tables WHERE id = ?").get(tableId)) {
    throw new ApiError(404, "Tabel tidak ditemukan.");
  }
  assertRecordsInTable(tableId, ids, "deleted");
  assertNotUsedBySurat(db, ids);

  const remove = db.prepare(
    "DELETE FROM global_records WHERE table_id = ? AND id = ? AND deleted_at IS NOT NULL",
  );
  db.transaction(() => {
    for (const id of ids) remove.run(tableId, id);
    recomputeOperationsAfterChange([tableId]);
  })();

  return { count: ids.length };
}

export function listTableOptions(): Array<{ id: string; name: string; slug: string }> {
  return getDb()
    .prepare("SELECT id, name, slug FROM global_tables ORDER BY name COLLATE NOCASE")
    .all() as Array<{ id: string; name: string; slug: string }>;
}

export interface TableWithFields {
  id: string;
  name: string;
  slug: string;
  fields: Array<{ name: string; label: string; type: string }>;
}

/** Compact table definition used by the editor variable picker. */
export function tablesWithFields(): TableWithFields[] {
  const tables = getDb()
    .prepare("SELECT id, name, slug FROM global_tables ORDER BY name COLLATE NOCASE")
    .all() as Array<{ id: string; name: string; slug: string }>;

  return tables.map((table) => ({
    ...table,
    fields: (
      getDb()
        .prepare("SELECT name, label, type FROM global_fields WHERE table_id = ? ORDER BY position, label")
        .all(table.id) as Array<{ name: string; label: string; type: string }>
    ).map((field) => ({ name: field.name, label: field.label, type: field.type })),
  }));
}

/** Counts references to a table id inside any document content. */
export function countTableReferences(tableId: string): number {
  const pattern = `%${tableId}%`;
  const row = getDb()
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM components WHERE content LIKE ?) +
        (SELECT COUNT(*) FROM templates WHERE content LIKE ?) AS total`,
    )
    .get(pattern, pattern) as { total: number };
  return row.total;
}

export function listRecordsForTable(tableId: string): GlobalRecord[] {
  return getDb()
    .prepare(
      "SELECT * FROM global_records WHERE table_id = ? AND deleted_at IS NULL ORDER BY position, created_at",
    )
    .all(tableId)
    .map((row) => mapGlobalRecord(row as Record<string, unknown>));
}
