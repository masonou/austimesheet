"use server";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/supabase/service";
import { sameOrigin } from "@/lib/kiosk/server";
import { requestOrigin } from "@/lib/hosts";
import { validAccountEmail } from "@/lib/account-settings";
import { rememberSignup, forgetSignup, pendingSignup, pendingOwnerId } from "@/lib/pending-registration";
import { passwordEmailConfig, sendPasswordResetEmail } from "@/lib/password-reset-email";
import { authAttemptError } from "@/lib/auth-attempts";

export async function signIn(_: string, form: FormData) {
  if (!(await sameOrigin())) return "Request unavailable.";
  const email = form.get("email");
  const password = form.get("password");
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !validAccountEmail(email.trim()) ||
    !password
  )
    return "Enter your email and password.";
  const limit = await authAttemptError("password", email);
  if (limit) return limit;
  const client = await serverClient({ remember: form.get("remember") === "on" });
  const { error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error?.code === "email_not_confirmed") {
    const address = email.trim().toLowerCase();
    const pending = await pendingSignup();
    const userId = await pendingOwnerId(address);
    if (!userId) return "Verify your email or open your staff invitation before signing in.";
    if (!pending || pending.userId !== userId || pending.email !== address) {
      await rememberSignup({ email: address, userId, sentAt: 0 }, requestOrigin(await headers(), "app")!);
    }
    redirect("/account/register");
  }
  if (error) return "Sign-in failed. Check your details and try again.";
  await forgetSignup();
  redirect(form.get("next") === "register" ? "/account/register" : "/workspace");
}

export async function signOut() {
  if (!(await sameOrigin())) throw new Error("Request unavailable.");
  const client = await serverClient();
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) throw new Error("Could not sign out. Please try again.");
  redirect("/account/sign-in");
}

export async function requestForgotPassword(value: string): Promise<{ error?: string }> {
  const requestHeaders = await headers();
  const origin = requestOrigin(requestHeaders, "app");
  if (!origin || requestHeaders.get("origin") !== origin.origin) return { error: "Refresh this page and try again." };

  const address = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!validAccountEmail(address)) return { error: "Enter your work email address to reset your password." };

  // Resolve the account and send the email after responding so delivery time
  // cannot reveal whether the submitted address has a login.
  after(async () => {
    try {
      const config = passwordEmailConfig();
      const client = serviceClient();
      // Only use a network address supplied by our hosting platform.
      const source = process.env.VERCEL === "1" ? requestHeaders.get("x-vercel-forwarded-for") : null;
      const digest = createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
        .update("forgot-password:" + (source || "shared"))
        .digest("hex");
      const { data: userId, error } = await client.rpc("reserve_forgot_password_email", {
        address, source_key: digest,
      }).retry(false);
      if (error) {
        console.warn("Could not reserve a password reset email.");
        return;
      }
      if (typeof userId === "string" && !(await sendPasswordResetEmail(userId, address, origin, config)))
        console.warn("Could not deliver a password reset email.");
    } catch {
      console.warn("Could not process a password reset request.");
    }
  });

  return {};
}
