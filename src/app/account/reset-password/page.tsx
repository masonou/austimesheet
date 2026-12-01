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
        <h1>{recovery ? "Choose a new password" : "Request a new reset link"}</h1>
        {recovery ? <ResetPasswordForm /> : <>
          <AccountError message="Your password reset session is missing or has ended. Request a new link from your Account tab." />
          <Link className="quiet-link" href="/workspace">Return to your workspace</Link>
        </>}
      </section>
    </main>
  </div>;
}
