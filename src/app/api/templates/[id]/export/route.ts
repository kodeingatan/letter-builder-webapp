import { ApiError, requireUser } from "@/lib/http";
import { getTemplate } from "@/features/templates/server";
import { getAllComponents } from "@/features/components/server";
import { templateToDocx } from "@/features/templates/docx";

export const runtime = "nodejs";

function safeName(value: string): string {
  return (
    value
      .replace(/[\\/:*?"<>|\s]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || "document"
  );
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requireUser();
    const { id } = await context.params;
    const template = getTemplate(id);
    if (!template) throw new ApiError(404, "Documents tidak ditemukan.");

    const url = new URL(request.url);
    const format = url.searchParams.get("format");
    if (format !== "docx") {
      throw new ApiError(422, "Format tidak didukung. Gunakan format=docx.");
    }

    const components = getAllComponents().map((component) => ({
      id: component.id,
      name: component.name,
      blocks: component.content.blocks,
    }));
    const buffer = await templateToDocx(template, components);
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${safeName(template.name)}.docx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return Response.json(
      { error: error instanceof Error ? error.message : "Gagal mengekspor DOCX." },
      { status },
    );
  }
}
