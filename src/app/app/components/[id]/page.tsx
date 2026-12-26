import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getComponent, listComponents } from "@/features/components/server";
import { listRecordsForTable, tablesWithFields } from "@/features/global-tables/server";
import {
  buildEditorRelations,
  createTableRenderResolver,
} from "@/features/global-tables/relations";
import { formatPrimitive } from "@/lib/documents/engine";
import { listAllLetterFields } from "@/features/administrasi/fields";
import { ComponentWorkspace } from "@/features/components/component-workspace";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return { title: getComponent(id)?.name ?? "Component" };
}

export default async function ComponentEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const component = getComponent(id);
  if (!component) notFound();
  const user = await getCurrentUser();

  const summary = listComponents().find((item) => item.id === component.id);
  const tables = tablesWithFields();
  const dataTables = tables.map((table) => {
    // Resolve relation fields to their display labels so the editor shows the
    // related data, not the stored relation id.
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

  return (
    <ComponentWorkspace
      component={component}
      usageCount={summary?.usageCount ?? 0}
      components={listComponents().map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        updatedAt: item.updatedAt,
        usageCount: item.usageCount,
        blocks: item.content.blocks,
      }))}
      tables={tables}
      dataTables={dataTables}
      letterFields={listAllLetterFields().map((field) => ({
        key: field.key,
        label: field.label,
        type: field.type,
      }))}
      canEdit={user?.role === "admin"}
    />
  );
}
