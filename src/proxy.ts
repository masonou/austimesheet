import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfig } from "@/lib/supabase/config";
import { isLegacySessionCookie, isSessionCookie, sessionCookieOptions } from "@/lib/supabase/session-cookies";
import { readSessionPolicy, sessionPolicyName, sessionStorageOptions } from "@/lib/supabase/session-policy";

import { productionOrigins, requestOrigin, restaurantPath } from "@/lib/hosts";
import { posthogConfig } from "@/lib/posthog-config";

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const app = requestOrigin(request.headers, "app");
  const kiosk = requestOrigin(request.headers, "kiosk");
  const origin = app ?? kiosk;
  const development = process.env.NODE_ENV === "development";
  // The document's CSP stays in force when Next.js navigates to the landing page.
  const analyticsHost = app?.origin === productionOrigins.app ? posthogConfig()?.host : undefined;
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    ["connect-src 'self'", development && "ws:", analyticsHost].filter(Boolean).join(" "),
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self' https://checkout.stripe.com https://billing.stripe.com",
  ].join("; ");
  const next = () => {
    const response = NextResponse.next({ request });
    response.headers.set("Content-Security-Policy", csp);
    return response;
  };
  const deny = () =>
    new NextResponse("Page not found.", {
      status: 404,
      headers: { "Cache-Control": "private, no-store", "Content-Security-Policy": csp },
    });
  if (!origin) return deny();
  const write = !["GET", "HEAD"].includes(request.method);
  // Stripe webhooks authenticate their raw body using Stripe-Signature. Browsers
  // still require the exact same Origin for every other write endpoint.
  const stripeWebhook = app && path === "/api/stripe/webhook" && request.method === "POST";
  if (write && !stripeWebhook && request.headers.get("origin") !== origin.origin) return deny();
  request.headers.set("content-security-policy", csp);

  // Next also uses forwarding headers when handling redirects from Server Actions.
  request.headers.set("x-forwarded-host", origin.host);
  request.headers.set("x-forwarded-proto", origin.protocol.slice(0, -1));
  request.headers.delete("x-shiftbook-restaurant");
  if (origin === kiosk) {
    const slug = restaurantPath(path);
    if (!slug) {
      if (
        !write &&
        (path.startsWith("/_next/static/") ||
          path === "/_next/image" ||
          path.startsWith("/_next/webpack-hmr") ||
          path === "/favicon.ico" ||
          path === "/shiftbook.svg")
      )
        return next();
      return deny();
    }
    request.headers.set("x-shiftbook-restaurant", slug);
    const response = next();
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  if (restaurantPath(path) || path === "/kiosk") return deny();
  const returningToSignIn = !write && path === "/account/sign-in" && !request.nextUrl.searchParams.has("notice");
  const refresh = returningToSignIn || path === "/workspace" || path.startsWith("/workspace/") ||
    path === "/account/register" || path.startsWith("/account/register/");
  let response = next();
  const options = sessionCookieOptions(origin);
  const legacyUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (options.secure && legacyUrl && !path.startsWith("/_next/")) {
    for (const { name } of request.cookies.getAll()) {
      if (isLegacySessionCookie(name, legacyUrl))
        response.cookies.set(name, "", {
          secure: true, httpOnly: true, sameSite: options.sameSite, path: options.path, maxAge: 0,
        });
    }
    if (response.cookies.getAll().length) response.headers.set("Cache-Control", "private, no-store");
  }
  if (!refresh) return response;
  const { url, key } = supabaseConfig();
  const policyName = sessionPolicyName(origin);
  const policy = readSessionPolicy(request.cookies.get(policyName)?.value, process.env.SUPABASE_SECRET_KEY ?? "");
  if (returningToSignIn && policy?.remember === false) {
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  if (!policy) {
    const stale = request.cookies.getAll().filter(({ name }) => name === policyName || isSessionCookie(name, url, origin));
    for (const { name } of stale) request.cookies.delete(name);
    const previous = response;
    response = next();
    for (const cookie of previous.cookies.getAll()) response.cookies.set(cookie);
    for (const { name } of stale) response.cookies.set(name, "", sessionStorageOptions({ ...options, maxAge: 0 }, null));
  }
  const client = createServerClient(url, key, {
    cookieOptions: options,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(updates, headers) {
        for (const { name, value } of updates) request.cookies.set(name, value);
        const previous = response;
        response = next();
        for (const cookie of previous.cookies.getAll())
          response.cookies.set(cookie);
        for (const { name, value, options } of updates)
          response.cookies.set(name, value, sessionStorageOptions(options, policy));
        const auth = updates.filter(({ name }) => isSessionCookie(name, url, origin));
        if (auth.length && !auth.some(({ value }) => value)) {
          request.cookies.delete(policyName);
          response.cookies.set(policyName, "", sessionStorageOptions({ ...options, maxAge: 0 }, null));
        }
        for (const [name, value] of Object.entries(headers))
          response.headers.set(name, value);
      },
    },
  });
  await client.auth.getClaims();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
