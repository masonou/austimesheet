"use server";

import { redirect } from "next/navigation";
import { sameOrigin } from "@/lib/kiosk/server";
import { clearPasswordRecovery, passwordRecoverySession } from "@/lib/password-recovery-session";

export async function resetPassword(_: string, fields: FormData) {
  if (!(await sameOrigin())) return "Request unavailable.";
  const recovery = await passwordRecoverySession();
  if (!recovery)
    return "This reset link has expired. Request a new link from your Account tab.";
  const { client } = recovery;
  const password = fields.get("password"), confirmation = fields.get("confirmation");
  if (typeof password !== "string" || password.length < 12 || password.length > 128)
    return "Choose a password between 12 and 128 characters.";
  if (password !== confirmation) return "The passwords do not match.";
  const { error } = await client.auth.updateUser({ password });
  if (error) return error.code === "weak_password"
    ? "Choose a stronger password that meets your workplace’s password requirements."
    : error.code === "same_password" ? "Choose a different password from your current one."
    : "Could not change your password. Please request a new reset link and try again.";
  await clearPasswordRecovery();
  await client.auth.signOut({ scope: "global" });
  redirect("/account/sign-in?notice=password-updated");
}
