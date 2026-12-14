"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Check, CirclePlay } from "lucide-react";
import { isBillingPlan, type BillingPlan } from "@/lib/billing";
import { venuePlan } from "@/lib/venue-plan";
import styles from "./landing.module.css";

const annualSaving = venuePlan.monthly * 12 - venuePlan.yearly;
const includedFeatures = [
  "Unlimited employees",
  "Unlimited kiosks",
  "Employee dashboards",
  "Timesheet management",
  "Report exports",
  "No setup fees",
];

export function LandingPricing() {
  const query = useSearchParams();
  const requestedPlan = query.get("plan");
  const initialPlan = isBillingPlan(requestedPlan) ? requestedPlan : "annual";
  return <PricingPanel key={initialPlan} initialPlan={initialPlan} />;
}

export function PricingPanel({
  initialPlan = "annual",
}: {
  initialPlan?: BillingPlan;
}) {
  const [plan, setPlan] = useState(initialPlan);
  return (
    <form className={styles.plan} action="/account/register" method="get">
      <fieldset className={styles.billingSelector}>
        <legend className={styles.visuallyHidden}>Choose your billing</legend>
        {(["monthly", "annual"] as const).map((option) => (
          <label key={option}>
            <input
              type="radio"
              name="plan"
              value={option}
              checked={plan === option}
              onChange={() => setPlan(option)}
            />
            <span className={styles.billingOption}>
              {option === "monthly" ? "Monthly" : "Annually"}
              {option === "annual" && (
                <span className={styles.saving}>
                  Save{" "}
                  {Math.round((annualSaving / (venuePlan.monthly * 12)) * 100)}%
                </span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      <div
        className={styles.selectedPrice}
        aria-live="polite"
        aria-atomic="true"
      >
        <p className={styles.rateAmount}>
          <strong>
            ${plan === "monthly" ? venuePlan.monthly : venuePlan.yearly}
          </strong>
          <span>/ {plan === "monthly" ? "month" : "year"}</span>
        </p>
        {/* <p className={styles.billingNote}>
          {plan === "monthly" ? "Billed monthly" : `Billed yearly`}
        </p> */}
      </div>

      <div className={styles.included}>
        <h3>Everything you need. Included in both.</h3>
        <ul className={styles.featureList}>
          {includedFeatures.map((feature) => (
            <li key={feature}>
              <Check size={18} strokeWidth={1.8} aria-hidden />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.planAction}>
        <button
          className={styles.primaryButton}
          type="submit"
          data-cta-event="get_started_clicked"
          data-cta-location="pricing"
        >
          Get started <ArrowRight size={17} aria-hidden />
        </button>
        <Link
          className={styles.demoButton}
          href="/preview/admin"
          data-cta-event="demo_clicked"
          data-cta-location="pricing"
        >
          <CirclePlay size={19} strokeWidth={1.65} aria-hidden /> Try the demo
        </Link>
        <p className={styles.currency}>
          All prices in AUD, per venue. Save ${annualSaving} a year with annual
          billing.
        </p>
      </div>
    </form>
  );
}
