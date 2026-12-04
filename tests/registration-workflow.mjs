import assert from "node:assert/strict";
import Stripe from "stripe";

export async function verifyRegistration(page, fixture, base) {
  await page.route("https://checkout.stripe.com/**", route => route.fulfill({ contentType: "text/html", body: "<h1>Stripe sandbox fixture</h1>" }));
  await page.goto(base);
  await page.getByRole("link", { name: "Pricing", exact: true }).click();
  const pricing = page.locator("#pricing");
  assert(!/free trial|credit card required/i.test(await pricing.innerText()));
  await pricing.getByRole("link", { name: "Register your venue" }).click();
  await page.waitForURL("**/account/register");
  await page.getByLabel("Venue name").fill("Sample Café");
  await page.getByLabel("Contact email").fill("owner@example.test");
  await page.getByRole("radio", { name: /Annual/ }).check();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.waitForURL("https://checkout.stripe.com/**");
  const annual = fixture.stripeSessions().at(-1);
  assert.equal(annual.amount_total,18000);
  assert.equal(annual.request["allowed_payment_method_types[0]"],"card");
  assert.equal(annual.request["subscription_data[trial_period_days]"],undefined);
  assert.equal(annual.request["automatic_tax[enabled]"],"false");
  assert.equal((await fixture.paidRegistrations()).length,0);
  // Cancel, change billing, and ensure the original session cannot still be paid.
  await page.goto(annual.cancel_url);
  await page.getByRole("status").getByText(/Checkout was cancelled/).waitFor();
  await page.getByLabel("Venue name").fill("Sample Café");
  await page.getByLabel("Contact email").fill("owner@example.test");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.waitForURL("https://checkout.stripe.com/**");
  const monthly = fixture.stripeSessions().at(-1);
  assert.equal(monthly.amount_total,2000);
  assert.equal(annual.status,"expired");
  assert.equal(fixture.stripeSessions().length,2);
  const paid = fixture.payCheckout(monthly.id);
  const payload = JSON.stringify({ id: "evt_fixture_paid", type: "checkout.session.completed", created: Math.floor(Date.now()/1000), data: { object: paid } });
  const stripe = new Stripe("sk_test_fixture");
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: fixture.env.STRIPE_WEBHOOK_SECRET });
  const deliver = header => page.request.post(base+"/api/stripe/webhook",{headers:{"content-type":"application/json","stripe-signature":header},data:payload});
  assert.equal((await deliver("invalid")).status(),400);
  assert.equal((await deliver(signature)).status(),200);
  assert.equal((await deliver(signature)).status(),200);
  assert.equal((await fixture.paidRegistrations()).length,1);
  // A redirect parameter without the original browser proof reveals no registration.
  const outsider = await page.context().browser().newContext();
  try {
    const otherPage = await outsider.newPage();
    await otherPage.goto(paid.success_url);
    await otherPage.getByRole("heading",{name:"Check your payment."}).waitFor();
    assert(!(await otherPage.locator("main").innerText()).includes("owner@example.test"));
  } finally {await outsider.close();}
  await page.goto(paid.success_url);
  await page.getByRole("heading", { name: "Payment received." }).waitFor();
  await page.goto(base+"/account/register");
  await page.getByLabel("Venue name").fill("Sample Café");
  await page.getByLabel("Contact email").fill("owner@example.test");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.getByRole("alert").getByText(/already been received/).waitFor();
  assert.equal(fixture.stripeSessions().length,2);
  await page.goto(paid.success_url);
  await page.getByRole("link", { name: "Explore the sample workspace" }).click();
  await page.waitForURL("**/preview/admin");
}
