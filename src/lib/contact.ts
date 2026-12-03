import { validAccountEmail, validAccountName } from "./account-settings.ts";

export const contactMessageLimit = 5000;
export type ContactIdentity = { name: string; email: string };
export type ContactInput = { message: string; name?: string; email?: string };
export type ContactResult = {
  sentTo?: string;
  error?: string;
  field?: "message" | "name" | "email";
};
export type ContactAction = (input: ContactInput) => Promise<ContactResult>;

// Public forms can request identity fields; authenticated actions resolve them
// from the session instead of trusting submitted name/email values.
export function validateContactInput(
  input: ContactInput,
  requireIdentity = false,
): ContactResult | undefined {
  if (requireIdentity && !validAccountName(input?.name))
    return { field: "name", error: "Enter your name (up to 120 characters)." };
  if (
    requireIdentity &&
    !validAccountEmail(
      typeof input?.email === "string" ? input.email.trim() : "",
    )
  )
    return { field: "email", error: "Enter a valid email address." };
  if (typeof input?.message !== "string" || !input.message.trim())
    return { field: "message", error: "Write a message before sending." };
  if (input.message.length > contactMessageLimit)
    return {
      field: "message",
      error: "Keep your message to 5,000 characters or fewer.",
    };
}

export function contactWhatsAppUrl(venue?: string, name?: string) {
  const introduction = venue
    ? name
      ? `I'm ${name} from ${venue}.`
      : `I'm getting in touch from ${venue}.`
    : "I'd like to ask about Shiftbook.";
  return (
    "https://wa.me/61459835820?text=" +
    encodeURIComponent(
      `Hi Mason! ${introduction} Could you help me with a question I have for Shiftbook?`,
    )
  );
}
