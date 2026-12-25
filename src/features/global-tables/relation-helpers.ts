import type {
  FieldValue,
  GlobalField,
  GlobalFieldType,
  RelationFieldConfig,
  RelationSourceRecord,
  RelationSourceTable,
} from "@/lib/entities";

export const INTERNAL_RELATION_ID_FIELD = "__id";

export function isRelationFieldType(type: GlobalFieldType): boolean {
  return type === "relation" || type === "relation_multiple";
}

export function fieldRelationConfig(field: GlobalField): RelationFieldConfig | null {
  if (!isRelationFieldType(field.type)) return null;
  const relation = field.config.relation;
  if (!relation?.targetTableId || !relation.valueField || !relation.displayField) return null;
  return relation;
}

export function relationValuesOf(value: FieldValue | undefined): string[] {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined || value === "") return [];
  return [String(value)];
}

export function relationRowValue(
  row: RelationSourceRecord,
  valueField: string,
): string | null {
  if (valueField === INTERNAL_RELATION_ID_FIELD) return row.id;
  const raw = row.data[valueField];
  if (raw === null || raw === undefined || raw === "") return null;
  if (Array.isArray(raw)) return raw.join(", ") || null;
  const text = String(raw).trim();
  return text || null;
}

export function relationRowDisplay(
  row: RelationSourceRecord,
  config: RelationFieldConfig,
): string {
  if (config.displayField === INTERNAL_RELATION_ID_FIELD) {
    return relationRowValue(row, config.valueField) ?? row.id;
  }
  const raw = row.data[config.displayField];
  if (raw !== null && raw !== undefined && !Array.isArray(raw) && String(raw).trim() !== "") {
    return String(raw);
  }
  if (Array.isArray(raw) && raw.length > 0) return raw.join(", ");
  return relationRowValue(row, config.valueField) ?? row.id;
}

export function findRelationSource(
  field: GlobalField,
  sources: RelationSourceTable[],
): RelationSourceTable | null {
  const config = fieldRelationConfig(field);
  if (!config) return null;
  return sources.find((table) => table.id === config.targetTableId) ?? null;
}

export function relationLabelMap(field: GlobalField, sources: RelationSourceTable[]): Map<string, string> {
  const config = fieldRelationConfig(field);
  const source = findRelationSource(field, sources);
  const map = new Map<string, string>();
  if (!config || !source) return map;
  for (const row of source.records) {
    const value = relationRowValue(row, config.valueField);
    if (value === null || map.has(value)) continue;
    map.set(value, relationRowDisplay(row, config));
  }
  return map;
}

export function relationDisplayLabels(
  field: GlobalField,
  value: FieldValue | undefined,
  sources: RelationSourceTable[],
): string[] {
  const labels = relationLabelMap(field, sources);
  return relationValuesOf(value).map((item) => labels.get(item) ?? item);
}

export function relationDisplayText(
  field: GlobalField,
  value: FieldValue | undefined,
  sources: RelationSourceTable[],
): string {
  const values = relationValuesOf(value);
  if (values.length === 0) return "";
  const labels = relationLabelMap(field, sources);
  return values.map((item) => labels.get(item) ?? item).join(", ");
}

export function relationSourceFields(field: GlobalField, source: RelationSourceTable | null) {
  if (!source) return [];
  const config = fieldRelationConfig(field);
  if (!config) return source.fields;
  const preferred: string[] = [];
  if (config.displayField !== INTERNAL_RELATION_ID_FIELD) preferred.push(config.displayField);
  if (
    config.valueField !== INTERNAL_RELATION_ID_FIELD &&
    config.valueField !== config.displayField
  ) {
    preferred.push(config.valueField);
  }
  const ordered = [
    ...preferred
      .map((name) => source.fields.find((item) => item.name === name))
      .filter((item): item is NonNullable<typeof item> => Boolean(item)),
    ...source.fields.filter(
      (item) =>
        !preferred.includes(item.name) &&
        !isRelationFieldType(item.type) &&
        item.type !== "rich_text" &&
        item.type !== "longtext" &&
        item.type !== "operation",
    ),
  ];
  return ordered.slice(0, 5);
}
