import { createHmac, timingSafeEqual } from "node:crypto";
import type { CookieOptions, CookieOptionsWithName } from "@supabase/ssr";

export const shortSessionSeconds = 12 * 60 * 60;
export const rememberedSessionSeconds = 30 * 24 * 60 * 60;
export type SessionPolicy = { remember: boolean; issuedAt: number };

export function sessionPolicyName(origin: URL | null) {
  return origin?.protocol === "http:" ? "shiftbook-session" : "__Host-shiftbook-session";
}

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update("shiftbook-session:v1:" + payload).digest();
}

export function createSessionPolicy(remember: boolean, secret: string, now = Date.now()) {
  if (!secret) throw new Error("Session signing credential is missing.");
  const policy: SessionPolicy = { remember, issuedAt: Math.floor(now / 1000) };
  const payload = Buffer.from(JSON.stringify({ v: 1, ...policy })).toString("base64url");
  return { policy, ticket: payload + "." + signature(payload, secret).toString("base64url") };
}

export function sessionSecondsRemaining(policy: SessionPolicy, now = Date.now()) {
  return Math.max(0, policy.issuedAt + (policy.remember ? rememberedSessionSeconds : shortSessionSeconds) - Math.floor(now / 1000));
}

export function readSessionPolicy(ticket: string | undefined, secret: string, now = Date.now()): SessionPolicy | null {
  if (!ticket || !secret || ticket.length > 1024) return null;
  try {
    const [payload, signed, extra] = ticket.split(".");
    if (!payload || !signed || extra !== undefined) return null;
    const expected = signature(payload, secret), actual = Buffer.from(signed, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (value.v !== 1 || typeof value.remember !== "boolean" || !Number.isSafeInteger(value.issuedAt) ||
      value.issuedAt > Math.floor(now / 1000) || sessionSecondsRemaining(value, now) === 0) return null;
    return { remember: value.remember, issuedAt: value.issuedAt };
  } catch { return null; }
}

// Supabase supplies its own long maxAge even when cookieOptions overrides it.
// Apply our deadline in setAll, including on every token refresh. Short sessions
// omit both expiry attributes so closing the browser normally removes them.
export function sessionStorageOptions(options: CookieOptionsWithName, policy: SessionPolicy | null, now = Date.now()): CookieOptions {
  const result = { ...options };
  delete result.name;
  if (result.maxAge === 0) return result;
  delete result.maxAge;
  delete result.expires;
  if (policy?.remember) result.maxAge = sessionSecondsRemaining(policy, now);
  return result;
}
