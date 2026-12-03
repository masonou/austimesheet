import "server-only";

import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serverClient } from "./supabase/server";
import { createRecoveryTicket, recoveryIdentity, recoveryInvitation, recoveryLifetime, validRecoveryTicket } from "./recovery-ticket";
import { dashboardInvitation } from "./employee-invitation";

const cookieName = "shiftbook-password-recovery";

// Called only after Supabase has successfully verified a recovery token.
// POST /verify produces an `otp` AMR, so its method alone cannot prove recovery.
export async function markPasswordRecovery(client: SupabaseClient, verifiedUserId: string, origin: URL, nonce?: string | null) {
  const { data, error } = await client.auth.getClaims();
  const identity = !error && recoveryIdentity(data?.claims);
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!identity || identity.userId !== verifiedUserId || !secret) return false;
  const invitation = await dashboardInvitation(verifiedUserId);
  if ((nonce && nonce !== invitation?.nonce) || (invitation && !nonce)) return false;
  (await cookies()).set(cookieName, createRecoveryTicket(identity, secret, Date.now(), invitation ? { nonce: invitation.nonce, email: invitation.address } : undefined), {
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
  if (userError || user?.id !== identity.userId) return null;
  const claimed = recoveryInvitation(ticket);
  const invitation = await dashboardInvitation(user.id);
  if (claimed ? !invitation || claimed.nonce !== invitation.nonce || claimed.email !== user.email : !!invitation) return null;
  return { client, user, invitation, sessionId: identity.sessionId };
}

export async function clearPasswordRecovery() {
  (await cookies()).set(cookieName, "", { path: "/account", maxAge: 0, httpOnly: true, sameSite: "lax" });
}
