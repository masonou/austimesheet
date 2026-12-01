import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { workplace, roleQuery, testDatabase } from "./kiosk-db.mjs";
import { recentPasswordRecovery } from "../src/lib/account-settings.ts";

let db;
before(async () => { db = await testDatabase(); });
after(async () => { await db?.close(); });
const call = (uid, name, args, role = "authenticated") => roleQuery(db, role, uid,
  `select public.${name}(${args.map((_, i) => "$" + (i + 1)).join(",")})`, args);

test("only an active venue administrator can rename their venue, preserving its kiosk URL", async () => {
  const f = await workplace(db), other = await workplace(db);
  const original = (await db.query("select slug from organisations where id=$1", [f.org])).rows[0].slug;
  await call(f.admin, "rename_venue", [f.org, "  River Café  "]);
  assert.deepEqual((await db.query("select name,slug from organisations where id=$1", [f.org])).rows[0],
    { name: "River Café", slug: original });
  for (const [uid, role] of [[f.worker, "authenticated"], [other.admin, "authenticated"], [null, "anon"], [null, "service_role"]])
    await assert.rejects(call(uid, "rename_venue", [f.org, "Wrong venue"], role), { code: "42501" });
  await db.query("update organisation_memberships set active=false where organisation_id=$1 and user_id=$2", [f.org, f.admin]);
  await assert.rejects(call(f.admin, "rename_venue", [f.org, "Inactive"]), { code: "42501" });
  assert.equal((await db.query("select name from organisations where id=$1", [f.org])).rows[0].name, "River Café");
});

test("employees can rename only their own active record in the selected venue", async () => {
  const f = await workplace(db), other = await workplace(db);
  const another = randomUUID();
  await db.query("insert into employees(id,organisation_id,display_name) values($1,$2,'Another person')", [another, f.org]);
  await call(f.worker, "rename_own_employee", [f.org, "  Alex Taylor  "]);
  assert.equal((await db.query("select display_name from employees where id=$1", [f.employee])).rows[0].display_name, "Alex Taylor");
  assert.equal((await db.query("select display_name from employees where id=$1", [another])).rows[0].display_name, "Another person");
  await assert.rejects(call(other.worker, "rename_own_employee", [f.org, "Wrong account"]), { code: "42501" });
  await assert.rejects(call(f.admin, "rename_own_employee", [f.org, "Administrator"]), { code: "42501" });
  await db.query("update employees set active=false where id=$1", [f.employee]);
  await assert.rejects(call(f.worker, "rename_own_employee", [f.org, "Inactive"]), { code: "42501" });
});

test("invalid names are rejected at the database boundary", async () => {
  const f = await workplace(db);
  for (const name of [null, "", "   ", "x".repeat(121)]) {
    await assert.rejects(call(f.admin, "rename_venue", [f.org, name]), /Invalid name/);
    await assert.rejects(call(f.worker, "rename_own_employee", [f.org, name]), /Invalid name/);
  }
});

test("confirmed Auth email changes synchronise linked directory entries and roll back on a conflicting address", async () => {
  const f = await workplace(db);
  await db.query("update auth.users set email='alex@example.test' where id=$1", [f.worker]);
  assert.equal((await db.query("select contact_email from employees where id=$1", [f.employee])).rows[0].contact_email, "alex@example.test");
  await db.query("insert into employees(organisation_id,display_name,contact_email) values($1,'Reserved','reserved@example.test')", [f.org]);
  await assert.rejects(db.query("update auth.users set email='reserved@example.test' where id=$1", [f.worker]), { code: "23505" });
  assert.equal((await db.query("select email from auth.users where id=$1", [f.worker])).rows[0].email, "alex@example.test");
  assert.equal((await db.query("select contact_email from employees where id=$1", [f.employee])).rows[0].contact_email, "alex@example.test");
  await db.query("update auth.users set email='new-alex@example.test' where id=$1", [f.worker]);
  assert.equal((await db.query("select contact_email from employees where id=$1", [f.employee])).rows[0].contact_email, "new-alex@example.test");
});

test("setting a password without the old password requires a recent recovery authentication", () => {
  const now = Date.parse("2026-12-02T10:00:00Z"), timestamp = now / 1000;
  assert(recentPasswordRecovery({ amr: [{ method: "recovery", timestamp }] }, now));
  for (const claims of [undefined, {}, { amr: "recovery" }, { amr: [null] },
    { amr: [{ method: "password", timestamp }] },
    { amr: [{ method: "recovery", timestamp: timestamp - 901 }] },
    { amr: [{ method: "recovery", timestamp: timestamp + 61 }] },
    { amr: [{ method: "recovery", timestamp: String(timestamp) }] }])
    assert(!recentPasswordRecovery(claims, now));
});

test("password reset reservations enforce an account-wide cooldown and cannot target another user", async () => {
  const f = await workplace(db), other = await workplace(db);
  const reserve = async (uid, org = f.org) => (await call(uid, "reserve_password_reset_email", [org]))[0].reserve_password_reset_email;
  assert.equal(await reserve(f.worker), true);
  assert.equal(await reserve(f.worker), false);
  assert.equal(await reserve(f.admin), true);
  await assert.rejects(reserve(other.worker), { code: "42501" });
  await assert.rejects(call(null, "reserve_password_reset_email", [f.org], "anon"), { code: "42501" });
  await db.query("insert into organisation_memberships(organisation_id,user_id,role) values($1,$2,'employee')", [other.org, f.worker]);
  await db.query("insert into employees(organisation_id,user_id,display_name) values($1,$2,'Alex at another venue')", [other.org, f.worker]);
  assert.equal(await reserve(f.worker, other.org), false);
  await db.query("update timesheet_private.password_reset_limits set requested_at=clock_timestamp()-interval '61 seconds' where user_id=$1", [f.worker]);
  assert.equal(await reserve(f.worker, other.org), true);
});

test("signed-out resets use a service-only lookup, share the account cooldown and limit each source", async () => {
  const f = await workplace(db);
  const source = "a".repeat(64);
  const address = "resettable@example.test";
  const name = "reserve_forgot_password_email";
  const reserve = async (email, key = source) => (await call(null, name, [email, key], "service_role"))[0][name];
  await db.query("update auth.users set email=$1, encrypted_password='existing' where id=$2", [address, f.worker]);
  await assert.rejects(call(null, name, [address, source], "anon"), { code: "42501" });
  await assert.rejects(call(f.worker, name, [address, source]), { code: "42501" });
  assert.equal(await reserve(address), null);
  await db.query("update auth.users set email_confirmed_at=now() where id=$1", [f.worker]);
  assert.equal(await reserve(address.toUpperCase()), f.worker);
  assert.equal(await reserve(address, "b".repeat(64)), null);
  assert.equal((await call(f.worker, "reserve_password_reset_email", [f.org]))[0].reserve_password_reset_email, false);
  for (let i = 0; i < 8; i++) assert.equal(await reserve("unknown@example.test"), null);
  await db.query("update timesheet_private.password_reset_limits set requested_at=clock_timestamp()-interval '61 seconds' where user_id=$1", [f.worker]);
  assert.equal(await reserve(address), null);
  await db.query("update timesheet_private.forgot_password_limits set window_started_at=clock_timestamp()-interval '11 minutes' where source_digest=$1", [source]);
  assert.equal(await reserve(address), f.worker);
});
