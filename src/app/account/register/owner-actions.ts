"use server";

import { createHmac } from "node:crypto";
import { cookies, headers } from "next/headers";
import { pendingOwnerId, pendingSignup, rememberSignup, forgetSignup } from "@/lib/pending-registration";
import { entryCookie } from "@/lib/registration-draft";
import { registrationAccountError, registrationOtpConfigurationError } from "@/lib/venue-registration";
import { isBillingPlan } from "@/lib/billing";
import { redirect } from "next/navigation";
import { isAuthWeakPasswordError } from "@supabase/supabase-js";
import { requestOrigin } from "@/lib/hosts";
import { serviceClient } from "@/lib/supabase/service";
import { serverClient } from "@/lib/supabase/server";
import { validAccountEmail, validAccountName } from "@/lib/account-settings";
import { ownerRegistrationAccount, sendOwnerVerification } from "@/lib/owner-registration";
import { validateResetPassword } from "@/lib/reset-password-validation";
import { authAttemptError } from "@/lib/auth-attempts";

export type OwnerSignupState = { error?: string; message?: string };

export async function useDifferentRegistrationAccount() {
  const requestHeaders = await headers();
  const origin = requestOrigin(requestHeaders, "app");
  if (!origin || requestHeaders.get("origin") !== origin.origin) throw new Error("Refresh this page before switching accounts.");
  const { error } = await (await serverClient()).auth.signOut({ scope: "local" });
  if (error) throw new Error("Could not switch accounts. Please try again.");
  await forgetSignup();
  (await cookies()).delete({ name: entryCookie, path: "/account/register" });
  redirect("/account/register");
}

async function registrationOrigin() {
  const h = await headers();
  const origin = requestOrigin(h, "app");
  return h.get("origin") === origin?.origin ? origin : null;
}

async function reserveCode(email: string) {
  const h = await headers();
  const source = process.env.VERCEL === "1" ? h.get("x-vercel-forwarded-for") : null;
  const digest = createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
    .update("owner-verification:" + (source || "shared")).digest("hex");
  const { data, error } = await serviceClient().rpc("reserve_owner_verification", { address: email, source_key: digest }).retry(false);
  if (error) throw new Error("Could not reserve verification.");
  return !!data;
}

export async function createOwner(_: OwnerSignupState, form: FormData): Promise<OwnerSignupState> {
  const origin = await registrationOrigin();
  if (!origin) return { error: "Refresh this page and try again." };
  const name = form.get("name"), password = form.get("password");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const plan = form.get("plan");
  if (!validAccountName(name)) return { error: "Enter your full name, up to 120 characters." };
  if (!validAccountEmail(email)) return { error: "Enter a valid email address." };
  if (typeof password !== "string" || password.length < 8) return { error: "Use at least 8 characters for your password." };
  const validation = validateResetPassword(password, password);
  if (validation) return { error: validation.message };
  if (await ownerRegistrationAccount()) redirect("/account/register");
  let deliveryError: string | null = null;
  let signedIn = false, remembered = false;
  try {
    if (!await reserveCode(email)) return { error: "Please wait before requesting another code, or log in to resume registration." };
    const { data, error } = await serviceClient().auth.admin.createUser({
      email, password, email_confirm: false, user_metadata: {
        full_name: name.trim(), registration_plan: isBillingPlan(plan) ? plan : null,
      }, app_metadata: { venue_signup: true },
    });
    if (error && error.code !== "email_exists" && error.code !== "user_already_exists") {
      return { error: isAuthWeakPasswordError(error) || error.code === "weak_password"
        ? "Choose a stronger password and try again." : "We couldn’t create your account. Try again shortly." };
    }
    // Only the original signup or a successful password check can request a
    // signup code. Never confirm a password chosen by another registrant.
    let userId = data.user?.id;
    if (error) {
      const limit = await authAttemptError("password", email);
      if (limit) return { error: limit };
      const check = await (await serverClient({ remember: false })).auth.signInWithPassword({ email, password });
      if (check.error?.code === "email_not_confirmed") userId = await pendingOwnerId(email) ?? undefined;
      signedIn = !!check.data.session;
    }
    if (!signedIn && !userId) {
      await forgetSignup();
      return { error: registrationAccountError };
    }
    if (!signedIn && userId) {
      await rememberSignup({ email, name: name.trim(), plan: isBillingPlan(plan) ? plan : undefined, sentAt: Date.now(), userId }, origin);
      remembered = true;
    }
    if (userId) deliveryError = await sendOwnerVerification(email, userId);
  } catch { deliveryError = "delivery-error"; }
  if (signedIn) await forgetSignup();
  if (deliveryError && !remembered) return { error: "Registration is temporarily unavailable. Please try again." };
  redirect("/account/register" + (deliveryError ? "?notice=" + deliveryError : ""));
}

export async function verifyOwnerCode(_: OwnerSignupState, form: FormData): Promise<OwnerSignupState> {
  const origin = await registrationOrigin();
  const pending = await pendingSignup();
  if (!origin || !pending) return { error: "Reopen registration to continue." };
  const code = String(form.get("code") ?? "").trim();
  if (!/^\d{6}$/.test(code)) return { error: "Enter the six digits from your email." };
  const limit = await authAttemptError("owner-otp", pending.email);
  if (limit) return { error: limit };
  const invalid = "That code is incorrect or has expired. Check the latest email or request a new code.";
  if (await pendingOwnerId(pending.email) !== pending.userId) return { error: invalid };
  const { error, data } = await (await serverClient({ remember: false })).auth.verifyOtp({ email: pending.email, token: code, type: "signup" });
  if (error || !data.session) return { error: error?.status === 429 ? "Too many attempts. Wait a moment before trying again."
    : invalid };
  await forgetSignup();
  (await cookies()).delete({ name: entryCookie, path: "/account/register" });
  redirect("/account/register");
}

export async function resendOwnerCode(): Promise<OwnerSignupState> {
  const origin = await registrationOrigin(), pending = await pendingSignup();
  if (!origin || !pending) return { error: "Reopen registration to continue." };
  try {
    if (await pendingOwnerId(pending.email) !== pending.userId) return { error: registrationAccountError };
    if (!await reserveCode(pending.email)) return { error: "Please wait before requesting another code." };
    await rememberSignup({ ...pending, sentAt: Date.now() }, origin);
    const issue = await sendOwnerVerification(pending.email, pending.userId);
    if (issue === "otp-configuration" && process.env.NODE_ENV === "development") return { error: registrationOtpConfigurationError };
    if (issue) throw new Error();
    return { message: "Check your inbox for your new code." };
  } catch { return { error: "We couldn’t send the code. Please try again after the cooldown." }; }
}

export async function setOwnerPassword(_: { error?: string }, form: FormData): Promise<{ error?: string }> {
  const requestHeaders = await headers();
  const origin = requestOrigin(requestHeaders, "app");
  if (!origin || requestHeaders.get("origin") !== origin.origin) return { error: "Refresh this page and try again." };
  const account = await ownerRegistrationAccount();
  if (!account || account.staff_invitation_pending) return { error: "Open your verification email again to continue." };
  if (!account.needs_password) redirect("/account/register");
  const name = form.get("name"), value = form.get("password"), repeated = form.get("confirmation");
  if (!validAccountName(name)) return { error: "Enter your name, up to 120 characters." };
  const password = typeof value === "string" ? value : "";
  const confirmation = typeof repeated === "string" ? repeated : "";
  const validation = validateResetPassword(password, confirmation);
  if (validation) return { error: validation.message };
  if (password.length < 8) return { error: "Use at least 8 characters for your password." };
  const client = await serverClient();
  const { error } = await client.auth.updateUser({ password, data: { full_name: name.trim() } });
  if (error) return { error: isAuthWeakPasswordError(error)
    ? "Your password was rejected by the account security settings. Choose a stronger password."
    : "We couldn’t save your password. Please try again." };
  redirect("/account/register");
}
