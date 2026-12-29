import "server-only";
import { ApiError } from "@/lib/http";
import { createId, getDb, nowIso, parseJson } from "@database";
import {
  mapField,
  mapFieldGroup,
  mapGlobalRecord,
  mapTable,
  type FieldGroup,
  type FieldValue,
  type GlobalField,
  type GlobalFieldType,
  type GlobalRecord,
  type GlobalTable,
  type RelationFieldConfig,
} from "@/lib/entities";
import { slugify } from "@/lib/utils";
import type { z } from "zod";
import type {
  fieldInputSchema,
  fieldReorderSchema,
  fieldUpdateSchema,
  recordInputSchema,
  recordOperationOverrideSchema,
  tableInputSchema,
  tableStructureSchema,
} from "./schema";
import { FIELD_TYPES } from "./schema";
import {
  findOperationFieldReferences,
  getTableOperationDependencies,
  recomputeOperationsAfterChange,
  validateOperationFieldCandidate,
} from "./operations";
import {
  findRelationConfigReferences,
  findRelationTableReferences,
  getRelationConfig,
  getRelationSourcesForTable,
  isRelationType,
  normalizeRelationInput,
  validateRelationConfig,
  validateRelationRecordValue,
} from "./relations";
import { relationDisplayText } from "./relation-helpers";
import {
  buildExcelWorkbook,
  safeExportFileName,
  type ExportSheet,
  type ImportedTableSheet,
} from "./excel";

type TableInput = z.infer<typeof tableInputSchema>;
type FieldInput = z.infer<typeof fieldInputSchema>;
type FieldUpdate = z.infer<typeof fieldUpdateSchema>;
type FieldReorder = z.infer<typeof fieldReorderSchema>;
type TableStructureInput = z.infer<typeof tableStructureSchema>;
type RecordInput = z.infer<typeof recordInputSchema>;
type RecordOperationOverrideInput = z.infer<typeof recordOperationOverrideSchema>;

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

export function listFieldGroups(tableId: string): FieldGroup[] {
  return getDb()
    .prepare("SELECT * FROM global_field_groups WHERE table_id = ? ORDER BY position, name COLLATE NOCASE")
    .all(tableId)
    .map((row) => mapFieldGroup(row as Record<string, unknown>));
}

export function getTable(tableId: string): {
  table: GlobalTable;
  fields: GlobalField[];
  groups: FieldGroup[];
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

  return { table: mapTable(row), fields, groups: listFieldGroups(tableId), records };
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

function resolveFieldGroupId(tableId: string, groupName: string | undefined): string | null {
  const db = getDb();
  const name = (groupName ?? "").trim();
  if (!name) return null;
  if (name.length > 60) throw new ApiError(422, "Nama grup maksimal 60 karakter.");
  const existing = db
    .prepare("SELECT id FROM global_field_groups WHERE table_id = ? AND name = ? COLLATE NOCASE")
    .get(tableId, name) as { id: string } | undefined;
  if (existing) return existing.id;
  const position = (
    db
      .prepare(
        "SELECT COALESCE(MAX(position), -1) + 1 AS next FROM global_field_groups WHERE table_id = ?",
      )
      .get(tableId) as { next: number }
  ).next;
  const id = createId("grp");
  const now = nowIso();
  db.prepare(
    `INSERT INTO global_field_groups (id, table_id, name, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, tableId, name, position, now, now);
  return id;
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

export interface ImportedTableSummary {
  id: string;
  name: string;
  sheetName: string;
  fieldCount: number;
  recordCount: number;
}

export function importTablesFromSheets(
  sheets: ImportedTableSheet[],
  sourceFileName: string,
): ImportedTableSummary[] {
  if (sheets.length === 0) {
    throw new ApiError(422, "Tidak ada data yang dapat diimpor dari Excel.");
  }

  const db = getDb();
  const now = nowIso();
  const source = (sourceFileName || "file Excel").trim() || "file Excel";
  const imported: ImportedTableSummary[] = [];
  const insertTable = db.prepare(
    "INSERT INTO global_tables (id, name, slug, description, icon, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const insertField = db.prepare(
    "INSERT INTO global_fields (id, table_id, name, label, type, options, required, position, group_id, config) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const insertRecord = db.prepare(
    "INSERT INTO global_records (id, table_id, data, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
  );

  db.transaction(() => {
    for (const sheet of sheets) {
      if (sheet.fields.length === 0) {
        throw new ApiError(422, `Sheet "${sheet.sheetName}" tidak memiliki kolom yang dapat diimpor.`);
      }
      const tableId = createId("tbl");
      const name = sheet.tableName.trim().slice(0, 60) || "Tabel Impor";
      const description = `Diimpor dari ${source} · sheet ${sheet.sheetName}`.slice(0, 240);
      insertTable.run(tableId, name, uniqueSlug(name), description, "table", now, now);

      const fields: GlobalField[] = sheet.fields.map((field, index) => ({
        id: createId("fld"),
        tableId,
        name: field.name,
        label: field.label,
        type: field.type,
        options: [],
        required: false,
        position: index,
        groupId: null,
        config: { code: "", relations: [], description: "" },
      }));
      for (const field of fields) {
        insertField.run(
          field.id,
          tableId,
          field.name,
          field.label,
          field.type,
          JSON.stringify(field.options),
          0,
          field.position,
          null,
          JSON.stringify(field.config),
        );
      }

      sheet.records.forEach((record, index) => {
        const data = validateRecordData(fields, record);
        insertRecord.run(
          createId("rec"),
          tableId,
          JSON.stringify(data),
          index,
          now,
          now,
        );
      });

      imported.push({
        id: tableId,
        name,
        sheetName: sheet.sheetName,
        fieldCount: fields.length,
        recordCount: sheet.records.length,
      });
    }
  })();

  return imported;
}

function exportDateValue(value: string): Date | string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (
    date.getUTCFullYear() !== Number(match[1]) ||
    date.getUTCMonth() !== Number(match[2]) - 1 ||
    date.getUTCDate() !== Number(match[3])
  ) {
    return value;
  }
  return date;
}

function stripRichText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function exportFieldValue(
  field: GlobalField,
  raw: FieldValue | undefined,
  relationSources: ReturnType<typeof getRelationSourcesForTable>,
): string | number | boolean | Date | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (isRelationType(field.type)) {
    const text = relationDisplayText(field, raw, relationSources);
    return text || null;
  }
  if (Array.isArray(raw)) return raw.join(", ");
  if (field.type === "rich_text") return stripRichText(String(raw)) || null;
  if (field.type === "date") return exportDateValue(String(raw));
  if (typeof raw === "number" || typeof raw === "boolean") return raw;
  return String(raw);
}

export interface ExportedTablesWorkbook {
  buffer: Buffer;
  filename: string;
  sheetCount: number;
}

export function exportTablesWorkbook(rawIds: string[]): ExportedTablesWorkbook {
  const ids = uniqueIds(rawIds);
  if (ids.length === 0) {
    throw new ApiError(422, "Pilih minimal satu tabel untuk diekspor.");
  }
  const db = getDb();
  const placeholders = ids.map(() => "?").join(",");
  const found = db
    .prepare(`SELECT id, name FROM global_tables WHERE id IN (${placeholders})`)
    .all(...ids) as Array<{ id: string; name: string }>;
  if (found.length !== ids.length) {
    throw new ApiError(404, "Sebagian tabel tidak ditemukan.");
  }
  const names = new Map(found.map((table) => [table.id, table.name]));

  const sheets: ExportSheet[] = ids.map((id) => {
    const result = getTable(id);
    if (!result) throw new ApiError(404, "Tabel tidak ditemukan.");
    const relationSources = getRelationSourcesForTable(id);
    return {
      name: result.table.name,
      headers: result.fields.map(
        (field, index) => field.label?.trim() || field.name || `Kolom ${index + 1}`,
      ),
      rows: result.records.map((record) =>
        result.fields.map((field) =>
          exportFieldValue(field, record.data[field.name], relationSources),
        ),
      ),
    };
  });

  const buffer = buildExcelWorkbook(sheets);
  const filename =
    ids.length === 1
      ? `${safeExportFileName(names.get(ids[0]) ?? "tabel")}.xlsx`
      : `global-tables-${new Date().toISOString().slice(0, 10)}.xlsx`;
  return { buffer, filename, sheetCount: sheets.length };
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

export function updateTableStructure(
  tableId: string,
  input: TableStructureInput,
): { table: GlobalTable; groups: FieldGroup[] } {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM global_tables WHERE id = ?").get(tableId)) {
    throw new ApiError(404, "Tabel tidak ditemukan.");
  }
  const currentGroups = listFieldGroups(tableId);
  const currentIds = new Set(currentGroups.map((group) => group.id));
  const groupIds = input.groupIds;
  if (
    groupIds.length !== currentGroups.length ||
    new Set(groupIds).size !== groupIds.length ||
    groupIds.some((id) => !currentIds.has(id))
  ) {
    throw new ApiError(422, "Daftar urutan grup tidak sesuai dengan grup pada tabel ini.");
  }
  const now = nowIso();
  db.transaction(() => {
    const update = db.prepare(
      "UPDATE global_field_groups SET position = ?, updated_at = ? WHERE id = ? AND table_id = ?",
    );
    groupIds.forEach((id, index) => update.run(index, now, id, tableId));
    db.prepare(
      "UPDATE global_tables SET record_input_mode = ?, updated_at = ? WHERE id = ?",
    ).run(input.recordInputMode, now, tableId);
  })();
  const row = db.prepare("SELECT * FROM global_tables WHERE id = ?").get(tableId);
  return {
    table: mapTable(row as Record<string, unknown>),
    groups: listFieldGroups(tableId),
  };
}

export interface TableDependency {
  id: string;
  name: string;
  kind: "Component" | "Documents" | "Administrasi" | "Operasi" | "Relasi";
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
    dependencies.push({ id: row.id, name: row.name, kind: "Documents" }),
  );

  const administrasi = db
    .prepare("SELECT id, name FROM administrasi WHERE data_source_table_id = ?")
    .all(tableId) as Array<{ id: string; name: string }>;
  administrasi.forEach((row) =>
    dependencies.push({ id: row.id, name: row.name, kind: "Administrasi" }),
  );

  dependencies.push(...getTableOperationDependencies(tableId));

  for (const reference of findRelationTableReferences(tableId)) {
    dependencies.push({
      id: `rel:${reference.id}`,
      name: `${reference.tableName}.${reference.fieldLabel}`,
      kind: "Relasi",
    });
  }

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

export function deleteTablesMany(rawIds: string[]): { count: number } {
  const ids = uniqueIds(rawIds);
  if (ids.length === 0) {
    throw new ApiError(422, "Pilih minimal satu tabel untuk dihapus.");
  }

  const db = getDb();
  const placeholders = ids.map(() => "?").join(",");
  const found = db
    .prepare(`SELECT id, name FROM global_tables WHERE id IN (${placeholders})`)
    .all(...ids) as Array<{ id: string; name: string }>;
  if (found.length !== ids.length) {
    throw new ApiError(404, "Sebagian tabel tidak ditemukan.");
  }

  const blocked = found
    .map((table) => ({
      id: table.id,
      name: table.name,
      dependencies: getTableDependencies(table.id),
    }))
    .filter((table) => table.dependencies.length > 0);
  if (blocked.length > 0) {
    throw new ApiError(
      409,
      `Tabel berikut masih dipakai: ${blocked
        .map((table) => `"${table.name}"`)
        .join(", ")}. Lepaskan referensi terlebih dahulu.`,
      { tables: blocked },
    );
  }

  const remove = db.prepare("DELETE FROM global_tables WHERE id = ?");
  db.transaction(() => {
    for (const id of ids) remove.run(id);
  })();
  return { count: ids.length };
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
  const isRelation = isRelationType(input.type);
  const description = input.config?.description ?? "";
  let config: GlobalField["config"] = { code: "", relations: [], description };
  if (isOperation) {
    config = {
      code: input.config?.code ?? "",
      relations: input.config?.relations ?? [],
      description,
    };
  } else if (isRelation) {
    const relation = validateRelationConfig(tableId, input.type, input.config?.relation);
    config = { code: "", relations: [], relation, description };
  }
  const candidate: GlobalField = {
    id,
    tableId,
    name: input.name,
    label: input.label,
    type: input.type,
    options: isOperation || isRelation ? [] : input.options ?? [],
    required: isOperation ? false : input.required ?? false,
    position,
    groupId: null,
    config,
  };
  if (isOperation) validateOperationFieldCandidate(candidate);
  candidate.groupId = resolveFieldGroupId(tableId, input.groupName);
  const now = nowIso();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO global_fields (id, table_id, name, label, type, options, required, position, group_id, config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      tableId,
      candidate.name,
      candidate.label,
      candidate.type,
      JSON.stringify(candidate.options),
      candidate.required ? 1 : 0,
      position,
      candidate.groupId,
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

    const relationReferences = findRelationConfigReferences(
      existingField.tableId,
      existingField.name,
      fieldId,
    );
    if (relationReferences.length > 0) {
      throw new ApiError(
        409,
        `Nama field "${existingField.name}" tidak dapat diubah karena dipakai pada relasi ${relationReferences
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

  const nextIsOperation = type === "operation";
  const nextIsRelation = isRelationType(type);
  const nextDescription = input.config?.description ?? existingField.config.description ?? "";
  let nextConfig: GlobalField["config"];
  if (nextIsOperation) {
    if (existingField.type === "operation") {
      nextConfig = {
        code: input.config?.code ?? existingField.config.code,
        relations: input.config?.relations ?? existingField.config.relations,
        description: nextDescription,
      };
    } else {
      nextConfig = {
        code: input.config?.code ?? "",
        relations: input.config?.relations ?? [],
        description: nextDescription,
      };
    }
  } else if (nextIsRelation) {
    const relationInput =
      input.config?.relation ??
      (isRelationType(existingField.type) ? existingField.config.relation : undefined);
    const relation = validateRelationConfig(existingField.tableId, type, relationInput);
    nextConfig = { code: "", relations: [], relation, description: nextDescription };
  } else {
    nextConfig = { code: "", relations: [], description: nextDescription };
  }
  const candidate: GlobalField = {
    id: fieldId,
    tableId: existingField.tableId,
    name,
    label: input.label ?? existingField.label,
    type,
    options: nextIsOperation || nextIsRelation ? [] : input.options ?? existingField.options,
    required: nextIsOperation ? false : input.required ?? existingField.required,
    position: input.position ?? existingField.position,
    groupId: existingField.groupId,
    config: nextConfig,
  };

  if (nextIsOperation) validateOperationFieldCandidate(candidate);
  candidate.groupId =
    input.groupName === undefined
      ? existingField.groupId
      : resolveFieldGroupId(existingField.tableId, input.groupName);

  const previousRelation = existingField.config.relation;
  const nextRelation = nextConfig.relation;
  const relationStorageChanged =
    (isRelationType(existingField.type) || nextIsRelation) &&
    (type !== existingField.type ||
      !previousRelation ||
      !nextRelation ||
      previousRelation.targetTableId !== nextRelation.targetTableId ||
      previousRelation.valueField !== nextRelation.valueField);
  const shouldClearRecordField = relationStorageChanged;
  const operationChanged =
    nextIsOperation &&
    (input.clearOperationOverrides === true ||
      (existingField.type === "operation" &&
        (existingField.config.code !== candidate.config.code ||
          JSON.stringify(existingField.config.relations) !==
            JSON.stringify(candidate.config.relations))));

  const now = nowIso();
  try {
    db.transaction(() => {
      if (
        name !== existingField.name ||
        shouldClearRecordField ||
        existingField.type === "operation" ||
        nextIsOperation
      ) {
        const records = db
          .prepare("SELECT id, data, operation_overrides FROM global_records WHERE table_id = ?")
          .all(existingField.tableId) as Array<{
          id: string;
          data: string;
          operation_overrides?: string;
        }>;
        const updateRecordData = db.prepare(
          "UPDATE global_records SET data = ?, operation_overrides = ?, updated_at = ? WHERE id = ?",
        );
        for (const record of records) {
          const data = parseJson<Record<string, unknown>>(record.data, {});
          const rawOverrides = parseJson<Record<string, unknown>>(
            String(record.operation_overrides ?? "{}"),
            {},
          );
          const overrides: Record<string, string> = {};
          for (const [key, value] of Object.entries(rawOverrides ?? {})) {
            if (typeof value === "string") overrides[key] = value;
          }
          let changed = false;
          let overridesChanged = false;
          if (name !== existingField.name && existingField.name in data) {
            data[name] = data[existingField.name];
            delete data[existingField.name];
            changed = true;
          }
          if (shouldClearRecordField && name in data) {
            delete data[name];
            changed = true;
          }
          if (name !== existingField.name && existingField.name in overrides) {
            overrides[name] = overrides[existingField.name];
            delete overrides[existingField.name];
            overridesChanged = true;
          }
          if ((!nextIsOperation || operationChanged) && name in overrides) {
            delete overrides[name];
            overridesChanged = true;
          }
          if (changed || overridesChanged) {
            updateRecordData.run(JSON.stringify(data), JSON.stringify(overrides), now, record.id);
          }
        }
      }

      db.prepare(
        `UPDATE global_fields SET name = ?, label = ?, type = ?, options = ?, required = ?, position = ?, group_id = ?, config = ?
         WHERE id = ?`,
      ).run(
        candidate.name,
        candidate.label,
        candidate.type,
        JSON.stringify(candidate.options),
        candidate.required ? 1 : 0,
        candidate.position,
        candidate.groupId,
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

export function reorderFields(tableId: string, input: FieldReorder): GlobalField[] {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM global_tables WHERE id = ?").get(tableId)) {
    throw new ApiError(404, "Tabel tidak ditemukan.");
  }
  const current = db
    .prepare("SELECT id FROM global_fields WHERE table_id = ? ORDER BY position, label")
    .all(tableId) as Array<{ id: string }>;
  const currentIds = new Set(current.map((row) => row.id));
  const fieldIds = input.fieldIds;
  if (
    fieldIds.length !== current.length ||
    new Set(fieldIds).size !== fieldIds.length ||
    fieldIds.some((id) => !currentIds.has(id))
  ) {
    throw new ApiError(422, "Daftar urutan field tidak sesuai dengan field pada tabel ini.");
  }
  const now = nowIso();
  db.transaction(() => {
    const update = db.prepare(
      "UPDATE global_fields SET position = ? WHERE id = ? AND table_id = ?",
    );
    fieldIds.forEach((id, index) => update.run(index, id, tableId));
    db.prepare("UPDATE global_tables SET updated_at = ? WHERE id = ?").run(now, tableId);
  })();
  return db
    .prepare("SELECT * FROM global_fields WHERE table_id = ? ORDER BY position, label")
    .all(tableId)
    .map((row) => mapField(row as Record<string, unknown>));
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

  const relationReferences = findRelationConfigReferences(
    String(existing.table_id),
    String(existing.name),
    fieldId,
  );
  if (relationReferences.length > 0) {
    throw new ApiError(
      409,
      `Field "${String(existing.label)}" masih dipakai pada relasi ${relationReferences
        .map((item) => `${item.tableName}.${item.fieldLabel}`)
        .join(", ")}.`,
    );
  }

  const usage = getFieldUsage(String(existing.name), String(existing.table_id));
  db.transaction(() => {
    db.prepare("DELETE FROM global_fields WHERE id = ?").run(fieldId);
    const records = db
      .prepare("SELECT id, data, operation_overrides FROM global_records WHERE table_id = ?")
      .all(String(existing.table_id)) as Array<{
      id: string;
      data: string;
      operation_overrides?: string;
    }>;
    const update = db.prepare(
      "UPDATE global_records SET data = ?, operation_overrides = ?, updated_at = ? WHERE id = ?",
    );
    records.forEach((record) => {
      const data = parseJson<Record<string, unknown>>(record.data, {});
      const rawOverrides = parseJson<Record<string, unknown>>(
        String(record.operation_overrides ?? "{}"),
        {},
      );
      const overrides: Record<string, string> = {};
      for (const [key, value] of Object.entries(rawOverrides ?? {})) {
        if (typeof value === "string") overrides[key] = value;
      }
      let changed = false;
      let overridesChanged = false;
      if (String(existing.name) in data) {
        delete data[String(existing.name)];
        changed = true;
      }
      if (String(existing.name) in overrides) {
        delete overrides[String(existing.name)];
        overridesChanged = true;
      }
      if (changed || overridesChanged) {
        update.run(JSON.stringify(data), JSON.stringify(overrides), nowIso(), record.id);
      }
    });
  })();

  return { usage };
}

function coerceValue(
  field: GlobalField,
  raw: FieldValue | undefined,
): string | number | boolean | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (Array.isArray(raw)) {
    throw new ApiError(422, `Field "${field.label}" tidak menerima beberapa nilai.`);
  }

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
  input: Record<string, FieldValue | undefined>,
  previousData?: Record<string, FieldValue>,
): Record<string, FieldValue> {
  const data: Record<string, FieldValue> = {};
  for (const field of fields) {
    if (field.type === "operation") continue;

    if (isRelationType(field.type)) {
      const value = normalizeRelationInput(field, input[field.name]);
      validateRelationRecordValue(field, value, previousData?.[field.name], Boolean(previousData));
      const empty =
        value === null || (Array.isArray(value) && value.length === 0);
      if (field.required && empty) {
        throw new ApiError(422, `Field "${field.label}" wajib diisi.`);
      }
      data[field.name] = value;
      continue;
    }

    const value = coerceValue(field, input[field.name]);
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

  const existingData = parseJson<Record<string, FieldValue>>(String(existing.data), {});
  const data = validateRecordData(table.fields, input.data, existingData);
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

export function updateRecordOperationOverride(
  tableId: string,
  recordId: string,
  input: RecordOperationOverrideInput,
): GlobalRecord {
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM global_records WHERE id = ? AND table_id = ? AND deleted_at IS NULL")
    .get(recordId, tableId) as Record<string, unknown> | undefined;
  if (!existing) throw new ApiError(404, "Record tidak ditemukan.");

  const fieldRow = db
    .prepare("SELECT * FROM global_fields WHERE id = ? AND table_id = ?")
    .get(input.fieldId, tableId) as Record<string, unknown> | undefined;
  if (!fieldRow) throw new ApiError(404, "Field tidak ditemukan.");
  const field = mapField(fieldRow);
  if (field.type !== "operation") {
    throw new ApiError(422, "Field ini bukan field operasi.");
  }

  const code = input.code.trim();
  validateOperationFieldCandidate({
    ...field,
    config: { ...field.config, code },
  });

  const overrides = parseJson<Record<string, unknown>>(
    String(existing.operation_overrides ?? "{}"),
    {},
  );
  const nextOverrides: Record<string, string> = {};
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (typeof value === "string") nextOverrides[key] = value;
  }
  nextOverrides[field.name] = code;

  db.transaction(() => {
    db.prepare("UPDATE global_records SET operation_overrides = ? WHERE id = ?").run(
      JSON.stringify(nextOverrides),
      recordId,
    );
    recomputeOperationsAfterChange([tableId], { directRecordId: recordId, directThrow: true });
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
