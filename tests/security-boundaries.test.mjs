import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { testDatabase, workplace, roleQuery } from "./kiosk-db.mjs";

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
