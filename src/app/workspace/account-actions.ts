"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requireWorkspace } from "@/lib/workspace";
import { sameOrigin, validUuid } from "@/lib/kiosk/server";
import { linkedOrigins } from "@/lib/hosts";
import { validAccountEmail, validAccountName, type AccountResult } from "@/lib/account-settings";
import { passwordEmailConfig, sendPasswordResetEmail } from "@/lib/password-reset-email";

function validContext(org: string, role: string) {
  return validUuid(org) && (role === "admin" || role === "employee");
}
const refresh = (org: string) => revalidatePath("/workspace/" + org, "layout");

export async function saveAccountName(org: string, role: string, name: string): Promise<AccountResult> {
  if (!(await sameOrigin()) || !validContext(org, role)) return { error: "Request unavailable." };
  if (!validAccountName(name)) return { error: "Enter a name of up to 120 characters." };
  const { client } = await requireWorkspace(org, role);
  const { error } = role === "employee"
    ? await client.rpc("rename_own_employee", { org, new_name: name.trim() })
    : await client.auth.updateUser({ data: { full_name: name.trim() } });
  if (error) return { error: "Could not save your name. Please try again." };
  refresh(org);
  return { message: "Name saved." };
}

export async function saveVenueName(org: string, name: string): Promise<AccountResult> {
  if (!(await sameOrigin()) || !validUuid(org)) return { error: "Request unavailable." };
  if (!validAccountName(name)) return { error: "Enter a venue name of up to 120 characters." };
  const { client } = await requireWorkspace(org, "admin");
  const { error } = await client.rpc("rename_venue", { org, new_name: name.trim() });
  if (error) return { error: "Could not save the venue name. Please try again." };
  refresh(org);
  revalidatePath("/workspace");
  return { message: "Venue name saved." };
}

export async function saveAccountEmail(org: string, role: string, email: string): Promise<AccountResult> {
  if (!(await sameOrigin()) || !validContext(org, role)) return { error: "Request unavailable." };
  if (typeof email !== "string" || !validAccountEmail(email.trim())) return { error: "Enter a valid email address." };
  const { client } = await requireWorkspace(org, role);
  const { data: { user }, error: accountError } = await client.auth.getUser();
  if (accountError || !user) return { error: "Please sign in again to change your email." };
  const address = email.trim().toLowerCase();
  if (address === user.email?.toLowerCase()) return { message: "This is already your email address." };
  const callback = new URL("/account/confirm", linkedOrigins(await headers()).app);
  callback.searchParams.set("org", org);
  callback.searchParams.set("role", role);
  const { data, error } = await client.auth.updateUser({ email: address }, { emailRedirectTo: callback.href });
  if (error) return { error: "Could not request that email change. Check the address and try again." };
  refresh(org);
  return { message: data.user?.email?.toLowerCase() === address
    ? "Email address updated."
    : "Check your current and new inboxes to confirm the email change. Your current email stays active until confirmation." };
}

export async function requestAccountPassword(org: string, role: string): Promise<AccountResult> {
  if (!(await sameOrigin()) || !validContext(org, role)) return { error: "Request unavailable." };
  const { client } = await requireWorkspace(org, role);
  const { data: { user }, error: accountError } = await client.auth.getUser();
  if (accountError || !user?.email) return { error: "Please sign in again to request a password change." };
  let config: ReturnType<typeof passwordEmailConfig>;
  try { config = passwordEmailConfig(); }
  catch { return { error: "Password reset emails aren’t configured yet. Please contact your administrator." }; }
  const { data: reserved, error: reserveError } = await client.rpc("reserve_password_reset_email", { org }).retry(false);
  if (reserveError) return { error: "Could not request a password change. Please try again." };
  if (!reserved) return { error: "Please wait a minute before requesting another password reset email." };
  try {
    if (await sendPasswordResetEmail(user.id, user.email, linkedOrigins(await headers()).app, config))
      return { message: "Password reset link sent. Follow the link in your email to choose a new password." };
  } catch { /* Keep provider errors and recovery tokens out of responses and logs. */ }
  return { error: "Could not send the reset email. Please wait a minute and try again." };
}
