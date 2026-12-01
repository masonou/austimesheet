"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Building2, KeyRound, LogOut, UserRound } from "lucide-react";
import { signOut } from "@/app/auth-actions";
import type { AccountActions, AccountResult } from "@/lib/account-settings";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

function AccountField({ label, value, type = "text", maxLength, submitLabel, saveAction }: {
  label: string;
  value: string;
  type?: "text" | "email";
  maxLength: number;
  submitLabel: string;
  saveAction: (value: string) => Promise<AccountResult>;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AccountResult>({});
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setResult({});
    try {
      const result = await saveAction(String(fields.get("value") ?? ""));
      if (!result.error && type === "email") form.reset();
      setResult(result);
    }
    catch { setResult({ error: "Could not save this change. Please try again." }); }
    finally { setBusy(false); }
  }
  return <form className="account-setting-form" onSubmit={save}>
    <label>{label}
      <Input name="value" type={type} defaultValue={value} key={value} required maxLength={maxLength}
        autoComplete={type === "email" ? "email" : label === "Your name" ? "name" : "organization"} />
    </label>
    <Button disabled={busy} type="submit">{busy ? "Saving…" : submitLabel}</Button>
    {(result.error || result.message) && <p className={result.error ? "error" : "account-notice"} role={result.error ? "alert" : "status"}>
      {result.error || result.message}
    </p>}
  </form>;
}

export function AccountSettings({ role, name, email, pendingEmail, venueName, zone, actions, sample = false }: {
  role: "admin" | "employee";
  name: string;
  email: string;
  pendingEmail?: string;
  venueName: string;
  zone: string;
  actions: AccountActions;
  sample?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [passwordResult, setPasswordResult] = useState<AccountResult>({});
  function refresh(action: (value: string) => Promise<AccountResult>) {
    return async (value: string) => {
      const result = await action(value);
      if (!result.error) router.refresh();
      return result;
    };
  }
  async function requestPassword() {
    setBusy(true);
    setPasswordResult({});
    try { setPasswordResult(await actions.requestPassword()); }
    catch { setPasswordResult({ error: "Could not request a password change. Please try again." }); }
    finally { setBusy(false); }
  }
  return <div className="account-settings">
    <header className="account-settings-heading">
      <h1>Account</h1>
      <p>Manage your details and sign-in settings.</p>
    </header>
    {role === "admin" && <section className="panel account-settings-panel" aria-labelledby="venue-settings-title">
      <div className="account-section-heading"><Building2 size={20} /><h2 id="venue-settings-title">Venue</h2></div>
      <AccountField label="Venue name" value={venueName} maxLength={120} submitLabel="Save venue name" saveAction={refresh(actions.saveVenue)} />
      <p className="account-setting-hint">Timezone: {zone}</p>
    </section>}
    <section className="panel account-settings-panel" aria-labelledby="personal-settings-title">
      <div className="account-section-heading"><UserRound size={20} /><h2 id="personal-settings-title">Your details</h2></div>
      <AccountField label="Your name" value={name} maxLength={120} submitLabel="Save name" saveAction={refresh(actions.saveName)} />
      <AccountField label="Email address" value={email} type="email" maxLength={254} submitLabel="Change email" saveAction={refresh(actions.saveEmail)} />
      {pendingEmail && <p className="account-notice" role="status">Awaiting confirmation of {pendingEmail}. Your current email stays active until confirmed.</p>}
      <p className="account-setting-hint">Account type: {role === "admin" ? "Administrator" : "Employee"}</p>
    </section>
    <section className="panel account-settings-panel" aria-labelledby="security-settings-title">
      <div className="account-section-heading"><KeyRound size={20} /><h2 id="security-settings-title">Password &amp; sign-in</h2></div>
      <p>We’ll email a secure link to {email} so you can choose a new password.</p>
      <button className="quiet-link account-password-button" type="button" disabled={busy} onClick={requestPassword}>
        {busy ? "Sending…" : "Change password"}
      </button>
      {(passwordResult.error || passwordResult.message) && <p className={passwordResult.error ? "error" : "account-notice"} role={passwordResult.error ? "alert" : "status"}>
        {passwordResult.error || passwordResult.message}
      </p>}
      {!sample && <form action={signOut} className="account-sign-out">
        <button type="submit" className="quiet-link"><LogOut size={17} /> Sign out</button>
      </form>}
    </section>
  </div>;
}
