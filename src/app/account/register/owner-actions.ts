"use server";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { isAuthWeakPasswordError } from "@supabase/supabase-js";
import { requestOrigin } from "@/lib/hosts";
import { serviceClient } from "@/lib/supabase/service";
import { serverClient } from "@/lib/supabase/server";
import { validAccountEmail, validAccountName } from "@/lib/account-settings";
import { ownerRegistrationAccount, sendOwnerVerification } from "@/lib/owner-registration";
import { validateResetPassword } from "@/lib/reset-password-validation";

export type OwnerSignupState = { sent?: boolean; error?: string };

export async function useDifferentRegistrationAccount() {
  const requestHeaders = await headers();
  const origin = requestOrigin(requestHeaders, "app");
  if (!origin || requestHeaders.get("origin") !== origin.origin) throw new Error("Refresh this page before switching accounts.");
  const { error } = await (await serverClient()).auth.signOut({ scope: "local" });
  if (error) throw new Error("Could not switch accounts. Please try again.");
  redirect("/account/register");
}

export async function requestOwnerVerification(_: OwnerSignupState, form: FormData): Promise<OwnerSignupState> {
  const requestHeaders = await headers();
  const origin = requestOrigin(requestHeaders, "app");
  if (!origin || requestHeaders.get("origin") !== origin.origin) return { error: "Refresh this page and try again." };
  const value = form.get("email");
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!validAccountEmail(email)) return { error: "Enter a valid email address." };
  // Use the same response for new and existing accounts. No membership is
  // created by sending a link, and delivery timing does not reveal account state.
  after(async () => {
    try {
      const source = process.env.VERCEL === "1" ? requestHeaders.get("x-vercel-forwarded-for") : null;
      const digest = createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
        .update("owner-verification:" + (source || "shared")).digest("hex");
      const reservation = await serviceClient().rpc("reserve_owner_verification", { address: email, source_key: digest }).retry(false);
      if (reservation.error) throw new Error("Could not reserve verification.");
      if (reservation.data && !(await sendOwnerVerification(email, origin))) console.warn("Could not deliver owner verification email.");
    } catch { console.warn("Could not process owner verification request."); }
  });
  return { sent: true };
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
