// Opt-in hosted Stripe test. Use a sandbox account with the configured Prices.
// node --env-file=.env.local tests/stripe-sandbox-checkout.mjs
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { browserFixture } from "./browser-fixture.mjs";
import { chromium } from "playwright-core";
import Stripe from "stripe";
import { paidCheckoutMatches, validateBillingPrice } from "../src/lib/billing.ts";

const key = process.env.STRIPE_SECRET_KEY ?? "";
assert(/^sk_test_/.test(key), "A Stripe sandbox key is required");
const stripe = new Stripe(key, { maxNetworkRetries: 0, timeout: 12000 });
const plan = process.env.STRIPE_TEST_PLAN || "monthly";
assert(["monthly", "annual"].includes(plan), "Choose monthly or annual for the sandbox test");
const priceId = process.env[plan === "monthly" ? "STRIPE_MONTHLY_PRICE_ID" : "STRIPE_ANNUAL_PRICE_ID"];
const registration = { plan, contact_email: "onboarding-smoke@example.test" };
const app = await mkdtemp(join(tmpdir(), "shiftbook-sandbox-"));
const localEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "SystemRoot"].filter(name => process.env[name]).map(name => [name, process.env[name]]));
let browser, page, session, server, listener, fixture, stage = "checking the sandbox price";
try {
  const price = await stripe.prices.retrieve(priceId);
  assert.equal(price.livemode, false);
  validateBillingPrice(price, plan);
  stage = "starting the isolated application";
  fixture = await browserFixture();
  for (const name of ["src","public","package.json","package-lock.json","tsconfig.json","next.config.ts","node_modules"])
    await cp(name, join(app,name), { recursive:true, verbatimSymlinks:true, mode:constants.COPYFILE_FICLONE });
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port, origin = "http://localhost:" + port;
  await new Promise(resolve => socket.close(resolve));
  // The listener supplies a private signing secret specific to this test
  // process. Never log CLI output or change the project's environment file.
  stage = "connecting the sandbox webhook listener";
  listener = spawn(process.env.STRIPE_CLI || "stripe", ["listen","--latest","--events","checkout.session.completed","--forward-to",origin+"/api/stripe/webhook"],
    { env: { ...localEnv, STRIPE_API_KEY:key }, detached:process.platform !== "win32", stdio:["ignore","pipe","pipe"] });
  const signingSecret = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Listener unavailable")), 20000);
    const stopped = () => { clearTimeout(timeout); reject(new Error("Listener stopped")); };
    listener.once("error", stopped);
    listener.once("exit", stopped);
    for (const stream of [listener.stdout, listener.stderr]) {
      createInterface({input:stream}).on("line", line => {
        const secret = line.match(/whsec_[A-Za-z0-9]+/);
        if (secret) { clearTimeout(timeout); resolve(secret[0]); }
        const status = line.match(/\[(\d{3})\] POST/);
        if (status) console.log("Forwarded sandbox webhook HTTP " + status[1]);
      });
    }
  });
  stage = "starting the isolated application";
  server = spawn(process.execPath, [join(app, "node_modules/next/dist/bin/next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd:app, stdio:"ignore", env: { ...localEnv, ...fixture.env,
      STRIPE_SECRET_KEY:key, STRIPE_WEBHOOK_SECRET:signingSecret,
      STRIPE_MONTHLY_PRICE_ID:process.env.STRIPE_MONTHLY_PRICE_ID, STRIPE_ANNUAL_PRICE_ID:process.env.STRIPE_ANNUAL_PRICE_ID,
      NODE_OPTIONS:"--import=" + pathToFileURL(join(process.cwd(),"tests/resend-fetch-fixture.mjs")).href,
      SHIFTBOOK_TEST_RESEND_ENDPOINT:fixture.resendEndpoint,
      SHIFTBOOK_APP_ORIGIN:origin, SHIFTBOOK_KIOSK_ORIGIN:"http://127.0.0.1:"+port, NEXT_TELEMETRY_DISABLED:"1",
    },
  });
  for (let i=0; i<120; i++) {
    try { if ((await fetch(origin)).ok) break; } catch { /* Next is starting. */ }
    await delay(250);
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined),
    env: localEnv,
  });
  page = await browser.newPage();
  page.setDefaultTimeout(20000);
  stage = "registering and verifying the fixture owner";
  await page.goto(origin + "/account/register?plan=" + plan);
  await page.getByLabel("Full name").fill("Shiftbook Test");
  await page.getByLabel("Email address",{exact:true}).fill(registration.contact_email);
  await page.getByLabel("Password",{exact:true}).fill("SandboxOwner!2026");
  await page.getByRole("button",{name:"Create account"}).click();
  await page.getByRole("heading",{name:"Verify your email."}).waitFor();
  const code = fixture.sentOwnerEmails().at(-1).text.match(/\b\d{6}\b/)[0];
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button",{name:"Verify email",exact:true}).click();
  await page.getByLabel("Venue name").fill("Sandbox smoke venue");
  await page.getByLabel("Venue timezone").selectOption("Australia/Sydney");
  assert(await page.getByRole("radio",{name:plan === "monthly" ? /Monthly/ : /Yearly/}).isChecked());
  assert(listener.exitCode === null, "Stripe CLI listener unavailable");
  stage = "opening hosted Checkout from the application";
  await page.getByRole("button",{name:"Continue to payment"}).click();
  await page.waitForURL("https://checkout.stripe.com/**");
  const id = new URL(page.url()).pathname.split("/").pop();
  assert(id?.startsWith("cs_test_"));
  session = await stripe.checkout.sessions.retrieve(id);
  assert.equal(session.livemode, false);
  registration.checkout_id = session.id;
  registration.id = session.client_reference_id;
  stage = "entering Stripe test card details";
  let paymentFrame;
  for (let attempt = 0; attempt < 80 && !paymentFrame; attempt++) {
    for (const frame of page.frames()) {
      if (await frame.locator('[autocomplete="cc-number"]').isVisible()) { paymentFrame = frame; break; }
    }
    if (!paymentFrame) await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert(paymentFrame, "Stripe card form unavailable");
  const email = paymentFrame.locator('[autocomplete="email"]');
  if (await email.isVisible()) assert.equal(await email.inputValue(), registration.contact_email);
  const number = paymentFrame.locator('[autocomplete="cc-number"]');
  await number.fill("4000000000000002");
  await paymentFrame.locator('[autocomplete="cc-exp"]').fill("1234");
  await paymentFrame.locator('[autocomplete="cc-csc"]').fill("123");
  await paymentFrame.locator('[autocomplete="cc-name"]').fill("Shiftbook Test");
  const country = paymentFrame.locator('select[autocomplete~="country"]');
  if (await country.isVisible()) await country.selectOption("AU");
  const postalCode = paymentFrame.locator('[autocomplete~="postal-code"]');
  if (await postalCode.isVisible()) await postalCode.fill("4000");
  const link = paymentFrame.locator('input[name="linkOptIn"]');
  if (await link.isChecked()) await link.uncheck();
  const submit = paymentFrame.getByRole("button", { name: /subscribe/i }).last();
  stage = "checking a declined sandbox card";
  await submit.click();
  await paymentFrame.getByText(/card was declined/i).first().waitFor();
  const failed = await stripe.checkout.sessions.retrieve(session.id);
  assert.equal(failed.payment_status, "unpaid");
  assert.equal(failed.status, "open");
  stage = "retrying the hosted sandbox payment";
  await number.fill("4242424242424242");
  await paymentFrame.locator('[autocomplete="cc-csc"]').fill("123");
  await submit.click();
  await page.waitForURL(origin + "/**", { timeout: 45000 });
  stage = "confirming the canonical session and subscription";
  const paid = await stripe.checkout.sessions.retrieve(session.id, { expand: ["line_items", "subscription"] });
  assert(paidCheckoutMatches(paid, registration, priceId));
  assert.equal(paid.subscription.status, "active");
  stage = "waiting for the forwarded signed webhook and venue dashboard";
  await page.waitForURL(url => url.origin === origin && url.pathname.startsWith("/workspace/") && url.pathname.endsWith("/admin"), { timeout: 60000 });
  const records = await fixture.paidRegistrations();
  assert.equal(records.length, 1);
  assert.equal(records[0].checkout_id, session.id);
  assert.equal(records[0].subscription_status, "active");
  assert.equal(records[0].timezone, "Australia/Sydney");
  assert(records[0].organisation_id);
  console.log("PASS signed sandbox webhook, one active venue and automatic dashboard redirect.");
  console.log(`PASS Stripe-hosted decline and retried ${plan} sandbox payment, AUD ${plan === "monthly" ? 20 : 180} total, active subscription and return URL.`);
} catch (error) {
  // Provider and browser exceptions can contain secrets or the Checkout URL.
  console.error("Sandbox check stopped while " + stage + " (" + (error.type || error.name) + ").");
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (listener) {
    // The CLI launcher starts a native child. Stop the whole test-owned process
    // group so its child cannot keep listening after this run finishes.
    try {
      if (process.platform === "win32") listener.kill("SIGTERM");
      else process.kill(-listener.pid, "SIGTERM");
    } catch { /* The listener may already have exited. */ }
  }
  listener?.stdout?.destroy();
  listener?.stderr?.destroy();
  if (session && !session.livemode) {
    try {
      const latest = await stripe.checkout.sessions.retrieve(session.id);
      if (latest.status === "open") await stripe.checkout.sessions.expire(latest.id);
      if (latest.subscription) await stripe.subscriptions.cancel(latest.subscription);
    } catch { console.error("Could not clean up this test session. Review sandbox billing."); process.exitCode = 1; }
  }
  if (server && server.exitCode === null) {
    const closed = once(server, "exit");
    server.kill("SIGTERM");
    await closed;
  }
  await fixture?.close();
  await rm(app, { recursive:true, force:true, maxRetries:3 });
}
