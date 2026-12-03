import "server-only";

import { randomUUID } from "node:crypto";
import { serviceClient } from "./supabase/service";

export function passwordEmailConfig() {
  const key = process.env.RESEND_KEY?.trim();
  const from = process.env.RESEND_FROM?.trim() || "Shiftbook <support@mail.shiftbook.com.au>";
  if (!key || !from || /[\r\n]/.test(from)) throw new Error("Password reset email delivery is not configured.");
  return { key, from };
}

export async function sendPasswordResetEmail(
  userId: string,
  email: string,
  origin: URL,
  config: ReturnType<typeof passwordEmailConfig>,
) {
  const callback = new URL("/account/confirm", origin);
  const { data, error } = await serviceClient().auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: callback.href },
  });
  // An address could have changed owners since the authenticated profile was read.
  // Never send a privileged recovery link for a different Auth account.
  if (error || data.user?.id !== userId || !data.properties?.hashed_token || data.properties.verification_type !== "recovery")
    return false;
  callback.searchParams.set("token_hash", data.properties.hashed_token);
  callback.searchParams.set("type", "recovery");
  const pending = await serviceClient().rpc("dashboard_invitation", { target: userId });
  if (pending.error) return false;
  if (pending.data) callback.searchParams.set("invitation", pending.data.nonce);
  const link = callback.href;
  const href = link.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + config.key,
      "Content-Type": "application/json",
      "Idempotency-Key": "password-reset-" + randomUUID(),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      from: config.from,
      to: [email],
      subject: "Reset your Shiftbook password",
      text: `Reset your Shiftbook password\n\nFollow this secure link to choose a new password:\n${link}\n\nThis link can only be used once. If you didn't request this change, you can ignore this email.\n\nShiftbook`,
      html: `<div style="font-family:Arial,sans-serif;color:#19352c;max-width:520px;margin:32px auto;padding:24px"><h1 style="font-size:24px">Reset your Shiftbook password</h1><p>Follow the link below to choose a new password for your account.</p><p style="margin:28px 0"><a href="${href}" style="background:#204f43;color:#fff;text-decoration:none;padding:14px 20px;border-radius:8px;display:inline-block">Choose a new password</a></p><p>This link can only be used once. If you didn’t request this change, you can ignore this email.</p><p>Shiftbook</p></div>`,
    }),
  });
  if (!response.ok) return false;
  const result = await response.json() as { id?: unknown };
  return typeof result.id === "string" && result.id.length > 0;
}
