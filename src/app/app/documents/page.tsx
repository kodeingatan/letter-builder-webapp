import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { listDocuments } from "@/features/documents/server";
import { DocumentsIndex } from "@/features/documents/documents-index";

export const metadata: Metadata = { title: "Documents" };
export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  const [documents, user] = await Promise.all([
    Promise.resolve(listDocuments()),
    getCurrentUser(),
  ]);

  return (
    <DocumentsIndex
      documents={documents.map((document) => ({
        id: document.id,
        name: document.name,
        description: document.description,
        updatedAt: document.updatedAt,
        usageCount: document.usageCount ?? 0,
        paper: document.page.paper,
      }))}
      canDelete={user?.role === "admin"}
    />
  );
}
