import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Brand } from "@/components/brand";
import { ForgotPasswordForm } from "./forgot-password-form";
import styles from "./forgot-password.module.css";

export const metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <div className="workspace">
      <header className="topbar"><Brand /></header>
      <main className="account-reset-wrap">
        <section className="panel account-settings-panel">
          <h1>Reset your password</h1>
          <ForgotPasswordForm />
          <Link href="/account/sign-in" className={styles.backLink}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to sign in
          </Link>
        </section>
      </main>
    </div>
  );
}
