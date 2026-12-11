export function sessionCookieOptions(origin: URL | null) {
  const secure = origin?.protocol !== "http:";
  return {
    ...(secure ? { name: "__Host-shiftbook-auth" } : {}),
    secure,
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
  };
}

export function isLegacySessionCookie(name: string, supabaseUrl: string) {
  const base = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  const identifier = name.replace(/\.\d+$/, "");
  return identifier === base || identifier === `${base}-code-verifier`;
}

export function isSessionCookie(name: string, supabaseUrl: string, origin: URL | null) {
  const base = sessionCookieOptions(origin).name ?? `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  return name.replace(/\.\d+$/, "") === base;
}
