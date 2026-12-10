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

export function validateBillingPrice(price: Stripe.Price, plan: BillingPlan, requireActive = true) {
  if ((requireActive && !price.active) || price.currency !== "aud" || price.unit_amount !== billingAmounts[plan] ||
    price.type !== "recurring" || price.recurring?.interval !== (plan === "monthly" ? "month" : "year") ||
    price.recurring.interval_count !== 1 || price.recurring.usage_type !== "licensed" ||
    price.tax_behavior !== "inclusive") throw new Error("Stripe price does not match the advertised venue plan.");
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
  return session.id === registration.checkout_id && session.mode === "subscription" &&
    session.client_reference_id === registration.id && session.metadata?.application === "shiftbook" &&
    session.metadata.registration_id === registration.id && session.status === "complete" &&
    session.payment_status === "paid" && session.currency === "aud" &&
    session.amount_total === billingAmounts[registration.plan] && items?.length === 1 &&
    items[0].price?.id === priceId && items[0].quantity === 1;
}

export function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id;
}
