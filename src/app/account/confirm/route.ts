import { NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { requestOrigin } from "@/lib/hosts";
import { validUuid } from "@/lib/kiosk/server";
import { recentPasswordRecovery } from "@/lib/account-settings";
import { markPasswordRecovery } from "@/lib/password-recovery-session";

// Next otherwise runs GET for HEAD requests, consuming a single-use email token.
export async function HEAD(request: Request) {
  return new Response(null, {
    status: requestOrigin(request.headers, "app") ? 204 : 404,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function GET(request: Request) {
  const origin = requestOrigin(request.headers, "app");
  if (!origin) return new Response("Page not found.", { status: 404 });
  const query = new URL(request.url).searchParams;
  let target = "/account/sign-in?notice=link-expired";
  const code = query.get("code");
  const token = query.get("token_hash");
  if (token && token.length <= 2048 && query.get("flow") === "venue-registration" && ["signup", "magiclink"].includes(query.get("type") ?? "") &&
    query.getAll("token_hash").length === 1 && query.getAll("type").length === 1 && query.getAll("flow").length === 1 && !code) {
    const client = await serverClient({ remember: false });
    const { error } = await client.auth.verifyOtp({ token_hash: token, type: query.get("type") as "signup" | "magiclink" });
    target = error ? "/account/register?notice=verification-expired" : "/account/register";
  } else if (token && query.get("type") === "recovery" && query.getAll("token_hash").length === 1 && query.getAll("type").length === 1 && !code) {
    const client = await serverClient({ remember: false });
    const { data, error } = await client.auth.verifyOtp({ token_hash: token, type: "recovery" });
    if (!error) {
      target = data.user && await markPasswordRecovery(client, data.user.id, origin, query.get("invitation"))
        ? "/account/reset-password" : "/account/sign-in?notice=reset-session-error";
    }
  } else if (code && query.getAll("code").length === 1 && !token) {
    const client = await serverClient({ remember: false });
    const { data: exchanged, error } = await client.auth.exchangeCodeForSession(code);
    if (!error) {
      if (query.get("flow") === "recovery") {
        const { data, error: claimsError } = await client.auth.getClaims();
        if (!claimsError && recentPasswordRecovery(data?.claims) && exchanged.user &&
          await markPasswordRecovery(client, exchanged.user.id, origin)) target = "/account/reset-password";
        else target = "/account/sign-in?notice=reset-session-error";
      } else {
        const org = query.get("org"), role = query.get("role");
        target = validUuid(org) && (role === "admin" || role === "employee")
          ? `/workspace/${org}/${role}?view=account`
          : "/workspace";
      }
    }
  }
  const response = NextResponse.redirect(new URL(target, origin));
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
