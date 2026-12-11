import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import Stripe from "stripe";
import { BillingPriceValidationError, checkoutParameters, checkoutTotalMatches, paidCheckoutMatches, validateBillingPrice } from "../src/lib/billing.ts";
import { testDatabase, workplace, roleQuery } from "./kiosk-db.mjs";

const registration = { id: randomUUID(), plan: "annual", contact_email: "owner@example.test", venue_name: "Test Café", checkout_id: "cs_test_example", attempt_id: randomUUID(), paid_at: null };
const price = { id: "price_annual", active: true, currency: "aud", unit_amount: 27000, type: "recurring", recurring: { interval: "year", interval_count: 1, usage_type: "licensed" }, tax_behavior: "inclusive" };

test("checkout charges the fixed annual total immediately, without trial, tax additions, seat counts or currency conversion", () => {
  const params = checkoutParameters(registration, price.id, "https://www.shiftbook.com.au");
  assert.equal(params.mode, "subscription");
  assert.deepEqual(params.line_items, [{ price: price.id, quantity: 1 }]);
  assert.deepEqual(params.automatic_tax, { enabled: false });
  assert.deepEqual(params.adaptive_pricing, { enabled: false });
  assert.equal(params.subscription_data.trial_period_days, undefined);
  assert.equal(params.subscription_data.metadata.registration_id, registration.id);
  assert(params.success_url.startsWith("https://www.shiftbook.com.au/account/register/complete"));
  validateBillingPrice(price, "annual");
  for (const change of [{ unit_amount: 18000 }, { unit_amount: 1500 }, { currency: "usd" }, { active: false }, { recurring: { interval: "month", interval_count: 12 } }])
    assert.throws(() => validateBillingPrice({ ...price, ...change }, "annual"));
  validateBillingPrice({ ...price, active: false }, "annual", false);
});

test("payment confirmation requires a canonical paid session, the exact registration, price and total", () => {
  const session = { id: registration.checkout_id, mode: "subscription", client_reference_id: registration.id,
    metadata: { application: "shiftbook", registration_id: registration.id }, status: "complete", payment_status: "paid",
    currency: "aud", amount_total: 27000, line_items: { data: [{ price, quantity: 1 }] } };
  assert(paidCheckoutMatches(session, registration, price.id));
  for (const change of [{ id: "cs_test_someone_else" }, { client_reference_id: randomUUID() }, { status: "open" }, { payment_status: "unpaid" },
    { amount_total: 18000 }, { amount_total: 1500 }, { currency: "usd" }, { metadata: {} }, { line_items: { data: [{ price, quantity: 2 }] } }])
    assert(!paidCheckoutMatches({ ...session, ...change }, registration, price.id));
});

test("monthly billing accepts AUD $30 and rejects the previous amount", () => {
  const monthlyPrice = { ...price, id: "price_monthly", unit_amount: 3000,
    recurring: { ...price.recurring, interval: "month" } };
  validateBillingPrice(monthlyPrice, "monthly");
  assert.throws(() => validateBillingPrice({ ...monthlyPrice, unit_amount: 2000 }, "monthly"));
  const monthlyRegistration = { ...registration, plan: "monthly" };
  const session = { id: registration.checkout_id, mode: "subscription", client_reference_id: registration.id,
    metadata: { application: "shiftbook", registration_id: registration.id }, status: "complete", payment_status: "paid",
    currency: "aud", amount_total: 3000, line_items: { data: [{ price: monthlyPrice, quantity: 1 }] } };
  assert(paidCheckoutMatches(session, monthlyRegistration, monthlyPrice.id));
  assert(!paidCheckoutMatches({ ...session, amount_total: 2000 }, monthlyRegistration, monthlyPrice.id));
});

test("price validation identifies configuration mismatches without exposing the price object", () => {
  assert.throws(() => validateBillingPrice({ ...price, unit_amount: 18000, currency: "usd" }, "annual"), error => {
    assert(error instanceof BillingPriceValidationError);
    assert.deepEqual(error.issues, ["currency", "amount"]);
    assert.equal(error.price, undefined);
    return true;
  });
});

test("no-tax checkout accepts every price tax behaviour and requires the exact advertised total before payment", () => {
  for (const plan of ["monthly", "annual"]) {
    const amount = plan === "monthly" ? 3000 : 27000;
    for (const tax_behavior of ["inclusive", "exclusive", "unspecified"]) {
      validateBillingPrice({ ...price, unit_amount: amount, tax_behavior,
        recurring: { ...price.recurring, interval: plan === "monthly" ? "month" : "year" } }, plan);
    }
    const session = { mode: "subscription", currency: "aud", amount_total: amount };
    assert(checkoutTotalMatches(session, plan));
    for (const change of [{ amount_total: amount * 1.1 }, { amount_total: null }, { amount_total: amount - 1 }, { currency: "usd" }, { mode: "payment" }])
      assert(!checkoutTotalMatches({ ...session, ...change }, plan));
    const params = checkoutParameters({ ...registration, plan }, price.id, "https://www.shiftbook.com.au");
    assert.deepEqual(params.automatic_tax, { enabled: false });
    assert.equal(params.subscription_data.default_tax_rates, undefined);
    assert(params.line_items.every(item => item.tax_rates === undefined && item.dynamic_tax_rates === undefined));
  }
});

test("Stripe signatures reject tampered bodies and wrong endpoint secrets", () => {
  const stripe = new Stripe("sk_test_fixture");
  const payload = JSON.stringify({ id: "evt_fixture", type: "checkout.session.completed", data: { object: {} } });
  const secret = "whsec_fixture";
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.equal(stripe.webhooks.constructEvent(payload, header, secret).id, "evt_fixture");
  assert.throws(() => stripe.webhooks.constructEvent(payload + " ", header, secret));
  assert.throws(() => stripe.webhooks.constructEvent(payload, header, "whsec_wrong"));
});

test("paid registrations are private, retry-safe, isolated by browser proof, and linked only to a verified venue administrator", async () => {
  const db = await testDatabase();
  try {
    await db.exec(await readFile(new URL("../supabase/migrations/20261204000100_venue_billing.sql", import.meta.url), "utf8"));
    const proof = "a".repeat(64), source = "b".repeat(64), lease = randomUUID();
    const begin = async (access = proof, lock = lease, name = "Test Café", key = source) => (await roleQuery(db, "service_role", null,
      "select public.begin_venue_registration($1,'owner@example.test',$2,$3,'annual',$4) as r", [name,key,access,lock]))[0].r;
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const table of ["venue_registrations", "venue_checkout_limits", "stripe_events"])
        await assert.rejects(roleQuery(db,role,null,"select * from timesheet_private."+table), { code: "42501" });
    }
    for (const role of ["anon", "authenticated"])
      await assert.rejects(roleQuery(db,role,null,"select public.begin_venue_registration('Café','owner@example.test',$1,$2,'annual',$3)",[source,proof,lease]),{code:"42501"});
    const record = await begin();
    assert.equal(record.plan,"annual");
    assert.equal((await begin()).error,"busy");
    assert.equal((await begin("c".repeat(64))).error,"existing");
    await assert.rejects(roleQuery(db,"service_role",null,"select public.finish_venue_checkout($1,$2,$3,'cs_test_fixture')",[record.id,proof,randomUUID()]));
    await roleQuery(db,"service_role",null,"select public.finish_venue_checkout($1,$2,$3,'cs_test_fixture')",[record.id,proof,lease]);
    const resumed = await begin();
    assert.equal(resumed.id,record.id);
    assert.equal(resumed.checkout_id,"cs_test_fixture");
    assert.equal(resumed.attempt_id,record.attempt_id);
    const lookup = async access => (await roleQuery(db,"service_role",null,"select public.venue_registration_for_checkout('cs_test_fixture',$1) as r",[access]))[0].r;
    assert.equal(await lookup("c".repeat(64)),null);
    assert.equal((await lookup(proof)).id,record.id);
    const write = async (state,event,time="2026-12-04T02:00:00Z",checkout="cs_test_fixture",version) => {
      const current = (await db.query("select version from timesheet_private.venue_registrations where id=$1",[record.id])).rows[0].version;
      return (await roleQuery(db,"service_role",null,
        "select public.record_venue_subscription($1,$2,'cus_fixture','sub_fixture','annual',$3,'2027-12-04',false,$4,$5,$6) as saved",[record.id,checkout,state,event,time,version??current]))[0].saved;
    };
    await assert.rejects(write("active","evt_wrong",undefined,"cs_test_wrong"));
    assert.equal(await write("active","evt_paid"),true);
    assert.equal(await write("active","evt_paid"),false);
    await assert.rejects(write("past_due","evt_racing","2026-12-04T02:00:00Z","cs_test_fixture",0));
    assert.equal((await db.query("select count(*)::int n from timesheet_private.stripe_events where id='evt_racing'")).rows[0].n,0);
    assert.equal((await begin()).error,"paid");
    assert.equal((await db.query("select count(*)::int n from timesheet_private.venue_registrations where paid_at is not null")).rows[0].n,1);
    const f = await workplace(db), other = await workplace(db);
    await assert.rejects(roleQuery(db,"service_role",null,"select public.link_paid_venue_registration($1,$2)",[record.id,f.org]));
    await db.query("update auth.users set email='owner@example.test',email_confirmed_at=now() where id=$1",[f.admin]);
    await roleQuery(db,"service_role",null,"select public.link_paid_venue_registration($1,$2)",[record.id,f.org]);
    for (const uid of [f.worker,other.admin])
      await assert.rejects(roleQuery(db,"authenticated",uid,"select public.venue_billing($1)",[f.org]),{code:"42501"});
    const billing = (await roleQuery(db,"authenticated",f.admin,"select public.venue_billing($1) as b",[f.org]))[0].b;
    assert.equal(billing.customer,"cus_fixture");
    assert.equal(billing.status,"active");
    assert.equal(await write("past_due","evt_overdue","2026-12-04T03:00:00Z"),true);
    assert.equal(await write("active","evt_old","2026-12-04T02:30:00Z"),false);
    assert.equal(await write("canceled","evt_cancel","2026-12-04T04:00:00Z"),true);
    assert.equal(await write("active","evt_race","2026-12-04T04:00:00Z"),false);
    assert.equal(await write("active",null,null),false);
    assert.equal((await db.query("select subscription_status from timesheet_private.venue_registrations where id=$1",[record.id])).rows[0].subscription_status,"canceled");
    // Failed creation with no returned session rotates the attempt after lease expiry.
    const failed = await begin(proof,randomUUID(),"Another café","d".repeat(64));
    await db.query("update timesheet_private.venue_registrations set lease_until=now()-interval '1 second' where id=$1",[failed.id]);
    const retried = await begin(proof,randomUUID(),"Another café","d".repeat(64));
    assert.notEqual(retried.attempt_id,failed.attempt_id);
    for (let i=0;i<22;i++) await begin(proof,randomUUID(),"Rate Café","e".repeat(64));
    assert.equal((await begin(proof,randomUUID(),"Rate Café","e".repeat(64))).error,"rate");
  } finally { await db.close(); }
});
