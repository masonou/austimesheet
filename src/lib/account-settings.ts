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

// Only a recent, verified recovery session may set a password without the old one.
export function recentPasswordRecovery(claims: Record<string, unknown> | undefined, now = Date.now()) {
  return Array.isArray(claims?.amr) && claims.amr.some((item: unknown) => {
    if (!item || typeof item !== "object") return false;
    const { method, timestamp } = item as { method?: unknown; timestamp?: unknown };
    return method === "recovery" && typeof timestamp === "number" &&
      timestamp <= now / 1000 + 60 && timestamp >= now / 1000 - 900;
  });
}
