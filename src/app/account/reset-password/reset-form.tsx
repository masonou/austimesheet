"use client";

import { useActionState, useState, type FormEvent } from "react";
import { resetPassword } from "./actions";
import { AccountError } from "@/components/account-error";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { validateResetPassword } from "@/lib/reset-password-validation";

export function ResetPasswordForm({ invitation = false }: { invitation?: boolean }) {
  const [serverError, action, busy] = useActionState(resetPassword, null);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [showServerError, setShowServerError] = useState(false);
  const validationError = validateResetPassword(password, confirmation);
  const error = (attempted ? validationError : null) ?? (showServerError && !busy ? serverError : null);
  const passwordError = error?.field === "password" ? error.message : undefined;
  const confirmationError = error?.field === "confirmation" ? error.message : undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    const fields = new FormData(event.currentTarget);
    const submittedPassword = String(fields.get("password") ?? "");
    const submittedConfirmation = String(fields.get("confirmation") ?? "");
    const issue = validateResetPassword(submittedPassword, submittedConfirmation);
    setPassword(submittedPassword);
    setConfirmation(submittedConfirmation);
    setAttempted(true);
    setShowServerError(!issue);
    if (!issue) return;
    event.preventDefault();
    if (issue.field) {
      const input = event.currentTarget.elements.namedItem(issue.field);
      if (input instanceof HTMLInputElement) input.focus();
    }
  }

  return (
    <form action={action} className="kiosk-form" noValidate onSubmit={submit}>
      <label>New password
        <Input name="password" type="password" autoComplete="new-password" required readOnly={busy}
          value={password} onChange={event => { setPassword(event.target.value); setShowServerError(false); }}
          aria-invalid={!!passwordError} aria-describedby={passwordError ? "new-password-error" : undefined} />
      </label>
      {passwordError && <AccountError id="new-password-error" message={passwordError} />}

      <label>Confirm new password
        <Input name="confirmation" type="password" autoComplete="new-password" required readOnly={busy}
          value={confirmation} onChange={event => { setConfirmation(event.target.value); setShowServerError(false); }}
          aria-invalid={!!confirmationError} aria-describedby={confirmationError ? "confirm-password-error" : undefined} />
      </label>
      {confirmationError && <AccountError id="confirm-password-error" message={confirmationError} />}

      {error && !error.field && <AccountError message={error.message} />}
      <Button disabled={busy}>{busy ? invitation ? "Creating account…" : "Changing password…" : invitation ? "Create account" : "Save new password"}</Button>
    </form>
  );
}
