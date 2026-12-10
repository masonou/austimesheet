import "server-only";

import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { headers } from "next/headers";
import { serviceClient } from "./supabase/service";

export async function authAttemptError(kind: "password" | "owner-otp", address: string) {
  try {
    const h = await headers();
    const forwarded = process.env.VERCEL === "1" ? h.get("x-vercel-forwarded-for")?.trim() : null;
    const source = forwarded && isIP(forwarded) ? forwarded : "shared";
    const secret = process.env.SUPABASE_SECRET_KEY;
    if (!secret) throw new Error("Missing auth limiter credential.");
    const digest = (key: string) => createHmac("sha256", secret).update("auth-attempt:" + key).digest("hex");
    const account = address.trim().toLowerCase();
    const { data, error } = await serviceClient().rpc("reserve_auth_attempt", {
      kind,
      source_key: digest(source),
      // Limit OTP guesses across networks. Password limits pair the account
      // with the source to avoid locking out a known email across all networks.
      account_key: digest(kind === "password" ? `${source}:${account}` : account),
    }).retry(false);
    if (error || typeof data !== "boolean") throw new Error("Auth limiter unavailable.");
    return data ? null : "Too many attempts. Wait a few minutes before trying again.";
  } catch {
    console.warn("Could not check authentication attempt limits.");
    return "Sign-in verification is temporarily unavailable. Please try again shortly.";
  }
}
