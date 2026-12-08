import { headers } from "next/headers";
import { getAccount } from "@/lib/workspace";
import { linkedOrigins } from "@/lib/hosts";
import { VenueTutorial } from "@/components/venue-tutorial";

export default async function VenueLayout({ children, params }: {
  children: React.ReactNode;
  params: Promise<{ org: string }>;
}) {
  const { org } = await params;
  const { client, memberships } = await getAccount();
  const venue = memberships.find(m => m.organisations.id === org && m.role === "admin");
  if (!venue) return children;
  const { data, error } = await client.rpc("venue_tutorial", { org });
  if (error) {
    console.warn("Could not load the venue tutorial. Check the venue tutorial migration.");
    return children;
  }
  if (!data || data.dismissed) return children;
  const kioskUrl = new URL("/" + venue.organisations.slug, linkedOrigins(await headers()).kiosk).href;
  return <>{children}<VenueTutorial key={org} org={org} kioskUrl={kioskUrl} initial={data} /></>;
}
