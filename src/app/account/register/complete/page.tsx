import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { Brand } from "@/components/brand";
import { checkoutCookie, reconcileRegistration, registrationForCheckout } from "@/lib/stripe";
import styles from "../register.module.css";

export const metadata: Metadata = { title: "Venue payment", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function RegistrationComplete({ searchParams }: PageProps<"/account/register/complete">) {
  const query = await searchParams;
  const sessionId = typeof query.session_id === "string" ? query.session_id : "";
  const proof = (await cookies()).get(checkoutCookie)?.value ?? "";
  let registration;
  try { registration = await registrationForCheckout(sessionId, proof); }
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
  try { confirmed = await reconcileRegistration(registration.id) || confirmed; }
  catch { /* Stripe webhooks will retry confirmation independently. */ }
  return <div className={styles.page}>
    <header className="topbar"><Brand /></header>
    <main className={styles.main}><section className={styles.card}>
      <h1>{confirmed ? "Payment received." : "Confirming your payment."}</h1>
      <p className={styles.intro}>{confirmed
        ? <>Thank you for registering {registration.venue_name}. We’ll email <strong>{registration.contact_email}</strong> to arrange your workspace setup.</>
        : <>We’re waiting for payment confirmation. Please refresh this page shortly, and avoid starting another checkout if you’ve already paid.</>}</p>
      {!confirmed && <Link className={styles.demo} href={"/account/register/complete?session_id=" + encodeURIComponent(sessionId)}>Check payment status</Link>}
      {confirmed && <Link className={styles.demo} href="/preview/admin">Explore the sample workspace</Link>}
    </section></main>
  </div>;
}
