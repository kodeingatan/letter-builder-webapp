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
} from "@/lib/operation";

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

interface OperationPlan {
  field: GlobalField;
  tableId: string;
  compiled: CompiledOperation;
  relationTargets: OperationRelationTarget[];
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

function normalizeRecordData(raw: Record<string, unknown>): Record<string, OperationPrimitive> {
  const data: Record<string, OperationPrimitive> = {};
  for (const key of Object.keys(raw)) {
    if (isBlockedOperationName(key)) continue;
    data[key] = normalizePrimitive(raw[key]);
  }
  return data;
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

  const lookupTargets: OperationLookupTarget[] = compiled.references.lookups.map((lookup) => ({
    tableRef: lookup.tableRef,
    tableId: resolveTableRefInTables(tables, lookup.tableRef)?.id ?? "",
    keyField: lookup.keyField ?? "",
    resultField: lookup.resultField,
  }));

  const dependencyTableIds = new Set<string>();
  for (const item of relationTargets) dependencyTableIds.add(item.tableId);
  for (const item of lookupTargets) {
    if (item.tableId) dependencyTableIds.add(item.tableId);
  }

  void table;
  return {
    field,
    tableId: field.tableId,
    compiled,
    relationTargets,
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
    if (!fieldNames.has(refName)) {
      throw new ApiError(422, `Field "${refName}" tidak ditemukan pada tabel "${table.name}".`);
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
    if (isBlockedOperationName(lookup.keyField)) {
      throw new ApiError(422, `Field kunci lookup() "${lookup.keyField}" tidak diizinkan.`);
    }
    if (!targetFieldNames.has(lookup.keyField)) {
      throw new ApiError(
        422,
        `Field kunci "${lookup.keyField}" tidak ditemukan pada tabel "${targetTable.name}".`,
      );
    }
    if (lookup.resultField !== null) {
      if (!lookup.resultField || isBlockedOperationName(lookup.resultField)) {
        throw new ApiError(422, `Field hasil lookup() "${lookup.resultField ?? ""}" tidak diizinkan.`);
      }
      if (!targetFieldNames.has(lookup.resultField)) {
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
): Set<string> {
  const dependencies = new Set<string>();
  const addIfOperation = (tableId: string, fieldName: string) => {
    if (!tableId || !fieldName) return;
    const key = opKey(tableId, fieldName);
    if (plansByKey.has(key)) dependencies.add(key);
  };

  for (const refName of plan.compiled.references.fields) {
    addIfOperation(plan.tableId, refName);
  }
  for (const item of plan.relationTargets) {
    addIfOperation(plan.tableId, item.relation.localField);
    addIfOperation(item.tableId, item.relation.targetField);
  }
  for (const item of plan.lookupTargets) {
    addIfOperation(item.tableId, item.keyField);
    if (item.resultField) addIfOperation(item.tableId, item.resultField);
  }

  return dependencies;
}

function orderOperationPlans(plans: OperationPlan[]): OperationPlan[] {
  const byKey = new Map<string, OperationPlan>();
  for (const plan of plans) byKey.set(opKey(plan.tableId, plan.field.name), plan);

  const indegree = new Map<string, number>();
  const dependents = new Map<string, Set<string>>();
  for (const plan of plans) {
    const key = opKey(plan.tableId, plan.field.name);
    const deps = planDependencyKeys(plan, byKey);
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
    dependencies.set(key, planDependencyKeys(plan, byKey));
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

function loadTargetRows(db: Db, tableId: string): Record<string, OperationPrimitive>[] {
  const rows = db
    .prepare(
      "SELECT data FROM global_records WHERE table_id = ? AND deleted_at IS NULL ORDER BY position, created_at",
    )
    .all(tableId) as Array<{ data: string }>;
  return rows.map((row) => normalizeRecordData(parseJson<Record<string, unknown>>(row.data, {})));
}

function evaluateOperationPlan(
  db: Db,
  tables: Map<string, LoadedTable>,
  plan: OperationPlan,
  recordData: Record<string, FieldValue>,
): string | number {
  const relationCache = new Map<string, Record<string, OperationPrimitive> | null>();
  const relationRowsCache = new Map<string, Record<string, OperationPrimitive>[]>();

  const evalData: Record<string, OperationPrimitive | undefined> = {};
  for (const [key, value] of Object.entries(recordData)) {
    evalData[key] = normalizePrimitive(value);
  }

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
      if (!targetTable.fields.some((item) => item.name === relation.targetField)) {
        throw new OperationError(
          "runtime",
          `Field target "${relation.targetField}" pada relasi "${alias}" tidak ditemukan.`,
        );
      }
      const localValue = recordData[relation.localField] ?? null;
      if (localValue === null || localValue === "") {
        relationCache.set(alias, null);
        return null;
      }
      let rows = relationRowsCache.get(targetTable.id);
      if (!rows) {
        rows = loadTargetRows(db, targetTable.id);
        relationRowsCache.set(targetTable.id, rows);
      }
      let matched: Record<string, OperationPrimitive> | null = null;
      for (const row of rows) {
        const candidate = row[relation.targetField];
        if (candidate !== null && candidate !== undefined && String(candidate) === String(localValue)) {
          matched = row;
          break;
        }
      }
      relationCache.set(alias, matched);
      return matched;
    },
    lookup: (call) => {
      const targetTable = resolveTableRefInTables(tables, call.tableRef);
      if (!targetTable) {
        throw new OperationError("runtime", `Tabel lookup "${call.tableRef}" tidak ditemukan.`);
      }
      const targetFieldNames = new Set(targetTable.fields.map((item) => item.name));
      if (isBlockedOperationName(call.keyField) || !targetFieldNames.has(call.keyField)) {
        throw new OperationError(
          "runtime",
          `Field kunci "${call.keyField}" tidak ditemukan pada tabel "${targetTable.name}".`,
        );
      }
      if (
        call.resultField !== null &&
        (isBlockedOperationName(call.resultField) || !targetFieldNames.has(call.resultField))
      ) {
        throw new OperationError(
          "runtime",
          `Field hasil "${call.resultField}" tidak ditemukan pada tabel "${targetTable.name}".`,
        );
      }
      if (call.keyValue === null || call.keyValue === "") return null;
      let rows = relationRowsCache.get(targetTable.id);
      if (!rows) {
        rows = loadTargetRows(db, targetTable.id);
        relationRowsCache.set(targetTable.id, rows);
      }
      for (const row of rows) {
        const candidate = row[call.keyField];
        if (candidate === null || candidate === undefined) continue;
        if (String(candidate) !== String(call.keyValue)) continue;
        if (call.resultField !== null) return row[call.resultField] ?? null;
        return row;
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
  const ordered = orderOperationPlans(plans);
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
        "SELECT id, table_id, data FROM global_records WHERE id = ? AND deleted_at IS NULL",
      )
      .get(options.directRecordId) as
      | { id: string; table_id: string; data: string }
      | undefined;
    if (row) {
      const tablePlans = orderedByTable.get(row.table_id) ?? [];
      if (tablePlans.length > 0) {
        const original = parseJson<Record<string, FieldValue>>(row.data, {});
        const data: Record<string, FieldValue> = { ...original };
        for (const plan of tablePlans) {
          try {
            data[plan.field.name] = evaluateOperationPlan(db, tables, plan, data);
          } catch (error) {
            if (options.directThrow) {
              throw new ApiError(
                422,
                `Operasi field "${plan.field.label}": ${operationErrorMessage(error)}`,
              );
            }
            data[plan.field.name] = "";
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
          "SELECT id, data FROM global_records WHERE table_id = ? AND deleted_at IS NULL ORDER BY position, created_at",
        )
        .all(tableId) as Array<{ id: string; data: string }>;
      for (const row of rows) {
        const original = parseJson<Record<string, FieldValue>>(row.data, {});
        const data: Record<string, FieldValue> = { ...original };
        let changed = false;
        for (const plan of tablePlans) {
          let next: string | number = "";
          try {
            next = evaluateOperationPlan(db, tables, plan, data);
          } catch {
            next = "";
          }
          if (data[plan.field.name] !== next) {
            data[plan.field.name] = next;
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

export function previewOperationFields(
  tableId: string,
  rawData: Record<string, FieldValue | undefined>,
): OperationFieldPreviewResult {
  const db = getDb();
  const tables = loadAllTables(db);
  const table = tables.get(tableId);
  if (!table) throw new ApiError(404, "Tabel tidak ditemukan.");

  const plans = orderOperationPlans(buildOperationPlans(tables)).filter(
    (plan) => plan.tableId === tableId,
  );
  const tablePlans = plans.filter((plan) => plan.field.type === "operation");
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
  const errors: Record<string, string> = {};
  for (const plan of tablePlans) {
    try {
      const result = evaluateOperationPlan(db, tables, plan, data);
      data[plan.field.name] = result;
      values[plan.field.name] = result;
    } catch (error) {
      const message = operationErrorMessage(error);
      errors[plan.field.name] = message;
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
