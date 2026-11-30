import assert from "node:assert/strict";
import { test } from "node:test";
import { expectedHost, requestOrigin } from "../src/lib/hosts.ts";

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
