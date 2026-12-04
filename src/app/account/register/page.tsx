import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { VenueEnquiry } from "./venue-enquiry";
import { OwnerEmailForm } from "./owner-form";
import { ownerRegistrationAccount } from "@/lib/owner-registration";
import { serverClient } from "@/lib/supabase/server";
import type { OwnerVenue } from "@/lib/venue-registration";
import styles from "./register.module.css";

export const metadata: Metadata = {
  title: "Register your venue",
  description: "Choose monthly or annual billing and register your hospitality venue with Shiftbook.",
};

export default async function RegisterPage({ searchParams }: PageProps<"/account/register">) {
  const query = await searchParams;
  const account = await ownerRegistrationAccount();
  if (account?.needs_password && !account.staff_invitation_pending) redirect("/account/register/password");
  let venues: OwnerVenue[] = [];
  if (account && !account.staff_invitation_pending) {
    const result = await (await serverClient()).rpc("owner_venue_registrations");
    if (result.error) throw new Error("Could not read your venue registrations.");
    venues = result.data ?? [];
  }
  const draft = venues.find(venue => !venue.paid_at);
  return (
    <div className={styles.page}>
      <header className="topbar">
        <Brand />
        <Link className="quiet-link" href="/account/sign-in">
          Staff sign in
        </Link>
      </header>
      <main className={styles.main}>
        <Link href="/" className={styles.back}>
          <ArrowLeft size={16} aria-hidden /> Back to Shiftbook
        </Link>
        {!account ? <OwnerEmailForm expired={query.notice === "verification-expired"} />
          : account.staff_invitation_pending ? <section className={styles.card}>
            <h1>Finish your staff invitation.</h1><p className={styles.intro}>Open your staff invitation and finish creating your account before registering a venue.</p>
            <Link href="/workspace" className={styles.demo}>Your workplaces</Link>
          </section> : <>
            {venues.filter(venue => !!venue.paid_at).map(venue => <Link className={styles.venueReady} key={venue.id}
              href={venue.organisation_id ? `/workspace/${venue.organisation_id}/admin` : `/account/register/complete?session_id=${encodeURIComponent(venue.checkout_id ?? "")}`}>
              {venue.organisation_id ? `Open ${venue.venue_name}` : `Finish setting up ${venue.venue_name}`}
            </Link>)}
            <VenueEnquiry cancelled={query.cancelled === "1"} email={account.email} draft={draft} />
          </>}
      </main>
    </div>
  );
}
