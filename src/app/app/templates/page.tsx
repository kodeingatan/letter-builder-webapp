import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { listTemplates } from "@/features/templates/server";
import { TemplatesIndex } from "@/features/templates/templates-index";

export const metadata: Metadata = { title: "Templates" };
export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const [templates, user] = await Promise.all([
    Promise.resolve(listTemplates()),
    getCurrentUser(),
  ]);

  return (
    <TemplatesIndex
      templates={templates.map((template) => ({
        id: template.id,
        name: template.name,
        description: template.description,
        updatedAt: template.updatedAt,
        usageCount: template.usageCount ?? 0,
        paper: template.page.paper,
      }))}
      canDelete={user?.role === "admin"}
    />
  );
}
