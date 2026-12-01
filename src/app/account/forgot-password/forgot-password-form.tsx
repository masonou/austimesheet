"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { requestForgotPassword } from "@/app/auth-actions";
import { AccountError } from "@/components/account-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { validAccountEmail } from "@/lib/account-settings";
import styles from "./forgot-password.module.css";

export function ForgotPasswordForm() {
  const emailInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const email = emailInput.current?.value.trim() ?? "";
    setError(undefined);
    if (!validAccountEmail(email) || !emailInput.current?.validity.valid) {
      setError("Enter your work email address to reset your password.");
      emailInput.current?.focus();
      return;
    }
    startTransition(async () => {
      try {
        const result = await requestForgotPassword(email);
        if (result.error) setError(result.error);
        else setSent(true);
      } catch {
        setError("We couldn’t submit that request. Please try again.");
      }
    });
  }

  if (sent) return (
    <p className="account-notice" role="status" tabIndex={-1} ref={element => element?.focus()}>
      If that email matches a Shiftbook account, you’ll receive a password reset link shortly. Check your spam folder too.
    </p>
  );

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <p className={styles.description}>Enter your work email and we’ll send you a link to reset your password.</p>
      <label htmlFor="reset-email">Work email</label>
      <Input id="reset-email" name="email" type="email" autoComplete="email"
        placeholder="you@workplace.com.au" required readOnly={pending} ref={emailInput}
        onChange={() => setError(undefined)} aria-invalid={!!error}
        aria-describedby={error ? "reset-email-error" : undefined} />
      {error && <AccountError id="reset-email-error" message={error} />}
      <Button disabled={pending}>{pending ? "Sending link…" : "Send reset link"}</Button>
    </form>
  );
}
