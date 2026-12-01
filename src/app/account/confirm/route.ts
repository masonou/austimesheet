import { NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { requestOrigin } from "@/lib/hosts";
import { validUuid } from "@/lib/kiosk/server";
import { recentPasswordRecovery } from "@/lib/account-settings";

export async function GET(request: Request) {
  const origin = requestOrigin(request.headers, "app");
  if (!origin) return new Response("Page not found.", { status: 404 });
  const query = new URL(request.url).searchParams;
  let target = "/account/sign-in?notice=link-expired";
  const code = query.get("code");
  const token = query.get("token_hash");
  if (token && query.get("type") === "recovery" && query.getAll("token_hash").length === 1 && query.getAll("type").length === 1 && !code) {
    const client = await serverClient();
    const { error } = await client.auth.verifyOtp({ token_hash: token, type: "recovery" });
    if (!error) {
      const { data, error: claimsError } = await client.auth.getClaims();
      if (!claimsError && recentPasswordRecovery(data?.claims)) target = "/account/reset-password";
    }
  } else if (code && query.getAll("code").length === 1 && !token) {
    const client = await serverClient();
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (!error) {
      if (query.get("flow") === "recovery") {
        const { data, error: claimsError } = await client.auth.getClaims();
        if (!claimsError && recentPasswordRecovery(data?.claims)) target = "/account/reset-password";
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
