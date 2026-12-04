import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { ownerRegistrationAccount } from "@/lib/owner-registration";
import { OwnerPasswordForm } from "../owner-form";
import styles from "../register.module.css";

export const metadata = { title: "Create your account", robots: { index: false, follow: false } };
export default async function OwnerPasswordPage() {
  const account = await ownerRegistrationAccount();
  if (!account) redirect("/account/register");
  if (!account.needs_password || account.staff_invitation_pending) redirect("/account/register");
  return <div className={styles.page}><header className="topbar"><Brand /></header>
    <main className={styles.main}><OwnerPasswordForm /></main>
  </div>;
}
