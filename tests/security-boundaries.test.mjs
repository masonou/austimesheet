import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { testDatabase, workplace, roleQuery } from "./kiosk-db.mjs";
import { isLegacySessionCookie, sessionCookieOptions } from "../src/lib/supabase/session-cookies.ts";

let db;
before(async () => {
  db = await testDatabase();
  const directory = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(directory)).filter(file => file.endsWith(".sql") && file > "20261203000200_employee_invitations.sql").sort())
    await db.exec(await readFile(new URL(file, directory), "utf8"));
});
after(async () => { await db?.close(); });

test("all current migrations preserve RLS and deny direct client writes", async () => {
  const tables = (await db.query(`
    select n.nspname as schema, c.relname as name, c.relrowsecurity as rls
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','timesheet_private') and c.relkind='r'
  `)).rows;
  assert(tables.length > 20);
  for (const table of tables) {
    const qualified = `${table.schema}.${table.name}`;
    assert.equal(table.rls, true, qualified);
    for (const role of ["anon", "authenticated"]) {
      for (const privilege of ["INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER", ...(table.schema === "timesheet_private" || role === "anon" ? ["SELECT"] : [])]) {
        const result = await db.query("select has_table_privilege($1,$2,$3) as allowed", [role, qualified, privilege]);
        assert.equal(result.rows[0].allowed, false, `${role} ${privilege} ${qualified}`);
      }
    }
  }
});

test("anonymous callers cannot execute any application security-definer function", async () => {
  const functions = (await db.query(`
    select p.oid::regprocedure::text as name, p.oid
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','timesheet_private') and p.prosecdef
  `)).rows;
  assert(functions.length > 30);
  for (const fn of functions) {
    const result = await db.query("select has_function_privilege('anon',$1::oid,'EXECUTE') as allowed", [fn.oid]);
    assert.equal(result.rows[0].allowed, false, fn.name);
  }
});

test("every latest service-only entry point rejects a customer JWT", async () => {
  const functions = (await db.query(`
    select p.oid::regprocedure::text as name, p.oid
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef
      and has_function_privilege('service_role',p.oid,'EXECUTE')
  `)).rows;
  assert(functions.length > 10);
  for (const fn of functions) {
    const result = await db.query("select has_function_privilege('authenticated',$1::oid,'EXECUTE') as allowed", [fn.oid]);
    assert.equal(result.rows[0].allowed, false, fn.name);
  }
});

test("tenant isolation and employee revocation hold for direct table reads after all migrations", async () => {
  const first = await workplace(db), second = await workplace(db);
  const session = randomUUID();
  await db.query("insert into work_sessions(id,organisation_id,employee_id,started_at,ended_at) values($1,$2,$3,now()-interval '2 hours',now()-interval '1 hour')", [session, first.org, first.employee]);
  for (const table of ["organisations", "organisation_memberships", "employees", "work_sessions", "kiosk_devices", "timesheet_edit_history"]) {
    const column = table === "organisations" ? "id" : "organisation_id";
    assert.deepEqual(await roleQuery(db, "authenticated", second.admin, `select * from ${table} where ${column}=$1`, [first.org]), [], table);
  }
  const readOwn = () => roleQuery(db, "authenticated", first.worker, "select id from work_sessions where id=$1", [session]);
  assert.deepEqual(await readOwn(), [{ id: session }]);
  await db.query("update organisation_memberships set active=false where organisation_id=$1 and user_id=$2", [first.org, first.worker]);
  assert.deepEqual(await readOwn(), []);
  await db.query("update organisation_memberships set active=true where organisation_id=$1 and user_id=$2", [first.org, first.worker]);
  await db.query("update employees set active=false where id=$1", [first.employee]);
  assert.deepEqual(await readOwn(), []);
});

test("HTTPS session cookies are host-only, secure and unreadable to scripts", () => {
  assert.deepEqual(sessionCookieOptions(new URL("https://www.shiftbook.com.au")), {
    name: "__Host-shiftbook-auth", secure: true, httpOnly: true, sameSite: "lax", path: "/",
  });
  assert.equal(sessionCookieOptions(new URL("http://localhost:3000")).secure, false);
  const project = "https://test-project.supabase.co";
  assert.equal(isLegacySessionCookie("sb-test-project-auth-token.2", project), true);
  assert.equal(isLegacySessionCookie("sb-test-project-auth-token-code-verifier", project), true);
  assert.equal(isLegacySessionCookie("sb-other-project-auth-token", project), false);
});

test("auth attempt budgets isolate accounts and sources and reset after expiration", async () => {
  const reserve = async (kind, source, account) =>
    (await roleQuery(db, "service_role", null, "select reserve_auth_attempt($1,$2,$3) as allowed", [kind, source, account]))[0].allowed;
  const digest = (value) => value.toString(16).padStart(64, "0");
  for (let attempt = 0; attempt < 8; attempt++) assert(await reserve("password", digest(1), digest(2)));
  assert.equal(await reserve("password", digest(1), digest(2)), false);
  assert(await reserve("password", digest(1), digest(3)));
  assert(await reserve("password", digest(4), digest(5)));
  for (let attempt = 0; attempt < 24; attempt++) assert(await reserve("password", digest(6), digest(100 + attempt)));
  assert.equal(await reserve("password", digest(6), digest(200)), false);
  for (let attempt = 0; attempt < 6; attempt++) assert(await reserve("owner-otp", digest(300 + attempt), digest(7)));
  assert.equal(await reserve("owner-otp", digest(400), digest(7)), false);
  await db.exec("update timesheet_private.auth_attempt_limits set expires_at=now()-interval '1 second'");
  assert(await reserve("owner-otp", digest(400), digest(7)));
});

test("billing enforcement stops attendance and admin edits while preserving historical access", async () => {
  const venue = await workplace(db), other = await workplace(db);
  const registration = randomUUID(), credential = "a".repeat(64), verifier = "b".repeat(64);
  const org = venue.org;
  const admin = (sql, args) => roleQuery(db, "authenticated", venue.admin, sql, args);
  const service = (sql, args) => roleQuery(db, "service_role", null, sql, args);
  const entitlement = async () => (await admin("select venue_writes_allowed($1) as allowed", [org]))[0].allowed;
  const context = async () => (await service("select kiosk_context($1) as device", [credential]))[0].device;
  const clock = async () => (await service("select clock_with_pin($1,$2,$3,$4) as result", [credential, (await context()).challenge, verifier, randomUUID()]))[0].result;
  const updateBilling = (status, period, cancelAtEnd) => db.query(
    "update timesheet_private.venue_registrations set subscription_status=$2,current_period_end=now()+$3::interval,cancel_at_period_end=$4,closed_at=case when $2='canceled' then now() end where id=$1",
    [registration, status, period, cancelAtEnd],
  );

  assert(await entitlement());
  await db.query(`insert into timesheet_private.venue_registrations
    (id,venue_name,contact_email,access_digest,plan,paid_at,organisation_id,subscription_status,stripe_customer)
    values ($1,'Fixture venue','billing@example.test',$2,'monthly',now(),$3,'active','cus_fixture')`, [registration, credential, org]);
  await admin("select register_workplace_kiosk($1,'Audit kiosk',$2,null)", [org, credential]);
  await db.query("insert into timesheet_private.employee_pins(organisation_id,employee_id,verifier) values($1,$2,$3)", [org, venue.employee, verifier]);
  const recorded = await clock();
  assert.equal(recorded.status, "recorded");
  const [session] = await admin("select id, revision from work_sessions where organisation_id=$1", [org]);
  await updateBilling("active", "1 day", true);
  assert(await entitlement());
  await updateBilling("active", "-1 second", true);
  assert.equal(await entitlement(), false);

  await updateBilling("past_due", "1 day", false);
  assert(await entitlement());
  await db.query("update timesheet_private.venue_registrations set past_due_since=now()-interval '8 days' where id=$1", [registration]);
  await updateBilling("past_due", "2 days", false);
  assert.equal(await entitlement(), false);
  await updateBilling("active", "2 days", false);
  assert(await entitlement());

  await updateBilling("canceled", "-1 day", false);
  assert.equal(await entitlement(), false);
  assert.equal((await context()).writesAllowed, false);
  await assert.rejects(admin("select manage_work_session($1,$2,$3,'void',$4,null,null,null,'Fixture adjustment')", [org, venue.employee, session.id, session.revision]), /subscription is inactive/);
  await assert.rejects(admin("select register_workplace_kiosk($1,'New kiosk',$2,null)", [org, "c".repeat(64)]), /subscription is inactive/);
  // Use another employee so the kiosk's double-tap guard does not intercept the clock attempt.
  const employee = randomUUID(), newVerifier = "e".repeat(64);
  await db.query("insert into employees(id,organisation_id,display_name) values($1,$2,'Fresh employee')", [employee, org]);
  await db.query("insert into timesheet_private.employee_pins(organisation_id,employee_id,verifier) values($1,$2,$3)", [org, employee, newVerifier]);
  await assert.rejects(service("select clock_with_pin($1,$2,$3,$4)", [credential, (await context()).challenge, newVerifier, randomUUID()]), /subscription is inactive/);
  assert.equal((await admin("select id from work_sessions where organisation_id=$1", [org])).length, 1);
  assert.equal((await admin("select venue_billing($1)->>'status' as status", [org]))[0].status, "canceled");
  await assert.rejects(roleQuery(db, "authenticated", other.admin, "select venue_writes_allowed($1)", [org]), { code: "42501" });
  await admin("select delete_kiosk($1,(select id from kiosk_devices where organisation_id=$1))", [org]);
  assert.equal((await admin("select id from work_sessions where organisation_id=$1", [org])).length, 1);
});
