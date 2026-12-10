"use client";

import { useActionState, useSyncExternalStore, useState } from "react";
import { LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { BillingPlan } from "@/lib/billing";
import { venuePlan } from "@/lib/venue-plan";
import { validVenueTimezone, venueTimezones } from "@/lib/venue-registration";
import { saveDraft, venueCookie } from "@/lib/registration-draft";
import { saveVenueDraft, submitVenueEnquiry } from "./actions";
import { useDifferentRegistrationAccount } from "./owner-actions";
import styles from "./register.module.css";

type Details = { venue: string; timezone: string; plan: BillingPlan | "" };

const subscribe = () => () => {};
function browserZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return validVenueTimezone(zone) ? zone : "Australia/Brisbane";
}

export function VenueEnquiry({
  cancelled,
  email,
  owner,
  initialPlan,
  initialName,
  initialZone,
  version,
  entryPlan,
}: {
  cancelled: boolean;
  email: string;
  owner: string;
  initialPlan?: BillingPlan;
  initialName?: string;
  initialZone?: string;
  version?: string;
  entryPlan?: BillingPlan;
}) {
  const [state, submit, pending] = useActionState(submitVenueEnquiry, {});
  const detected = useSyncExternalStore(
    subscribe,
    browserZone,
    () => "Australia/Brisbane",
  );
  const [details, setDetails] = useState<Details>({
    venue: initialName ?? "",
    timezone:
      initialZone === "Australia/Lindeman"
        ? "Australia/Brisbane"
        : (initialZone ?? ""),
    plan: initialPlan ?? "",
  });
  const [saveError, setSaveError] = useState(false);
  function persist(value: Details) {
    void saveVenueDraft({ ...value, version, entryPlan }).then(
      (ok) => setSaveError(!ok),
      () => setSaveError(true),
    );
  }
  function update(change: Partial<Details>, sync = true) {
    const next = {
      ...details,
      timezone: details.timezone || detected,
      ...change,
    };
    setDetails(next);
    saveDraft(venueCookie(owner), { ...next, version, entryPlan });
    if (sync) persist(next);
  }
  return (
    <section className={styles.card}>
      <h1>Set up your venue.</h1>
      <p className={styles.accountContext}>
        Registering as <strong>{email}</strong>.
      </p>
      {cancelled && (
        <p className={styles.notice} role="status">
          Checkout was cancelled. Review your details and try again when you’re
          ready.
        </p>
      )}
      <form action={submit} className={styles.form}>
        <div>
          <label htmlFor="venue-name">Venue name</label>
          <Input
            id="venue-name"
            name="venue"
            autoComplete="organization"
            required
            maxLength={120}
            value={details.venue}
            onChange={(e) => update({ venue: e.target.value }, false)}
            onBlur={() =>
              persist({ ...details, timezone: details.timezone || detected })
            }
            aria-invalid={state.field === "venue"}
          />
        </div>
        <div>
          <label htmlFor="venue-timezone">Venue timezone</label>
          <select
            id="venue-timezone"
            name="timezone"
            value={details.timezone || detected}
            onChange={(e) => update({ timezone: e.target.value })}
            required
            aria-describedby="zone-hint"
          >
            {venueTimezones.map(([zone, label]) => (
              <option key={zone} value={zone}>
                {label}
              </option>
            ))}
          </select>
          <p id="zone-hint" className={styles.paymentNote}>
            Used for clock-ins and weekly timesheets.
          </p>
        </div>
        <fieldset className={styles.billingOptions}>
          <legend>Choose your billing</legend>
          <div className={styles.billingCards}>
            {(["monthly", "annual"] as const).map((plan) => (
              <label key={plan}>
                <input
                  type="radio"
                  name="plan"
                  value={plan}
                  checked={details.plan === plan}
                  onChange={() => update({ plan })}
                  required
                />
                <span className={styles.billingContent}>
                  <span className={styles.billingHeading}>
                    <strong>{plan === "monthly" ? "Monthly" : "Yearly"}</strong>
                    {plan === "annual" && (
                      <span className={styles.saving}>Save 25%</span>
                    )}
                  </span>
                  <span className={styles.billingPrice}>
                    <strong>
                      $
                      {plan === "monthly"
                        ? venuePlan.monthly
                        : venuePlan.yearly}
                    </strong>
                    <span>AUD / {plan === "monthly" ? "month" : "year"}</span>
                  </span>
                  <span className={styles.billingDescription}>
                    {plan === "monthly" ? (
                      "Billed monthly"
                    ) : (
                      <>
                        Equivalent to ${(venuePlan.yearly / 12).toFixed(2)}/month
                        <br />
                        Save ${venuePlan.monthly * 12 - venuePlan.yearly} a year
                      </>
                    )}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className={styles.billingNotes}>
          <p>One venue · Unlimited employees · Unlimited kiosks</p>
          <p>Cancel anytime.</p>
        </div>
        {saveError && (
          <p className={styles.paymentNote} role="status">
            Your latest edits are saved on this device. Continue to payment to
            save them to your account.
          </p>
        )}
        {state.error && (
          <p className="error" role="alert">
            {state.error}
          </p>
        )}
        <div className={styles.paymentAction}>
          <Button disabled={pending}>
            <LockKeyhole size={18} aria-hidden="true" />
            {pending ? "Opening checkout…" : "Continue to payment"}
          </Button>
          {details.plan && (
            <p
              className={styles.paymentNote}
              aria-live="polite"
              aria-atomic="true"
            >
              {details.plan === "monthly"
                ? `$${venuePlan.monthly} AUD billed monthly. Payment details on the next step.`
                : `$${venuePlan.yearly} AUD billed annually. Payment details on the next step.`}
            </p>
          )}
        </div>
      </form>
      <form
        action={useDifferentRegistrationAccount}
        className={styles.accountSwitch}
      >
        <button className={styles.textButton} disabled={pending}>
          Use a different account
        </button>
      </form>
    </section>
  );
}
