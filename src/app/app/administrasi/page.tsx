import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { listAdministrasi } from "@/features/administrasi/server";
import { AdministrasiIndex } from "@/features/administrasi/administrasi-index";

export const metadata: Metadata = { title: "Administrasi" };
export const dynamic = "force-dynamic";

export default async function AdministrasiPage() {
  const [items, user] = await Promise.all([Promise.resolve(listAdministrasi()), getCurrentUser()]);
  const isAdmin = user?.role === "admin";

  return (
    <AdministrasiIndex
      items={items.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        status: item.status,
        updatedAt: item.updatedAt,
        stepCount: item.stepCount ?? 0,
        letterCount: item.letterCount ?? 0,
      }))}
      canCreate={isAdmin}
      canDelete={isAdmin}
    />
  );
}
