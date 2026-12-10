import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { requestOrigin } from "@/lib/hosts";
import { supabaseConfig } from "./config";
import { sessionCookieOptions } from "./session-cookies";

export async function serverClient() {
  const jar = await cookies();
  const { url, key } = supabaseConfig();
  return createServerClient(url, key, {
    cookieOptions: sessionCookieOptions(requestOrigin(await headers(), "app")),
    global: {
      fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    },
    cookies: {
      getAll: () => jar.getAll(),
      setAll(updates) {
        try {
          for (const { name, value, options } of updates)
            jar.set(name, value, options);
        } catch {
          // Server Components cannot write cookies. Proxy refreshes before rendering.
        }
      },
    },
  });
}
