import assert from "node:assert/strict";
import { test } from "node:test";
import { expectedHost, linkedOrigins, requestOrigin } from "../src/lib/hosts.ts";

function configure(t, app, kiosk) {
  const saved = process.env;
  process.env = { ...saved, SHIFTBOOK_APP_ORIGIN: app, SHIFTBOOK_KIOSK_ORIGIN: kiosk };
  t.after(() => { process.env = saved; });
}

test("public app domain works alongside the deployment alias without changing kiosk isolation", (t) => {
  configure(t, "https://austimesheet.vercel.app", "https://kiosk.shiftbook.com.au");

  for (const host of ["www.shiftbook.com.au", "austimesheet.vercel.app"]) {
    const headers = new Headers({ host, origin: `https://${host}` });
    assert.equal(requestOrigin(headers, "app")?.origin, `https://${host}`);
    assert(expectedHost(headers, "app"));
    assert(expectedHost(headers, "app", true));
    assert(!expectedHost(headers, "kiosk"));
    for (const origin of [
      "https://kiosk.shiftbook.com.au",
      "https://unconfigured.example",
      `http://${host}`,
      host === "www.shiftbook.com.au"
        ? "https://austimesheet.vercel.app"
        : "https://www.shiftbook.com.au",
    ]) {
      headers.set("origin", origin);
      assert(!expectedHost(headers, "app", true));
    }
    headers.delete("origin");
    assert(!expectedHost(headers, "app", true));
  }

  const kiosk = new Headers({
    host: "kiosk.shiftbook.com.au",
    origin: "https://kiosk.shiftbook.com.au",
  });
  assert(expectedHost(kiosk, "kiosk", true));
  assert(!expectedHost(kiosk, "app"));
  kiosk.set("origin", "https://www.shiftbook.com.au");
  assert(!expectedHost(kiosk, "kiosk", true));

  for (const host of ["unconfigured.example", "www.shiftbook.com.au.evil.test"]) {
    const headers = new Headers({ host, "x-forwarded-host": "www.shiftbook.com.au" });
    assert(!expectedHost(headers, "app"));
    assert(!expectedHost(headers, "kiosk"));
  }
});

test("public and configured Vercel kiosks accept only their own action origins", (t) => {
  configure(t, "https://austimesheet.vercel.app", "https://existing-kiosk.vercel.app");
  for (const host of ["kiosk.shiftbook.com.au", "existing-kiosk.vercel.app"]) {
    const headers = new Headers({ host, origin: `https://${host}` });
    assert(expectedHost(headers, "kiosk"));
    assert(expectedHost(headers, "kiosk", true));
    assert(!expectedHost(headers, "app"));
    assert.equal(requestOrigin(headers, "kiosk")?.origin, `https://${host}`);
    for (const origin of [
      "https://www.shiftbook.com.au",
      "https://austimesheet.vercel.app",
      `http://${host}`,
      host === "kiosk.shiftbook.com.au"
        ? "https://existing-kiosk.vercel.app"
        : "https://kiosk.shiftbook.com.au",
    ]) {
      headers.set("origin", origin);
      assert(!expectedHost(headers, "kiosk", true));
    }
    headers.delete("origin");
    assert(!expectedHost(headers, "kiosk", true));
  }
  for (const host of ["unconfigured.example", "kiosk.shiftbook.com.au.evil.test"]) {
    assert(!expectedHost(new Headers({ host, "x-forwarded-host": "kiosk.shiftbook.com.au" }), "kiosk"));
  }
});

test("kiosk and dashboard links stay within their public, Vercel or local domain pair", (t) => {
  configure(t, "https://austimesheet.vercel.app", "https://existing-kiosk.vercel.app");
  for (const [host, app, kiosk] of [
    ["www.shiftbook.com.au", "https://www.shiftbook.com.au", "https://kiosk.shiftbook.com.au"],
    ["kiosk.shiftbook.com.au", "https://www.shiftbook.com.au", "https://kiosk.shiftbook.com.au"],
    ["austimesheet.vercel.app", "https://austimesheet.vercel.app", "https://existing-kiosk.vercel.app"],
    ["existing-kiosk.vercel.app", "https://austimesheet.vercel.app", "https://existing-kiosk.vercel.app"],
  ]) {
    const pair = linkedOrigins(new Headers({ host }));
    assert.equal(new URL("/test-cafe", pair.kiosk).href, kiosk + "/test-cafe");
    assert.equal(new URL("/workspace", pair.app).href, app + "/workspace");
  }
  process.env.SHIFTBOOK_APP_ORIGIN = "http://localhost:3000";
  process.env.SHIFTBOOK_KIOSK_ORIGIN = "http://127.0.0.1:3000";
  for (const host of ["localhost:3000", "127.0.0.1:3000"]) {
    const pair = linkedOrigins(new Headers({ host }));
    assert.equal(pair.app.origin, "http://localhost:3000");
    assert.equal(pair.kiosk.origin, "http://127.0.0.1:3000");
  }
});

test("local development hosts and kiosk precedence are preserved", (t) => {
  configure(t, "http://localhost:3000", "http://127.0.0.1:3000");
  for (const [surface, host] of [["app", "localhost:3000"], ["kiosk", "127.0.0.1:3000"]]) {
    assert(expectedHost(new Headers({ host, origin: `http://${host}` }), surface, true));
  }

  process.env.SHIFTBOOK_KIOSK_ORIGIN = "https://www.shiftbook.com.au";
  const headers = new Headers({ host: "www.shiftbook.com.au", origin: "https://www.shiftbook.com.au" });
  assert(expectedHost(headers, "kiosk", true));
  assert(!expectedHost(headers, "app"));
});
