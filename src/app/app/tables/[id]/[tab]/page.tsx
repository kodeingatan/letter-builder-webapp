import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import {
  getTable,
  listDeletedRecords,
  listTables,
  tablesWithFields,
} from "@/features/global-tables/server";
import { getRelationSourcesForTable } from "@/features/global-tables/relations";
import { TableWorkspace } from "@/features/global-tables/table-workspace";
import { isTableTab } from "@/features/global-tables/table-tabs";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; tab: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const result = getTable(id);
  return { title: result?.table.name ?? "Tabel" };
}

export default async function TableDetailPage({
  params,
}: {
  params: Promise<{ id: string; tab: string }>;
}) {
  const { id, tab } = await params;
  if (!isTableTab(tab)) notFound();
  const [result, user] = await Promise.all([Promise.resolve(getTable(id)), getCurrentUser()]);
  if (!result) notFound();

  return (
    <TableWorkspace
      table={result.table}
      fields={result.fields}
      groups={result.groups}
      records={result.records}
      deletedRecords={listDeletedRecords(id)}
      tables={listTables()}
      operationTables={tablesWithFields()}
      relationSources={getRelationSourcesForTable(id)}
      initialTab={tab}
      canEdit={user?.role === "admin"}
    />
  );
}
