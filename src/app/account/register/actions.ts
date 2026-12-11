"use server";

import { createHmac, randomUUID } from "node:crypto";
import Stripe from "stripe";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestOrigin } from "@/lib/hosts";
import { serviceClient } from "@/lib/supabase/service";
import { ownerRegistrationAccount } from "@/lib/owner-registration";
import { serverClient } from "@/lib/supabase/server";
import { entryCookie, readDraft, venueCookie } from "@/lib/registration-draft";
import { validVenueTimezone } from "@/lib/venue-registration";
import { BillingPriceValidationError, checkoutParameters, checkoutTotalMatches, isBillingPlan, validateBillingPrice, type Registration } from "@/lib/billing";
import { billingPriceId, stripeClient } from "@/lib/stripe";

export type EnquiryState = {
  error?: string;
  field?: "venue" | "email" | "plan" | "timezone";
};

export async function saveVenueDraft(input: unknown) {
  const h = await headers();
  const origin = requestOrigin(h, "app");
  if (!origin || h.get("origin") !== origin.origin) return false;
  const draft = readDraft(input);
  if (!draft.timezone || (draft.version && draft.version.length > 300)) return false;
  const client = await serverClient();
  const account = await ownerRegistrationAccount();
  if (!account || account.staff_invitation_pending || account.needs_password) return false;
  // Auth metadata stores editable preferences only. Checkout and access control
  // independently validate the session, venue registration, price and payment.
  const { error } = await client.auth.updateUser({ data: { venue_draft: {
    version: draft.version, venue: draft.venue, timezone: draft.timezone, plan: draft.plan, entryPlan: draft.entryPlan,
  } } });
  return !error;
}

export async function submitVenueEnquiry(
  _: EnquiryState,
  form: FormData,
): Promise<EnquiryState> {
  const requestHeaders = await headers();
  const origin = requestOrigin(requestHeaders, "app");
  if (!origin || requestHeaders.get("origin") !== origin.origin)
    return { error: "Please reopen this form on Shiftbook and try again." };

  const rawVenue = form.get("venue");
  const venue = typeof rawVenue === "string" ? rawVenue.trim() : "";
  if (!venue || venue.length > 120)
    return {
      field: "venue",
      error: "Enter a venue name of up to 120 characters.",
    };
  const account = await ownerRegistrationAccount();
  if (!account) return { error: "Sign in and verify your email before continuing." };
  if (account.needs_password || account.staff_invitation_pending) return { error: "Finish creating your account before continuing." };
  const plan = form.get("plan");
  if (!isBillingPlan(plan)) return { field: "plan", error: "Choose monthly or annual billing." };
  const zone = form.get("timezone");
  if (!validVenueTimezone(zone)) return { field: "timezone", error: "Choose your venue’s Australian timezone." };

  const unavailable = {
    error: "We couldn’t open checkout. Please try again shortly. If you already paid, contact us before trying again.",
  };
  let checkoutUrl: string;
  let stage = "configuration";
  let releaseCheckout: (() => Promise<void>) | undefined;
  try {
    // Fail before creating a pending registration when payments are not configured.
    stage = "webhook_configuration";
    if (!process.env.STRIPE_WEBHOOK_SECRET) throw new Error("Stripe webhook is not configured.");
    stage = "stripe_configuration";
    const stripe = stripeClient();
    // Reject stale/misconfigured prices before reserving a checkout lease.
    stage = "price_configuration";
    const priceId = billingPriceId(plan);
    stage = "retrieve_price";
    const price = await stripe.prices.retrieve(priceId);
    stage = "validate_price";
    validateBillingPrice(price, plan);
    const client = serviceClient();
    const access = createHmac("sha256", process.env.SUPABASE_SECRET_KEY!).update("owner-registration:" + account.id).digest("hex");
    const lease = randomUUID();
    // Only the configured hosting platform supplies a trusted network address.
    const source =
      process.env.VERCEL === "1"
        ? requestHeaders.get("x-vercel-forwarded-for")
        : null;
    const digest = createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
      .update("venue-enquiry:" + (source || "shared"))
      .digest("hex");
    stage = "begin_checkout";
    const { data, error } = await client.rpc("begin_onboarding_checkout", {
      actor: account.id, venue, source_key: digest, access_key: access, billing: plan, lease_key: lease, zone,
    });
    if (error || !data) throw new Error("Could not reserve checkout.");
    if (data.error === "paid" && data.id) {
      const ready = await client.rpc("provision_paid_venue", { registration: data.id });
      if (!ready.error && typeof ready.data === "string") checkoutUrl = origin.origin + `/workspace/${ready.data}/admin?welcome=1`;
      else return { error: "Your payment was received. We’re still setting up your venue. Please refresh shortly; don’t pay again." };
    } else {
      if (data.error) {
        const messages: Record<string, string> = {
          rate: "Several checkout requests have been sent. Please try again in an hour.",
          busy: "Checkout is already being opened. Please wait a moment before trying again.",
          existing: "There is already a registration for these details. Sign in with its verified owner account to continue.",
        };
        return { error: messages[data.error] ?? unavailable.error };
      }
      let registration = data as Registration;
      releaseCheckout = async () => {
        const released = await client.rpc("release_onboarding_checkout", {
          registration: data.id, access_key: access, lease_key: lease,
        });
        if (released.error) throw new Error("Could not release checkout lease.");
      };
      let customer: string | null = data.customer;
      const createSession = async (record: Registration) => {
        const id = billingPriceId(record.plan);
        if (!customer) {
          stage = "create_customer";
          const created = await stripe.customers.create({ email: account.email, metadata: { registration_id: record.id } },
            { idempotencyKey: "shiftbook-customer:" + record.id });
          stage = "save_customer";
          const saved = await client.rpc("save_onboarding_customer", { registration: record.id, lease_key: lease, customer: created.id });
          if (saved.error) throw new Error("Could not save checkout customer.");
          customer = created.id;
        }
        stage = "create_session";
        return stripe.checkout.sessions.create(checkoutParameters(record, id, origin.origin, customer), {
          idempotencyKey: "shiftbook-registration:" + record.id + ":" + record.attempt_id,
        });
      };
      stage = "retrieve_session";
      let session = registration.checkout_id
        ? await stripe.checkout.sessions.retrieve(registration.checkout_id)
        : await createSession(registration);
      if (session.status === "complete") {
        checkoutUrl = origin.origin + "/account/register/complete?session_id=" + encodeURIComponent(session.id);
      } else {
        if (session.status === "expired" || registration.plan !== plan) {
          stage = "rotate_session";
          if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
          const rotated = await client.rpc("rotate_venue_checkout", {
            registration: registration.id, access_key: access, lease_key: lease,
            previous_checkout: registration.checkout_id, billing: plan,
          });
          if (rotated.error || !rotated.data) throw new Error("Could not rotate checkout.");
          registration = rotated.data as Registration;
          session = await createSession(registration);
        }
        stage = "validate_session";
        if (session.status !== "open" || !checkoutTotalMatches(session, plan) || !session.url || new URL(session.url).origin !== "https://checkout.stripe.com")
          throw new Error("Checkout is unavailable.");
        stage = "save_session";
        const saved = await client.rpc("finish_venue_checkout", {
          registration: registration.id, access_key: access, lease_key: lease, checkout: session.id,
        });
        if (saved.error) throw new Error("Could not save checkout.");
        checkoutUrl = session.url;
      }
    }
  } catch (error) {
    // Never log provider exceptions: they can contain credentials, email or a
    // private Checkout URL. Log only validation issue names and Stripe's
    // diagnostic identifiers; never its message, body, headers or raw object.
    const details = error instanceof BillingPriceValidationError ? { price_issues: error.issues }
      : error instanceof Stripe.errors.StripeError ? {
        stripe_type: error.type, stripe_code: error.code,
        stripe_param: error.param, stripe_request_id: error.requestId,
      } : {};
    console.error("Venue checkout failed.", { stage, ...details });
    return unavailable;
  } finally {
    // finish_venue_checkout clears a successful lease. On any other exit,
    // release only this request's lease so a retry can start immediately.
    try {
      await releaseCheckout?.();
    } catch {
      console.error("Could not release venue checkout lease.");
    }
  }
  // Next redirects throw internally; keep this outside the failure handler.
  (await cookies()).delete({ name: venueCookie(account.id), path: "/account/register" });
  (await cookies()).delete({ name: entryCookie, path: "/account/register" });
  redirect(checkoutUrl);
}
