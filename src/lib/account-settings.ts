export type AccountResult = { error?: string; message?: string };
export type AccountActions = {
  saveName: (name: string) => Promise<AccountResult>;
  saveEmail: (email: string) => Promise<AccountResult>;
  saveVenue: (name: string) => Promise<AccountResult>;
  requestPassword: () => Promise<AccountResult>;
};

export const validAccountName = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= 120;

export const validAccountEmail = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

// Legacy PKCE recovery flows can identify their method in verified claims.
// POST /verify uses `otp` instead; reset authorisation uses a signed ticket.
export function recentPasswordRecovery(claims: Record<string, unknown> | undefined, now = Date.now()) {
  return Array.isArray(claims?.amr) && claims.amr.some((item: unknown) => {
    if (!item || typeof item !== "object") return false;
    const { method, timestamp } = item as { method?: unknown; timestamp?: unknown };
    return method === "recovery" && typeof timestamp === "number" &&
      timestamp <= now / 1000 + 60 && timestamp >= now / 1000 - 900;
  });
}
