import "server-only";
import type { EditorDataTable } from "@/components/editor/types";
import { listRecordsForTable, tablesWithFields } from "./server";
import { buildEditorRelations, createTableRenderResolver } from "./relations";
import { formatPrimitive } from "@/lib/documents/engine";

/** Global tables with resolved rows for the rich text editor pickers. */
export function listEditorDataTables(): EditorDataTable[] {
  const tables = tablesWithFields();
  return tables.map((table) => {
    const rawRecords = listRecordsForTable(table.id);
    const resolveRecord = createTableRenderResolver(table.id);
    const relations = buildEditorRelations(table.id, rawRecords);
    const fields = table.fields.map((field) => ({
      ...field,
      ...(relations.fields[field.name] ? { relation: relations.fields[field.name] } : {}),
    }));
    return {
      ...table,
      fields,
      records: rawRecords.map((record) => {
        const values = resolveRecord ? resolveRecord(record.data) : record.data;
        const row: Record<string, string> = {};
        for (const field of table.fields) {
          row[field.name] = formatPrimitive(values[field.name]);
        }
        return row;
      }),
      relationRows: relations.rows,
    };
  });
}
