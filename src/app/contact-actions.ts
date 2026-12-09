"use server";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { requestOrigin } from "@/lib/hosts";
import { serviceClient } from "@/lib/supabase/service";
import { validateContactInput, type ContactInput, type ContactResult } from "@/lib/contact";
import { contactEmailConfig, sendContactEmail } from "@/lib/contact-email";

export async function submitPublicContact(input: ContactInput): Promise<ContactResult> {
  const h = await headers();
  const origin = requestOrigin(h, "app");
  if (!origin || h.get("origin") !== origin.origin)
    return { error: "Request unavailable. Refresh this page and try again." };
  const issue = validateContactInput(input, true);
  if (issue) return issue;
  const sender = { name: input.name!.trim(), email: input.email!.trim().toLowerCase() };
  try {
    const config = contactEmailConfig();
    const secret = process.env.SUPABASE_SECRET_KEY;
    if (!secret) throw new Error("Contact limits are not configured.");
    // Use the platform's trusted address header in production. Other hosts
    // share a limit rather than trusting client-supplied forwarding headers.
    const source = process.env.VERCEL === "1" ? h.get("x-vercel-forwarded-for") : null;
    const digest = (value: string) => createHmac("sha256", secret).update("public-contact:" + value).digest("hex");
    const { data: reserved, error } = await serviceClient().rpc("reserve_public_contact_email", {
      source_key: digest(source || "shared"),
      email_key: digest(sender.email),
    }).retry(false);
    if (error || typeof reserved !== "boolean") throw new Error("Contact limits unavailable.");
    if (!reserved) return { error: "Please wait before sending another message, or contact us on WhatsApp." };
    if (await sendContactEmail({ source: "public-site", page: "/#contact", sender }, input.message.trim(), config))
      return { sentTo: sender.email };
  } catch { /* Provider details, credentials and visitor messages stay out of logs. */ }
  return { error: "We couldn’t send your message. Please try again later or contact us on WhatsApp." };
}
