import "server-only";
import { randomInt } from "node:crypto";
import { serviceClient } from "./supabase/service";
import { serverClient } from "./supabase/server";
import { headers } from "next/headers";
import { linkedOrigins } from "./hosts";
import { openPin } from "./kiosk/crypto";
import { encryptionKey } from "./kiosk/server";
import { sendEmployeeInvitation } from "./employee-invitation";
import { passwordEmailConfig, sendPasswordResetEmail } from "./password-reset-email";

type Result = { error?: string; message?: string };

async function sendAccessEmail(org: string, employee: string, actor: string): Promise<Result> {
  const config = passwordEmailConfig();
  const service = serviceClient();
  const { data, error } = await service.rpc("reserve_employee_access_email", { org, employee, actor }).retry(false);
  if (error || !data) return { error: "Could not prepare the email. Refresh the profile and try again." };
  if (data.limited) return { error: "Please wait a minute before sending another invitation or password reset." };
  const origin = linkedOrigins(await headers()).app;
  if (data.invitation) {
    const client = await serverClient();
    const pin = await client.rpc("read_employee_pin", { org, employee });
    if (pin.error || !pin.data) return { error: "Assign a new six-digit PIN before sending this invitation." };
    let clearPin: string;
    try { clearPin = openPin(org, employee, pin.data, encryptionKey()); }
    catch { return { error: "The employee’s PIN could not be read. Reassign their PIN and resend the invitation." }; }
    if (await sendEmployeeInvitation(data.userId, { nonce: data.invitation, address: data.address, org, name: data.name, venue: data.venue }, clearPin, origin))
      return { message: "Invitation sent. The employee can choose their password using the link in their email." };
  } else if (await sendPasswordResetEmail(data.userId, data.address, origin, config)) {
    return { message: "Password reset email sent. The employee can choose a new password using the link." };
  }
  return { error: "The email could not be sent. Please wait a minute and use Resend invitation or Send password reset to try again." };
}

// Generate the entire password randomly; require each commonly configured
// Supabase character class without placing them at predictable positions.
function generatePassword() {
  const classes = [
    "ABCDEFGHJKLMNPQRSTUVWXYZ",
    "abcdefghijkmnopqrstuvwxyz",
    "23456789",
    "!@#$%&*",
  ];
  const alphabet = classes.join("");
  let password: string;
  do {
    password = Array.from(
      { length: 24 },
      () => alphabet[randomInt(alphabet.length)],
    ).join("");
  } while (
    !classes.every((group) =>
      [...password].some((char) => group.includes(char)),
    )
  );
  return password;
}

export async function changeLogin(
  org: string,
  employee: string,
  actor: string,
  operation: "enable" | "reset" | "email",
  address: string | null,
): Promise<Result> {
  // Never replace or disclose an employee's password when requesting an email.
  if (operation === "reset") return sendAccessEmail(org, employee, actor);
  passwordEmailConfig();
  const service = serviceClient();
  const installation = await service.rpc("dashboard_invitation", { target: actor });
  if (installation.error) return { error: "Invitation setup is unavailable. Apply the employee invitations migration before enabling dashboard access." };
  const { data, error } = await service
    .rpc("prepare_dashboard_login", {
      org,
      employee,
      actor,
      operation,
      address,
    })
    .retry(false);
  if (error || !data)
    return {
      error:
        error?.message === "Login email unavailable"
          ? "That login email is unavailable. Choose another address."
          : "This login cannot be managed here. Check the employee’s status and workplace memberships.",
    };
  const password = operation === "email" ? undefined : generatePassword();
  const app_metadata = { shiftbook_dashboard_change: data.nonce };
  const auth = service.auth.admin;
  const result =
    operation === "enable"
      ? await auth.createUser({
          id: data.userId,
          email: data.address,
          password,
          email_confirm: true,
          app_metadata: {
            ...app_metadata,
            shiftbook_email_ownership: "admin_assigned",
            shiftbook_employee_invitation: true,
          },
        })
      : await auth.updateUserById(
          data.userId,
          operation === "email"
            ? {
                email: data.address,
                email_confirm: true,
                app_metadata: {
                  ...app_metadata,
                  shiftbook_email_ownership: "admin_assigned",
                },
              }
            : { password, app_metadata },
        );
  if (result.error || result.data.user?.id !== data.userId) {
    if (
      ["user_already_exists", "email_exists"].includes(result.error?.code ?? "")
    )
      return {
        error: "That login email is unavailable. Choose another address.",
      };
    if (result.error?.code === "weak_password")
      return {
        error: "The project’s password policy rejected the generated password.",
      };
    return {
      error:
        "The login change could not be confirmed. Refresh the profile before retrying.",
    };
  }
  if (operation === "enable") return sendAccessEmail(org, employee, actor);
  const pending = await service.rpc("dashboard_invitation", { target: data.userId });
  if (pending.error) return { error: "Login email changed. Refresh the profile to check invitation delivery." };
  return pending.data ? sendAccessEmail(org, employee, actor) : { message: "Login email updated." };
}
