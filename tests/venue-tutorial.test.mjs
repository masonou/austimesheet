import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { testDatabase, workplace, roleQuery } from "./kiosk-db.mjs";

test("venue tutorial records real activity, preserves history and isolates permanent user preferences", async () => {
  const db = await testDatabase();
  try {
    const venue = await workplace(db), other = await workplace(db);
    for (const file of ["20261204000100_venue_billing.sql","20261204000200_self_service_registration.sql"])
      await db.exec(await readFile(new URL("../supabase/migrations/"+file,import.meta.url),"utf8"));
    await db.query("insert into timesheet_private.venue_registrations(venue_name,contact_email,access_digest,plan,owner_user_id,organisation_id) values('Tutorial venue','tutorial@example.test',$1,'monthly',$2,$3)",
      ["a".repeat(64),venue.admin,venue.org]);
    await db.exec(await readFile(new URL("../supabase/migrations/20261208000100_venue_tutorial.sql",import.meta.url),"utf8"));
    const call = async (uid,fn,args,role="authenticated") => (await roleQuery(db,role,uid,fn,args))[0];
    const state = async (uid=venue.admin,org=venue.org) => (await call(uid,"select public.venue_tutorial($1) as state",[org])).state;
    const preferences = async (uid,minimize,dismiss) => (await call(uid,"select public.set_venue_tutorial_preference($1,$2,$3) as state",[venue.org,minimize,dismiss])).state;
    assert.deepEqual((await state()).steps,["employee"]); // Backfill existing employees.
    assert.equal(await state(other.admin,other.org),null);
    await assert.rejects(state(other.admin),{code:"42501"});
    await assert.rejects(state(venue.worker),{code:"42501"});
    for (const role of ["anon","authenticated","service_role"]) {
      for (const table of ["venue_tutorial_progress","venue_tutorial_preferences"])
        await assert.rejects(roleQuery(db,role,venue.admin,"select * from timesheet_private."+table),{code:"42501"});
    }
    await assert.rejects(call(venue.worker,"select public.record_venue_report_export($1)",[venue.org]),{code:"42501"});
    await assert.rejects(preferences(other.admin,false,true),{code:"42501"});
    await db.query("delete from timesheet_private.venue_tutorial_progress where organisation_id=$1",[venue.org]);
    await db.query("update employees set active=false where id=$1",[venue.employee]);
    assert.deepEqual((await state()).steps,[]);
    await db.query("update employees set active=true where id=$1",[venue.employee]);
    const device=randomUUID();
    await db.query("insert into kiosk_devices(id,organisation_id,name) values($1,$2,'Tutorial kiosk')",[device,venue.org]);
    assert(!(await state()).steps.includes("kiosk"));
    await db.query("update kiosk_devices set activated_at=now(),expires_at=now()+interval '30 days' where id=$1",[device]);
    const manual=randomUUID();
    await call(venue.admin,"select public.manage_work_session($1,$2,$3,'create',null,'2026-01-01T10:00Z','2026-01-01T11:00Z',null,'Tutorial')",
      [venue.org,venue.employee,manual]);
    let progress=await state();
    assert(progress.steps.includes("add_session"));
    assert(!progress.steps.includes("clock_in"));
    assert(!progress.steps.includes("clock_out"));
    await call(venue.admin,"select public.manage_work_session($1,$2,$3,'edit',1,'2026-01-01T10:00Z','2026-01-01T11:00Z','Edited',null)",
      [venue.org,venue.employee,manual]);
    await call(venue.admin,"select public.manage_work_session($1,$2,$3,'void',2,null,null,null,'Tutorial')",
      [venue.org,venue.employee,manual]);
    const attendance=randomUUID();
    await db.query("insert into work_sessions(id,organisation_id,employee_id,started_at,clock_in_device_id) values($1,$2,$3,'2026-01-02T10:00Z',$4)",
      [attendance,venue.org,venue.employee,device]);
    assert((await state()).steps.includes("clock_in"));
    assert(!(await state()).steps.includes("clock_out"));
    await db.query("update work_sessions set ended_at='2026-01-02T11:00Z',clock_out_device_id=$1 where id=$2",[device,attendance]);
    await call(venue.admin,"select public.record_venue_report_export($1)",[venue.org]);
    progress=await state();
    assert.equal(progress.steps.length,8);
    assert.equal(new Set(progress.steps).size,8);
    await call(venue.admin,"select public.record_venue_report_export($1)",[venue.org]);
    await db.query("update employees set active=false where id=$1",[venue.employee]);
    await db.query("update kiosk_devices set revoked_at=now() where id=$1",[device]);
    assert.equal((await state()).steps.length,8);
    assert.equal((await preferences(venue.admin,true,false)).minimized,true);
    assert.equal((await state()).minimized,true);
    assert.equal((await preferences(venue.admin,false,true)).dismissed,true);
    assert.equal((await preferences(venue.admin,false,false)).dismissed,true);
    const secondAdmin=randomUUID();
    await db.query("insert into auth.users(id) values($1)",[secondAdmin]);
    await db.query("insert into organisation_memberships(organisation_id,user_id,role) values($1,$2,'admin')",[venue.org,secondAdmin]);
    assert.equal((await state(secondAdmin)).dismissed,false);
    assert.equal((await state(secondAdmin)).steps.length,8);
    // Membership revocation immediately removes access to tutorial data/actions.
    await db.query("update organisation_memberships set active=false where user_id=$1",[secondAdmin]);
    await assert.rejects(state(secondAdmin),{code:"42501"});
  } finally { await db.close(); }
});
