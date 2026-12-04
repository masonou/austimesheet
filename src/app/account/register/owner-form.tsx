"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { requestOwnerVerification, setOwnerPassword } from "./owner-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import styles from "./register.module.css";

export function OwnerEmailForm({ expired = false }: { expired?: boolean }) {
  const [state, submit, pending] = useActionState(requestOwnerVerification, {});
  const [email, setEmail] = useState("");
  const confirmation = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (state.sent) confirmation.current?.focus(); }, [state.sent]);
  return <section className={styles.card}>
    <p className={styles.stepLabel}>Your account</p>
    <h1 ref={confirmation} tabIndex={state.sent ? -1 : undefined}>{state.sent ? "Check your email." : "Let’s set up your venue."}</h1>
    <p className={styles.intro}>{state.sent
      ? "If this address can receive a verification email, you’ll receive a secure link to continue. Open it to verify your email, then choose your venue and billing option."
      : "Start with your email. Once verified, you’ll create your account, choose a billing option and set up your venue."}</p>
    {expired && <p className={styles.notice} role="status">That verification link has expired or was already used. Request a new one below.</p>}
    <form action={submit} className={styles.form}>
      <div><label htmlFor="owner-email">Your email address</label>
        <Input id="owner-email" name="email" type="email" autoComplete="email" autoCapitalize="none" required maxLength={254} readOnly={pending}
          value={email} onChange={event => setEmail(event.target.value)} />
      </div>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <Button disabled={pending}>{pending ? "Sending…" : state.sent ? "Send another verification email" : "Verify email and continue"}</Button>
    </form>
    <p className={styles.paymentNote}>Already have an account? <Link href="/account/sign-in?next=register">Sign in to register a venue</Link>.</p>
  </section>;
}

export function OwnerPasswordForm() {
  const [state, submit, pending] = useActionState(setOwnerPassword, {});
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  return <section className={styles.card}>
    <p className={styles.stepLabel}>Email verified</p>
    <h1>Create your account.</h1>
    <p className={styles.intro}>Choose your name and password. You’ll use these details to manage your venue.</p>
    <form action={submit} className={styles.form}>
      <div><label htmlFor="owner-name">Your name</label><Input id="owner-name" name="name" autoComplete="name" required maxLength={120} readOnly={pending} value={name} onChange={event => setName(event.target.value)} /></div>
      <div><label htmlFor="owner-password">Password</label><Input id="owner-password" name="password" type="password" autoComplete="new-password" required minLength={8} readOnly={pending} value={password} onChange={event => setPassword(event.target.value)} /></div>
      <div><label htmlFor="owner-confirmation">Confirm password</label><Input id="owner-confirmation" name="confirmation" type="password" autoComplete="new-password" required minLength={8} readOnly={pending} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></div>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <Button disabled={pending}>{pending ? "Saving…" : "Continue to venue setup"}</Button>
    </form>
  </section>;
}
