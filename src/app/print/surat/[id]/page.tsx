import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getSuratWorkspace } from "@/features/surat/server";
import { renderDocument } from "@/lib/documents/engine";
import { PaginatedDocument } from "@/components/document/paginated-document";
import { PrintToolbar } from "@/features/surat/print-toolbar";
import { PAPER_MM } from "@/lib/documents/types";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const workspace = getSuratWorkspace(id);
  return {
    title: workspace?.surat.number ? `${workspace.surat.number} — Cetak` : "Cetak surat",
    robots: { index: false, follow: false },
  };
}

export default async function PrintSuratPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const workspace = getSuratWorkspace(id);
  if (!workspace) notFound();

  const components = new Map(workspace.components.map((component) => [component.id, component]));
  const printCss = workspace.steps
    .map((step, index) => {
      const base = PAPER_MM[step.page.paper];
      const width = step.page.orientation === "landscape" ? base.height : base.width;
      const height = step.page.orientation === "landscape" ? base.width : base.height;
      return `@page letter-step-${index} { size: ${width}mm ${height}mm; margin: 0; }`;
    })
    .join("\n");
  const namedPages = workspace.steps
    .map((_, index) => `.print-step-${index} { page: letter-step-${index}; }`)
    .join("\n");
  const firstPage = workspace.steps[0]?.page;
  const defaultPage = firstPage
    ? (() => {
        const base = PAPER_MM[firstPage.paper];
        const width = firstPage.orientation === "landscape" ? base.height : base.width;
        const height = firstPage.orientation === "landscape" ? base.width : base.height;
        return `@page { size: ${width}mm ${height}mm; margin: 0; }`;
      })()
    : "";

  return (
    <div className="min-h-screen">
      <style>{`${defaultPage}
${printCss}
@media print {
${namedPages}
}`}</style>
      <PrintToolbar
        title={workspace.surat.number || "Surat tanpa nomor"}
        subtitle={`${workspace.administrasi.name} · ${workspace.recordLabel || "tanpa baris data"}`}
        backHref={`/app/surat/${workspace.surat.id}`}
      />
      <div className="mx-auto flex w-full max-w-[900px] flex-col items-center gap-6 px-2 py-6 print:gap-0 print:p-0">
        {workspace.steps.map((step, index) => {
          const blocks = renderDocument({
            content: step.overrideContent ?? step.content,
            context: workspace.context,
            components,
            primarySourceId: workspace.source.tableId ?? undefined,
          });
          return (
            <div key={step.id} className={`print-break print-step-${index} w-full`}>
              <PaginatedDocument blocks={blocks} page={step.page} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
