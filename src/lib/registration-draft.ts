import { isBillingPlan } from "./billing.ts";
import { validVenueTimezone } from "./venue-registration.ts";

const path = "/account/register";
export const entryCookie = "shiftbook-entry";
export const venueCookie = (owner: string) => "shiftbook-venue-" + owner;

export function readDraft(value?: unknown) {
  try {
    const data = typeof value === "string" ? JSON.parse(value) : value;
    if (!data || typeof data !== "object") return {};
    return {
      name: typeof data.name === "string" ? data.name.slice(0, 120) : undefined,
      email: typeof data.email === "string" ? data.email.slice(0, 254) : undefined,
      venue: typeof data.venue === "string" ? data.venue.slice(0, 120) : undefined,
      timezone: validVenueTimezone(data.timezone) ? String(data.timezone) : undefined,
      plan: isBillingPlan(data.plan) ? data.plan : undefined,
      version: typeof data.version === "string" ? data.version : undefined,
      entryPlan: isBillingPlan(data.entryPlan) ? data.entryPlan : undefined,
    };
  } catch { return {}; }
}

// Convenience only. All submitted values and all access decisions are checked
// independently on the server. Passwords and verification codes never go here.
export function saveDraft(cookie: string, fields: object) {
  document.cookie = cookie + "=" + encodeURIComponent(JSON.stringify(fields)) +
    "; Path=" + path + "; SameSite=Lax; Max-Age=2592000" + (location.protocol === "https:" ? "; Secure" : "");
}
