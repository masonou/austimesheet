import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { serviceClient } from "./supabase/service";
import { cookies } from "next/headers";
import type { BillingPlan } from "./billing";

const cookie = "shiftbook-pending-signup";
type PendingSignup = { email: string; name?: string; plan?: BillingPlan; sentAt: number; userId: string };
const signature = (payload: string) => createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
  .update("owner-signup:" + payload).digest("base64url");

export async function pendingSignup(): Promise<PendingSignup | null> {
  const value = (await cookies()).get(cookie)?.value;
  if (!value) return null;
  const [payload, mac] = value.split(".");
  const expected = signature(payload);
  if (!mac || Buffer.byteLength(mac) !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  return JSON.parse(Buffer.from(payload, "base64url").toString()) as PendingSignup;
}

export async function rememberSignup(value: PendingSignup, origin: URL) {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  (await cookies()).set(cookie, payload + "." + signature(payload), {
    httpOnly: true, secure: origin.protocol === "https:", sameSite: "lax", path: "/", maxAge: 30 * 86400,
  });
}

export async function forgetSignup() {
  (await cookies()).delete(cookie);
}

export async function pendingOwnerId(email: string): Promise<string | null> {
  const result = await serviceClient().rpc("pending_owner_id", { address: email });
  if (result.error) throw new Error("Could not read pending signup.");
  return result.data;
}
