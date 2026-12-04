import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { reconcileRegistration } from "@/lib/stripe";
import { serverClient } from "@/lib/supabase/server";
import type { Registration } from "@/lib/billing";
import styles from "../register.module.css";

export const metadata: Metadata = { title: "Venue payment", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function RegistrationComplete({ searchParams }: PageProps<"/account/register/complete">) {
  const query = await searchParams;
  const sessionId = typeof query.session_id === "string" ? query.session_id : "";
  const client = await serverClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/account/sign-in?next=register");
  let registration: Registration | null = null;
  try {
    if (/^cs_[A-Za-z0-9_]+$/.test(sessionId) && sessionId.length < 300) {
      const result = await client.rpc("owner_registration_for_checkout", { checkout: sessionId });
      if (!result.error) registration = result.data;
    }
  }
  catch { /* Show a retryable confirmation rather than claiming payment failed. */ }
  if (!registration) {
    return <div className={styles.page}><header className="topbar"><Brand /></header><main className={styles.main}>
      <section className={styles.card}><h1>Check your payment.</h1>
        <p className={styles.intro}>We couldn’t open this payment confirmation. If you completed checkout, please check your Stripe receipt or contact us before paying again.</p>
        <Link className={styles.demo} href="/">Back to Shiftbook</Link>
      </section>
    </main></div>;
  }
  let confirmed = !!registration.paid_at;
  try {
    confirmed = await reconcileRegistration(registration.id) || confirmed;
  }
  catch { /* Stripe webhooks will retry confirmation independently. */ }
  // Redirect outside the catch, since Next implements redirects by throwing.
  const ready = await client.rpc("owner_registration_for_checkout", { checkout: sessionId });
  if (!ready.error && ready.data?.organisation_id) redirect(`/workspace/${ready.data.organisation_id}/admin?welcome=1`);
  return <div className={styles.page}>
    <header className="topbar"><Brand /></header>
    <main className={styles.main}><section className={styles.card}>
      <h1>{confirmed ? "Setting up your venue." : "Confirming your payment."}</h1>
      <p className={styles.intro}>{confirmed
        ? <>Payment for {registration.venue_name} has been received. We’re finishing your venue setup. Check again shortly; you won’t need to pay again.</>
        : <>We’re waiting for payment confirmation. Please refresh this page shortly, and avoid starting another checkout if you’ve already paid.</>}</p>
      <Link className={styles.demo} href={"/account/register/complete?session_id=" + encodeURIComponent(sessionId)}>{confirmed ? "Open your venue" : "Check payment status"}</Link>
    </section></main>
  </div>;
}
