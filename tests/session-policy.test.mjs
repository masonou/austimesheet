import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionPolicy, readSessionPolicy, sessionPolicyName, sessionSecondsRemaining, sessionStorageOptions, shortSessionSeconds, rememberedSessionSeconds } from "../src/lib/supabase/session-policy.ts";
import { isSessionCookie, sessionCookieOptions } from "../src/lib/supabase/session-cookies.ts";

const now = Date.parse("2026-12-12T00:00:00Z"), secret = "test-session-signing-secret";

test("sessions have fixed 12-hour or 30-day deadlines which refresh cannot extend", () => {
  for (const [remember, duration] of [[false, shortSessionSeconds], [true, rememberedSessionSeconds]]) {
    const { policy, ticket } = createSessionPolicy(remember, secret, now);
    assert.deepEqual(readSessionPolicy(ticket, secret, now), policy);
    assert.equal(sessionSecondsRemaining(policy, now), duration);
    assert.equal(sessionSecondsRemaining(policy, now + 3600000), duration - 3600);
    assert(readSessionPolicy(ticket, secret, now + duration * 1000 - 1));
    assert.equal(readSessionPolicy(ticket, secret, now + duration * 1000), null);
  }
});

test("a missing, forged, future or modified lifetime cannot restore authentication", () => {
  const { ticket } = createSessionPolicy(false, secret, now);
  for (const invalid of [undefined, "", "a.b.c", ticket + "x", "x".repeat(1025)])
    assert.equal(readSessionPolicy(invalid, secret, now), null);
  assert.equal(readSessionPolicy(ticket, "different-secret", now), null);
  assert.equal(readSessionPolicy(ticket, "", now), null);
  assert.equal(readSessionPolicy(ticket, secret, now - 1000), null);
  const [payload, signature] = ticket.split(".");
  const modified = { ...JSON.parse(Buffer.from(payload, "base64url")), remember: true };
  assert.equal(readSessionPolicy(Buffer.from(JSON.stringify(modified)).toString("base64url") + "." + signature, secret, now), null);
});

test("browser sessions drop SDK persistence; remembered cookies retain their original expiry on refresh", () => {
  const supplied = { ...sessionCookieOptions(new URL("https://www.shiftbook.com.au")), maxAge: 400 * 86400, expires: new Date(now + 400 * 86400000) };
  const short = createSessionPolicy(false, secret, now).policy;
  const persistent = createSessionPolicy(true, secret, now).policy;
  for (const policy of [short, null]) {
    const options = sessionStorageOptions(supplied, policy, now);
    assert.equal(options.maxAge, undefined);
    assert.equal(options.expires, undefined);
    assert.equal(options.name, undefined);
    assert.equal(options.httpOnly, true);
    assert.equal(options.secure, true);
  }
  assert.equal(sessionStorageOptions(supplied, persistent, now).maxAge, 30 * 86400);
  assert.equal(sessionStorageOptions(supplied, persistent, now + 86400000).maxAge, 29 * 86400);
  assert.equal(sessionStorageOptions(supplied, persistent, now + 30 * 86400000).maxAge, 0);
  assert.equal(sessionStorageOptions({ ...supplied, maxAge: 0 }, persistent, now).maxAge, 0);
});

test("session filtering handles chunks and leaves PKCE and kiosk credentials alone", () => {
  const project = "https://test-project.supabase.co", https = new URL("https://www.shiftbook.com.au"), http = new URL("http://localhost:3000");
  assert(isSessionCookie("__Host-shiftbook-auth.2", project, https));
  assert(isSessionCookie("sb-test-project-auth-token", project, http));
  assert(isSessionCookie("sb-test-project-auth-token.0", project, http));
  assert(!isSessionCookie("__Host-shiftbook-auth-code-verifier", project, https));
  assert(!isSessionCookie("sb-test-project-auth-token-code-verifier", project, http));
  assert(!isSessionCookie("shiftbook-kiosk", project, http));
  assert.equal(sessionPolicyName(https), "__Host-shiftbook-session");
  assert.equal(sessionPolicyName(http), "shiftbook-session");
});
