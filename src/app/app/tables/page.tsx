import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { listTables } from "@/features/global-tables/server";
import { TablesIndex } from "@/features/global-tables/tables-index";

export const metadata: Metadata = { title: "Global Tables" };
export const dynamic = "force-dynamic";

export default async function TablesPage() {
  const [tables, user] = await Promise.all([Promise.resolve(listTables()), getCurrentUser()]);

  return <TablesIndex tables={tables} canManage={user?.role === "admin"} />;
}
