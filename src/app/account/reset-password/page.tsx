import Link from "next/link";
import { Brand } from "@/components/brand";
import { AccountError } from "@/components/account-error";
import { passwordRecoverySession } from "@/lib/password-recovery-session";
import { ResetPasswordForm } from "./reset-form";

export const metadata = { title: "Choose a new password" };
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage() {
  const recovery = await passwordRecoverySession();
  return <div className="workspace">
    <header className="topbar"><Brand /></header>
    <main className="account-reset-wrap">
      <section className="panel account-settings-panel">
        <h1>{recovery?.invitation ? "Create your account" : recovery ? "Choose a new password" : "Request a new link"}</h1>
        {recovery?.invitation && <p className="account-setting-hint">Welcome, {recovery.invitation.name}. Choose a password to access your timesheets at {recovery.invitation.venue}.</p>}
        {recovery ? <ResetPasswordForm invitation={!!recovery.invitation} /> : <>
          <AccountError message="This password setup session is missing or has ended. Use Forgot password, or ask your administrator to resend your invitation." />
          <Link className="quiet-link" href="/account/sign-in">Back to sign in</Link>
        </>}
      </section>
    </main>
  </div>;
}
