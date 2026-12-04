"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestOrigin } from "@/lib/hosts";
import { requireWorkspace } from "@/lib/workspace";
import { stripeClient } from "@/lib/stripe";

export async function manageVenueBilling(org: string) {
  const requestHeaders = await headers();
  const origin = requestOrigin(requestHeaders, "app");
  if (!origin || requestHeaders.get("origin") !== origin.origin) throw new Error("Reopen billing on Shiftbook.");
  const { client } = await requireWorkspace(org, "admin");
  const back = `/workspace/${org}/admin?view=account`;
  let portalUrl;
  try {
    // Customer identity is derived from the verified administrator's venue.
    const { data, error } = await client.rpc("venue_billing", { org });
    if (error || !data?.customer) throw new Error("Billing is unavailable.");
    const session = await stripeClient().billingPortal.sessions.create({
      customer: data.customer, return_url: origin.origin + back,
      ...(process.env.STRIPE_PORTAL_CONFIGURATION_ID ? { configuration: process.env.STRIPE_PORTAL_CONFIGURATION_ID } : {}),
    });
    if (new URL(session.url).origin !== "https://billing.stripe.com") throw new Error("Invalid billing URL.");
    portalUrl = session.url;
  } catch { redirect(back + "&billing=unavailable"); }
  redirect(portalUrl);
}
