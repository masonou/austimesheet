"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { venuePlan } from "@/lib/venue-plan";
import { submitVenueEnquiry } from "./actions";
import styles from "./register.module.css";

export function VenueEnquiry() {
  const [state, submit, pending] = useActionState(submitVenueEnquiry, {});
  const [venue, setVenue] = useState("");
  const [email, setEmail] = useState("");
  const confirmation = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (state.sentTo) confirmation.current?.focus();
  }, [state.sentTo]);

  if (state.sentTo) {
    return (
      <section className={styles.card}>
        <span className={styles.check}>
          <Check size={24} aria-hidden />
        </span>
        <h1 ref={confirmation} tabIndex={-1}>
          Request received.
        </h1>
        <p className={styles.intro}>
          We’ll email <strong>{state.sentTo}</strong> to arrange your workspace
          and help you get started.
        </p>
        <Link className={styles.demo} href="/preview/admin">
          Explore the sample workspace <ArrowRight size={17} aria-hidden />
        </Link>
      </section>
    );
  }

  return (
    <section className={styles.card}>
      <h1>Register your venue.</h1>
      <p className={styles.intro}>
        Send us your details. We’ll email you to arrange setup and help you
        clock in your first shift.
      </p>
      <p className={styles.price}>
        <strong>Unlimited staff</strong>
        <span>AUD ${venuePlan.monthly} per month or ${venuePlan.yearly} per year</span>
      </p>
      <form action={submit} className={styles.form}>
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
          {pending ? "Sending request…" : "Send venue request"}
          <ArrowRight size={18} aria-hidden />
        </Button>
      </form>
    </section>
  );
}
