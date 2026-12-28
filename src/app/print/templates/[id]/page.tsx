import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getTemplate } from "@/features/templates/server";
import { getAllComponents } from "@/features/components/server";
import { templateContentHtml } from "@/features/templates/content-html";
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
  const template = getTemplate(id);
  return {
    title: template ? `${template.name} — Cetak` : "Cetak template",
    robots: { index: false, follow: false },
  };
}

export default async function PrintTemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const template = getTemplate(id);
  if (!template) notFound();

  const components = getAllComponents().map((component) => ({
    id: component.id,
    name: component.name,
    blocks: component.content.blocks,
  }));
  const html = templateContentHtml(template.content, components);
  const blocks: ResolvedBlock[] = html.trim() ? [{ type: "richtext", html }] : [];
  const base = PAPER_MM[template.page.paper];
  const width = template.page.orientation === "landscape" ? base.height : base.width;
  const height = template.page.orientation === "landscape" ? base.width : base.height;
  const { print } = await searchParams;

  return (
    <div className="min-h-screen">
      <style>{`@page { size: ${width}mm ${height}mm; margin: 0; }`}</style>
      <PrintToolbar
        title={template.name}
        subtitle={template.description || "Template dokumen"}
        backHref={`/app/templates/${template.id}`}
        autoPrint={print === "1"}
      />
      <div className="mx-auto flex w-full max-w-[900px] flex-col items-center gap-6 px-2 py-6 print:gap-0 print:p-0">
        <PaginatedDocument
          blocks={blocks}
          page={template.page}
          headerFooter={template.page.headerFooter}
          headerFooterRenderInfo={{
            totalPages: 1,
            info: {
              author: "Administrator",
              fileName: `${template.name || "Template"}.docx`,
              filePath: `/app/templates/${template.id}`,
              title: template.name || "Template",
            },
            styleRef: "Judul bab",
          }}
        />
      </div>
    </div>
  );
}
