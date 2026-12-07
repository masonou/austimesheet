import "server-only";
import { readDraft } from "./registration-draft";
import { isBillingPlan } from "./billing";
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
  if (!result.data) return null;
  const plan = user.user_metadata?.registration_plan;
  return { ...result.data, draft: readDraft(user.user_metadata?.venue_draft), initialPlan: isBillingPlan(plan) ? plan : undefined };
}

export async function sendOwnerVerification(email: string, userId: string): Promise<"delivery-error" | "otp-configuration" | null> {
  const config = passwordEmailConfig();
  // The account already has a password. Supabase's signup generator requires
  // this argument but leaves the existing password intact when rotating a code.
  const { data, error } = await serviceClient().auth.admin.generateLink({
    type: "signup", email, password: "",
  });
  const code = data.properties?.email_otp;
  if (error || data.user?.id !== userId || data.user?.email?.toLowerCase() !== email || data.properties?.verification_type !== "signup" || !code) return "delivery-error";
  if (!/^\d{6}$/.test(code)) {
    console.warn("Owner registration requires a six-digit Supabase email OTP.", { codeLength: code.length });
    return "otp-configuration";
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Bearer " + config.key, "Content-Type": "application/json" },
    body: JSON.stringify({ from: config.from, to: [email], subject: "Verify your email to register with Shiftbook",
      text: `Your Shiftbook verification code is ${code}. Enter it on the registration page. If you didn't request this code, ignore this email.`,
      html: `<h1>Verify your Shiftbook email</h1><p>Enter this code on the registration page.</p><p style="font: bold 32px monospace;letter-spacing: 6px">${code}</p><p>If you didn’t request this code, ignore this email.</p>`,
    }),
  });
  return response.ok && typeof (await response.json()).id === "string" ? null : "delivery-error";
}
