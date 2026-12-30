import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getDocument, listDocuments } from "@/features/documents/server";
import { listComponents } from "@/features/components/server";
import { listRecordsForTable, tablesWithFields } from "@/features/global-tables/server";
import {
  buildEditorRelations,
  createTableRenderResolver,
} from "@/features/global-tables/relations";
import { formatPrimitive } from "@/lib/documents/engine";
import { listAllLetterFields } from "@/features/administrasi/fields";
import { DocumentWorkspace } from "@/features/documents/document-workspace";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const document = getDocument(id);
  return { title: document?.name ?? "Documents" };
}

export default async function DocumentEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [document, user] = await Promise.all([Promise.resolve(getDocument(id)), getCurrentUser()]);
  if (!document) notFound();

  const documents = listDocuments().map((item) => ({
    id: item.id,
    name: item.name,
    updatedAt: item.updatedAt,
    usageCount: item.usageCount ?? 0,
  }));
  const tables = tablesWithFields();
  const dataTables = tables.map((table) => {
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
    <DocumentWorkspace
      document={document}
      documents={documents}
      components={listComponents().map((component) => ({
        id: component.id,
        name: component.name,
        category: component.category,
        blocks: component.content.blocks,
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
