import "server-only";
import { serverClient } from "./supabase/server";
import { serviceClient } from "./supabase/service";
import { passwordEmailConfig } from "./password-reset-email";
import type { OwnerRegistrationAccount } from "./venue-registration";

export async function ownerRegistrationAccount(): Promise<OwnerRegistrationAccount | null> {
  const client = await serverClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return null;
  const result = await client.rpc("owner_registration_account");
  if (result.error) throw new Error("Account registration is unavailable. Check the self-service registration migration.");
  return result.data;
}

export async function sendOwnerVerification(email: string, origin: URL) {
  const config = passwordEmailConfig();
  // No submitted password or profile is applied to an existing account. A new
  // passwordless user sets their own password only after proving email ownership.
  const { data, error } = await serviceClient().auth.admin.generateLink({ type: "magiclink", email });
  if (error || data.user?.email?.toLowerCase() !== email || !data.properties?.hashed_token ||
    !["signup", "magiclink"].includes(data.properties.verification_type)) return false;
  const callback = new URL("/account/confirm", origin);
  callback.searchParams.set("token_hash", data.properties.hashed_token);
  callback.searchParams.set("type", data.properties.verification_type);
  callback.searchParams.set("flow", "venue-registration");
  const href = callback.href.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Bearer " + config.key, "Content-Type": "application/json" },
    body: JSON.stringify({ from: config.from, to: [email], subject: "Verify your email to register with Shiftbook",
      text: `Verify your email to register your venue with Shiftbook.\n\nContinue securely:\n${callback.href}\n\nThis link can only be used once. If you didn’t request it, ignore this email.\n\nShiftbook`,
      html: `<div style="font-family:Arial,sans-serif;color:#19352c;max-width:520px;margin:32px auto;padding:24px"><h1 style="font-size:24px">Register your venue</h1><p>Verify your email to continue setting up your Shiftbook account and venue.</p><p><a href="${href}" style="display:inline-block;background:#193e33;color:white;padding:14px 20px;border-radius:8px;text-decoration:none">Verify email and continue</a></p><p>This link can only be used once. If you didn’t request it, ignore this email.</p></div>` }),
  });
  if (!response.ok) return false;
  const result = await response.json() as { id?: unknown };
  return typeof result.id === "string" && !!result.id;
}
