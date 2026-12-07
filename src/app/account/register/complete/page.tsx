import Link from "next/link";
import { redirect } from "next/navigation";
import { pendingSignup } from "@/lib/pending-registration";
import { checkoutProgress } from "@/lib/stripe";
import { serverClient } from "@/lib/supabase/server";
import { ownerRegistrationAccount } from "@/lib/owner-registration";
import type { OwnerVenue } from "@/lib/venue-registration";
import { OnboardingShell } from "../onboarding-shell";
import { PaymentRefresh } from "./payment-refresh";
import styles from "../register.module.css";

export const metadata = { title: "Venue payment", robots: { index: false, follow: false }, referrer: "no-referrer" } as const;

export default async function RegistrationComplete({ searchParams }: PageProps<"/account/register/complete">) {
  const account = await ownerRegistrationAccount();
  if (!account) redirect(await pendingSignup() ? "/account/register" : "/account/sign-in?next=register");
  if (account.needs_password || account.staff_invitation_pending) redirect("/account/register");
  const { session_id } = await searchParams;
  const result = await (await serverClient()).rpc("owner_venue_registrations");
  if (result.error) throw new Error("Could not read payment status. Please refresh to try again.");
  const registration = (result.data as OwnerVenue[]).find(r => r.checkout_id && r.checkout_id === session_id);
  if (!registration?.checkout_id) redirect("/account/register");
  if (registration.organisation_id && registration.subscription_status === "active")
    redirect(`/workspace/${registration.organisation_id}/admin?welcome=1`);
  const status = registration.paid_at ? "confirming" : await checkoutProgress(registration.checkout_id);
  if (status === "editable") redirect("/account/register");
  const inactive = registration.paid_at && registration.subscription_status !== "active";
  return <OnboardingShell step={4}><section className={styles.card}>
    <h1>{inactive ? "Check your subscription." : "Confirming your payment."}</h1>
    <p className={styles.intro}>{inactive ? "Your subscription is awaiting activation. Check your Stripe billing email for any action required."
      : status === "unavailable" ? "We’re reconnecting to Stripe to check your payment. This page will update automatically."
      : <>Your dashboard for <strong>{registration.venue_name}</strong> will open automatically when your subscription is active. You can safely close this page and return later.</>}</p>
    <PaymentRefresh />
    <Link className={styles.demo} href="/account/register">Check registration status</Link>
  </section></OnboardingShell>;
}
