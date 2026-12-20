import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { constants } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { combineChunks, createChunks } from "@supabase/ssr";
import { browserFixture } from "./browser-fixture.mjs";
import { createSessionPolicy, rememberedSessionSeconds, shortSessionSeconds } from "../src/lib/supabase/session-policy.ts";

// Test Auth, tenant checks and the actual migrations without production credentials.
const app = await mkdtemp(join(tmpdir(), "shiftbook-accounts-"));
const fixture = await browserFixture({ sessionPadding: 600 });
let next, browser;
try {
  for (const name of ["src", "public", "package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "node_modules"])
    await cp(name, join(app, name), { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const base = "http://localhost:" + port;
  next = spawn(process.execPath, [join(app, "node_modules/next/dist/bin/next"), "dev", "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: app, stdio: "ignore", env: { ...process.env, ...fixture.env,
      NODE_OPTIONS: (process.env.NODE_OPTIONS ?? "") + " --import=" + pathToFileURL(join(process.cwd(), "tests/resend-fetch-fixture.mjs")).href,
      SHIFTBOOK_TEST_RESEND_ENDPOINT: fixture.resendEndpoint,
      SHIFTBOOK_APP_ORIGIN: base, SHIFTBOOK_KIOSK_ORIGIN: "http://127.0.0.1:" + port, NEXT_TELEMETRY_DISABLED: "1" },
  });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base, { signal: AbortSignal.timeout(5000) })).ok) { ready = true; break; } } catch {}
    await delay(250);
  }
  assert(ready, "Local application did not start");
  browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined) });
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  const employee = await browser.newPage({ viewport: { width: 390, height: 844 } });
  admin.setDefaultTimeout(20000);
  employee.setDefaultTimeout(20000);
  const accountPath = role => base + "/workspace/" + fixture.org + "/" + role + "?view=account";
  async function login(page, email, password = fixture.password, remember = false) {
    await page.goto(base + "/account/sign-in");
    const checkbox = page.getByRole("checkbox", { name: "Keep me signed in on this device" });
    assert.equal(await checkbox.isChecked(), false);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (page === employee) await page.screenshot({ path: join(tmpdir(), "shiftbook-sign-in-mobile.png"), fullPage: true });
    if (remember) await checkbox.check();
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/workspace/**");
  }
  const authCookie = cookie => /-auth-token(?:\.\d+)?$/.test(cookie.name);
  async function expireAccessToken(context, auth) {
    const authName = auth[0].name.replace(/\.\d+$/, "");
    const combined = await combineChunks(authName, name => auth.find(cookie => cookie.name === name)?.value);
    const stored = JSON.parse(Buffer.from(combined.slice(7), "base64url"));
    stored.expires_at = Math.floor(Date.now() / 1000) - 60;
    const encoded = "base64-" + Buffer.from(JSON.stringify(stored)).toString("base64url");
    await context.addCookies(createChunks(authName, encoded).map(chunk => ({ ...auth[0], ...chunk })));
  }
  async function checkSession(page, remember) {
    const context = page.context();
    const original = await context.cookies(base);
    const lifetime = original.find(cookie => cookie.name === "shiftbook-session");
    const auth = original.filter(authCookie);
    assert(lifetime?.httpOnly && auth.length);
    for (const cookie of [lifetime, ...auth]) {
      assert.equal(cookie.httpOnly, true);
      if (remember) assert(Math.abs(cookie.expires - Date.now() / 1000 - rememberedSessionSeconds) < 10);
      else assert.equal(cookie.expires, -1);
    }
    // Make the SDK refresh the stored session on the next request.
    assert(auth.length > 1, "Cover real-world sessions split across multiple cookies");
    await expireAccessToken(context, auth);
    const refreshBefore = fixture.refreshRequests();
    await page.reload();
    assert(fixture.refreshRequests() > refreshBefore);
    assert(!page.url().includes("/account/sign-in"));
    const refreshed = await context.cookies(base);
    assert.equal(refreshed.find(cookie => cookie.name === lifetime.name).value, lifetime.value);
    for (const cookie of refreshed.filter(authCookie)) {
      if (remember) assert(Math.abs(cookie.expires - auth[0].expires) < 2, "Refresh must preserve the original expiry");
      else assert.equal(cookie.expires, -1, "Refresh must preserve browser-session cookies");
    }
    // A fresh browser retains only cookies with a persistent expiry.
    const restarted = await browser.newContext({ storageState: { cookies: refreshed.filter(cookie => cookie.expires !== -1), origins: [] } });
    const restored = await restarted.newPage();
    if (remember) {
      await expireAccessToken(restarted, refreshed.filter(authCookie));
      const refreshBeforeReturn = fixture.refreshRequests();
      await restored.goto(base);
      await restored.getByRole("link", { name: "Sign in", exact: true }).click();
      await restored.waitForURL("**/workspace/**");
      assert(fixture.refreshRequests() > refreshBeforeReturn, "Returning through Sign in refreshes the session");
      const resumed = await restarted.cookies(base);
      assert.equal(resumed.find(cookie => cookie.name === lifetime.name).value, lifetime.value);
      for (const cookie of resumed.filter(authCookie)) {
        assert(Math.abs(cookie.expires - auth[0].expires) < 2, "Returning through Sign in preserves cookie expiry");
      }
    } else {
      await restored.goto(base);
      await restored.getByRole("link", { name: "Sign in", exact: true }).click();
      await restored.getByRole("checkbox", { name: "Keep me signed in on this device" }).waitFor();

      // Returning to Sign in should still show the form if the browser kept its session cookies.
      const restoredSession = await browser.newContext({ storageState: { cookies: refreshed, origins: [] } });
      try {
        const returning = await restoredSession.newPage();
        await returning.goto(base);
        await returning.getByRole("link", { name: "Sign in", exact: true }).click();
        await returning.getByLabel("Password", { exact: true }).waitFor();
        assert.equal(new URL(returning.url()).pathname, "/account/sign-in");
      } finally {
        await restoredSession.close();
      }
    }
    await restarted.close();
    // Surviving auth cookies cannot bypass a missing, modified or expired policy.
    for (const value of [null, lifetime.value + "x", createSessionPolicy(remember, fixture.env.SUPABASE_SECRET_KEY,
      Date.now() - ((remember ? rememberedSessionSeconds : shortSessionSeconds) + 60) * 1000).ticket]) {
      const invalid = await browser.newContext();
      await invalid.addCookies(refreshed.filter(cookie => cookie.name !== lifetime.name));
      if (value) await invalid.addCookies([{ ...lifetime, value, expires: -1 }]);
      const denied = await invalid.newPage();
      await denied.goto(base + "/workspace");
      await denied.waitForURL(base + "/account/sign-in");
      assert.equal((await invalid.cookies(base)).filter(cookie => authCookie(cookie) && cookie.value).length, 0,
        `Rejected ${value === null ? "missing" : value === lifetime.value + "x" ? "tampered" : "expired"} policy must clear auth credentials`);
      await invalid.close();
    }
    console.log(`PASS ${remember ? "remembered" : "browser"} session: cookie lifetime, refresh, browser restart and invalid policy rejection.`);
  }
  async function save(page, field, value, button, message) {
    await page.getByLabel(field, { exact: true }).fill(value);
    await page.getByRole("button", { name: button, exact: true }).click();
    const startsWithMessage = new RegExp("^" + message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    await page.getByRole("status").filter({ hasText: startsWithMessage }).waitFor();
  }

  await admin.goto(base + "/preview/admin?view=account");
  await admin.getByRole("heading", { name: "Your details", exact: true }).waitFor();
  await save(admin, "Venue name", "Demo River Café", "Save venue name", "Venue name saved.");
  assert.equal(await admin.locator(".business strong").innerText(), "Demo River Café");
  await admin.getByRole("button", { name: "Change password", exact: true }).click();
  await admin.getByRole("status").filter({ hasText: "Demo only" }).waitFor();
  await admin.getByRole("link", { name: "Employee preview", exact: true }).click();
  await admin.waitForURL(base + "/preview/employee");
  await admin.getByRole("link", { name: "Account", exact: true }).click();
  await admin.waitForURL(base + "/preview/employee?view=account");
  await admin.getByRole("heading", { name: "Your details", exact: true }).waitFor();
  assert.equal(await admin.getByLabel("Venue name", { exact: true }).count(), 0);
  await save(admin, "Your name", "Alex Demo", "Save name", "Name saved.");
  await admin.getByRole("link", { name: "Timesheets", exact: true }).click();
  await admin.locator("summary").filter({ hasText: "Employee preview · Alex Demo" }).waitFor();
  console.log("PASS demo: role-specific Account tabs, editable details and no real reset emails.");

  await login(admin, fixture.adminEmail, fixture.password, true);
  await checkSession(admin, true);
  await admin.getByRole("button", { name: "Sign out", exact: true }).click();
  await admin.waitForURL(base + "/account/sign-in");
  assert.equal((await admin.context().cookies(base)).filter(cookie => cookie.value && (authCookie(cookie) || cookie.name === "shiftbook-session")).length, 0);
  await login(admin, fixture.adminEmail, fixture.password, true);
  await admin.getByRole("link", { name: "Account", exact: true }).click();
  await admin.getByRole("heading", { name: "Your details", exact: true }).waitFor();
  assert.equal(await admin.getByRole("link", { name: "Account", exact: true }).getAttribute("aria-current"), "page");
  assert.equal(await admin.getByRole("link", { name: "Timesheets", exact: true }).getAttribute("aria-current"), null);
  await save(admin, "Venue name", "River Café", "Save venue name", "Venue name saved.");
  await admin.locator(".business strong").filter({ hasText: /^River Café$/ }).waitFor();
  await save(admin, "Your name", "Morgan Admin", "Save name", "Name saved.");
  await admin.reload();
  assert.equal(await admin.getByLabel("Your name", { exact: true }).inputValue(), "Morgan Admin");
  assert.equal(await admin.getByLabel("Email address", { exact: true }).inputValue(), fixture.adminEmail);
  await admin.screenshot({ path: join(tmpdir(), "shiftbook-account-admin.png"), fullPage: true });
  fixture.failNextResetEmail();
  await admin.getByRole("button", { name: "Change password", exact: true }).click();
  await admin.getByRole("alert").filter({ hasText: "Could not send the reset email" }).waitFor();
  assert.equal(fixture.resendAttempts(), 1);
  assert.equal(fixture.sentPasswordEmails().length, 0);
  await admin.getByRole("button", { name: "Change password", exact: true }).click();
  await admin.getByRole("alert").filter({ hasText: "wait a minute before requesting another" }).waitFor();
  assert.equal(fixture.resendAttempts(), 1);
  console.log("PASS Resend failures remain errors, and the cooldown prevents repeated sends.");

  await login(employee, fixture.email);
  await checkSession(employee, false);
  await employee.getByRole("link", { name: "Account", exact: true }).click();
  await employee.getByRole("heading", { name: "Your details", exact: true }).waitFor();
  assert.equal(await employee.getByLabel("Venue name", { exact: true }).count(), 0);
  assert.equal(await employee.getByLabel("Your name", { exact: true }).inputValue(), "Alex Lee");
  await save(employee, "Your name", "Alex Taylor", "Save name", "Name saved.");
  await employee.reload();
  assert.equal(await employee.getByLabel("Your name", { exact: true }).inputValue(), "Alex Taylor");
  await employee.screenshot({ path: join(tmpdir(), "shiftbook-account-employee.png"), fullPage: true });
  assert(await employee.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await admin.goto(base + "/workspace/" + fixture.org + "/admin?view=staff");
  await admin.getByRole("link", { name: /Alex Taylor/ }).waitFor();
  assert.equal((await employee.request.get(accountPath("admin"))).status(), 404);
  assert.equal((await admin.request.get(base + "/workspace/" + fixture.harbour + "/admin?view=account")).status(), 404);
  console.log("PASS live accounts: admin venue/name persist, employee names reach the staff directory, and role/tenant access is enforced.");

  await save(employee, "Email address", "alex.updated@example.test", "Change email", "Check your current and new inboxes");
  assert.equal(await employee.getByLabel("Email address", { exact: true }).inputValue(), fixture.email);
  assert(fixture.emailChangeLink());
  await employee.goto(fixture.emailChangeLink());
  await employee.waitForURL(accountPath("employee"));
  assert.equal(await employee.getByLabel("Email address", { exact: true }).inputValue(), "alex.updated@example.test");
  await admin.goto(base + "/workspace/" + fixture.org + "/admin?view=staff");
  await admin.getByRole("link", { name: /Alex Taylor/ }).click();
  await admin.getByText("alex.updated@example.test", { exact: true }).waitFor();
  console.log("PASS email change: pending address stays inactive until confirmation, then updates the account and employee profile.");

  await employee.goto(base + "/account/reset-password");
  assert.equal(await employee.getByLabel("New password", { exact: true }).count(), 0);
  await employee.goto(accountPath("employee"));
  await employee.getByRole("button", { name: "Change password", exact: true }).click();
  await employee.getByRole("status").filter({ hasText: "Password reset link sent" }).waitFor();
  const resetLink = fixture.passwordResetLink();
  assert(resetLink);
  assert.equal(fixture.sentPasswordEmails().length, 1);
  const message = fixture.sentPasswordEmails()[0];
  assert.deepEqual(message.to, ["alex.updated@example.test"]);
  assert.equal(message.from, "Shiftbook <support@mail.shiftbook.com.au>");
  assert.match(message.subject, /Shiftbook password/);
  assert(!JSON.stringify(message).includes(fixture.env.RESEND_KEY));
  const recovery = await browser.newPage();
  // Email clients may probe links with HEAD. This must not consume the token.
  const probe = await recovery.request.head(resetLink);
  assert.equal(probe.status(), 204);
  await recovery.goto(resetLink);
  await recovery.waitForURL(base + "/account/reset-password");
  const ticket = (await recovery.context().cookies(base + "/account/reset-password"))
    .find(cookie => cookie.name === "shiftbook-password-recovery");
  assert(ticket?.httpOnly);
  // An ordinary session for the same user cannot borrow recovery permission.
  await employee.context().addCookies([ticket]);
  await employee.goto(base + "/account/reset-password");
  assert.equal(await employee.getByLabel("New password", { exact: true }).count(), 0);
  await recovery.context().addCookies([{ ...ticket, value: ticket.value + "x" }]);
  await recovery.reload();
  assert.equal(await recovery.getByLabel("New password", { exact: true }).count(), 0);
  await recovery.context().addCookies([ticket]);
  await recovery.reload();
  await recovery.getByLabel("New password", { exact: true }).waitFor();
  const password = recovery.getByLabel("New password", { exact: true });
  const confirmation = recovery.getByLabel("Confirm new password", { exact: true });
  const savePassword = recovery.getByRole("button", { name: "Save new password", exact: true });
  await savePassword.click();
  await recovery.getByRole("alert").getByText("Enter a new password.").waitFor();
  await password.fill("glass train wild amber comet");
  await savePassword.click();
  await recovery.getByRole("alert").getByText("Enter your new password again.").waitFor();
  await confirmation.fill("Short123");
  await savePassword.click();
  const mismatch = recovery.getByRole("alert").filter({ hasText: "The passwords do not match." });
  await mismatch.waitFor();
  assert.equal(await confirmation.getAttribute("aria-invalid"), "true");
  const errorLayout = await mismatch.evaluate(alert => {
    const icon = alert.querySelector("svg").getBoundingClientRect();
    const text = alert.querySelector("span").getBoundingClientRect();
    return { inline: icon.right < text.left && icon.top < text.bottom && icon.bottom > text.top,
      color: getComputedStyle(alert).color };
  });
  assert.deepEqual(errorLayout, { inline: true, color: "rgb(180, 35, 24)" });
  await recovery.setViewportSize({ width: 390, height: 844 });
  assert(await recovery.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await recovery.screenshot({ path: join(tmpdir(), "shiftbook-reset-validation.png"), fullPage: true });
  await password.fill("é".repeat(37));
  await confirmation.fill("é".repeat(37));
  await savePassword.click();
  await recovery.getByRole("alert").getByText(/limit is 72 bytes/).waitFor();
  await password.fill(fixture.password);
  await confirmation.fill(fixture.password);
  await savePassword.click();
  await recovery.getByRole("alert").getByText("Choose a password that differs from your current one.").waitFor();
  await password.fill("fixtureBreachedPassword!");
  await confirmation.fill("fixtureBreachedPassword!");
  await savePassword.click();
  await recovery.getByRole("alert").getByText(/password has appeared in a data breach/).waitFor();
  await password.fill("vR8!fL2#x");
  await confirmation.fill("vR8!fL2#x");
  await savePassword.click();
  await recovery.waitForURL(base + "/account/sign-in?notice=password-updated");
  await recovery.getByRole("status").getByText("Password changed. Sign in with your new password.").waitFor();
  assert.equal((await recovery.context().cookies(base + "/account/reset-password"))
    .some(cookie => cookie.name === "shiftbook-password-recovery"), false);
  await login(recovery, "alex.updated@example.test", "vR8!fL2#x");
  await recovery.goto(resetLink);
  await recovery.waitForURL(base + "/account/sign-in?notice=link-expired");
  console.log("PASS Resend recovery: inline errors, passwords below 12 characters, new credentials, and recovery session protections.");

  const signedOut = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await signedOut.goto(base + "/account/sign-in");
  await signedOut.getByRole("link", { name: "Forgot password?", exact: true }).click();
  await signedOut.waitForURL(base + "/account/forgot-password");
  await signedOut.getByRole("heading", { name: "Reset your password", exact: true }).waitFor();
  await signedOut.getByRole("link", { name: "Shiftbook home", exact: true }).waitFor();
  assert.equal(await signedOut.locator('input[type="password"]').count(), 0);
  await signedOut.screenshot({ path: join(tmpdir(), "shiftbook-forgot-password-form.png"), fullPage: true });
  assert(await signedOut.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const workEmail = signedOut.getByLabel("Work email");
  const sendLink = signedOut.getByRole("button", { name: "Send reset link", exact: true });
  const notice = signedOut.getByRole("status").filter({ hasText: "Check your spam folder too." });
  await sendLink.click();
  await signedOut.getByRole("alert").getByText("Enter your work email address to reset your password.").waitFor();
  assert(await workEmail.evaluate(input => document.activeElement === input));
  await workEmail.fill("not-registered@example.test");
  await sendLink.click();
  await notice.waitFor();
  const unknownNotice = await notice.innerText();
  assert.equal(fixture.sentPasswordEmails().length, 1);
  await signedOut.getByRole("link", { name: "Back to sign in", exact: true }).click();
  await signedOut.waitForURL(base + "/account/sign-in");
  await signedOut.getByRole("link", { name: "Forgot password?", exact: true }).click();
  await signedOut.waitForURL(base + "/account/forgot-password");
  await workEmail.fill(fixture.existingEmail.toUpperCase());
  await sendLink.click();
  await notice.waitFor();
  assert.equal(await notice.innerText(), unknownNotice);
  for (let i = 0; i < 100 && fixture.sentPasswordEmails().length < 2; i++) await delay(100);
  assert.equal(fixture.sentPasswordEmails().length, 2);
  const publicEmail = fixture.sentPasswordEmails()[1];
  const publicLink = fixture.passwordResetLink();
  assert.deepEqual(publicEmail.to, [fixture.existingEmail]);
  assert.equal(publicEmail.subject, message.subject);
  assert.equal(publicEmail.from, message.from);
  const withoutLink = text => text.replaceAll(/https?:\/\/[^\s"<]+/g, "RESET_LINK");
  assert.equal(withoutLink(publicEmail.text), withoutLink(message.text));
  assert.equal(withoutLink(publicEmail.html), withoutLink(message.html));
  await signedOut.screenshot({ path: join(tmpdir(), "shiftbook-forgot-password.png"), fullPage: true });
  await signedOut.goto(publicLink);
  await signedOut.getByRole("heading", { name: "Choose a new password", exact: true }).waitFor();
  console.log("PASS Forgot password: dedicated branded email page, inline validation, return navigation, identical confirmation for both addresses, and the existing reset email.");

  const demoContact = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await demoContact.goto(base + "/preview/admin");
  await demoContact.getByRole("link", { name: "Support", exact: true }).click();
  await demoContact.getByRole("heading", { name: "Send a message", exact: true }).waitFor();
  await demoContact.locator("textarea").fill("Preview support request");
  await demoContact.getByRole("button", { name: "Send", exact: true }).click();
  await demoContact.getByRole("status").getByText("This is a preview. No email was sent.").waitFor();
  assert.equal(fixture.contactAttempts(), 0);

  await admin.getByRole("link", { name: "Support", exact: true }).click();
  await admin.getByRole("heading", { name: "Send a message", exact: true }).waitFor();
  assert.equal(await admin.getByRole("link", { name: "Support", exact: true }).getAttribute("aria-current"), "page");
  assert.equal(await admin.getByRole("link", { name: "Timesheets", exact: true }).getAttribute("aria-current"), null);
  const whatsapp = new URL(await admin.getByRole("link", { name: "Chat on WhatsApp", exact: true }).getAttribute("href"));
  assert.equal(whatsapp.origin, "https://wa.me");
  assert.equal(whatsapp.pathname, "/61459835820");
  assert.match(whatsapp.searchParams.get("text"), /Morgan Admin from River Café/);
  assert.equal(await admin.locator(".board input").count(), 0);
  const contactMessage = admin.locator("textarea");
  const sendMessage = admin.getByRole("button", { name: "Send", exact: true });
  await sendMessage.click();
  await admin.getByRole("alert").getByText("Write a message before sending.").waitFor();
  assert(await contactMessage.evaluate(input => document.activeElement === input));
  const supportMessage = 'Hello, could you help with reports?\n<script>alert("test")</script>';
  await contactMessage.fill(supportMessage);
  await admin.screenshot({ path: join(tmpdir(), "shiftbook-contact-desktop.png"), fullPage: true });
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.reload();
  await contactMessage.fill(supportMessage);
  assert(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await admin.screenshot({ path: join(tmpdir(), "shiftbook-contact-mobile.png"), fullPage: true });
  fixture.failNextContactEmail();
  await sendMessage.click();
  await admin.getByRole("alert").getByText(/We couldn’t send your message/).waitFor();
  assert.equal(await contactMessage.inputValue(), supportMessage);
  assert.equal(fixture.sentContactEmails().length, 0);
  await sendMessage.click();
  await admin.getByRole("alert").getByText("Please wait a minute before sending another message.").waitFor();
  assert.equal(fixture.contactAttempts(), 1);
  await fixture.resetContactCooldown();
  await sendMessage.click();
  await admin.getByRole("status").getByText("Thanks, we’ve received your message.").waitFor();
  await admin.getByRole("status").getByText("We’ll reply to " + fixture.adminEmail + ".").waitFor();
  assert.equal(fixture.sentContactEmails().length, 1);
  const contactEmail = fixture.sentContactEmails()[0];
  assert.deepEqual(contactEmail.to, ["mason.shiftbook@outlook.com"]);
  assert.equal(contactEmail.from, "Shiftbook <support@mail.shiftbook.com.au>");
  assert.equal(contactEmail.reply_to, fixture.adminEmail);
  for (const text of ["Source: Admin dashboard", "Name: Morgan Admin", "Venue: River Café", fixture.org, supportMessage])
    assert(contactEmail.text.includes(text));
  assert(!contactEmail.html.includes("<script>"));
  await employee.goto(base + "/preview/employee");
  assert.equal(await employee.getByRole("link", { name: "Support", exact: true }).count(), 0);
  assert.equal((await admin.request.get(base + "/workspace/" + fixture.harbour + "/admin?view=support")).status(), 404);
  await login(employee, "alex.updated@example.test", "vR8!fL2#x");
  assert.equal((await employee.request.get(base + "/workspace/" + fixture.org + "/employee?view=support")).status(), 404);
  assert.equal((await employee.request.get(base + "/workspace/" + fixture.org + "/admin?view=support")).status(), 404);
  console.log("PASS Support: admin-only tab, WhatsApp introduction, message validation, safe delivery with sender/source, failure retention, cooldown, mobile layout, and offline demo.");

  const visitor = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  await visitor.goto(base);
  await visitor.waitForLoadState("networkidle");
  const contact = visitor.getByRole("region", { name: "Contact Shiftbook", exact: true });
  const publicSend = contact.getByRole("button", { name: "Send", exact: true });
  const publicMessage = contact.getByRole("textbox", { name: "Your message", exact: true });
  const publicWhatsApp = new URL(await contact.getByRole("link", { name: "Chat on WhatsApp", exact: true }).getAttribute("href"));
  assert.equal(publicWhatsApp.pathname, "/61459835820");
  assert.match(publicWhatsApp.searchParams.get("text"), /ask about Shiftbook/);
  const pricingBox = await visitor.locator("#pricing").boundingBox(), contactBox = await contact.boundingBox();
  assert(contactBox.y >= pricingBox.y + pricingBox.height);
  await publicSend.click();
  await contact.getByRole("alert").getByText("Enter your name (up to 120 characters).").waitFor();
  assert(await contact.getByLabel("Your name").evaluate(input => document.activeElement === input));
  await contact.getByLabel("Your name").fill("Taylor <visitor>");
  await contact.getByLabel("Email address", { exact: true }).fill("invalid");
  await publicSend.click();
  await contact.getByRole("alert").getByText("Enter a valid email address.").waitFor();
  await contact.getByLabel("Email address", { exact: true }).fill("Visitor@Example.test");
  await publicSend.click();
  await contact.getByRole("alert").getByText("Write a message before sending.").waitFor();
  await publicMessage.fill('Can Shiftbook help our café?\n<script>alert("hello")</script>');
  for (const width of [1440, 390, 320]) {
    await visitor.setViewportSize({ width, height: 1100 });
    assert(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await contact.screenshot({ path: join(tmpdir(), `shiftbook-public-contact-${width}.png`) });
  }
  const attemptsBefore = fixture.contactAttempts(), deliveredBefore = fixture.sentContactEmails().length;
  fixture.failNextContactEmail();
  await publicSend.click();
  await contact.getByRole("alert").getByText(/We couldn’t send your message/).waitFor();
  assert.match(await publicMessage.inputValue(), /help our café/);
  assert.equal(await contact.getByLabel("Your name").inputValue(), "Taylor <visitor>");
  await publicSend.click();
  await contact.getByRole("alert").getByText(/Please wait before sending another message/).waitFor();
  assert.equal(fixture.contactAttempts(), attemptsBefore + 1);
  await fixture.resetPublicContactCooldown();
  await publicSend.click();
  await contact.getByRole("status").getByText("Thanks, we’ve received your message.").waitFor();
  await contact.getByRole("status").getByText("We’ll reply to visitor@example.test.").waitFor();
  assert.equal(fixture.sentContactEmails().length, deliveredBefore + 1);
  const publicContactEmail = fixture.sentContactEmails().at(-1);
  assert.deepEqual(publicContactEmail.to, ["mason.shiftbook@outlook.com"]);
  assert.equal(publicContactEmail.reply_to, "visitor@example.test");
  assert.equal(publicContactEmail.subject, "Shiftbook contact · Public website");
  assert.match(publicContactEmail.text, /Source: Public website/);
  assert.match(publicContactEmail.text, /Page: \/#contact/);
  assert(!publicContactEmail.text.includes("Account ID"));
  assert(!publicContactEmail.html.includes("<script>"));
  assert(publicContactEmail.html.includes("Taylor &lt;visitor&gt;"));
  await visitor.close();
  console.log("PASS public contact: below pricing, anonymous WhatsApp/form, inline validation, 320px layout, failed-send retention, cooldown, and fixture delivery with public source and Reply-To.");
} catch (error) {
  if (browser) {
    for (const [i, context] of browser.contexts().entries()) {
      const page = context.pages()[0];
      if (page) await page.screenshot({ path: join(tmpdir(), `shiftbook-account-failure-${i}.png`), fullPage: true }).catch(() => {});
    }
  }
  throw error;
} finally {
  await browser?.close();
  if (next && next.exitCode === null) {
    const closed = once(next, "exit");
    next.kill("SIGTERM");
    await closed;
  }
  await fixture.close();
  await rm(app, { recursive: true, force: true });
}
