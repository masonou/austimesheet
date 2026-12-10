import assert from "node:assert/strict";
import Stripe from "stripe";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac, randomUUID } from "node:crypto";

export async function verifyRegistration(page, fixture, base) {
  const password = "NewOwnerPassword!2026";
  const codeFor = email => fixture.sentOwnerEmails().findLast(message => message.to[0] === email).text.match(/\b\d{6}\b/)[0];
  async function create(p, email) {
    await p.getByLabel("Full name").fill("New Owner");
    await p.getByLabel("Email address", { exact: true }).fill(email);
    await p.getByLabel("Password", {exact: true}).fill(password);
    await p.getByRole("button", {name:"Create account"}).click();
    await p.getByRole("heading", {name:"Verify your email."}).waitFor();
  }
  async function verify(p, code) {
    await p.getByLabel("Verification code").fill(code);
    await p.getByRole("button", {name:"Verify email", exact:true}).click();
  }

  const configurationContext = await page.context().browser().newContext();
  try {
    const configPage = await configurationContext.newPage();
    fixture.setOwnerCodeLength(8);
    await configPage.goto(base + "/account/register");
    await create(configPage, "otp-settings@example.test");
    await configPage.getByRole("alert").filter({hasText:"Supabase Email OTP length must be set to 6 digits"}).waitFor();
    assert.equal(fixture.sentOwnerEmails().length, 0);
  } finally {
    fixture.setOwnerCodeLength(6);
    await configurationContext.close();
  }

  const returningContext = await page.context().browser().newContext();
  try {
    const returning = await returningContext.newPage();
    await returning.goto(base + "/account/register");
    await returning.getByLabel("Full name").fill("Returning owner");
    await returning.getByLabel("Email address", {exact:true}).fill(fixture.existingEmail);
    await returning.getByLabel("Password", {exact:true}).fill("DifferentPassword!2026");
    await returning.getByRole("button", {name:"Create account"}).click();
    await returning.getByRole("alert").filter({hasText:"couldn’t start email verification"}).waitFor();
    assert.equal(await returning.getByLabel("Verification code").count(), 0);
    assert.equal(fixture.sentOwnerEmails().length, 0);
    assert(!(await returningContext.cookies()).some(c => c.name === "shiftbook-pending-signup"));

    // Older builds stored a signed continuation with an unrelated random user ID.
    const payload = Buffer.from(JSON.stringify({email:fixture.existingEmail,userId:randomUUID(),sentAt:Date.now()})).toString("base64url");
    const mac = createHmac("sha256",fixture.env.SUPABASE_SECRET_KEY).update("owner-signup:"+payload).digest("base64url");
    await returningContext.addCookies([{name:"shiftbook-pending-signup",value:payload+"."+mac,url:base,httpOnly:true,sameSite:"Lax"}]);
    await returning.reload();
    await returning.getByRole("alert").filter({hasText:"couldn’t start email verification"}).waitFor();
    assert.equal(await returning.getByLabel("Verification code").count(), 0);
    await returning.getByRole("link",{name:"Log in",exact:true}).click();
    await returning.getByLabel("Work email").fill(fixture.existingEmail);
    await returning.getByLabel("Password",{exact:true}).fill(fixture.password);
    await returning.getByRole("button",{name:"Sign in",exact:true}).click();
    await returning.getByRole("heading",{name:"Set up your venue."}).waitFor();
  } finally { await returningContext.close(); }

  async function assertCompactLayout(p) {
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const size = await p.getByRole("heading", {level:1}).evaluate(node => parseFloat(getComputedStyle(node).fontSize));
    assert(size >= 28 && size <= 36, `Unexpected onboarding heading size ${size}px`);
  }

  for (const entry of ["monthly", null, "annual"]) {
    const context = entry === "annual" ? null : await page.context().browser().newContext({viewport: {width:390,height:844}, timezoneId:"Australia/Adelaide"});
    const p = context ? await context.newPage() : page;
    const email = (entry ?? "generic") + "-owner@example.test";
    await p.goto(base);
    await p.waitForLoadState("networkidle");
    if (entry) {
      const pricing = p.locator("#pricing");
      await pricing.getByRole("radio", {name: entry === "monthly" ? "Monthly" : /Annually/}).check();
      await pricing.getByRole("button", {name:"Get started", exact:true}).click();
    } else {
      await p.locator("header").getByRole("link", {name:"Get started", exact:true}).click();
    }
    await p.getByRole("heading",{name:"Create your account."}).waitFor();
    await p.waitForLoadState("networkidle");
    assert.equal(await p.locator('input[type="hidden"][name="plan"]').inputValue(), entry ?? "");
    await assertCompactLayout(p);
    await p.getByLabel("Full name").fill("New Owner");
    await p.reload();
    assert.equal(await p.getByLabel("Full name").inputValue(), "New Owner");
    await p.getByRole("button",{name:"Show password"}).click();
    assert.equal(await p.getByLabel("Password",{exact:true}).getAttribute("type"), "text");
    if (entry === "annual") {
      await create(p, "typo@example.test");
      await p.getByRole("link", {name:"Correct email address"}).click();
      assert.equal(await p.getByLabel("Email address",{exact:true}).inputValue(),"typo@example.test");
    }
    await create(p, email);
    await p.reload();
    assert(await p.getByText(email,{exact:true}).isVisible());
    await assertCompactLayout(p);
    if (entry === "annual") {
      await p.goto(base + "/account/register/complete?session_id=cs_test_forged");
      await p.getByRole("heading",{name:"Verify your email."}).waitFor();
      const original = codeFor(email);
      await verify(p, original === "000000" ? "111111" : "000000");
      await p.getByRole("alert").filter({hasText:"incorrect or has expired"}).waitFor();
      fixture.expireOwnerCode(email);
      await verify(p, original);
      await p.getByRole("alert").filter({hasText:"incorrect or has expired"}).waitFor();
      assert(await p.getByRole("button",{name:/Resend code in/}).isDisabled());
      // Resume on a new browser with the original password and request a fresh code.
      await p.context().clearCookies();
      await p.goto(base + "/account/sign-in");
      await p.getByLabel("Work email").fill(email);
      await p.getByLabel("Password",{exact:true}).fill(password);
      await p.getByRole("button",{name:"Sign in",exact:true}).click();
      await p.getByRole("button",{name:"Resend code",exact:true}).click();
      await p.getByRole("alert").filter({hasText:"wait before requesting another code"}).waitFor();
      await fixture.resetOwnerEmailCooldown();
      await p.getByRole("button",{name:"Resend code",exact:true}).click();
      await p.getByRole("status").filter({hasText:"new code"}).waitFor();
    }
    await verify(p, codeFor(email));
    await p.getByRole("heading",{name:"Set up your venue."}).waitFor();
    const radios = p.getByRole("radio");
    assert.equal(await radios.nth(0).isChecked(), entry === "monthly");
    assert.equal(await radios.nth(1).isChecked(), entry === "annual");
    await assertCompactLayout(p);
    const group = p.getByRole("group", {name:"Choose your billing"});
    const cards = group.locator("label");
    const monthlyCard = cards.filter({hasText:"Billed monthly"});
    const yearlyCard = cards.filter({hasText:"Save $90 a year"});
    assert(await yearlyCard.getByText("Equivalent to $22.50/month",{exact:false}).isVisible());
    assert(await yearlyCard.getByText("Save 25%",{exact:true}).isVisible());
    assert(!(await group.innerText()).includes("$360"));
    if (entry === "annual") {
      const original = p.viewportSize();
      for (const width of [1280, 768, 390, 320]) {
        await p.setViewportSize({width, height:1000});
        await assertCompactLayout(p);
        const first = await cards.nth(0).boundingBox(), second = await cards.nth(1).boundingBox();
        assert(Math.abs(first.width - second.width) < 1);
        assert(Math.abs(first.height - second.height) < 1 || width <= 520);
        if (width > 520) assert.equal(first.y, second.y);
        else assert(second.y >= first.y + first.height);
        assert(await yearlyCard.getByText("Save 25%",{exact:true}).isVisible());
        if (width === 1280 || width === 320)
          await p.screenshot({path:join(tmpdir(), `shiftbook-venue-${width}.png`),fullPage:true});
      }
      await p.setViewportSize(original);
      await p.getByLabel("Venue name").fill("Selection draft");
      const zone = await p.getByLabel("Venue timezone").inputValue();
      await monthlyCard.getByText("Billed monthly",{exact:true}).click();
      assert(await radios.nth(0).isChecked());
      await p.getByText("$30 AUD billed monthly. Payment details on the next step.",{exact:true}).waitFor();
      assert(await yearlyCard.getByText("Save 25%",{exact:true}).isVisible());
      await radios.nth(0).focus();
      await p.keyboard.press("ArrowRight");
      assert(await radios.nth(1).isChecked());
      await p.getByText("$270 AUD billed annually. Payment details on the next step.",{exact:true}).waitFor();
      assert(await cards.nth(1).evaluate(node => getComputedStyle(node).outlineStyle !== "none"));
      assert.equal(await p.getByLabel("Venue name").inputValue(),"Selection draft");
      assert.equal(await p.getByLabel("Venue timezone").inputValue(),zone);
    }
    if (context) {
      await p.waitForFunction(() => document.querySelector("#venue-timezone")?.value === "Australia/Adelaide");
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (!entry) {
        await p.getByLabel("Venue name").fill("Saved venue draft");
        await p.getByRole("radio",{name:/Yearly/}).check();
        await p.waitForLoadState("networkidle");
        const fresh = await p.context().browser().newContext();
        try {
          const returning = await fresh.newPage();
          await returning.goto(base + "/account/sign-in");
          await returning.getByLabel("Work email").fill(email);
          await returning.getByLabel("Password",{exact:true}).fill(password);
          await returning.getByRole("button",{name:"Sign in",exact:true}).click();
          await returning.getByRole("heading",{name:"Set up your venue."}).waitFor();
          assert.equal(await returning.getByLabel("Venue name").inputValue(),"Saved venue draft");
          assert(await returning.getByRole("radio",{name:/Yearly/}).isChecked());
          assert.equal(await returning.getByLabel("Venue timezone").inputValue(),"Australia/Adelaide");
        } finally { await fresh.close(); }
      }
      await context.close();
    }
  }

  await page.route("https://checkout.stripe.com/**", route => route.fulfill({ contentType:"text/html", body:"<h1>Checkout fixture</h1>" }));
  await page.route("https://billing.stripe.com/**", route => route.fulfill({ contentType:"text/html", body:"<h1>Billing fixture</h1>" }));
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Venue name").fill("Original Café");
  await page.getByLabel("Venue timezone").selectOption("Australia/Sydney");
  assert.match(decodeURIComponent((await page.context().cookies()).find(c => c.name.startsWith("shiftbook-venue-"))?.value ?? ""), /Original Café/);
  await page.reload();
  assert.equal(await page.getByLabel("Venue name").inputValue(),"Original Café");
  const checkout = async () => {
    await page.getByRole("button",{name:"Continue to payment"}).click();
    await page.waitForURL("https://checkout.stripe.com/**");
    return fixture.stripeSessions().at(-1);
  };
  // A stale configured price fails before a lease; provider failures after
  // acquiring one release it. Both paths must allow an immediate retry.
  const attemptFailure = async () => {
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await page.getByRole("alert").filter({ hasText: "We couldn’t open checkout" }).waitFor();
    await page.getByRole("button", { name: "Continue to payment" }).waitFor();
    assert.equal(fixture.stripeSessions().length, 0);
  };
  fixture.setStripePriceAmount("annual", 18000);
  await attemptFailure();
  assert.equal(fixture.stripeCustomers().length, 0);
  fixture.setStripePriceAmount("annual", 27000);
  fixture.failNextCheckouts(2);
  await attemptFailure();
  await attemptFailure();
  assert.equal(fixture.stripeCustomers().length, 1);
  const annual = await checkout();
  assert.equal(annual.amount_total,27000);
  assert.deepEqual(fixture.stripeCustomers(), [{ id: annual.customer, email: "annual-owner@example.test" }]);
  assert.equal(annual.customer_email, undefined);
  assert.equal(annual.request["subscription_data[trial_period_days]"],undefined);
  await page.goto(annual.success_url);
  await page.getByRole("heading",{name:"Set up your venue."}).waitFor();
  assert.equal((await checkout()).id, annual.id);
  await page.goto(annual.cancel_url);
  await page.getByRole("status").filter({hasText:"Checkout was cancelled"}).waitFor();
  assert.equal(await page.getByLabel("Venue timezone").inputValue(),"Australia/Sydney");
  await page.getByLabel("Venue name").fill("Sample Café");
  await page.getByRole("radio",{name:/Monthly/}).check();
  const monthly = await checkout();
  assert.equal(monthly.amount_total,3000);
  assert.equal(monthly.customer, annual.customer);
  assert.equal(fixture.stripeCustomers().length, 1);
  assert.equal(monthly.client_reference_id,annual.client_reference_id);
  assert.equal(annual.status,"expired");
  assert.equal((await fixture.paidRegistrations()).length,0);
  const paid = fixture.payCheckout(monthly.id);
  await page.goto(base + "/workspace");
  await page.getByRole("heading",{name:"Confirming your payment."}).waitFor();
  await assertCompactLayout(page);
  await page.reload();
  assert.equal((await fixture.paidRegistrations()).length,0);
  const payload=JSON.stringify({id:"evt_fixture_paid",type:"checkout.session.completed",created:Math.floor(Date.now()/1000),data:{object:paid}});
  const signature=new Stripe("sk_test_fixture").webhooks.generateTestHeaderString({payload,secret:fixture.env.STRIPE_WEBHOOK_SECRET});
  const deliver=header=>page.request.post(base+"/api/stripe/webhook",{headers:{"content-type":"application/json","stripe-signature":header},data:payload});
  assert.equal((await deliver("invalid")).status(),400);
  assert.equal((await deliver(signature)).status(),200);
  assert.equal((await deliver(signature)).status(),200);
  const registrations=await fixture.paidRegistrations();
  assert.equal(registrations.length,1);
  assert.equal(registrations[0].timezone,"Australia/Sydney");
  const org=registrations[0].organisation_id;
  await page.waitForURL(`**/workspace/${org}/admin?welcome=1`);
  await page.getByRole("complementary",{name:"Venue setup tutorial"}).waitFor();
  await page.goto(base+"/account/register");
  await page.waitForURL(`**/workspace/${org}/admin`);
  await page.getByRole("complementary",{name:"Venue setup tutorial"}).waitFor();
  await page.reload();
  await page.getByRole("complementary",{name:"Venue setup tutorial"}).waitFor();
  const outsider=await page.context().browser().newContext();
  try {
    const other=await outsider.newPage();
    await other.goto(paid.success_url);
    await other.waitForURL("**/account/sign-in?next=register");
    await other.getByLabel("Work email").fill("annual-owner@example.test");
    await other.getByLabel("Password",{exact:true}).fill(password);
    await other.getByRole("button",{name:"Sign in",exact:true}).click();
    await other.waitForURL(`**/workspace/${org}/admin`);
    await other.getByRole("complementary",{name:"Venue setup tutorial"}).waitFor();
    await fixture.addOwnerSetupEmployee(org);
    await other.reload();
    await other.getByRole("complementary",{name:"Venue setup tutorial"}).waitFor();
    await fixture.activateOwnerSetupKiosk(org);
    await other.reload();
    const tutorial = other.getByRole("complementary",{name:"Venue setup tutorial"});
    await tutorial.getByText("2 of 8 complete",{exact:true}).waitFor();
    assert(await tutorial.getByText("Add employee",{exact:true}).evaluate(node => getComputedStyle(node).textDecorationLine.includes("line-through")));
    assert(await tutorial.getByText("Set up kiosk",{exact:true}).evaluate(node => getComputedStyle(node).textDecorationLine.includes("line-through")));
    assert(!await tutorial.getByText("Employee clocked in",{exact:true}).evaluate(node => getComputedStyle(node).textDecorationLine.includes("line-through")));
    await tutorial.getByRole("button",{name:/^Venue setup/}).click();
    await tutorial.getByRole("link",{name:/Add employee/}).waitFor({state:"hidden"});
    await other.reload();
    await other.getByRole("complementary",{name:"Venue setup tutorial"}).waitFor();
    assert.equal(await other.getByRole("link",{name:/Add employee/}).count(),0);
    await tutorial.getByRole("button",{name:/^Venue setup/}).click();
    await tutorial.getByRole("link",{name:/Add employee/}).waitFor();
    await tutorial.getByRole("link",{name:/^Add employee/}).click();
    await other.waitForURL(`**/workspace/${org}/admin?view=staff`);
    await tutorial.getByRole("link",{name:"Export report",exact:true}).click();
    await other.waitForURL(`**/workspace/${org}/admin/reports`);
    const download = await other.request.get(base + `/workspace/${org}/admin/reports/export?format=detail`);
    assert.equal(download.status(),200);
    await other.reload();
    await tutorial.getByText("3 of 8 complete",{exact:true}).waitFor();
    await other.setViewportSize({width:390,height:844});
    assert(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await other.screenshot({path:join(tmpdir(),"shiftbook-venue-tutorial.png"),fullPage:true});
    await tutorial.getByRole("button",{name:"Dismiss setup tutorial"}).click();
    const dialog=other.getByRole("dialog",{name:"Dismiss your setup tutorial?"});
    await dialog.getByText(/You won’t see it again/).waitFor();
    await dialog.getByRole("button",{name:"Keep tutorial",exact:true}).click();
    await dialog.waitFor({state:"hidden"});
    await tutorial.getByRole("button",{name:"Dismiss setup tutorial"}).click();
    await dialog.getByRole("button",{name:"Dismiss forever",exact:true}).click();
    await tutorial.waitFor({state:"hidden"});
    await other.reload();
    assert.equal(await other.getByRole("complementary",{name:"Venue setup tutorial"}).count(),0);
  } finally {await outsider.close();}
  assert.equal(fixture.stripeSessions().length,2);
  await page.goto(base+`/workspace/${org}/admin?view=account`);
  await page.getByRole("button",{name:"Manage billing"}).click();
  await page.waitForURL("https://billing.stripe.com/**");
  assert.equal(fixture.portalRequests().at(-1).customer,paid.customer);
  await page.goto(base+`/workspace/${org}/admin?view=account`);
  await page.getByRole("main").getByRole("button",{name:"Sign out",exact:true}).click();
  await page.waitForURL("**/account/sign-in");
  await page.goto(base+"/preview/admin");
  console.log("PASS owner signup, code recovery, all plan entries, cancellation, reuse, delayed webhook and activation.");
}
