"use server";

import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestOrigin } from "@/lib/hosts";
import { serviceClient } from "@/lib/supabase/service";
import { checkoutParameters, isBillingPlan, validateBillingPrice, type Registration } from "@/lib/billing";
import { accessDigest, billingPriceId, checkoutCookie, stripeClient, validCheckoutProof } from "@/lib/stripe";

export type EnquiryState = {
  error?: string;
  field?: "venue" | "email" | "plan";
};

export async function submitVenueEnquiry(
  _: EnquiryState,
  form: FormData,
): Promise<EnquiryState> {
  const requestHeaders = await headers();
  const origin = requestOrigin(requestHeaders, "app");
  if (!origin || requestHeaders.get("origin") !== origin.origin)
    return { error: "Please reopen this form on Shiftbook and try again." };

  const rawVenue = form.get("venue");
  const rawEmail = form.get("email");
  const venue = typeof rawVenue === "string" ? rawVenue.trim() : "";
  const email =
    typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!venue || venue.length > 120)
    return {
      field: "venue",
      error: "Enter a venue name of up to 120 characters.",
    };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { field: "email", error: "Enter a valid contact email address." };
  const plan = form.get("plan");
  if (!isBillingPlan(plan)) return { field: "plan", error: "Choose monthly or annual billing." };

  const unavailable = {
    error: "We couldn’t open checkout. Please try again shortly. If you already paid, contact us before trying again.",
  };
  let checkoutUrl: string;
  try {
    // Fail before creating a pending registration when payments are not configured.
    if (!process.env.STRIPE_WEBHOOK_SECRET) return unavailable;
    const stripe = stripeClient();
    billingPriceId(plan);
    const client = serviceClient();
    const jar = await cookies();
    const priorProof = jar.get(checkoutCookie)?.value;
    const proof = validCheckoutProof(priorProof) ? priorProof : randomBytes(32).toString("hex");
    jar.set(checkoutCookie, proof, { httpOnly: true, secure: origin.protocol === "https:", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 32 });
    const access = accessDigest(proof);
    const lease = randomUUID();
    // Only the configured hosting platform supplies a trusted network address.
    const source =
      process.env.VERCEL === "1"
        ? requestHeaders.get("x-vercel-forwarded-for")
        : null;
    const digest = createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
      .update("venue-enquiry:" + (source || "shared"))
      .digest("hex");
    const { data, error } = await client.rpc("begin_venue_registration", {
      venue, email, source_key: digest, access_key: access, billing: plan, lease_key: lease,
    });
    if (error || !data) return unavailable;
    if (data.error) {
      const messages: Record<string, string> = {
        rate: "Several checkout requests have been sent. Please try again in an hour.",
        busy: "Checkout is already being opened. Please wait a moment before trying again.",
        paid: "Payment has already been received for this venue. We’ll email you to arrange setup.",
        existing: "There is already a registration for these details. Continue in the original browser, or contact us for help.",
      };
      return { error: messages[data.error] ?? unavailable.error };
    }
    let registration = data as Registration;
    const createSession = async (record: Registration) => {
      const id = billingPriceId(record.plan);
      validateBillingPrice(await stripe.prices.retrieve(id), record.plan);
      return stripe.checkout.sessions.create(checkoutParameters(record, id, origin.origin), {
        idempotencyKey: "shiftbook-registration:" + record.id + ":" + record.attempt_id,
      });
    };
    let session = registration.checkout_id
      ? await stripe.checkout.sessions.retrieve(registration.checkout_id)
      : await createSession(registration);
    if (session.status === "complete") return { error: "This checkout has already completed. Please check your payment confirmation or contact us for help." };
    if (session.status === "expired" || registration.plan !== plan) {
      if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
      const rotated = await client.rpc("rotate_venue_checkout", {
        registration: registration.id, access_key: access, lease_key: lease,
        previous_checkout: registration.checkout_id, billing: plan,
      });
      if (rotated.error || !rotated.data) return unavailable;
      registration = rotated.data as Registration;
      session = await createSession(registration);
    }
    if (session.status !== "open" || !session.url || new URL(session.url).origin !== "https://checkout.stripe.com") return unavailable;
    const saved = await client.rpc("finish_venue_checkout", {
      registration: registration.id, access_key: access, lease_key: lease, checkout: session.id,
    });
    if (saved.error) return unavailable;
    checkoutUrl = session.url;
  } catch {
    return unavailable;
  }
  // Next redirects throw internally; keep this outside the failure handler.
  redirect(checkoutUrl);
}
