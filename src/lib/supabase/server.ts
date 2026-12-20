import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { requestOrigin } from "@/lib/hosts";
import { supabaseConfig } from "./config";
import { isSessionCookie, sessionCookieOptions } from "./session-cookies";
import { createSessionPolicy, readSessionPolicy, sessionPolicyName, sessionStorageOptions } from "./session-policy";

export async function hasRememberedSession() {
  const origin = requestOrigin(await headers(), "app");
  const ticket = (await cookies()).get(sessionPolicyName(origin))?.value;
  return readSessionPolicy(ticket, process.env.SUPABASE_SECRET_KEY ?? "")?.remember === true;
}

// Pass a preference only when establishing a new session, never on refresh.
export async function serverClient(preference?: { remember: boolean }) {
  const jar = await cookies();
  const { url, key } = supabaseConfig();
  const origin = requestOrigin(await headers(), "app");
  const options = sessionCookieOptions(origin);
  const policyName = sessionPolicyName(origin);
  const secret = process.env.SUPABASE_SECRET_KEY ?? "";
  let policy = readSessionPolicy(jar.get(policyName)?.value, secret);
  const fresh = preference ? createSessionPolicy(preference.remember, secret) : null;
  return createServerClient(url, key, {
    cookieOptions: options,
    global: {
      fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    },
    cookies: {
      // A missing/expired policy must not let a surviving refresh token restart
      // the clock. Other cookies (including PKCE verifiers) remain available.
      getAll: () => jar.getAll().filter(({ name }) => policy || !isSessionCookie(name, url, origin)),
      setAll(updates) {
        try {
          const auth = updates.filter(({ name }) => isSessionCookie(name, url, origin));
          if (auth.some(({ value }) => value)) {
            if (fresh) {
              policy = fresh.policy;
              jar.set(policyName, fresh.ticket, sessionStorageOptions(options, policy));
              // Expired auth was hidden from the SDK, so remove any old chunks
              // it could not see when replacing the session.
              for (const { name } of jar.getAll()) {
                if (isSessionCookie(name, url, origin) && !auth.some(update => update.name === name))
                  jar.set(name, "", sessionStorageOptions({ ...options, maxAge: 0 }, null));
              }
            }
          } else if (auth.length) {
            policy = null;
            jar.set(policyName, "", sessionStorageOptions({ ...options, maxAge: 0 }, null));
          }
          for (const { name, value, options: updateOptions } of updates)
            jar.set(name, value, sessionStorageOptions(updateOptions, policy));
        } catch (error) {
          // Only Server Component write restrictions are expected here. Hiding
          // other failures can turn a successful login into a redirect loop.
          if (!(error instanceof Error) || !error.message.startsWith("Cookies can only be modified in a Server Action or Route Handler."))
            throw error;
        }
      },
    },
  });
}
