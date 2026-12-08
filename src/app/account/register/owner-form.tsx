"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import {
  createOwner,
  verifyOwnerCode,
  resendOwnerCode,
  setOwnerPassword,
} from "./owner-actions";
import type { BillingPlan } from "@/lib/billing";
import { entryCookie, saveDraft } from "@/lib/registration-draft";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import styles from "./register.module.css";

export function AccountForm({
  initialPlan,
  initialEmail = "",
  initialName = "",
}: {
  initialPlan?: BillingPlan;
  initialEmail?: string;
  initialName?: string;
}) {
  const [state, submit, pending] = useActionState(createOwner, {});
  const [email, setEmail] = useState(initialEmail),
    [name, setName] = useState(initialName);
  const [password, setPassword] = useState(""),
    [visible, setVisible] = useState(false);
  const plan = initialPlan;
  useEffect(() => {
    saveDraft(entryCookie, { plan, email, name });
  }, [plan, email, name]);
  return (
    <section className={styles.card}>
      <h1>Create your account.</h1>
      <p className={styles.intro}>
        Use the email you’ll use to manage your venue.
      </p>
      <form action={submit} className={styles.form}>
        <input type="hidden" name="plan" value={plan ?? ""} />
        <div>
          <label htmlFor="owner-name">Full name</label>
          <Input
            id="owner-name"
            name="name"
            autoComplete="name"
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="owner-email">Email address</label>
          <Input
            id="owner-email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="owner-password">Password</label>
          <div className={styles.password}>
            <Input
              id="owner-password"
              name="password"
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => setVisible(!visible)}
            >
              {visible ? "Hide" : "Show"}
            </button>
          </div>
        </div>
        {state.error && (
          <p className="error" role="alert">
            {state.error}
          </p>
        )}
        <Button disabled={pending}>
          {pending ? "Creating account…" : "Create account"}
        </Button>
      </form>
      <p className={styles.paymentNote}>
        Already have an account?{" "}
        <Link href="/account/sign-in?next=register">Log in</Link>.
      </p>
    </section>
  );
}

export function VerificationForm({
  email,
  sentAt,
  deliveryError,
}: {
  email: string;
  sentAt: number;
  deliveryError?: string;
}) {
  const [state, submit, verifying] = useActionState(verifyOwnerCode, {});
  const [resend, send, sending] = useActionState(resendOwnerCode, {});
  const [code, setCode] = useState("");
  const [seconds, setSeconds] = useState(sentAt ? 60 : 0);
  useEffect(() => {
    const tick = () =>
      setSeconds(Math.max(0, Math.ceil((sentAt + 60000 - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [sentAt]);
  return (
    <section className={styles.card}>
      <h1>Verify your email.</h1>
      <p className={styles.intro}>
        Enter the six-digit code we sent to <strong>{email}</strong>.
      </p>
      {deliveryError && !resend.message && (
        <p className="error" role="alert">
          {deliveryError}
        </p>
      )}
      <form action={submit} className={styles.form}>
        <div>
          <label htmlFor="owner-code">Verification code</label>
          <Input
            className={styles.code}
            id="owner-code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            required
            value={code}
            placeholder="000000"
            onChange={(e) =>
              setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))
            }
          />
        </div>
        {state.error && (
          <p className="error" role="alert">
            {state.error}
          </p>
        )}
        <Button disabled={verifying || sending}>
          {verifying ? "Verifying…" : "Verify email"}
        </Button>
      </form>
      <div className={styles.verificationActions}>
        <form action={send}>
          <button
            disabled={sending || verifying || seconds > 0}
            className={styles.textButton}
          >
            {sending
              ? "Sending…"
              : seconds
                ? `Resend code in ${seconds}s`
                : "Resend code"}
          </button>
        </form>
        <Link href="/account/register?edit=email">Correct email address</Link>
      </div>
      {resend.error && (
        <p className="error" role="alert">
          {resend.error}
        </p>
      )}
      {resend.message && <p role="status">{resend.message}</p>}
    </section>
  );
}

export function OwnerPasswordForm() {
  const [state, submit, pending] = useActionState(setOwnerPassword, {});
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  return (
    <section className={styles.card}>
      <p className={styles.stepLabel}>Email verified</p>
      <h1>Create your account.</h1>
      <p className={styles.intro}>
        Choose your name and password. You’ll use these details to manage your
        venue.
      </p>
      <form action={submit} className={styles.form}>
        <div>
          <label htmlFor="owner-name">Your name</label>
          <Input
            id="owner-name"
            name="name"
            autoComplete="name"
            required
            maxLength={120}
            readOnly={pending}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="owner-password">Password</label>
          <Input
            id="owner-password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            readOnly={pending}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="owner-confirmation">Confirm password</label>
          <Input
            id="owner-confirmation"
            name="confirmation"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            readOnly={pending}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </div>
        {state.error && (
          <p className="error" role="alert">
            {state.error}
          </p>
        )}
        <Button disabled={pending}>
          {pending ? "Saving…" : "Continue to venue setup"}
        </Button>
      </form>
    </section>
  );
}
