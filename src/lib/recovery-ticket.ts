import { createHmac, timingSafeEqual } from "node:crypto";

export const recoveryLifetime = 15 * 60;
export type RecoveryIdentity = { userId: string; sessionId: string };

export function recoveryIdentity(claims: Record<string, unknown> | undefined): RecoveryIdentity | null {
  const userId = claims?.sub, sessionId = claims?.session_id;
  return typeof userId === "string" && !!userId && typeof sessionId === "string" && !!sessionId
    ? { userId, sessionId } : null;
}

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update("shiftbook-password-recovery:v1:" + payload).digest();
}

export function createRecoveryTicket(identity: RecoveryIdentity, secret: string, now = Date.now(), invitation?: { nonce: string; email: string }) {
  if (!secret) throw new Error("Recovery signing credential is missing.");
  const payload = Buffer.from(JSON.stringify({ v: 1, ...identity, issuedAt: Math.floor(now / 1000), invitation })).toString("base64url");
  return payload + "." + signature(payload, secret).toString("base64url");
}

// Call only after validRecoveryTicket has verified this exact session/signature.
export function recoveryInvitation(ticket: string): { nonce: string; email: string } | null {
  const payload = JSON.parse(Buffer.from(ticket.split(".")[0], "base64url").toString("utf8"));
  return payload.invitation ?? null;
}

export function validRecoveryTicket(ticket: string | undefined, identity: RecoveryIdentity, secret: string, now = Date.now()) {
  if (!ticket || !secret || ticket.length > 2048) return false;
  try {
    const [payload, signed, extra] = ticket.split(".");
    if (!payload || !signed || extra !== undefined) return false;
    const expected = signature(payload, secret), actual = Buffer.from(signed, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const seconds = Math.floor(now / 1000);
    return value.v === 1 && value.userId === identity.userId && value.sessionId === identity.sessionId &&
      Number.isSafeInteger(value.issuedAt) && value.issuedAt <= seconds + 60 &&
      seconds - value.issuedAt < recoveryLifetime;
  } catch { return false; }
}
