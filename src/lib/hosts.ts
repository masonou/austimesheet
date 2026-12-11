type Surface = "app" | "kiosk";

export const productionOrigins = {
  app: "https://www.shiftbook.com.au",
  kiosk: "https://kiosk.shiftbook.com.au",
};

function configuredOrigin(value: string | undefined, fallback: string) {
  const url = new URL(value ?? fallback);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.href !== url.origin + "/" ||
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))
  ) {
    throw new Error("Configure an HTTPS origin or a local loopback origin.");
  }
  return url;
}

export function origins() {
  const app = configuredOrigin(
    process.env.SHIFTBOOK_APP_ORIGIN,
    "http://localhost:3000",
  );
  const kiosk = configuredOrigin(
    process.env.SHIFTBOOK_KIOSK_ORIGIN,
    "http://127.0.0.1:3000",
  );
  if (app.hostname === kiosk.hostname)
    throw new Error("The app and kiosk require different hostnames.");
  return { app, kiosk };
}

export function expectedHost(
  headers: Headers,
  surface: Surface,
  action = false,
) {
  const expected = requestOrigin(headers, surface);
  return (
    expected !== null &&
    (!action || headers.get("origin") === expected.origin)
  );
}

export function requestOrigin(headers: Headers, surface: Surface) {
  const configured = origins();
  const host = headers.get("host")?.toLowerCase();
  if (host === configured[surface].host) return configured[surface];
  // Public domains work alongside configured deployment aliases. A configured
  // host retains its surface even if it overlaps a public domain.
  const other = surface === "app" ? "kiosk" : "app";
  const production = new URL(productionOrigins[surface]);
  if (host !== configured[other].host && host === production.host)
    return production;
  return null;
}

export function linkedOrigins(headers: Headers) {
  // Keep navigation within the public pair or the configured (Vercel/local) pair.
  if (
    requestOrigin(headers, "app")?.origin === productionOrigins.app ||
    requestOrigin(headers, "kiosk")?.origin === productionOrigins.kiosk
  )
    return {
      app: new URL(productionOrigins.app),
      kiosk: new URL(productionOrigins.kiosk),
    };
  return origins();
}

export function restaurantPath(path: string) {
  const slug = path.slice(1);
  return path.startsWith("/") &&
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) &&
    slug.length <= 63 &&
    !["workspace", "preview", "api", "kiosk"].includes(slug)
    ? slug
    : null;
}
