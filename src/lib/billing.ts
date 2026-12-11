import type Stripe from "stripe";
import { venuePlan } from "./venue-plan.ts";

export type BillingPlan = "monthly" | "annual";
export const venueWritesPaused = "This venue’s subscription is inactive. Attendance and timesheet changes are paused.";
export type Registration = {
  id: string;
  plan: BillingPlan;
  attempt_id: string;
  checkout_id: string | null;
  contact_email: string;
  venue_name: string;
  paid_at: string | null;
  version: number;
  organisation_id?: string | null;
};

export const billingAmounts = { monthly: venuePlan.monthly * 100, annual: venuePlan.yearly * 100 } as const;
export const isBillingPlan = (value: unknown): value is BillingPlan => value === "monthly" || value === "annual";

export class BillingPriceValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super("Stripe price does not match the advertised venue plan.");
    this.name = "BillingPriceValidationError";
    this.issues = issues;
  }
}

export function validateBillingPrice(price: Stripe.Price, plan: BillingPlan, requireActive = true) {
  const issues: string[] = [];
  if (requireActive && !price.active) issues.push("inactive");
  if (price.currency !== "aud") issues.push("currency");
  if (price.unit_amount !== billingAmounts[plan]) issues.push("amount");
  if (price.type !== "recurring") issues.push("type");
  if (price.recurring?.interval !== (plan === "monthly" ? "month" : "year")) issues.push("interval");
  if (price.recurring?.interval_count !== 1) issues.push("interval_count");
  if (price.recurring?.usage_type !== "licensed") issues.push("usage_type");
  // Tax behaviour only matters when tax is collected. This checkout disables
  // automatic tax and supplies no manual tax rates, so all behaviours are valid.
  if (issues.length) throw new BillingPriceValidationError(issues);
}

export function checkoutTotalMatches(session: Pick<Stripe.Checkout.Session, "mode" | "currency" | "amount_total">, plan: BillingPlan) {
  return session.mode === "subscription" && session.currency === "aud" && session.amount_total === billingAmounts[plan];
}

export function checkoutParameters(registration: Registration, priceId: string, origin: string, customer?: string | null): Stripe.Checkout.SessionCreateParams {
  return {
    mode: "subscription",
    allowed_payment_method_types: ["card"],
    line_items: [{ price: priceId, quantity: 1 }],
    ...(customer ? { customer } : { customer_email: registration.contact_email }),
    client_reference_id: registration.id,
    metadata: { application: "shiftbook", registration_id: registration.id },
    subscription_data: { metadata: { application: "shiftbook", registration_id: registration.id } },
    automatic_tax: { enabled: false },
    adaptive_pricing: { enabled: false },
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    success_url: origin + "/account/register/complete?session_id={CHECKOUT_SESSION_ID}",
    cancel_url: origin + "/account/register?cancelled=1",
    custom_text: { after_submit: { message: "Your Shiftbook venue will be created automatically after payment is confirmed." } },
  };
}

export function paidCheckoutMatches(session: Stripe.Checkout.Session, registration: Registration, priceId: string) {
  const items = session.line_items?.data;
  return session.id === registration.checkout_id && checkoutTotalMatches(session, registration.plan) &&
    session.client_reference_id === registration.id && session.metadata?.application === "shiftbook" &&
    session.metadata.registration_id === registration.id && session.status === "complete" &&
    session.payment_status === "paid" && items?.length === 1 &&
    items[0].price?.id === priceId && items[0].quantity === 1;
}

export function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id;
}
