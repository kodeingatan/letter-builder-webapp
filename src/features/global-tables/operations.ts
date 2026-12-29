import "server-only";
import { ApiError } from "@/lib/http";
import { getDb, nowIso, parseJson, type Db } from "@database";
import {
  mapField,
  EMPTY_OPERATION_CONFIG,
  type FieldRelation,
  type FieldValue,
  type GlobalField,
} from "@/lib/entities";
import {
  compileOperationCode,
  evaluateCompiledOperation,
  isBlockedOperationName,
  isSafeOperationIdentifier,
  OperationError,
  type CompiledOperation,
  type OperationEvalContext,
  type OperationPrimitive,
  type OperationRecordData,
} from "@/lib/operation";
import {
  fieldRelationConfig,
  INTERNAL_RELATION_ID_FIELD,
  isRelationFieldType,
  relationValuesOf,
} from "./relation-helpers";

interface LoadedTable {
  id: string;
  name: string;
  slug: string;
  fields: GlobalField[];
}

interface OperationLookupTarget {
  tableRef: string;
  tableId: string;
  keyField: string;
  resultField: string | null;
}

interface OperationRelationTarget {
  relation: FieldRelation;
  tableId: string;
}

interface OperationAutoRelationTarget {
  field: GlobalField;
  tableId: string;
}

interface OperationPlan {
  field: GlobalField;
  tableId: string;
  compiled: CompiledOperation;
  relationTargets: OperationRelationTarget[];
  autoRelationTargets: OperationAutoRelationTarget[];
  lookupTargets: OperationLookupTarget[];
  dependencyTableIds: Set<string>;
}

function opKey(tableId: string, fieldName: string): string {
  return `${tableId}\u0000${fieldName}`;
}

function operationErrorMessage(error: unknown): string {
  if (error instanceof OperationError) return error.message;
  if (error instanceof ApiError) return error.message;
  return "Perhitungan operasi gagal.";
}

function loadAllTables(db: Db): Map<string, LoadedTable> {
  const tableRows = db
    .prepare("SELECT id, name, slug FROM global_tables ORDER BY name COLLATE NOCASE")
    .all() as Array<{ id: string; name: string; slug: string }>;
  const fieldRows = db
    .prepare("SELECT * FROM global_fields ORDER BY position, label")
    .all() as Array<Record<string, unknown>>;

  const byTable = new Map<string, GlobalField[]>();
  for (const row of fieldRows) {
    const field = mapField(row);
    const list = byTable.get(field.tableId) ?? [];
    list.push(field);
    byTable.set(field.tableId, list);
  }

  const tables = new Map<string, LoadedTable>();
  for (const row of tableRows) {
    tables.set(row.id, {
      id: row.id,
      name: row.name,
      slug: row.slug,
      fields: byTable.get(row.id) ?? [],
    });
  }
  return tables;
}

function resolveTableRefInTables(
  tables: Map<string, LoadedTable>,
  rawRef: string,
): LoadedTable | null {
  const ref = rawRef.trim();
  if (!ref) return null;
  const exactId = tables.get(ref);
  if (exactId) return exactId;
  const lower = ref.toLowerCase();
  for (const table of tables.values()) {
    if (table.slug.toLowerCase() === lower) return table;
  }
  for (const table of tables.values()) {
    if (table.name.toLowerCase() === lower) return table;
  }
  return null;
}

function normalizePrimitive(raw: unknown): OperationPrimitive {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") return raw;
  try {
    return JSON.stringify(raw) ?? null;
  } catch {
    return null;
  }
}

function parseRecordOperationOverrides(raw: unknown): Record<string, string> {
  if (typeof raw !== "string" || !raw) return {};
  const parsed = parseJson<Record<string, unknown>>(raw, {});
  const overrides: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed ?? {})) {
    if (typeof value === "string" && value.trim()) overrides[key] = value;
  }
  return overrides;
}

function planWithRecordOverride(
  tables: Map<string, LoadedTable>,
  plan: OperationPlan,
  overrides: Record<string, string>,
): OperationPlan {
  const code = overrides[plan.field.name];
  if (!code || code === plan.field.config.code) return plan;
  const table = tables.get(plan.tableId);
  if (!table) return plan;
  const compiled = compileOperationCode(code);
  return createOperationPlan(tables, table, plan.field, compiled);
}

function createOperationPlan(
  tables: Map<string, LoadedTable>,
  table: LoadedTable,
  field: GlobalField,
  compiled: CompiledOperation,
): OperationPlan {
  const usedAliases = new Set(compiled.references.relations);
  const relationTargets: OperationRelationTarget[] = [];
  for (const relation of field.config.relations) {
    if (!usedAliases.has(relation.alias)) continue;
    relationTargets.push({ relation, tableId: relation.tableId });
  }

  const autoRelationTargets: OperationAutoRelationTarget[] = [];
  for (const refName of compiled.references.fields) {
    const localField = table.fields.find((item) => item.name === refName);
    if (!localField || !isRelationFieldType(localField.type)) continue;
    const config = fieldRelationConfig(localField);
    if (!config) continue;
    autoRelationTargets.push({ field: localField, tableId: config.targetTableId });
  }

  const lookupTargets: OperationLookupTarget[] = compiled.references.lookups.map((lookup) => ({
    tableRef: lookup.tableRef,
    tableId: resolveTableRefInTables(tables, lookup.tableRef)?.id ?? "",
    keyField: lookup.keyField ?? "",
    resultField: lookup.resultField,
  }));

  const dependencyTableIds = new Set<string>();
  for (const item of relationTargets) dependencyTableIds.add(item.tableId);
  for (const item of autoRelationTargets) dependencyTableIds.add(item.tableId);
  for (const item of lookupTargets) {
    if (item.tableId) dependencyTableIds.add(item.tableId);
  }

  return {
    field,
    tableId: field.tableId,
    compiled,
    relationTargets,
    autoRelationTargets,
    lookupTargets,
    dependencyTableIds,
  };
}

function buildOperationPlans(
  tables: Map<string, LoadedTable>,
): OperationPlan[] {
  const plans: OperationPlan[] = [];
  for (const table of tables.values()) {
    for (const field of table.fields) {
      if (field.type !== "operation") continue;
      try {
        const compiled = compileOperationCode(field.config.code);
        plans.push(createOperationPlan(tables, table, field, compiled));
      } catch {
        // An invalid persisted configuration is handled as an empty result on recalculation.
      }
    }
  }
  return plans;
}

function validateOperationPlan(
  db: Db,
  tables: Map<string, LoadedTable>,
  field: GlobalField,
  table: LoadedTable,
): OperationPlan {
  void db;
  if (field.name === "record" || field.name === "rel" || isBlockedOperationName(field.name)) {
    throw new ApiError(
      422,
      `Nama variabel "${field.name}" tidak dapat dipakai untuk field operasi.`,
    );
  }
  if (!field.config.code.trim()) {
    throw new ApiError(422, "Kode operasi wajib diisi.");
  }

  let compiled: CompiledOperation;
  try {
    compiled = compileOperationCode(field.config.code);
  } catch (error) {
    throw new ApiError(422, operationErrorMessage(error));
  }

  const fieldNames = new Set(table.fields.map((item) => item.name));
  for (const refName of compiled.references.fields) {
    if (refName === field.name) {
      throw new ApiError(422, `Operasi tidak boleh merujuk field "${field.name}" sendiri.`);
    }
    const localField = table.fields.find((item) => item.name === refName);
    if (!localField) {
      throw new ApiError(422, `Field "${refName}" tidak ditemukan pada tabel "${table.name}".`);
    }
    if (isRelationFieldType(localField.type)) {
      const config = fieldRelationConfig(localField);
      if (!config) {
        throw new ApiError(
          422,
          `Field relasi "${localField.label}" belum memiliki konfigurasi relasi yang lengkap.`,
        );
      }
      if (!tables.has(config.targetTableId)) {
        throw new ApiError(
          422,
          `Tabel relasi untuk field "${localField.label}" tidak ditemukan.`,
        );
      }
    }
  }

  const relationByAlias = new Map<string, FieldRelation>();
  const seenAliases = new Set<string>();
  for (const relation of field.config.relations) {
    if (!isSafeOperationIdentifier(relation.alias)) {
      throw new ApiError(422, `Alias relasi "${relation.alias}" tidak valid atau tidak diizinkan.`);
    }
    const aliasKey = relation.alias.toLowerCase();
    if (seenAliases.has(aliasKey)) {
      throw new ApiError(422, `Alias relasi "${relation.alias}" duplikat.`);
    }
    seenAliases.add(aliasKey);
    relationByAlias.set(relation.alias, relation);

    const targetTable = tables.get(relation.tableId);
    if (!targetTable) {
      throw new ApiError(422, `Tabel relasi untuk alias "${relation.alias}" tidak ditemukan.`);
    }
    if (!fieldNames.has(relation.localField)) {
      throw new ApiError(
        422,
        `Field lokal "${relation.localField}" untuk relasi "${relation.alias}" tidak ditemukan pada tabel "${table.name}".`,
      );
    }
    if (!targetTable.fields.some((item) => item.name === relation.targetField)) {
      throw new ApiError(
        422,
        `Field target "${relation.targetField}" untuk relasi "${relation.alias}" tidak ditemukan pada tabel "${targetTable.name}".`,
      );
    }
  }

  for (const alias of compiled.references.relations) {
    if (!relationByAlias.has(alias)) {
      throw new ApiError(
        422,
        `Relasi "${alias}" dipakai pada kode tetapi belum dikonfigurasi.`,
      );
    }
  }

  for (const lookup of compiled.references.lookups) {
    const targetTable = resolveTableRefInTables(tables, lookup.tableRef);
    if (!targetTable) {
      throw new ApiError(422, `Tabel lookup "${lookup.tableRef}" tidak ditemukan.`);
    }
    const targetFieldNames = new Set(targetTable.fields.map((item) => item.name));
    if (!lookup.keyField) {
      throw new ApiError(422, "Field kunci lookup() harus berupa teks literal.");
    }
    const isInternalId = (name: string) => name === INTERNAL_RELATION_ID_FIELD;
    if (!isInternalId(lookup.keyField) && isBlockedOperationName(lookup.keyField)) {
      throw new ApiError(422, `Field kunci lookup() "${lookup.keyField}" tidak diizinkan.`);
    }
    if (!isInternalId(lookup.keyField) && !targetFieldNames.has(lookup.keyField)) {
      throw new ApiError(
        422,
        `Field kunci "${lookup.keyField}" tidak ditemukan pada tabel "${targetTable.name}".`,
      );
    }
    if (lookup.resultField !== null) {
      if (
        !lookup.resultField ||
        (!isInternalId(lookup.resultField) && isBlockedOperationName(lookup.resultField))
      ) {
        throw new ApiError(422, `Field hasil lookup() "${lookup.resultField ?? ""}" tidak diizinkan.`);
      }
      if (!isInternalId(lookup.resultField) && !targetFieldNames.has(lookup.resultField)) {
        throw new ApiError(
          422,
          `Field hasil "${lookup.resultField}" tidak ditemukan pada tabel "${targetTable.name}".`,
        );
      }
    }
  }

  return createOperationPlan(tables, table, field, compiled);
}

function planDependencyKeys(
  plan: OperationPlan,
  plansByKey: Map<string, OperationPlan>,
  tables?: Map<string, LoadedTable>,
): Set<string> {
  const dependencies = new Set<string>();
  const ownKey = opKey(plan.tableId, plan.field.name);
  const addIfOperation = (tableId: string, fieldName: string) => {
    if (!tableId || !fieldName) return;
    const key = opKey(tableId, fieldName);
    if (key !== ownKey && plansByKey.has(key)) dependencies.add(key);
  };

  for (const refName of plan.compiled.references.fields) {
    addIfOperation(plan.tableId, refName);
  }
  for (const item of plan.relationTargets) {
    addIfOperation(plan.tableId, item.relation.localField);
    addIfOperation(item.tableId, item.relation.targetField);
  }
  for (const item of plan.autoRelationTargets) {
    const targetTable = tables?.get(item.tableId);
    for (const targetField of targetTable?.fields ?? []) {
      if (targetField.type === "operation") addIfOperation(item.tableId, targetField.name);
    }
  }
  for (const item of plan.lookupTargets) {
    addIfOperation(item.tableId, item.keyField);
    if (item.resultField) addIfOperation(item.tableId, item.resultField);
  }

  return dependencies;
}

function orderOperationPlans(
  plans: OperationPlan[],
  tables: Map<string, LoadedTable>,
): OperationPlan[] {
  const byKey = new Map<string, OperationPlan>();
  for (const plan of plans) byKey.set(opKey(plan.tableId, plan.field.name), plan);

  const indegree = new Map<string, number>();
  const dependents = new Map<string, Set<string>>();
  for (const plan of plans) {
    const key = opKey(plan.tableId, plan.field.name);
    const deps = planDependencyKeys(plan, byKey, tables);
    indegree.set(key, deps.size);
    for (const dep of deps) {
      const list = dependents.get(dep) ?? new Set<string>();
      list.add(key);
      dependents.set(dep, list);
    }
  }

  const queue = [...indegree.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([key]) => key);
  const ordered: OperationPlan[] = [];
  while (queue.length > 0) {
    const key = queue.shift()!;
    const plan = byKey.get(key);
    if (plan) ordered.push(plan);
    for (const dependent of dependents.get(key) ?? []) {
      const next = (indegree.get(dependent) ?? 0) - 1;
      indegree.set(dependent, next);
      if (next === 0) queue.push(dependent);
    }
  }

  if (ordered.length < plans.length) {
    const seen = new Set(ordered.map((plan) => opKey(plan.tableId, plan.field.name)));
    for (const plan of plans) {
      if (!seen.has(opKey(plan.tableId, plan.field.name))) ordered.push(plan);
    }
  }
  return ordered;
}

function assertNoOperationCycles(
  tables: Map<string, LoadedTable>,
  plans: OperationPlan[],
): void {
  const byKey = new Map<string, OperationPlan>();
  for (const plan of plans) byKey.set(opKey(plan.tableId, plan.field.name), plan);

  const dependencies = new Map<string, Set<string>>();
  for (const plan of plans) {
    const key = opKey(plan.tableId, plan.field.name);
    dependencies.set(key, planDependencyKeys(plan, byKey, tables));
  }

  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  const label = (key: string): string => {
    const plan = byKey.get(key);
    if (!plan) return key;
    const table = tables.get(plan.tableId);
    return `${table?.name ?? plan.tableId}.${plan.field.label}`;
  };

  const visit = (key: string): void => {
    color.set(key, 1);
    stack.push(key);
    for (const dependency of dependencies.get(key) ?? []) {
      const state = color.get(dependency) ?? 0;
      if (state === 1) {
        const startIndex = stack.indexOf(dependency);
        const cycle = [...stack.slice(Math.max(startIndex, 0)), dependency].map(label);
        throw new ApiError(422, `Operasi membentuk siklus: ${cycle.join(" → ")}.`);
      }
      if (state === 0) visit(dependency);
    }
    stack.pop();
    color.set(key, 2);
  };

  for (const plan of plans) {
    const key = opKey(plan.tableId, plan.field.name);
    if ((color.get(key) ?? 0) === 0) visit(key);
  }
}

export function validateOperationFieldCandidate(candidate: GlobalField): void {
  const db = getDb();
  const tables = loadAllTables(db);
  const currentTable = tables.get(candidate.tableId);
  if (!currentTable) throw new ApiError(404, "Tabel tidak ditemukan.");

  const candidateTable: LoadedTable = {
    ...currentTable,
    fields: currentTable.fields.some((item) => item.id === candidate.id)
      ? currentTable.fields.map((item) => (item.id === candidate.id ? candidate : item))
      : [...currentTable.fields, candidate],
  };
  const prospectiveTables = new Map(tables);
  prospectiveTables.set(candidateTable.id, candidateTable);

  validateOperationPlan(db, prospectiveTables, candidate, candidateTable);
  const plans = buildOperationPlans(prospectiveTables);
  assertNoOperationCycles(prospectiveTables, plans);
}

interface OperationSourceRow {
  id: string;
  data: Record<string, FieldValue>;
}

function loadSourceRows(db: Db, tableId: string): OperationSourceRow[] {
  const rows = db
    .prepare(
      "SELECT id, data FROM global_records WHERE table_id = ? AND deleted_at IS NULL ORDER BY position, created_at",
    )
    .all(tableId) as Array<{ id: string; data: string }>;
  return rows.map((row) => ({
    id: row.id,
    data: parseJson<Record<string, FieldValue>>(row.data, {}),
  }));
}

function valueKey(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (item === null || item === undefined ? "" : String(item)))
      .filter((item) => item !== "")
      .join(", ");
  }
  if (typeof raw === "boolean") return raw ? "true" : "false";
  return String(raw);
}

function lookupKeyMatches(candidate: string, key: OperationPrimitive): boolean {
  if (key === null || key === "") return false;
  if (candidate === "") return false;
  const keyText = typeof key === "boolean" ? (key ? "true" : "false") : String(key);
  if (candidate === keyText) return true;
  if (candidate.trim() === "" || keyText.trim() === "") return false;
  const left = Number(candidate);
  const right = Number(keyText);
  return Number.isFinite(left) && Number.isFinite(right) && left === right;
}

function evaluateOperationPlan(
  db: Db,
  tables: Map<string, LoadedTable>,
  plan: OperationPlan,
  recordData: Record<string, FieldValue>,
): string | number {
  const relationCache = new Map<string, OperationRecordData | null>();
  const rowsCache = new Map<string, OperationSourceRow[]>();
  const resolvingRecords = new Set<string>();

  const loadRows = (tableId: string): OperationSourceRow[] => {
    let rows = rowsCache.get(tableId);
    if (!rows) {
      rows = loadSourceRows(db, tableId);
      rowsCache.set(tableId, rows);
    }
    return rows;
  };

  const relationRowKey = (row: OperationSourceRow, valueField: string): string => {
    if (valueField === INTERNAL_RELATION_ID_FIELD) return row.id;
    return valueKey(row.data[valueField]);
  };

  const resolveRecord = (
    tableId: string,
    rawData: Record<string, FieldValue>,
    rowId: string | null,
  ): OperationRecordData => {
    const table = tables.get(tableId);
    const stackKey = rowId ? `${tableId}::${rowId}` : "";
    if (!table || (stackKey && resolvingRecords.has(stackKey))) {
      const fallback: OperationRecordData = {};
      for (const [key, value] of Object.entries(rawData)) {
        if (isBlockedOperationName(key)) continue;
        fallback[key] = normalizePrimitive(value);
      }
      return fallback;
    }
    if (stackKey) resolvingRecords.add(stackKey);
    try {
      const record: OperationRecordData = {};
      for (const field of table.fields) {
        if (isBlockedOperationName(field.name)) continue;
        if (isRelationFieldType(field.type)) {
          const config = fieldRelationConfig(field);
          const targetTable = config ? tables.get(config.targetTableId) : undefined;
          if (!config || !targetTable) {
            record[field.name] = normalizePrimitive(rawData[field.name]);
            continue;
          }
          const items = relationValuesOf(rawData[field.name]);
          const targetRows = loadRows(config.targetTableId);
          const matches: OperationSourceRow[] = [];
          for (const item of items) {
            const found = targetRows.find(
              (row) => relationRowKey(row, config.valueField) === item,
            );
            if (found) matches.push(found);
          }
          const resolvedMatches = matches.map((row) =>
            resolveRecord(config.targetTableId, row.data, row.id),
          );
          record[field.name] =
            field.type === "relation_multiple" ? resolvedMatches : resolvedMatches[0] ?? null;
        } else {
          record[field.name] = normalizePrimitive(rawData[field.name]);
        }
      }
      for (const [key, value] of Object.entries(rawData)) {
        if (isBlockedOperationName(key) || key in record) continue;
        record[key] = normalizePrimitive(value);
      }
      return record;
    } finally {
      if (stackKey) resolvingRecords.delete(stackKey);
    }
  };

  const evalData = resolveRecord(plan.tableId, recordData, null);

  const context: OperationEvalContext = {
    data: evalData,
    resolveRelation: (alias) => {
      if (relationCache.has(alias)) return relationCache.get(alias) ?? null;
      const relation = plan.field.config.relations.find((item) => item.alias === alias);
      if (!relation) {
        throw new OperationError(
          "runtime",
          `Relasi "${alias}" belum dikonfigurasi pada field operasi ini.`,
        );
      }
      const targetTable = tables.get(relation.tableId);
      if (!targetTable) {
        throw new OperationError("runtime", `Tabel relasi "${alias}" tidak ditemukan.`);
      }
      if (
        relation.targetField !== INTERNAL_RELATION_ID_FIELD &&
        !targetTable.fields.some((item) => item.name === relation.targetField)
      ) {
        throw new OperationError(
          "runtime",
          `Field target "${relation.targetField}" pada relasi "${alias}" tidak ditemukan.`,
        );
      }
      const localValues = relationValuesOf(recordData[relation.localField]);
      if (localValues.length === 0) {
        relationCache.set(alias, null);
        return null;
      }
      const targetRows = loadRows(targetTable.id);
      const matched = targetRows.find((row) => {
        const candidate =
          relation.targetField === INTERNAL_RELATION_ID_FIELD
            ? row.id
            : valueKey(row.data[relation.targetField]);
        return localValues.some((local) => local === candidate);
      });
      const resolved = matched
        ? resolveRecord(targetTable.id, matched.data, matched.id)
        : null;
      relationCache.set(alias, resolved);
      return resolved;
    },
    lookup: (call) => {
      const targetTable = resolveTableRefInTables(tables, call.tableRef);
      if (!targetTable) {
        throw new OperationError("runtime", `Tabel lookup "${call.tableRef}" tidak ditemukan.`);
      }
      const isInternalId = (name: string) => name === INTERNAL_RELATION_ID_FIELD;
      const targetFieldNames = new Set(targetTable.fields.map((item) => item.name));
      if (
        !isInternalId(call.keyField) &&
        (isBlockedOperationName(call.keyField) || !targetFieldNames.has(call.keyField))
      ) {
        throw new OperationError(
          "runtime",
          `Field kunci "${call.keyField}" tidak ditemukan pada tabel "${targetTable.name}".`,
        );
      }
      if (
        call.resultField !== null &&
        !isInternalId(call.resultField) &&
        (isBlockedOperationName(call.resultField) ||
          !targetFieldNames.has(call.resultField))
      ) {
        throw new OperationError(
          "runtime",
          `Field hasil "${call.resultField}" tidak ditemukan pada tabel "${targetTable.name}".`,
        );
      }
      if (call.keyValue === null || call.keyValue === "") return null;
      const rows = loadRows(targetTable.id);
      for (const row of rows) {
        const candidate =
          call.keyField === INTERNAL_RELATION_ID_FIELD
            ? row.id
            : valueKey(row.data[call.keyField]);
        if (!lookupKeyMatches(candidate, call.keyValue)) continue;
        if (call.resultField === INTERNAL_RELATION_ID_FIELD) return row.id;
        const resolved = resolveRecord(targetTable.id, row.data, row.id);
        if (call.resultField !== null) return resolved[call.resultField] ?? null;
        return resolved;
      }
      return null;
    },
  };

  try {
    return evaluateCompiledOperation(plan.compiled, context);
  } catch (error) {
    throw new OperationError("runtime", operationErrorMessage(error));
  }
}

export interface RecordOperationRecomputeOptions {
  directRecordId?: string;
  directThrow?: boolean;
}

/**
 * Recomputes operation fields after data or configuration changes.
 * Caller is responsible for wrapping this in a transaction.
 */
export function recomputeOperationsAfterChange(
  originTableIds: string[],
  options: RecordOperationRecomputeOptions = {},
): void {
  const db = getDb();
  const tables = loadAllTables(db);
  if (tables.size === 0) return;
  const plans = buildOperationPlans(tables);
  if (plans.length === 0) return;
  const ordered = orderOperationPlans(plans, tables);
  const orderedByTable = new Map<string, OperationPlan[]>();
  for (const plan of ordered) {
    const list = orderedByTable.get(plan.tableId) ?? [];
    list.push(plan);
    orderedByTable.set(plan.tableId, list);
  }

  const changedTables = new Set<string>();
  const now = nowIso();

  if (options.directRecordId) {
    const row = db
      .prepare(
        "SELECT id, table_id, data, operation_overrides FROM global_records WHERE id = ? AND deleted_at IS NULL",
      )
      .get(options.directRecordId) as
      | { id: string; table_id: string; data: string; operation_overrides?: string }
      | undefined;
    if (row) {
      const tablePlans = orderedByTable.get(row.table_id) ?? [];
      if (tablePlans.length > 0) {
        const original = parseJson<Record<string, FieldValue>>(row.data, {});
        const overrides = parseRecordOperationOverrides(row.operation_overrides);
        const data: Record<string, FieldValue> = { ...original };
        for (const basePlan of tablePlans) {
          try {
            const plan = planWithRecordOverride(tables, basePlan, overrides);
            data[plan.field.name] = evaluateOperationPlan(db, tables, plan, data);
          } catch (error) {
            if (options.directThrow) {
              throw new ApiError(
                422,
                `Operasi field "${basePlan.field.label}": ${operationErrorMessage(error)}`,
              );
            }
            data[basePlan.field.name] = "";
          }
        }
        const changed = tablePlans.some((plan) => original[plan.field.name] !== data[plan.field.name]);
        if (changed) {
          db.prepare("UPDATE global_records SET data = ?, updated_at = ? WHERE id = ?").run(
            JSON.stringify(data),
            now,
            row.id,
          );
          changedTables.add(row.table_id);
        }
      }
    }
  }

  const affected = new Set(originTableIds.filter((id) => tables.has(id)));
  let added = true;
  while (added) {
    added = false;
    for (const plan of plans) {
      if (affected.has(plan.tableId)) continue;
      for (const dependencyId of plan.dependencyTableIds) {
        if (affected.has(dependencyId)) {
          affected.add(plan.tableId);
          added = true;
          break;
        }
      }
    }
  }

  const tablesToRecompute = [...affected].filter((id) => orderedByTable.has(id));
  if (tablesToRecompute.length === 0) {
    for (const tableId of changedTables) {
      db.prepare("UPDATE global_tables SET updated_at = ? WHERE id = ?").run(now, tableId);
    }
    return;
  }

  const maxPasses = Math.max(2, plans.length + 2);
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let passChanged = false;
    for (const tableId of tablesToRecompute) {
      const tablePlans = orderedByTable.get(tableId) ?? [];
      if (tablePlans.length === 0) continue;
      const rows = db
        .prepare(
          "SELECT id, data, operation_overrides FROM global_records WHERE table_id = ? AND deleted_at IS NULL ORDER BY position, created_at",
        )
        .all(tableId) as Array<{ id: string; data: string; operation_overrides?: string }>;
      for (const row of rows) {
        const original = parseJson<Record<string, FieldValue>>(row.data, {});
        const overrides = parseRecordOperationOverrides(row.operation_overrides);
        const data: Record<string, FieldValue> = { ...original };
        let changed = false;
        for (const basePlan of tablePlans) {
          let next: string | number = "";
          try {
            const plan = planWithRecordOverride(tables, basePlan, overrides);
            next = evaluateOperationPlan(db, tables, plan, data);
          } catch {
            next = "";
          }
          if (data[basePlan.field.name] !== next) {
            data[basePlan.field.name] = next;
            changed = true;
          }
        }
        if (changed) {
          db.prepare("UPDATE global_records SET data = ?, updated_at = ? WHERE id = ?").run(
            JSON.stringify(data),
            now,
            row.id,
          );
          passChanged = true;
          changedTables.add(tableId);
        }
      }
    }
    if (!passChanged) break;
  }

  for (const tableId of changedTables) {
    db.prepare("UPDATE global_tables SET updated_at = ? WHERE id = ?").run(now, tableId);
  }
}

export interface OperationFieldPreviewResult {
  values: Record<string, string | number>;
  errors: Record<string, string>;
}

function previewPrimitiveForField(
  field: GlobalField,
  raw: FieldValue | undefined,
): FieldValue {
  if (raw === null || raw === undefined) return null;
  if (isRelationFieldType(field.type)) {
    if (Array.isArray(raw)) return raw.map((item) => String(item));
    const text = String(raw);
    return text === "" ? null : text;
  }
  if (Array.isArray(raw)) return raw.join(", ") || null;
  if (typeof raw === "boolean") return raw;
  const text = String(raw);
  if (text === "") return null;

  if (field.type === "number") {
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : text;
  }
  if (field.type === "boolean") {
    return text === "true" || text === "1";
  }
  return text;
}

export interface OperationPreviewOverride {
  fieldName: string;
  code: string;
  relations?: FieldRelation[];
}

export function previewOperationFields(
  tableId: string,
  rawData: Record<string, FieldValue | undefined>,
  override?: OperationPreviewOverride,
): OperationFieldPreviewResult {
  const db = getDb();
  const tables = loadAllTables(db);
  const table = tables.get(tableId);
  if (!table) throw new ApiError(404, "Tabel tidak ditemukan.");

  const errors: Record<string, string> = {};
  let allPlans = buildOperationPlans(tables);
  if (override) {
    allPlans = allPlans.map((plan) => {
      if (plan.tableId !== tableId || plan.field.name !== override.fieldName) return plan;
      try {
        const fieldForPreview = override.relations
          ? {
              ...plan.field,
              config: { ...plan.field.config, relations: override.relations },
            }
          : plan.field;
        const compiled = compileOperationCode(override.code);
        return createOperationPlan(tables, table, fieldForPreview, compiled);
      } catch (error) {
        errors[plan.field.name] = operationErrorMessage(error);
        return plan;
      }
    });
  }

  const tablePlans = orderOperationPlans(allPlans, tables).filter(
    (plan) => plan.tableId === tableId && plan.field.type === "operation",
  );
  if (tablePlans.length === 0) return { values: {}, errors: {} };

  const data: Record<string, FieldValue> = {};
  for (const field of table.fields) {
    if (field.type === "operation") {
      data[field.name] = null;
      continue;
    }
    data[field.name] = previewPrimitiveForField(field, rawData[field.name]);
  }

  const values: Record<string, string | number> = {};
  for (const plan of tablePlans) {
    if (errors[plan.field.name]) {
      data[plan.field.name] = "";
      values[plan.field.name] = "";
      continue;
    }
    try {
      const result = evaluateOperationPlan(db, tables, plan, data);
      data[plan.field.name] = result;
      values[plan.field.name] = result;
    } catch (error) {
      errors[plan.field.name] = operationErrorMessage(error);
      data[plan.field.name] = "";
      values[plan.field.name] = "";
    }
  }

  return { values, errors };
}

export interface OperationFieldReference {
  fieldId: string;
  fieldLabel: string;
  tableId: string;
  tableName: string;
}

export function findOperationFieldReferences(
  targetTableId: string,
  fieldName: string,
  excludeFieldId?: string,
): OperationFieldReference[] {
  const db = getDb();
  const tables = loadAllTables(db);
  const found = new Map<string, OperationFieldReference>();

  const addReference = (table: LoadedTable, field: GlobalField) => {
    found.set(field.id, {
      fieldId: field.id,
      fieldLabel: field.label,
      tableId: table.id,
      tableName: table.name,
    });
  };

  for (const table of tables.values()) {
    for (const field of table.fields) {
      if (field.type !== "operation" || field.id === excludeFieldId) continue;

      let fieldsRefs: string[] = [];
      let lookups: OperationPlan["compiled"]["references"]["lookups"] = [];
      try {
        const refs = compileOperationCode(field.config.code).references;
        fieldsRefs = refs.fields;
        lookups = refs.lookups;
      } catch {
        fieldsRefs = [];
        lookups = [];
      }

      let referenced = table.id === targetTableId && fieldsRefs.includes(fieldName);
      if (!referenced) {
        for (const relation of field.config.relations) {
          if (relation.tableId === targetTableId && relation.targetField === fieldName) {
            referenced = true;
            break;
          }
          if (table.id === targetTableId && relation.localField === fieldName) {
            referenced = true;
            break;
          }
        }
      }
      if (!referenced) {
        for (const refName of fieldsRefs) {
          const localField = table.fields.find((item) => item.name === refName);
          if (!localField || !isRelationFieldType(localField.type)) continue;
          if (fieldRelationConfig(localField)?.targetTableId === targetTableId) {
            referenced = true;
            break;
          }
        }
      }
      if (!referenced) {
        for (const lookup of lookups) {
          const target = resolveTableRefInTables(tables, lookup.tableRef);
          if (
            target?.id === targetTableId &&
            (lookup.keyField === fieldName || lookup.resultField === fieldName)
          ) {
            referenced = true;
            break;
          }
        }
      }
      if (referenced) addReference(table, field);
    }
  }

  return [...found.values()];
}

export function getTableOperationDependencies(
  targetTableId: string,
): Array<{ id: string; name: string; kind: "Operasi" }> {
  const db = getDb();
  const tables = loadAllTables(db);
  const dependencies: Array<{ id: string; name: string; kind: "Operasi" }> = [];

  for (const table of tables.values()) {
    if (table.id === targetTableId) continue;
    for (const field of table.fields) {
      if (field.type !== "operation") continue;
      let referenced = field.config.relations.some((relation) => relation.tableId === targetTableId);
      if (!referenced) {
        try {
          const refs = compileOperationCode(field.config.code).references;
          referenced = refs.lookups.some((lookup) => {
            const target = resolveTableRefInTables(tables, lookup.tableRef);
            return target?.id === targetTableId;
          });
          if (!referenced) {
            referenced = refs.fields.some((refName) => {
              const localField = table.fields.find((item) => item.name === refName);
              if (!localField || !isRelationFieldType(localField.type)) return false;
              return fieldRelationConfig(localField)?.targetTableId === targetTableId;
            });
          }
        } catch {
          referenced = false;
        }
      }
      if (referenced) {
        dependencies.push({
          id: `op:${field.id}`,
          name: `${table.name}.${field.label}`,
          kind: "Operasi",
        });
      }
    }
  }

  return dependencies;
}

export function emptyOperationConfig(): GlobalField["config"] {
  return { ...EMPTY_OPERATION_CONFIG, relations: [] };
}
