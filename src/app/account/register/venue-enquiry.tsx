"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { venuePlan } from "@/lib/venue-plan";
import { venueTimezones, type OwnerVenue } from "@/lib/venue-registration";
import { submitVenueEnquiry } from "./actions";
import { useDifferentRegistrationAccount } from "./owner-actions";
import styles from "./register.module.css";

export function VenueEnquiry({ cancelled = false, email, draft }: { cancelled?: boolean; email: string; draft?: OwnerVenue }) {
  const [state, submit, pending] = useActionState(submitVenueEnquiry, {});
  const [venue, setVenue] = useState(draft?.venue_name ?? "");

  return (
    <section className={styles.card}>
      <p className={styles.stepLabel}>Your venue &amp; billing</p>
      <h1>Register your venue.</h1>
      <p className={styles.intro}>
        Choose your billing option and pay securely with Stripe. Your venue will
        be ready to use as soon as payment is confirmed.
      </p>
      <p className={styles.price}>
        <strong>Unlimited staff</strong>
        <span>AUD ${venuePlan.monthly}/month, or ${venuePlan.yearly / 12}/month billed annually (${venuePlan.yearly}/year).</span>
      </p>
      {cancelled && <p className={styles.notice} role="status">Checkout was cancelled. You can review your details and continue when you’re ready.</p>}
      <form action={submit} className={styles.form}>
        <fieldset className={styles.billingOptions} aria-describedby={state.field === "plan" ? "enquiry-error" : undefined}>
          <legend>Billing option</legend>
          <label><input type="radio" name="plan" value="monthly" defaultChecked={draft?.plan !== "annual"} required />
            <span><strong>Monthly · ${venuePlan.monthly}/month</strong><small>Billed monthly</small></span>
          </label>
          <label><input type="radio" name="plan" value="annual" defaultChecked={draft?.plan === "annual"} required />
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
          <label htmlFor="enquiry-email">Verified email</label>
          <Input
            id="enquiry-email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            required
            maxLength={254}
            value={email}
            readOnly
            aria-invalid={state.field === "email"}
            aria-describedby={
              state.field === "email" ? "registration-email-hint enquiry-error" : "registration-email-hint"
            }
          />
          <p id="registration-email-hint" className={styles.paymentNote}>Your venue will belong to this verified account.</p>
          <button type="submit" formAction={useDifferentRegistrationAccount} formNoValidate className={styles.accountSwitch} disabled={pending}>
            Use a different account
          </button>
        </div>
        <div><label htmlFor="venue-timezone">Venue timezone</label>
          <select id="venue-timezone" name="timezone" defaultValue={draft?.timezone ?? "Australia/Brisbane"} required
            aria-invalid={state.field === "timezone"} aria-describedby={state.field === "timezone" ? "enquiry-error" : undefined}>
            {venueTimezones.map(([zone, label]) => <option key={zone} value={zone}>{label}</option>)}
          </select>
          <p className={styles.paymentNote}>Clock-in times and weekly reports follow this timezone.</p>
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
