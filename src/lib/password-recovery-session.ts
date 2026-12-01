import "server-only";

import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serverClient } from "./supabase/server";
import { createRecoveryTicket, recoveryIdentity, recoveryLifetime, validRecoveryTicket } from "./recovery-ticket";

const cookieName = "shiftbook-password-recovery";

// Called only after Supabase has successfully verified a recovery token.
// POST /verify produces an `otp` AMR, so its method alone cannot prove recovery.
export async function markPasswordRecovery(client: SupabaseClient, verifiedUserId: string, origin: URL) {
  const { data, error } = await client.auth.getClaims();
  const identity = !error && recoveryIdentity(data?.claims);
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!identity || identity.userId !== verifiedUserId || !secret) return false;
  (await cookies()).set(cookieName, createRecoveryTicket(identity, secret), {
    httpOnly: true,
    secure: origin.protocol === "https:",
    sameSite: "lax",
    path: "/account",
    maxAge: recoveryLifetime,
  });
  return true;
}

export async function passwordRecoverySession() {
  const ticket = (await cookies()).get(cookieName)?.value;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!ticket || !secret) return null;
  const client = await serverClient();
  const { data, error } = await client.auth.getClaims();
  const identity = !error && recoveryIdentity(data?.claims);
  if (!identity || !validRecoveryTicket(ticket, identity, secret)) return null;
  const { data: { user }, error: userError } = await client.auth.getUser();
  return !userError && user?.id === identity.userId ? { client, user } : null;
}

export async function clearPasswordRecovery() {
  (await cookies()).set(cookieName, "", { path: "/account", maxAge: 0, httpOnly: true, sameSite: "lax" });
}
