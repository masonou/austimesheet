"use server";

import { redirect } from "next/navigation";
import { isAuthWeakPasswordError, type AuthError } from "@supabase/supabase-js";
import { sameOrigin } from "@/lib/kiosk/server";
import { clearPasswordRecovery, passwordRecoverySession } from "@/lib/password-recovery-session";
import { validateResetPassword, type ResetPasswordError } from "@/lib/reset-password-validation";
import { serviceClient } from "@/lib/supabase/service";

const expiredSession = "Your password reset session has ended. Request a new link from your Account tab.";

function authPasswordError(error: AuthError): ResetPasswordError {
  if (isAuthWeakPasswordError(error)) {
    const { reasons } = error;
    if (reasons.includes("pwned")) {
      return { field: "password", message: "This password has appeared in a data breach. Choose a different one." };
    }
    if (reasons.includes("length")) {
      const minimum = error.message.match(/\bat least (\d+) characters\b/)?.[1];
      return { field: "password", message: minimum ? `Use at least ${minimum} characters.` : "Choose a longer password." };
    }
    if (reasons.includes("characters")) {
      return { field: "password", message: "Your sign-in settings require a mix of character types. Try a password with uppercase and lowercase letters, a number and a symbol." };
    }
    return { field: "password", message: "This password was rejected by your sign-in settings. Choose a different one." };
  }
  switch (error.code) {
    case "same_password":
      return { field: "password", message: "Choose a password that differs from your current one." };
    case "session_expired":
    case "session_not_found":
    case "reauthentication_needed":
    case "bad_jwt":
      return { message: expiredSession };
    case "over_request_rate_limit":
      return { message: "Too many attempts. Wait a moment before trying again." };
    default:
      return { message: "We couldn’t save your password right now. Try again in a moment." };
  }
}

export async function resetPassword(_: ResetPasswordError | null, fields: FormData): Promise<ResetPasswordError> {
  if (!(await sameOrigin())) return { message: "Refresh this page before trying again." };
  const recovery = await passwordRecoverySession();
  if (!recovery) return { message: expiredSession };
  const { client } = recovery;
  const submittedPassword = fields.get("password");
  const submittedConfirmation = fields.get("confirmation");
  const password = typeof submittedPassword === "string" ? submittedPassword : "";
  const confirmation = typeof submittedConfirmation === "string" ? submittedConfirmation : "";
  const validationError = validateResetPassword(password, confirmation);
  if (validationError) return validationError;
  const { error } = await client.auth.updateUser({ password });
  if (error && !(recovery.invitation && error.code === "same_password")) return authPasswordError(error);
  if (recovery.invitation) {
    const { data: org, error: activationError } = await serviceClient().rpc("accept_dashboard_invitation", {
      target: recovery.user.id, invitation: recovery.invitation.nonce, setup_session: recovery.sessionId,
    }).retry(false);
    if (activationError || typeof org !== "string")
      return { message: "Your password was saved, but account setup could not be confirmed. Try signing in. If you still can’t access your account, ask your administrator to resend your invitation." };
    await clearPasswordRecovery();
    redirect(`/workspace/${org}/employee`);
  }
  await clearPasswordRecovery();
  await client.auth.signOut({ scope: "global" });
  redirect("/account/sign-in?notice=password-updated");
}
