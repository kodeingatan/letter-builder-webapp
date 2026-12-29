import { redirect } from "next/navigation";

export default async function TableDetailRedirectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/app/tables/${id}/structure`);
}
