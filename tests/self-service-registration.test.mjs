import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { testDatabase, roleQuery, workplace } from "./kiosk-db.mjs";
import { validVenueTimezone } from "../src/lib/venue-registration.ts";

test("venue timezone choices are Australian IANA zones", () => {
  for(const zone of ["Australia/Sydney","Australia/Brisbane","Australia/Adelaide","Australia/Lord_Howe"]) assert(validVenueTimezone(zone));
  for(const value of [null,"","UTC","America/New_York","Australia/Invalid"]) assert(!validVenueTimezone(value));
});

test("self-service creates exactly one venue for a verified paid owner and gives no unpaid or foreign account access", async () => {
  const db=await testDatabase();
  try {
    for(const file of ["20261204000100_venue_billing.sql","20261204000200_self_service_registration.sql"])
      await db.exec(await readFile(new URL("../supabase/migrations/"+file,import.meta.url),"utf8"));
    const owner=randomUUID(), other=await workplace(db), proof="1".repeat(64), source="2".repeat(64), lease=randomUUID();
    await db.query("insert into auth.users(id,email,encrypted_password,role) values($1,'new-owner@example.test','','authenticated')",[owner]);
    const account=async uid=>(await roleQuery(db,"authenticated",uid,"select public.owner_registration_account() as a"))[0].a;
    assert.equal(await account(owner),null);
    const begin=async (zone="Australia/Sydney",lock=lease)=> (await roleQuery(db,"service_role",null,
      "select public.begin_owner_registration($1,'New Café',$2,$3,'monthly',$4,$5) as r",[owner,source,proof,lock,zone]))[0].r;
    await assert.rejects(begin(),{code:"42501"});
    await db.query("update auth.users set email_confirmed_at=now() where id=$1",[owner]);
    assert.equal((await account(owner)).needs_password,true);
    await assert.rejects(begin(),{code:"42501"});
    await db.query("update auth.users set encrypted_password='set-after-email-verification' where id=$1",[owner]);
    assert.equal((await account(owner)).needs_password,false);
    await assert.rejects(begin("UTC"));
    for(const role of ["anon","authenticated"]) {
      await assert.rejects(roleQuery(db,role,owner,"select public.begin_owner_registration($1,'New Café',$2,$3,'monthly',$4,'Australia/Sydney')",[owner,source,proof,lease]),{code:"42501"});
      await assert.rejects(roleQuery(db,role,owner,"select public.reserve_owner_verification('owner@example.test',$1)",[source]),{code:"42501"});
    }
    const r=await begin();
    const list=async uid=>(await roleQuery(db,"authenticated",uid,"select public.owner_venue_registrations() as r"))[0].r;
    assert.equal((await list(owner))[0].venue_name,"New Café");
    assert.deepEqual(await list(other.admin),[]);
    const provision=async id=>(await roleQuery(db,"service_role",null,"select public.provision_paid_venue($1) as org",[id]))[0].org;
    assert.equal(await provision(r.id),null);
    await roleQuery(db,"service_role",null,"select public.finish_venue_checkout($1,$2,$3,'cs_test_owner')",[r.id,proof,lease]);
    for(const uid of [owner,other.admin]) await assert.rejects(roleQuery(db,"authenticated",uid,"select public.provision_paid_venue($1)",[r.id]),{code:"42501"});
    assert.equal((await roleQuery(db,"authenticated",other.admin,"select public.owner_registration_for_checkout('cs_test_owner') as r"))[0].r,null);
    await roleQuery(db,"service_role",null,"select public.record_venue_subscription($1,'cs_test_owner','cus_owner','sub_owner','monthly','active','2027-01-04',false,'evt_owner',now(),0)",[r.id]);
    const org=await provision(r.id);
    assert.equal(typeof org,"string");
    assert.equal(await provision(r.id),org);
    assert.equal(await provision(r.id),org);
    const venue=(await db.query("select name,timezone,slug from organisations where id=$1",[org])).rows[0];
    assert.equal(venue.name,"New Café"); assert.equal(venue.timezone,"Australia/Sydney"); assert(venue.slug);
    assert.deepEqual((await roleQuery(db,"authenticated",owner,"select role from organisation_memberships where organisation_id=$1",[org])),[{role:"admin"}]);
    assert.deepEqual(await roleQuery(db,"authenticated",other.admin,"select * from organisations where id=$1",[org]),[]);
    assert.equal((await list(owner))[0].organisation_id,org);
    const resumed=await begin("Australia/Sydney",randomUUID());
    assert.equal(resumed.error,"paid"); assert.equal(resumed.organisation_id,org);
    assert.equal((await db.query("select count(*)::int n from organisations where name='New Café'")).rows[0].n,1);
    // Legacy paid guest records can be claimed only by the verified contact's account.
    const legacyLease=randomUUID();
    const legacy=(await roleQuery(db,"service_role",null,"select public.begin_venue_registration('Guest Café','new-owner@example.test',$1,$2,'annual',$3) as r",[source,"a".repeat(64),legacyLease]))[0].r;
    await roleQuery(db,"service_role",null,"select public.finish_venue_checkout($1,$2,$3,'cs_test_guest')",[legacy.id,"a".repeat(64),legacyLease]);
    await roleQuery(db,"service_role",null,"select public.record_venue_subscription($1,'cs_test_guest','cus_guest','sub_guest','annual','active','2027-12-04',false,'evt_guest',now(),0)",[legacy.id]);
    assert.equal(await provision(legacy.id),null);
    const claimed=(await roleQuery(db,"service_role",null,"select public.begin_owner_registration($1,'Guest Café',$2,$3,'annual',$4,'Australia/Brisbane') as r",[owner,source,proof,randomUUID()]))[0].r;
    assert.equal(claimed.error,"paid"); assert.equal(claimed.id,legacy.id);
    assert.equal(typeof await provision(legacy.id),"string");
    // Verification has a per-address cooldown and source limit, with private tables.
    const reserve=async(address,key=source)=>(await roleQuery(db,"service_role",null,"select public.reserve_owner_verification($1,$2) as ok",[address,key]))[0].ok;
    assert.equal(await reserve("limited@example.test"),true);
    assert.equal(await reserve("limited@example.test"),false);
    for(let i=0;i<11;i++) await reserve(`address${i}@example.test`,"c".repeat(64));
    assert.equal(await reserve("last@example.test","c".repeat(64)),false);
    for(const role of ["anon","authenticated","service_role"])
      await assert.rejects(roleQuery(db,role,null,"select * from timesheet_private.owner_verification_limits"),{code:"42501"});
  } finally {await db.close();}
});

test("owner checkout edits reuse the registration and customer, with no access before active payment", async () => {
  const db = await testDatabase();
  try {
    for (const file of ["20261204000100_venue_billing.sql","20261204000200_self_service_registration.sql","20261207000100_onboarding_checkout.sql"])
      await db.exec(await readFile(new URL("../supabase/migrations/"+file,import.meta.url),"utf8"));
    const owner = randomUUID(), proof = "c".repeat(64), source = "e".repeat(64);
    const address = "draft@example.test";
    await db.query("insert into auth.users(id,email,encrypted_password,raw_app_meta_data) values($1,$2,'hash',$3)",[owner,address,{venue_signup:true}]);
    const service = (sql,args) => roleQuery(db,"service_role",null,sql,args);
    const pendingId = () => service("select public.pending_owner_id($1) as id",[address]);
    const begin = async (name,plan,lease) => (await service("select public.begin_onboarding_checkout($1,$2,$3,$4,$5,$6,'Australia/Adelaide') as r",
      [owner,name,source,proof,plan,lease]))[0].r;
    const lease = randomUUID();
    assert.equal((await pendingId())[0].id,owner);
    const recover = () => service("select public.reserve_forgot_password_email($1,$2) as id",[address,source]);
    assert.equal((await recover())[0].id, owner);
    assert.equal((await recover())[0].id, null);
    await assert.rejects(begin("Café","monthly",lease),{code:"42501"});
    for (const role of ["anon","authenticated"]) {
      await assert.rejects(roleQuery(db,role,owner,"select public.pending_owner_id($1)",[address]),{code:"42501"});
      await assert.rejects(roleQuery(db,role,owner,"select public.begin_onboarding_checkout($1,'Café',$2,$3,'monthly',$4,'Australia/Brisbane')",[owner,source,proof,lease]),{code:"42501"});
      await assert.rejects(roleQuery(db,role,owner,"select public.save_onboarding_customer($1,$2,'cus_test')",[owner,lease]),{code:"42501"});
    }
    await db.query("update auth.users set email_confirmed_at=now() where id=$1",[owner]);
    assert.equal((await pendingId())[0].id,null);
    await assert.rejects(begin("Café","free",lease));
    const first = await begin("Café","monthly",lease);
    assert.equal((await begin("Changed name","annual",randomUUID())).error,"busy");
    await assert.rejects(service("select public.save_onboarding_customer($1,$2,'cus_unrelated')",[first.id,randomUUID()]));
    await service("select public.save_onboarding_customer($1,$2,'cus_owner')",[first.id,lease]);
    await service("select public.finish_venue_checkout($1,$2,$3,'cs_test_draft')",[first.id,proof,lease]);
    const next = await begin("Changed name","annual",randomUUID());
    assert.equal(next.id,first.id);
    assert.equal(next.customer,"cus_owner");
    assert.equal(next.checkout_id,"cs_test_draft");
    assert.equal(next.plan,"monthly"); // Only rotation can replace the previous Checkout.
    await service("select public.record_venue_subscription($1,'cs_test_draft','cus_owner','sub_test','monthly','incomplete','2027-01-04',false,'evt_incomplete',now(),0)",[first.id]);
    assert.equal((await service("select public.provision_paid_venue($1) as id",[first.id]))[0].id,null);
    assert.deepEqual(await roleQuery(db,"authenticated",owner,"select * from organisation_memberships"),[]);
  } finally { await db.close(); }
});

test("failed checkout leases can be retried immediately without releasing another request or losing the customer", async () => {
  const db = await testDatabase();
  try {
    for (const file of ["20261204000100_venue_billing.sql", "20261204000200_self_service_registration.sql",
      "20261207000100_onboarding_checkout.sql", "20261211000300_checkout_failure_recovery.sql"])
      await db.exec(await readFile(new URL("../supabase/migrations/" + file, import.meta.url), "utf8"));
    const owner = randomUUID(), proof = "a".repeat(64), source = "b".repeat(64), lease = randomUUID();
    await db.query("insert into auth.users(id,email,encrypted_password,email_confirmed_at) values($1,'retry@example.test','hash',now())", [owner]);
    const service = (sql, args) => roleQuery(db, "service_role", null, sql, args);
    const begin = async key => (await service("select public.begin_onboarding_checkout($1,'Retry Café',$2,$3,'annual',$4,'Australia/Brisbane') as r",
      [owner, source, proof, key]))[0].r;
    const release = (id, access, key) => service("select public.release_onboarding_checkout($1,$2,$3)", [id, access, key]);
    const first = await begin(lease);
    await service("select public.save_onboarding_customer($1,$2,'cus_retry')", [first.id, lease]);
    for (const role of ["anon", "authenticated"])
      await assert.rejects(roleQuery(db, role, owner, "select public.release_onboarding_checkout($1,$2,$3)", [first.id, proof, lease]), { code: "42501" });
    await release(first.id, "c".repeat(64), lease);
    await release(first.id, proof, randomUUID());
    assert.equal((await begin(randomUUID())).error, "busy");
    await release(first.id, proof, lease);
    const nextLease = randomUUID();
    const next = await begin(nextLease);
    assert.equal(next.id, first.id);
    assert.notEqual(next.attempt_id, first.attempt_id);
    assert.equal(next.customer, "cus_retry");
    assert.equal(next.checkout_id, null);
    // A late finally from the first request cannot unlock the second one.
    await release(first.id, proof, lease);
    assert.equal((await begin(randomUUID())).error, "busy");
    await service("select public.finish_venue_checkout($1,$2,$3,'cs_test_retry')", [next.id, proof, nextLease]);
    await release(next.id, proof, nextLease);
    const resumed = await begin(randomUUID());
    assert.equal(resumed.checkout_id, "cs_test_retry");
    assert.equal(resumed.customer, "cus_retry");
    assert.equal(resumed.attempt_id, next.attempt_id);
    assert.deepEqual(await roleQuery(db, "authenticated", owner, "select * from organisation_memberships"), []);
  } finally { await db.close(); }
});
