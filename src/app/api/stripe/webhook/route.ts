import { handleStripeEvent, stripeClient } from "@/lib/stripe";
import { requestOrigin } from "@/lib/hosts";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!requestOrigin(request.headers, "app")) return new Response(null, { status: 404 });
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) return new Response(null, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response(null, { status: 400 });
  const body = await request.text();
  if (Buffer.byteLength(body) > 1024 * 1024) return new Response(null, { status: 413 });
  let event;
  try { event = stripeClient().webhooks.constructEvent(body, signature, secret); }
  catch { return new Response(null, { status: 400 }); }
  try { await handleStripeEvent(event); }
  catch {
    // Returning 5xx asks Stripe to retry. Do not log payloads or credentials.
    return new Response(null, { status: 500 });
  }
  return new Response(null, { status: 200 });
}
