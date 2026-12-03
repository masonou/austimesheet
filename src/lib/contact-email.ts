import "server-only";

import { randomUUID } from "node:crypto";
import { contactEmailContent, type ContactContext } from "./contact-email-content";

export function contactEmailConfig() {
  const key = process.env.RESEND_KEY?.trim();
  const from = process.env.RESEND_FROM?.trim() || "Shiftbook <support@mail.shiftbook.com.au>";
  if (!key || /[\r\n]/.test(from)) throw new Error("Contact email delivery is not configured.");
  return { key, from };
}

export async function sendContactEmail(context: ContactContext, message: string, config: ReturnType<typeof contactEmailConfig>) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + config.key,
      "Content-Type": "application/json",
      "Idempotency-Key": "contact-" + randomUUID(),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      from: config.from,
      to: ["mason.shiftbook@outlook.com"],
      ...contactEmailContent(context, message),
    }),
  });
  if (!response.ok) return false;
  const result = await response.json() as { id?: unknown };
  return typeof result.id === "string" && result.id.length > 0;
}
