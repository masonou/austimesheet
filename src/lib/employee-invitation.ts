import "server-only";
import { randomUUID } from "node:crypto";
import { serviceClient } from "./supabase/service";
import { passwordEmailConfig } from "./password-reset-email";

export type DashboardInvitation = { nonce: string; address: string; org: string; name: string; venue: string };
export async function dashboardInvitation(userId: string): Promise<DashboardInvitation | null> {
  const { data, error } = await serviceClient().rpc("dashboard_invitation", { target: userId });
  if (error) throw new Error("Invitation details unavailable.");
  return data;
}

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export async function sendEmployeeInvitation(userId: string, invitation: DashboardInvitation, pin: string, origin: URL) {
  const config = passwordEmailConfig();
  const { data, error } = await serviceClient().auth.admin.generateLink({ type: "recovery", email: invitation.address });
  if (error || data.user?.id !== userId || data.properties?.verification_type !== "recovery" || !data.properties.hashed_token) return false;
  const callback = new URL("/account/confirm", origin);
  callback.searchParams.set("token_hash", data.properties.hashed_token);
  callback.searchParams.set("type", "recovery");
  callback.searchParams.set("invitation", invitation.nonce);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Bearer " + config.key, "Content-Type": "application/json", "Idempotency-Key": "employee-invitation-" + randomUUID() },
    body: JSON.stringify({ from: config.from, to: [invitation.address], subject: `You’re invited to ${invitation.venue.replace(/[\r\n]+/g, " ")} on Shiftbook`,
      text: `Hi ${invitation.name},\n\nYou’re invited to ${invitation.venue} on Shiftbook.\n\nYour six-digit kiosk PIN is: ${pin}\nUse this PIN to clock in and out at your venue. Your dashboard password is separate.\n\nChoose your password and create your account:\n${callback.href}\n\nThis link can only be used once. If it expires, ask your administrator to resend your invitation.\n\nShiftbook`,
      html: `<div style="font-family:Arial,sans-serif;color:#19352c;max-width:520px;margin:32px auto;padding:24px"><h1 style="font-size:24px">You’re invited to Shiftbook</h1><p>Hi ${escape(invitation.name)},</p><p>${escape(invitation.venue)} has invited you to access your timesheets on Shiftbook.</p><p>Your six-digit kiosk PIN:</p><p style="font-size:28px;letter-spacing:6px;font-weight:bold">${pin}</p><p>Use this PIN to clock in and out at your venue. Your dashboard password is separate.</p><p style="margin:28px 0"><a href="${escape(callback.href)}" style="background:#204f43;color:#fff;text-decoration:none;padding:14px 20px;border-radius:8px;display:inline-block">Create your account</a></p><p>Choose a password to finish setting up your account. This link can only be used once. If it expires, ask your administrator to resend your invitation.</p><p>Shiftbook</p></div>` }),
  });
  if (!response.ok) return false;
  const result = await response.json() as { id?: unknown };
  return typeof result.id === "string" && !!result.id;
}
