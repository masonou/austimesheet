import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecoveryTicket, validRecoveryTicket, recoveryIdentity, recoveryInvitation, recoveryLifetime } from "../src/lib/recovery-ticket.ts";

const secret = "test-only-server-signing-key";
const now = Date.parse("2026-12-02T10:00:00Z");
const identity = { userId: "user-one", sessionId: "recovery-session" };

test("invitation setup permission binds the pending invitation and recipient into the signed recovery ticket", () => {
  const invitation = { nonce: "invitation-one", email: "employee@example.test" };
  const ticket = createRecoveryTicket(identity, secret, now, invitation);
  assert(validRecoveryTicket(ticket, identity, secret, now));
  assert.deepEqual(recoveryInvitation(ticket), invitation);
  const payload = JSON.parse(Buffer.from(ticket.split(".")[0], "base64url").toString("utf8"));
  payload.invitation.nonce = "replacement";
  const tampered = Buffer.from(JSON.stringify(payload)).toString("base64url") + "." + ticket.split(".")[1];
  assert(!validRecoveryTicket(tampered, identity, secret, now));
});

test("a server-issued recovery ticket authorises the exact verified OTP session", () => {
  const claims = { sub: identity.userId, session_id: identity.sessionId, amr: [{ method: "otp", timestamp: now / 1000 }] };
  assert.deepEqual(recoveryIdentity(claims), identity);
  const ticket = createRecoveryTicket(identity, secret, now);
  assert(validRecoveryTicket(ticket, recoveryIdentity(claims), secret, now + 120000));
  assert(!validRecoveryTicket(undefined, recoveryIdentity(claims), secret, now));
});

test("recovery permission cannot be forged, moved to another account/session, or used after expiry", () => {
  const ticket = createRecoveryTicket(identity, secret, now);
  assert(!validRecoveryTicket(ticket + "x", identity, secret, now));
  assert(!validRecoveryTicket(ticket, identity, "wrong-signing-key", now));
  assert(!validRecoveryTicket(ticket, identity, "", now));
  assert(!validRecoveryTicket(ticket, { ...identity, userId: "another-user" }, secret, now));
  assert(!validRecoveryTicket(ticket, { ...identity, sessionId: "ordinary-login" }, secret, now));
  assert(!validRecoveryTicket(ticket, identity, secret, now + recoveryLifetime * 1000));
  assert(!validRecoveryTicket(createRecoveryTicket(identity, secret, now + 61000), identity, secret, now));
  const forged = Buffer.from(JSON.stringify({ v: 1, ...identity, issuedAt: now / 1000 })).toString("base64url") + ".not-a-signature";
  assert(!validRecoveryTicket(forged, identity, secret, now));
  for (const invalid of ["", "bad", "a.b.c", "x".repeat(2049)]) assert(!validRecoveryTicket(invalid, identity, secret, now));
  assert.equal(recoveryIdentity({ sub: identity.userId }), null);
  assert.equal(recoveryIdentity(undefined), null);
});
