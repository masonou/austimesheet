import type { Metadata } from "next";
import { cookies } from "next/headers";
import { entryCookie, venueCookie, readDraft } from "@/lib/registration-draft";
import Link from "next/link";
import { redirect } from "next/navigation";
import { VenueEnquiry } from "./venue-enquiry";
import { AccountForm, VerificationForm } from "./owner-form";
import { OnboardingShell } from "./onboarding-shell";
import { pendingOwnerId, pendingSignup } from "@/lib/pending-registration";
import { ownerRegistrationAccount } from "@/lib/owner-registration";
import { checkoutProgress } from "@/lib/stripe";
import { isBillingPlan } from "@/lib/billing";
import { serverClient } from "@/lib/supabase/server";
import { registrationAccountError, registrationOtpConfigurationError } from "@/lib/venue-registration";
import type { OwnerVenue } from "@/lib/venue-registration";
import styles from "./register.module.css";

export const metadata: Metadata = { title: "Register your venue", robots: { index: false, follow: false } };

export default async function RegisterPage({ searchParams }: PageProps<"/account/register">) {
  const query = await searchParams;
  const account = await ownerRegistrationAccount();
  const plan = isBillingPlan(query.plan) ? query.plan : undefined;
  if (!account) {
    const pending = await pendingSignup();
    const canVerify = pending && await pendingOwnerId(pending.email) === pending.userId;
    if (pending && canVerify && query.edit !== "email") return <OnboardingShell step={2}>
      <VerificationForm email={pending.email} sentAt={pending.sentAt} deliveryError={query.notice === "otp-configuration" && process.env.NODE_ENV === "development"
        ? registrationOtpConfigurationError : ["delivery-error", "otp-configuration"].includes(String(query.notice))
          ? "We couldn’t deliver your code. Request another code or correct your email below." : undefined} />
    </OnboardingShell>;
    const entry = readDraft((await cookies()).get(entryCookie)?.value);
    return <OnboardingShell step={1}>
      {pending && !canVerify && <p role="alert" className={styles.notice}>{registrationAccountError}</p>}
      {query.notice === "verification-expired" && <p role="status" className={styles.notice}>That verification link has expired. Register or log in to continue.</p>}
      <AccountForm initialPlan={plan ?? pending?.plan ?? entry.plan} initialName={pending?.name ?? entry.name} initialEmail={pending?.email ?? entry.email} />
      {pending && canVerify && <Link className={styles.back} href="/account/register">Back to verification</Link>}
    </OnboardingShell>;
  }
  if (account.staff_invitation_pending) return <OnboardingShell step={1}><section className={styles.card}>
    <h1>Finish your staff invitation.</h1><p className={styles.intro}>Open your staff invitation and finish creating your account before registering a venue.</p>
    <Link href="/workspace" className={styles.demo}>Your workplaces</Link>
  </section></OnboardingShell>;
  if (account.needs_password) redirect("/account/register/password");
  const result = await (await serverClient()).rpc("owner_venue_registrations");
  if (result.error) throw new Error("Could not read your venue registrations.");
  const venues: OwnerVenue[] = result.data ?? [];
  const draft = venues.find(venue => !venue.paid_at);
  const latest = draft ?? venues[0];
  if (latest?.organisation_id && latest.subscription_status === "active") redirect(`/workspace/${latest.organisation_id}/admin`);
  if (latest?.checkout_id && (latest.paid_at || await checkoutProgress(latest.checkout_id) !== "editable")) {
    redirect("/account/register/complete?session_id=" + encodeURIComponent(latest.checkout_id));
  }
  const jar = await cookies();
  const saved = readDraft(jar.get(venueCookie(account.id))?.value);
  const version = draft ? JSON.stringify([draft.id, draft.venue_name, draft.timezone, draft.plan]) : undefined;
  const serverDraft = account.draft?.version === version ? account.draft : undefined;
  const edits = saved.version === version && saved.venue !== undefined ? saved : serverDraft;
  const entryPlan = plan ?? readDraft(jar.get(entryCookie)?.value).plan;
  const editedPlan = !plan || edits?.entryPlan === plan ? edits?.plan : undefined;
  return <OnboardingShell step={3}>
    <VenueEnquiry email={account.email} owner={account.id} entryPlan={entryPlan} initialPlan={editedPlan ?? entryPlan ?? draft?.plan ?? account.initialPlan}
      initialName={edits?.venue ?? draft?.venue_name} initialZone={edits?.timezone ?? draft?.timezone} version={version} cancelled={query.cancelled === "1"} />
  </OnboardingShell>;
}
