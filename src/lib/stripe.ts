import "server-only";
import Stripe from "stripe";
import { createHash } from "node:crypto";
import { serviceClient } from "./supabase/service";
import { isBillingPlan, paidCheckoutMatches, stripeId, validateBillingPrice, type BillingPlan, type Registration } from "./billing";

export const checkoutCookie = "shiftbook-checkout";
export const accessDigest = (proof: string) => createHash("sha256").update("shiftbook-checkout:" + proof).digest("hex");
export const validCheckoutProof = (proof: unknown): proof is string => typeof proof === "string" && /^[a-f0-9]{64}$/.test(proof);

export function stripeClient() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe is not configured.");
  return new Stripe(key, { timeout: 10000, maxNetworkRetries: 1, httpClient: Stripe.createFetchHttpClient() });
}

export function billingPriceId(plan: BillingPlan) {
  const id = process.env[plan === "monthly" ? "STRIPE_MONTHLY_PRICE_ID" : "STRIPE_ANNUAL_PRICE_ID"];
  if (!id || !/^price_[A-Za-z0-9_]+$/.test(id)) throw new Error("Stripe price is not configured.");
  return id;
}

export async function registrationForCheckout(sessionId: string, proof: string): Promise<Registration | null> {
  if (!/^cs_(test_|live_)?[A-Za-z0-9_]+$/.test(sessionId) || !validCheckoutProof(proof)) return null;
  const { data, error } = await serviceClient().rpc("venue_registration_for_checkout", {
    checkout: sessionId, access_key: accessDigest(proof),
  });
  if (error) throw new Error("Could not read registration.");
  return data;
}

// Always retrieve current Stripe objects: webhook delivery order is not guaranteed.
// The same reconciliation also runs on return from Checkout, under the browser proof.
export async function reconcileRegistration(registrationId: string, eventId: string | null = null, eventCreated: number | null = null) {
  const db = serviceClient();
  const record = await db.rpc("venue_registration_for_event", { registration: registrationId });
  if (record.error) throw new Error("Could not read registration.");
  const registration = record.data as Registration | null;
  if (!registration?.checkout_id) return false;
  const stripe = stripeClient();
  const session = await stripe.checkout.sessions.retrieve(registration.checkout_id, { expand: ["line_items"] });
  if (!paidCheckoutMatches(session, registration, billingPriceId(registration.plan))) return false;
  const subscriptionId = stripeId(session.subscription);
  const customerId = stripeId(session.customer);
  if (!subscriptionId || !customerId) throw new Error("Checkout subscription is missing.");
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (stripeId(subscription.customer) !== customerId || subscription.metadata.application !== "shiftbook" ||
    subscription.metadata.registration_id !== registration.id || subscription.livemode !== session.livemode)
    throw new Error("Subscription does not match registration.");
  const items = subscription.items.data;
  const currentPlan = items.length === 1
    ? (["monthly", "annual"] as const).find(plan => items[0].price.id === billingPriceId(plan)) : undefined;
  if (!isBillingPlan(currentPlan) || items[0].quantity !== 1) throw new Error("Unexpected subscription price.");
  validateBillingPrice(items[0].price, currentPlan, false);
  const { error } = await db.rpc("record_venue_subscription", {
    registration: registration.id, checkout: session.id, customer: customerId, subscription: subscription.id,
    billing: currentPlan, subscription_state: subscription.status,
    period_end: new Date(items[0].current_period_end * 1000).toISOString(),
    cancel_at_end: subscription.cancel_at_period_end, stripe_event: eventId,
    event_time: eventCreated ? new Date(eventCreated * 1000).toISOString() : null,
    expected_version: registration.version,
  });
  if (error) throw new Error("Could not record subscription.");
  return true;
}

export async function handleStripeEvent(event: Stripe.Event) {
  const checkoutEvents = ["checkout.session.completed", "checkout.session.async_payment_succeeded"];
  const subscriptionEvents = ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"];
  let registration: string | undefined;
  if (checkoutEvents.includes(event.type)) {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.metadata?.application !== "shiftbook") return;
    registration = session.metadata.registration_id;
  } else if (subscriptionEvents.includes(event.type)) {
    const subscription = event.data.object as Stripe.Subscription;
    if (subscription.metadata.application !== "shiftbook") return;
    registration = subscription.metadata.registration_id;
  } else if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    const invoice = event.data.object as Stripe.Invoice;
    const subscriptionId = stripeId(invoice.parent?.subscription_details?.subscription);
    if (!subscriptionId) return;
    const subscription = await stripeClient().subscriptions.retrieve(subscriptionId);
    if (subscription.metadata.application !== "shiftbook") return;
    registration = subscription.metadata.registration_id;
  }
  if (registration && /^[a-f0-9-]{36}$/.test(registration))
    await reconcileRegistration(registration, event.id, event.created);
}
