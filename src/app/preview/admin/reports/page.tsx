import { DemoReports } from "./reports";

export default async function Reports({ searchParams }: PageProps<"/preview/admin/reports">) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") query.append(key, value);
    else value?.forEach(item => query.append(key, item));
  }
  return <DemoReports query={query.toString()} />;
}
