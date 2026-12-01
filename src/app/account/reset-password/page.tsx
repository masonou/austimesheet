import Link from "next/link";
import { Brand } from "@/components/brand";
import { serverClient } from "@/lib/supabase/server";
import { recentPasswordRecovery } from "@/lib/account-settings";
import { ResetPasswordForm } from "./reset-form";

export const metadata = { title: "Choose a new password" };
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage() {
  const client = await serverClient();
  const { data, error } = await client.auth.getClaims();
  const recovery = !error && recentPasswordRecovery(data?.claims);
  return <div className="workspace">
    <header className="topbar"><Brand /></header>
    <main className="account-reset-wrap">
      <section className="panel account-settings-panel">
        <h1>{recovery ? "Choose a new password" : "Request a new reset link"}</h1>
        {recovery ? <ResetPasswordForm /> : <>
          <p>This password reset link is invalid or has expired. Request another from your Account tab.</p>
          <Link className="quiet-link" href="/workspace">Return to your workspace</Link>
        </>}
      </section>
    </main>
  </div>;
}
