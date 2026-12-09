import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import { contactWhatsAppUrl, validateContactInput } from "../src/lib/contact.ts";
import { contactEmailContent } from "../src/lib/contact-email-content.ts";
import { testDatabase, workplace, roleQuery } from "./kiosk-db.mjs";

test("contact messages validate identity only for a public form and bound message size", () => {
  assert.equal(validateContactInput({ message: "Hello" }), undefined);
  assert.equal(validateContactInput({ message: "Hello" }, true).field, "name");
  assert.equal(validateContactInput({ name: "Alex", email: "invalid", message: "Hello" }, true).field, "email");
  assert.equal(validateContactInput({ name: "Alex", email: { forged: true }, message: "Hello" }, true).field, "email");
  assert.equal(validateContactInput({ name: "Alex", email: "alex@example.test", message: "Hello" }, true), undefined);
  for (const input of [undefined, null, {}, { message: "   " }, { message: "x".repeat(5001) }])
    assert.equal(validateContactInput(input).field, "message");
  assert.equal(validateContactInput({ message: "x".repeat(5000) }), undefined);
});

test("WhatsApp links encode the signed-in introduction for the specified business number", () => {
  const url = new URL(contactWhatsAppUrl("Wattle & Lane Café", "Alex"));
  assert.equal(url.origin, "https://wa.me");
  assert.equal(url.pathname, "/61459835820");
  assert.match(url.searchParams.get("text"), /I'm Alex from Wattle & Lane Café/);
  assert.match(new URL(contactWhatsAppUrl()).searchParams.get("text"), /ask about Shiftbook/);
});

test("contact emails identify their source, support replies, and escape sender/message HTML", () => {
  const context = {
    source: "admin-dashboard", page: "/workspace/test/admin?view=contact",
    sender: { name: "Alex <admin>", email: "alex@example.test" }, userId: "account-id",
    venue: { id: "venue-id", name: "Wattle & Lane" },
  };
  const content = contactEmailContent(context, '<script>alert("x")</script>\nSecond line');
  assert.equal(content.reply_to, "alex@example.test");
  assert.match(content.subject, /Admin dashboard/);
  for (const detail of ["Alex <admin>", "alex@example.test", "Wattle & Lane", "account-id", "venue-id", "Source: Admin dashboard"])
    assert(content.text.includes(detail));
  assert(!content.html.includes("<script>"));
  assert(content.html.includes("&lt;script&gt;"));
  assert(content.html.includes("Wattle &amp; Lane"));
  const publicContent = contactEmailContent({ ...context, source: "public-site", page: "/contact", userId: undefined, venue: undefined }, "Hello");
  assert.match(publicContent.text, /Source: Public website/);
  assert(!publicContent.text.includes("Account ID"));
  assert(!publicContent.text.includes("Venue ID"));
});

let db;
before(async () => {
  db = await testDatabase();
  await db.exec(await readFile(new URL("../supabase/migrations/20261209000100_public_contact_email.sql", import.meta.url), "utf8"));
});
after(async () => { await db?.close(); });

test("public contact limits are service-only, shared across sources per email, and bound source attempts", async () => {
  const key = n => n.toString(16).padStart(64, "0");
  const reserve = async (source, email, role = "service_role") =>
    (await roleQuery(db, role, null, "select public.reserve_public_contact_email($1,$2) as allowed", [key(source), key(email)]))[0].allowed;
  for (const role of ["anon", "authenticated"]) await assert.rejects(reserve(1, 2, role), { code: "42501" });
  for (const role of ["anon", "authenticated", "service_role"])
    await assert.rejects(roleQuery(db, role, null, "select * from timesheet_private.public_contact_email_limits"), { code: "42501" });
  await assert.rejects(roleQuery(db, "service_role", null, "select public.reserve_public_contact_email('invalid',$1)", [key(2)]), { code: "22023" });
  assert.equal(await reserve(1, 2), true);
  assert.equal(await reserve(1, 2), false);
  assert.equal(await reserve(3, 2), false);
  await db.query("update timesheet_private.public_contact_email_limits set started_at=clock_timestamp()-interval '61 seconds' where key=$1", ["email:" + key(2)]);
  assert.equal(await reserve(3, 2), true);
  for (let i = 0; i < 10; i++) assert.equal(await reserve(4, 100 + i), true);
  assert.equal(await reserve(4, 110), false);
  await db.query("update timesheet_private.public_contact_email_limits set started_at=clock_timestamp()-interval '61 minutes' where key=$1", ["source:" + key(4)]);
  assert.equal(await reserve(4, 110), true);
  await db.query("update timesheet_private.public_contact_email_limits set started_at=clock_timestamp()-interval '2 days' where key=$1", ["email:" + key(100)]);
  assert.equal(await reserve(5, 200), true);
  assert.equal((await db.query("select count(*)::int as n from timesheet_private.public_contact_email_limits where key=$1", ["email:" + key(100)])).rows[0].n, 0);
});

test("contact email reservations require an active administrator and share a cooldown across venues", async () => {
  const f = await workplace(db), other = await workplace(db);
  const reserve = async (uid, org = f.org, role = "authenticated") =>
    (await roleQuery(db, role, uid, "select public.reserve_contact_email($1) as allowed", [org]))[0].allowed;
  for (const [uid, role] of [[null, "anon"], [null, "service_role"], [f.worker, "authenticated"], [other.admin, "authenticated"]])
    await assert.rejects(reserve(uid, f.org, role), { code: "42501" });
  for (const role of ["anon", "authenticated", "service_role"])
    await assert.rejects(roleQuery(db, role, f.admin, "select * from timesheet_private.contact_email_limits"), { code: "42501" });
  assert.equal(await reserve(f.admin), true);
  assert.equal(await reserve(f.admin), false);
  await db.query("insert into organisation_memberships(organisation_id,user_id,role) values($1,$2,'admin')", [other.org, f.admin]);
  assert.equal(await reserve(f.admin, other.org), false);
  await db.query("update timesheet_private.contact_email_limits set requested_at=clock_timestamp()-interval '61 seconds' where user_id=$1", [f.admin]);
  assert.equal(await reserve(f.admin, other.org), true);
  await db.query("update organisation_memberships set active=false where organisation_id=$1 and user_id=$2", [f.org, f.admin]);
  await assert.rejects(reserve(f.admin), { code: "42501" });
});
