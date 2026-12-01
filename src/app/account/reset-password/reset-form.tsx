"use client";

import { useActionState } from "react";
import { resetPassword } from "./actions";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function ResetPasswordForm() {
  const [error, action, busy] = useActionState(resetPassword, "");
  return <form action={action} className="kiosk-form">
    <label>New password<Input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
    <label>Confirm new password<Input name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
    <p className="account-setting-hint">Use at least 12 characters.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <Button disabled={busy}>{busy ? "Changing password…" : "Save new password"}</Button>
  </form>;
}
