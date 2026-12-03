"use server";

import { requireWorkspace } from "@/lib/workspace";
import { sameOrigin, validUuid } from "@/lib/kiosk/server";
import { validAccountEmail } from "@/lib/account-settings";
import { validateContactInput, type ContactInput, type ContactResult } from "@/lib/contact";
import { contactEmailConfig, sendContactEmail } from "@/lib/contact-email";

export async function submitAdminContact(org: string, input: ContactInput): Promise<ContactResult> {
  if (!(await sameOrigin()) || !validUuid(org)) return { error: "Request unavailable. Refresh this page and try again." };
  const issue = validateContactInput(input);
  if (issue) return issue;
  const { client, membership } = await requireWorkspace(org, "admin");
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user?.email || !validAccountEmail(user.email))
    return { error: "Please sign in again before sending a message." };
  let config: ReturnType<typeof contactEmailConfig>;
  try { config = contactEmailConfig(); }
  catch { return { error: "The contact form is temporarily unavailable. Please contact us on WhatsApp." }; }
  const { data: reserved, error: reserveError } = await client.rpc("reserve_contact_email", { org }).retry(false);
  if (reserveError || typeof reserved !== "boolean")
    return { error: "We couldn’t submit your message. Please try again or contact us on WhatsApp." };
  if (!reserved) return { error: "Please wait a minute before sending another message." };
  try {
    const sent = await sendContactEmail({
      source: "admin-dashboard",
      page: `/workspace/${org}/admin?view=contact`,
      sender: {
        name: typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name : "",
        email: user.email,
      },
      userId: user.id,
      venue: { id: org, name: membership.organisations.name },
    }, input.message.trim(), config);
    if (sent) return { sentTo: user.email };
  } catch { /* Keep provider details, credentials and message contents out of logs. */ }
  return { error: "We couldn’t send your message. Please wait a minute and try again, or contact us on WhatsApp." };
}
