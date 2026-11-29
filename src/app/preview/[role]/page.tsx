import { notFound } from "next/navigation";
import { DemoDashboard } from "../demo-dashboard";

export default async function Preview({ params, searchParams }: PageProps<"/preview/[role]">) {
  const { role } = await params;
  if (role !== "admin" && role !== "employee") notFound();
  return <DemoDashboard role={role} query={await searchParams} />;
}
