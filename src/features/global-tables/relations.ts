import "server-only";
import { ApiError } from "@/lib/http";
import { getDb, parseJson } from "@database";
import {
  INTERNAL_RELATION_ID_FIELD,
  mapField,
  type FieldValue,
  type GlobalField,
  type GlobalFieldType,
  type RelationFieldConfig,
  type RelationSourceTable,
} from "@/lib/entities";

const RELATION_VALUE_TYPES: GlobalFieldType[] = [
  "text",
  "longtext",
  "number",
  "date",
  "select",
  "email",
];

export function isRelationType(type: GlobalFieldType): boolean {
  return type === "relation" || type === "relation_multiple";
}

export function getRelationConfig(field: GlobalField): RelationFieldConfig | null {
  if (!isRelationType(field.type)) return null;
  const relation = field.config.relation;
  if (!relation || !relation.targetTableId || !relation.valueField || !relation.displayField) {
    return null;
  }
  return relation;
}

export function relationValueForRow(
  row: { id: string; data: Record<string, FieldValue> },
  valueField: string,
): string | null {
  if (valueField === INTERNAL_RELATION_ID_FIELD) return row.id;
  const raw = row.data[valueField];
  if (raw === null || raw === undefined || raw === "") return null;
  if (Array.isArray(raw)) return raw.join(", ") || null;
  const text = String(raw).trim();
  return text || null;
}

export function relationDisplayText(
  row: { id: string; data: Record<string, FieldValue> },
  config: RelationFieldConfig,
): string {
  const display = relationValueForRow(row, config.displayField);
  if (display) return display;
  if (config.displayField !== config.valueField) {
    const value = relationValueForRow(row, config.valueField);
    if (value) return value;
  }
  const firstText = Object.values(row.data).find(
    (value) => typeof value === "string" && value.trim() !== "",
  );
  return typeof firstText === "string" ? firstText : row.id;
}

export function normalizeRelationInput(
  field: GlobalField,
  raw: FieldValue | undefined,
): string | string[] | null {
  if (field.type === "relation_multiple") {
    let items: string[] = [];
    if (Array.isArray(raw)) {
      items = raw.map((item) => String(item).trim()).filter(Boolean);
    } else if (raw !== null && raw !== undefined && raw !== "") {
      items = [String(raw).trim()].filter(Boolean);
    }
    return [...new Set(items)];
  }
  if (raw === null || raw === undefined || raw === "") return null;
  if (Array.isArray(raw)) {
    throw new ApiError(422, `Field "${field.label}" hanya menerima satu pilihan relasi.`);
  }
  const value = String(raw).trim();
  return value || null;
}

export function relationValuesEqual(
  a: FieldValue | undefined,
  b: FieldValue | undefined,
): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => item === b[index]);
  }
  return (a ?? null) === (b ?? null);
}

export function validateRelationConfig(
  tableId: string,
  type: GlobalFieldType,
  config: RelationFieldConfig | undefined,
): RelationFieldConfig {
  if (!config) {
    throw new ApiError(422, "Konfigurasi relasi wajib diisi.");
  }
  const targetTableId = config.targetTableId.trim();
  const valueField = config.valueField.trim();
  const displayField = config.displayField.trim();
  if (!targetTableId) throw new ApiError(422, "Tabel relasi wajib dipilih.");
  if (!valueField) throw new ApiError(422, "Kolom nilai relasi wajib dipilih.");
  if (!displayField) throw new ApiError(422, "Kolom tampilan relasi wajib dipilih.");

  const db = getDb();
  const target = db
    .prepare("SELECT id, name FROM global_tables WHERE id = ?")
    .get(targetTableId) as { id: string; name: string } | undefined;
  if (!target) throw new ApiError(422, "Tabel relasi tidak ditemukan.");

  const targetFields = db
    .prepare("SELECT * FROM global_fields WHERE table_id = ? ORDER BY position, label")
    .all(targetTableId)
    .map((row) => mapField(row as Record<string, unknown>));

  const checkColumn = (name: string, label: string, allowId: boolean, valueOnly: boolean) => {
    if (allowId && name === INTERNAL_RELATION_ID_FIELD) return;
    const field = targetFields.find((item) => item.name === name);
    if (!field) {
      throw new ApiError(422, `${label} "${name}" tidak ditemukan pada tabel ${target.name}.`);
    }
    if (valueOnly) {
      const allowed = RELATION_VALUE_TYPES.includes(field.type);
      if (!allowed) {
        throw new ApiError(
          422,
          `${label} "${field.label}" tidak dapat dipakai sebagai nilai relasi. Pilih kolom teks, angka, tanggal, pilihan, atau surel.`,
        );
      }
    }
  };

  checkColumn(valueField, "Kolom nilai relasi", true, true);
  checkColumn(displayField, "Kolom tampilan relasi", true, false);

  if (type !== "relation" && type !== "relation_multiple") {
    throw new ApiError(422, "Tipe field bukan relasi.");
  }

  void tableId;
  return { targetTableId, valueField, displayField };
}

interface TargetRow {
  id: string;
  data: Record<string, FieldValue>;
}

function loadTargetRows(tableId: string): TargetRow[] {
  const rows = getDb()
    .prepare(
      "SELECT id, data FROM global_records WHERE table_id = ? AND deleted_at IS NULL ORDER BY position, created_at",
    )
    .all(tableId) as Array<{ id: string; data: string }>;
  return rows.map((row) => ({
    id: row.id,
    data: parseJson<Record<string, FieldValue>>(row.data, {}),
  }));
}

export function relationValueExists(config: RelationFieldConfig, value: string): boolean {
  if (config.valueField === INTERNAL_RELATION_ID_FIELD) {
    const row = getDb()
      .prepare("SELECT 1 FROM global_records WHERE table_id = ? AND id = ? AND deleted_at IS NULL")
      .get(config.targetTableId, value);
    return Boolean(row);
  }
  return loadTargetRows(config.targetTableId).some(
    (row) => relationValueForRow(row, config.valueField) === value,
  );
}

export function validateRelationRecordValue(
  field: GlobalField,
  value: string | string[] | null,
  previousValue: FieldValue | undefined,
  skipUnchanged: boolean,
): void {
  const config = getRelationConfig(field);
  if (!config) {
    throw new ApiError(422, `Konfigurasi relasi field "${field.label}" belum lengkap.`);
  }
  if (field.type === "relation_multiple") {
    const items = Array.isArray(value) ? value : [];
    if (skipUnchanged && relationValuesEqual(items, previousValue)) return;
    for (const item of items) {
      if (!relationValueExists(config, item)) {
        throw new ApiError(
          422,
          `Pilihan "${item}" pada field "${field.label}" tidak ditemukan di tabel relasi.`,
        );
      }
    }
    return;
  }
  if (value === null) return;
  if (skipUnchanged && relationValuesEqual(value, previousValue)) return;
  if (!relationValueExists(config, String(value))) {
    throw new ApiError(
      422,
      `Pilihan "${String(value)}" pada field "${field.label}" tidak ditemukan di tabel relasi.`,
    );
  }
}

export function getRelationSourcesForTable(tableId: string): RelationSourceTable[] {
  const db = getDb();
  const fields = db
    .prepare("SELECT * FROM global_fields WHERE table_id = ? ORDER BY position, label")
    .all(tableId)
    .map((row) => mapField(row as Record<string, unknown>));

  const targetIds = new Set<string>();
  for (const field of fields) {
    const config = getRelationConfig(field);
    if (config) targetIds.add(config.targetTableId);
  }

  const sources: RelationSourceTable[] = [];
  for (const targetId of targetIds) {
    const table = db
      .prepare("SELECT id, name, slug FROM global_tables WHERE id = ?")
      .get(targetId) as { id: string; name: string; slug: string } | undefined;
    if (!table) continue;
    const targetFields = db
      .prepare("SELECT * FROM global_fields WHERE table_id = ? ORDER BY position, label")
      .all(targetId)
      .map((row) => mapField(row as Record<string, unknown>))
      .map((field) => ({ name: field.name, label: field.label, type: field.type }));
    const records = loadTargetRows(targetId).map((row) => ({
      id: row.id,
      data: row.data,
    }));
    sources.push({ ...table, fields: targetFields, records });
  }
  return sources;
}

export interface RelationConfigReference {
  fieldId: string;
  tableId: string;
  tableName: string;
  fieldLabel: string;
  column: "valueField" | "displayField";
}

export function findRelationConfigReferences(
  targetTableId: string,
  fieldName: string,
  excludeFieldId?: string,
): RelationConfigReference[] {
  const rows = getDb()
    .prepare(
      `SELECT f.id, f.table_id, f.label, f.config, t.name AS table_name
       FROM global_fields f
       JOIN global_tables t ON t.id = f.table_id
       WHERE f.type IN ('relation', 'relation_multiple')`,
    )
    .all() as Array<{
    id: string;
    table_id: string;
    label: string;
    config: string;
    table_name: string;
  }>;
  const references: RelationConfigReference[] = [];
  for (const row of rows) {
    if (excludeFieldId && row.id === excludeFieldId) continue;
    const config = parseJson<{ relation?: RelationFieldConfig }>(row.config, {});
    const relation = config.relation;
    if (!relation || relation.targetTableId !== targetTableId) continue;
    if (relation.valueField === fieldName) {
      references.push({
        fieldId: row.id,
        tableId: row.table_id,
        tableName: row.table_name,
        fieldLabel: row.label,
        column: "valueField",
      });
    }
    if (relation.displayField === fieldName) {
      references.push({
        fieldId: row.id,
        tableId: row.table_id,
        tableName: row.table_name,
        fieldLabel: row.label,
        column: "displayField",
      });
    }
  }
  return references;
}

export function findRelationTableReferences(targetTableId: string): Array<{
  id: string;
  tableId: string;
  tableName: string;
  fieldLabel: string;
}> {
  const rows = getDb()
    .prepare(
      `SELECT f.id, f.table_id, f.label, f.config, t.name AS table_name
       FROM global_fields f
       JOIN global_tables t ON t.id = f.table_id
       WHERE f.type IN ('relation', 'relation_multiple') AND f.table_id <> ?`,
    )
    .all(targetTableId) as Array<{
    id: string;
    table_id: string;
    label: string;
    config: string;
    table_name: string;
  }>;
  const references: Array<{ id: string; tableId: string; tableName: string; fieldLabel: string }> = [];
  for (const row of rows) {
    const config = parseJson<{ relation?: RelationFieldConfig }>(row.config, {});
    if (config.relation?.targetTableId !== targetTableId) continue;
    references.push({
      id: row.id,
      tableId: row.table_id,
      tableName: row.table_name,
      fieldLabel: row.label,
    });
  }
  return references;
}

type ResolvedPrimitive = string | number | boolean | null;

export function createTableRenderResolver(
  tableId: string | null,
): ((data: Record<string, FieldValue>) => Record<string, ResolvedPrimitive>) | null {
  if (!tableId) return null;
  const db = getDb();
  const fields = db
    .prepare("SELECT * FROM global_fields WHERE table_id = ? ORDER BY position, label")
    .all(tableId)
    .map((row) => mapField(row as Record<string, unknown>));

  const relationMaps = new Map<string, Map<string, string>>();
  for (const field of fields) {
    const config = getRelationConfig(field);
    if (!config) continue;
    const labels = new Map<string, string>();
    for (const row of loadTargetRows(config.targetTableId)) {
      const value = relationValueForRow(row, config.valueField);
      if (value === null || labels.has(value)) continue;
      labels.set(value, relationDisplayText(row, config));
    }
    relationMaps.set(field.name, labels);
  }

  return (data) => {
    const record: Record<string, ResolvedPrimitive> = {};
    for (const [key, value] of Object.entries(data)) {
      if (Array.isArray(value)) record[key] = value.join(", ");
      else record[key] = value;
    }
    for (const [fieldName, labels] of relationMaps) {
      const value = data[fieldName];
      if (value === undefined) continue;
      const items = Array.isArray(value)
        ? value
        : value === null || value === ""
          ? []
          : [String(value)];
      if (items.length === 0) {
        record[fieldName] = null;
        continue;
      }
      record[fieldName] = items.map((item) => labels.get(item) ?? item).join(", ");
    }
    return record;
  };
}

export function resolveRelationDataForRender(
  tableId: string | null,
  data: Record<string, FieldValue>,
): Record<string, ResolvedPrimitive> {
  const resolver = createTableRenderResolver(tableId);
  if (resolver) return resolver(data);
  const record: Record<string, ResolvedPrimitive> = {};
  for (const [key, value] of Object.entries(data)) {
    record[key] = Array.isArray(value) ? value.join(", ") : value;
  }
  return record;
}
