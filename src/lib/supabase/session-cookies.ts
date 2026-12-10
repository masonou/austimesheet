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
