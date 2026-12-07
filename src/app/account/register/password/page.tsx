import { redirect } from "next/navigation";
import { OnboardingShell } from "../onboarding-shell";
import { ownerRegistrationAccount } from "@/lib/owner-registration";
import { OwnerPasswordForm } from "../owner-form";

export const metadata = { title: "Create your account", robots: { index: false, follow: false } };
export default async function OwnerPasswordPage() {
  const account = await ownerRegistrationAccount();
  if (!account) redirect("/account/register");
  if (!account.needs_password || account.staff_invitation_pending) redirect("/account/register");
  return <OnboardingShell step={1}><OwnerPasswordForm /></OnboardingShell>;
}
