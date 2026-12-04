"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { venuePlan } from "@/lib/venue-plan";
import { submitVenueEnquiry } from "./actions";
import styles from "./register.module.css";

export function VenueEnquiry({ cancelled = false }: { cancelled?: boolean }) {
  const [state, submit, pending] = useActionState(submitVenueEnquiry, {});
  const [venue, setVenue] = useState("");
  const [email, setEmail] = useState("");

  return (
    <section className={styles.card}>
      <h1>Register your venue.</h1>
      <p className={styles.intro}>
        Choose your billing option and pay securely with Stripe. After payment,
        we’ll email you to arrange your workspace setup.
      </p>
      <p className={styles.price}>
        <strong>Unlimited staff</strong>
        <span>AUD ${venuePlan.monthly}/month, or ${venuePlan.yearly / 12}/month billed annually (${venuePlan.yearly}/year).</span>
      </p>
      {cancelled && <p className={styles.notice} role="status">Checkout was cancelled. You can review your details and continue when you’re ready.</p>}
      <form action={submit} className={styles.form}>
        <fieldset className={styles.billingOptions} aria-describedby={state.field === "plan" ? "enquiry-error" : undefined}>
          <legend>Billing option</legend>
          <label><input type="radio" name="plan" value="monthly" defaultChecked required />
            <span><strong>Monthly · ${venuePlan.monthly}/month</strong><small>Billed monthly</small></span>
          </label>
          <label><input type="radio" name="plan" value="annual" required />
            <span><strong>Annual · ${venuePlan.yearly / 12}/month</strong><small>${venuePlan.yearly} billed annually · Save 25%</small></span>
          </label>
        </fieldset>
        <div>
          <label htmlFor="enquiry-venue">Venue name</label>
          <Input
            id="enquiry-venue"
            name="venue"
            autoComplete="organization"
            required
            maxLength={120}
            value={venue}
            onChange={(event) => setVenue(event.target.value)}
            aria-invalid={state.field === "venue"}
            aria-describedby={
              state.field === "venue" ? "enquiry-error" : undefined
            }
          />
        </div>
        <div>
          <label htmlFor="enquiry-email">Contact email</label>
          <Input
            id="enquiry-email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={state.field === "email"}
            aria-describedby={
              state.field === "email" ? "enquiry-error" : undefined
            }
          />
        </div>
        {state.error && (
          <p id="enquiry-error" className="error" role="alert">
            {state.error}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Opening checkout…" : "Continue to payment"}
        </Button>
        <p className={styles.paymentNote}>Prices are in AUD. Your subscription starts on payment and renews at your chosen billing interval.</p>
      </form>
    </section>
  );
}
