import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getDocument } from "@/features/documents/server";
import { getAllComponents } from "@/features/components/server";
import { documentContentHtml } from "@/features/documents/content-html";
import { PrintToolbar } from "@/features/surat/print-toolbar";
import { PaginatedDocument } from "@/components/document/paginated-document";
import { PAPER_MM } from "@/lib/documents/types";
import type { ResolvedBlock } from "@/lib/documents/engine";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const document = getDocument(id);
  return {
    title: document ? `${document.name} — Cetak` : "Cetak Documents",
    robots: { index: false, follow: false },
  };
}

export default async function PrintDocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const document = getDocument(id);
  if (!document) notFound();

  const components = getAllComponents().map((component) => ({
    id: component.id,
    name: component.name,
    blocks: component.content.blocks,
  }));
  const html = documentContentHtml(document.content, components);
  const blocks: ResolvedBlock[] = html.trim() ? [{ type: "richtext", html }] : [];
  const base = PAPER_MM[document.page.paper];
  const width = document.page.orientation === "landscape" ? base.height : base.width;
  const height = document.page.orientation === "landscape" ? base.width : base.height;
  const { print } = await searchParams;

  return (
    <div className="min-h-screen">
      <style>{`@page { size: ${width}mm ${height}mm; margin: 0; }`}</style>
      <PrintToolbar
        title={document.name}
        subtitle={document.description || "Dokumen"}
        backHref={`/app/documents/${document.id}`}
        autoPrint={print === "1"}
      />
      <div className="mx-auto flex w-full max-w-[900px] flex-col items-center gap-6 px-2 py-6 print:gap-0 print:p-0">
        <PaginatedDocument
          blocks={blocks}
          page={document.page}
          headerFooter={document.page.headerFooter}
          headerFooterRenderInfo={{
            totalPages: 1,
            info: {
              author: "Administrator",
              fileName: `${document.name || "Documents"}.docx`,
              filePath: `/app/documents/${document.id}`,
              title: document.name || "Documents",
            },
            styleRef: "Judul bab",
          }}
        />
      </div>
    </div>
  );
}
