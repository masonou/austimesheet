import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  newPin,
  newToken,
  nextToken,
  openPin,
  pinVerifier,
  sealPin,
  tokenDigest,
  validPin,
} from "../src/lib/kiosk/crypto.ts";
import { expectedHost, origins } from "../src/lib/hosts.ts";
import { elapsed, getWeek, hours } from "../src/lib/timesheets.ts";
import {
  applyUpgrade,
  testDatabase,
  workplace,
  roleQuery,
} from "./kiosk-db.mjs";

let db;
before(async () => {
  db = await testDatabase();
});
after(async () => {
  await db?.close();
});
const pepper = randomBytes(32).toString("hex"),
  key = randomBytes(32).toString("hex");
const rpc = async (role, actor, sql, args, conn = db) =>
  (await roleQuery(conn, role, actor, "select " + sql + " as result", args))[0]
    .result;
const admin = (f, sql, args) => rpc("authenticated", f.admin, sql, args);
const service = (sql, args) => rpc("service_role", null, sql, args);
const profile = (f) => admin(f, "employee_profile($1,$2)", [f.org, f.employee]);
async function assign(f, pin = "012345") {
  const verifier = await pinVerifier(f.org, pin, pepper),
    envelope = sealPin(f.org, f.employee, pin, key);
  await admin(f, "set_employee_pin($1,$2,$3,$4)", [
    f.org,
    f.employee,
    verifier,
    envelope,
  ]);
  return verifier;
}
function begin() {
  const token = newToken();
  return { token, digest: tokenDigest(token) };
}
const activate = (f, p, old = null) =>
  admin(f, "register_workplace_kiosk($1,'Counter',$2,$3)", [
    f.org,
    p.digest,
    old,
  ]);
const heartbeat = (p) =>
  service("kiosk_heartbeat($1,$2)", [
    p.digest,
    tokenDigest(nextToken(p.token, pepper)),
  ]);
async function paired(f) {
  const p = await begin();
  await activate(f, p);
  return p;
}
const clock = async (p, v, c, submission = randomUUID()) =>
  service("clock_with_pin($1,$2,$3,$4)", [
    p.digest,
    c ?? (await heartbeat(p)).challenge ?? randomUUID(),
    v,
    submission,
  ]);
const receipt = (p, c, r) =>
  service("kiosk_receipt($1,$2,$3)", [p.digest, c, r]);

test("encrypted PIN, scoped reveal, change/reveal audit, editable profile and optional linked email", async () => {
  const f = await workplace(db),
    other = await workplace(db);
  await db.query(
    "update auth.users set email='alex@example.test' where id=$1",
    [f.worker],
  );
  const before = await profile(f);
  assert.deepEqual(before, {
    id: f.employee,
    name: "Alex Lee",
    active: true,
    email: "alex@example.test",
    pinStatus: "none",
    accountStatus:"Linked", canManageLogin:false,
  });
  assert(validPin(newPin()));
  assert(!validPin("12345"));
  const verifier = await assign(f);
  const stored = (
    await db.query(
      "select sealed_pin,verifier from timesheet_private.employee_pins where employee_id=$1",
      [f.employee],
    )
  ).rows[0];
  assert.match(stored.sealed_pin, /^v1\.[a-f0-9]{68}$/);
  assert.equal(stored.verifier, verifier);
  assert.notEqual(stored.sealed_pin, sealPin(f.org, f.employee, "012345", key));
  assert.throws(() => openPin(other.org, f.employee, stored.sealed_pin, key));
  assert.throws(() => openPin(f.org, other.employee, stored.sealed_pin, key));
  const envelope = await admin(f, "read_employee_pin($1,$2)", [
    f.org,
    f.employee,
  ]);
  assert.equal(openPin(f.org, f.employee, envelope, key), "012345");
  assert.equal((await profile(f)).pinStatus, "assigned");
  const extra = (
    await db.query(
      "insert into employees(organisation_id,display_name) values($1,'Pat') returning id",
      [f.org],
    )
  ).rows[0].id;
  assert.equal((await profile({ ...f, employee: extra })).email, null);
  await assert.rejects(assign({ ...f, employee: extra }), { code: "23505" });
  await admin(f, "rename_employee($1,$2,$3)", [
    f.org,
    f.employee,
    "Alex Smith",
  ]);
  assert.equal((await profile(f)).name, "Alex Smith");
  assert.equal((await profile(f)).email, before.email);
  await assign(f, "000007");
  assert.deepEqual(
    (
      await db.query(
        "select event,actor_id from timesheet_private.pin_audit where employee_id=$1 order by id",
        [f.employee],
      )
    ).rows,
    ["pin_changed", "pin_revealed", "pin_changed"].map((event) => ({
      event,
      actor_id: f.admin,
    })),
  );
  assert.equal(
    openPin(
      f.org,
      f.employee,
      await admin(f, "read_employee_pin($1,$2)", [f.org, f.employee]),
      key,
    ),
    "000007",
  );
});

test("employee and foreign administrator cannot access profiles, PINs or kiosk management", async () => {
  const f = await workplace(db),
    other = await workplace(db),
    request = await begin();
  await assign(f);
  for (const actor of [f.worker, other.admin]) {
    for (const [sql, args] of [
      ["employee_profile($1,$2)", [f.org, f.employee]],
      ["read_employee_pin($1,$2)", [f.org, f.employee]],
      ["set_employee_pin($1,$2,$3,$4)", [f.org, f.employee, "x", "y"]],
      ["rename_employee($1,$2,'New')", [f.org, f.employee]],
      [
        "register_workplace_kiosk($1,'Counter',$2,null)",
        [f.org, request.digest],
      ],
      ["revoke_kiosk($1,$2)", [f.org, randomUUID()]],
      ["delete_kiosk($1,$2)", [f.org, randomUUID()]],
    ])
      await assert.rejects(rpc("authenticated", actor, sql, args), {
        code: "42501",
      });
  }
  assert.equal(await profile({ ...other, employee: f.employee }), null);
  await assert.rejects(
    admin(other, "read_employee_pin($1,$2)", [other.org, f.employee]),
    /PIN unavailable/,
  );
  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(
      roleQuery(
        db,
        role,
        f.worker,
        "select * from timesheet_private.employee_pins",
      ),
      { code: "42501" },
    );
    await assert.rejects(
      rpc(role, f.worker, "clock_with_pin($1,$2,$3,$4)", [
        request.digest,
        randomUUID(),
        "x",
        randomUUID(),
      ]),
      { code: "42501" },
    );
  }
  await assert.rejects(
    admin(f, "assign_employee_pin($1,$2,$3)", [f.org, f.employee, "x"]),
    { code: "42501" },
  );
  await assert.rejects(
    admin(f, "activate_kiosk($1,'Old',$2)", [f.org, request.digest]),
    { code: "42501" },
  );
});

test("upgrade retains legacy PIN attendance, review status and historical device references", async () => {
  const old = await testDatabase({ legacy: true });
  try {
    const f = await workplace(old),
      token = tokenDigest(newToken()),
      v = await pinVerifier(f.org, "012345", pepper);
    const call = (sql, args) => rpc("authenticated", f.admin, sql, args, old);
    await call("assign_employee_pin($1,$2,$3)", [f.org, f.employee, v]);
    await call("activate_kiosk($1,'Existing',$2)", [f.org, token]);
    await old.query(
      "insert into work_sessions(organisation_id,employee_id,started_at,ended_at,reviewed_at,reviewed_by,clock_in_device_id) select $1,$2,now()-interval '1 day',now()-interval '20 hours',now(),$3,id from kiosk_devices",
      [f.org, f.employee, f.admin],
    );
    const rows = async () =>
      (
        await old.query(
          "select to_jsonb(s) as session from work_sessions s order by started_at",
        )
      ).rows;
    const historic = await rows();
    await old.query(
      "insert into timesheet_edit_history(organisation_id,session_id,changed_by,reason,old_started_at,new_started_at) select organisation_id,id,$1,'Legacy correction',started_at,started_at from work_sessions",
      [f.admin],
    );
    await applyUpgrade(old);
    assert.deepEqual(
      await rows(),
      historic.map(({ session }) => ({
        session: { ...session, revision: 1, created_by: null, voided_at: null },
      })),
    );
    const [oldAudit] = (
      await old.query(
        "select reason,changed_by,event from timesheet_edit_history",
      )
    ).rows;
    assert.deepEqual(oldAudit, {
      reason: "Legacy correction",
      changed_by: f.admin,
      event: "edit",
    });
    assert.equal(
      (await call("employee_profile($1,$2)", [f.org, f.employee])).pinStatus,
      "legacy",
    );
    await assert.rejects(
      call("read_employee_pin($1,$2)", [f.org, f.employee]),
      /PIN unavailable/,
    );
    const ctx = await rpc(
      "service_role",
      null,
      "kiosk_context($1)",
      [token],
      old,
    );
    assert.equal(
      (
        await rpc(
          "service_role",
          null,
          "clock_with_pin($1,$2,$3,$4)",
          [token, ctx.challenge, v, randomUUID()],
          old,
        )
      ).action,
      "in",
    );
    await call("set_employee_pin($1,$2,$3,$4)", [
      f.org,
      f.employee,
      v,
      sealPin(f.org, f.employee, "012345", key),
    ]);
    assert.equal(
      (await call("employee_profile($1,$2)", [f.org, f.employee])).pinStatus,
      "assigned",
    );
  } finally {
    await old.close();
  }
});

test("registration is idempotent, exit requires the correct admin, reactivation preserves device history", async () => {
  const f = await workplace(db),
    p = begin(),
    other = await workplace(db);
  await Promise.all([activate(f, p), activate(f, p)]);
  await assert.rejects(admin(other, "exit_workplace_kiosk($1)", [p.digest]), {
    code: "42501",
  });
  await assert.rejects(
    admin({ ...f, admin: f.worker }, "exit_workplace_kiosk($1)", [p.digest]),
    { code: "42501" },
  );
  await admin(f, "exit_workplace_kiosk($1)", [p.digest]);
  assert.equal((await heartbeat(p)).status, "retired");
  await assert.rejects(activate(f, p));
  const fresh = begin();
  await activate(f, fresh, p.digest);
  assert.equal((await heartbeat(fresh)).status, "active");
  assert.notEqual((await heartbeat(p)).status, "active");
  await db.query(
    "update kiosk_devices set expires_at=now()-interval '1 second' where organisation_id=$1",
    [f.org],
  );
  assert.equal((await heartbeat(fresh)).status, "retired");
  assert.equal(await service("kiosk_context($1)", [fresh.digest]), null);
  assert.equal(
    (await clock(fresh, tokenDigest("expired"))).status,
    "unauthorised",
  );
  const replacement = begin();
  await activate(f, replacement, fresh.digest);
  assert.equal((await heartbeat(replacement)).status, "active");
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from kiosk_devices where organisation_id=$1",
        [f.org],
      )
    ).rows[0].n,
    1,
  );
});

test("rotation is recoverable across a lost response and revocation stops both credentials", async () => {
  const f = await workplace(db),
    p = await paired(f),
    v = await assign(f);
  const id = (
    await db.query(
      "update kiosk_devices set expires_at=now()+interval '2 days' where organisation_id=$1 returning id",
      [f.org],
    )
  ).rows[0].id;
  assert.equal((await heartbeat(p)).renewed, true);
  assert.equal((await heartbeat(p)).renewed, true);
  const token = nextToken(p.token, pepper),
    next = { token, digest: tokenDigest(token) };
  const reopened = await heartbeat(next);
  assert.equal(reopened.status, "active");
  assert.equal(reopened.renewed, false);
  const metadata = (
    await db.query(
      "select last_seen_at is not null and expires_at>now()+interval '89 days' as fresh from kiosk_devices where id=$1",
      [id],
    )
  ).rows[0];
  assert(metadata.fresh);
  await admin(f, "revoke_kiosk($1,$2)", [f.org, id]);
  for (const dev of [p, next]) {
    assert.equal((await heartbeat(dev)).status, "retired");
    assert.equal((await clock(dev, v)).status, "unauthorised");
  }
});

test("deleting a kiosk removes credentials and receipts, preserves shifts and blocks old credentials", async () => {
  const f = await workplace(db), other = await workplace(db);
  const p = await paired(f), keep = await paired(other), v = await assign(f);
  const device = (await db.query("select id from kiosk_devices where organisation_id=$1", [f.org])).rows[0].id;
  const challenge = (await heartbeat(p)).challenge, submission = randomUUID();
  assert.equal((await clock(p, v, challenge, submission)).action, "in");
  await db.query("update work_sessions set started_at=now()-interval '1 hour' where organisation_id=$1", [f.org]);
  assert.equal((await clock(p, v)).action, "out");
  const before = (await db.query("select * from work_sessions where organisation_id=$1", [f.org])).rows[0];
  assert.equal(before.clock_in_device_id, device);
  assert.equal(before.clock_out_device_id, device);
  for (const actor of [f.worker, other.admin]) {
    await assert.rejects(rpc("authenticated", actor, "delete_kiosk($1,$2)", [f.org, device]), { code: "42501" });
  }
  // A foreign device ID must never be deleted by an admin of another workplace.
  await admin(other, "delete_kiosk($1,$2)", [other.org, device]);
  assert(await service("kiosk_context($1)", [p.digest]));
  await assert.rejects(rpc("anon", null, "delete_kiosk($1,$2)", [f.org, device]), { code: "42501" });
  await assert.rejects(service("delete_kiosk($1,$2)", [f.org, device]), { code: "42501" });
  await admin(f, "delete_kiosk($1,$2)", [f.org, device]);
  await admin(f, "delete_kiosk($1,$2)", [f.org, device]); // Safe retry after a lost reply.
  for (const table of ["public.kiosk_devices", "timesheet_private.kiosk_credentials", "timesheet_private.attendance_receipts"]) {
    const column = table === "public.kiosk_devices" ? "id" : "device_id";
    assert.equal((await db.query(`select count(*)::int as n from ${table} where ${column}=$1`, [device])).rows[0].n, 0);
  }
  const after = (await db.query("select * from work_sessions where id=$1", [before.id])).rows[0];
  assert.deepEqual(after, { ...before, clock_in_device_id: null, clock_out_device_id: null, revision: before.revision + 1 });
  assert.equal(await service("kiosk_context($1)", [p.digest]), null);
  assert.equal((await clock(p, v)).status, "unauthorised");
  assert.equal(await receipt(p, challenge, submission), null);
  assert.equal((await heartbeat(keep)).status, "active");
});

test("expired and revoked kiosks can also be permanently deleted", async () => {
  for (const state of ["expired", "revoked"]) {
    const f = await workplace(db), p = await paired(f);
    const device = (await db.query("select id from kiosk_devices where organisation_id=$1", [f.org])).rows[0].id;
    if (state === "revoked") await admin(f, "revoke_kiosk($1,$2)", [f.org, device]);
    else await db.query("update kiosk_devices set expires_at=now()-interval '1 second' where id=$1", [device]);
    await admin(f, "delete_kiosk($1,$2)", [f.org, device]);
    assert.equal((await db.query("select count(*)::int as n from kiosk_devices where id=$1", [device])).rows[0].n, 0);
    assert.equal(await service("kiosk_context($1)", [p.digest]), null);
  }
});

test("one-step clocking returns a receipt, coalesces replays and serialises competing kiosks", async () => {
  const f = await workplace(db),
    p = await paired(f),
    second = await paired(f),
    v = await assign(f);
  const c = (await heartbeat(p)).challenge,
    other = (await heartbeat(second)).challenge;
  const submission = randomUUID();
  assert.equal(await receipt(p, c, submission), null);
  const [first, replay, competing] = await Promise.all([
    clock(p, v, c, submission),
    clock(p, v, c, submission),
    clock(second, v, other),
  ]);
  assert.equal(first.status, "recorded");
  assert.equal(first.firstName, "Alex");
  assert.equal(first.action, "in");
  assert.deepEqual(first, replay);
  assert.equal(competing.status, "recent");
  assert.equal(
    (await clock(p, tokenDigest("wrong verifier"), c)).status,
    "stale",
  );
  assert.deepEqual(await receipt(p, c, submission), first);
  assert.equal(await receipt(second, c, submission), null);
  assert.equal(await receipt(p, c, randomUUID()), null);
  const shifts = async (uid) =>
    (
      await roleQuery(
        db,
        "authenticated",
        uid,
        "select to_jsonb(s) as session from work_sessions s where employee_id=$1 order by started_at",
        [f.employee],
      )
    ).map((r) => r.session);
  const [open] = await shifts(f.worker);
  assert.equal(elapsed(open), 0);
  assert(open.clock_in_device_id);
  await db.query(
    "update work_sessions set started_at=now()-interval '25 hours' where id=$1",
    [open.id],
  );
  assert.equal((await clock(second, v)).action, "out");
  assert.equal(hours(elapsed((await shifts(f.worker))[0])), "25h");
  assert.deepEqual(await shifts(f.admin), await shifts(f.worker));
  assert.deepEqual(await clock(p, v, c, submission), first);
  assert.equal((await shifts(f.worker)).length, 1);
  const cross = {
    started_at: "2026-11-22T23:00:00+10:00",
    ended_at: "2026-11-23T02:00:00+10:00",
  };
  assert.equal(
    hours(elapsed(cross, getWeek("2026-11-22", "Australia/Brisbane"))),
    "1h",
  );
  assert.equal(
    hours(elapsed(cross, getWeek("2026-11-23", "Australia/Brisbane"))),
    "2h",
  );
  assert.equal(
    hours(
      elapsed({
        started_at: "2026-10-04T01:00:00+10:00",
        ended_at: "2026-10-04T04:00:00+11:00",
      }),
    ),
    "2h",
  );
});

test("incorrect, archived and foreign PINs cannot clock; five wrong attempts lock the device", async () => {
  const f = await workplace(db),
    p = await paired(f),
    v = await assign(f),
    other = await workplace(db);
  const foreign = await assign(other);
  assert.notEqual(v, foreign);
  assert.equal((await clock(p, foreign)).status, "invalid");
  await db.query("update employees set active=false where id=$1", [f.employee]);
  assert.equal((await clock(p, v)).status, "invalid");
  await assert.rejects(assign(f), /Employee unavailable/);
  for (let i = 3; i <= 5; i++)
    assert.equal(
      (await clock(p, foreign)).status,
      i === 5 ? "locked" : "invalid",
    );
  assert.equal((await clock(p, v)).status, "locked");
  assert.equal((await heartbeat(p)).locked, true);
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from work_sessions where employee_id=$1",
        [f.employee],
      )
    ).rows[0].n,
    0,
  );
});

test("restaurant URLs are unique, permanent, route-safe and expose only the kiosk display identity", async () => {
  const insert = async (name) =>
    (
      await db.query(
        "insert into organisations(name) values ($1) returning id,name,slug",
        [name],
      )
    ).rows[0];
  const first = await insert("Harbour / Café!");
  assert.equal(first.slug, "harbour-cafe");
  assert.equal((await insert("Harbour Café")).slug, "harbour-cafe-2");
  for (const name of ["🍲", "workspace", "x".repeat(120), "x".repeat(120)]) {
    const { slug } = await insert(name);
    assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert(slug.length <= 63 && slug !== "workspace");
  }
  await db.query("update organisations set name='New name' where id=$1", [
    first.id,
  ]);
  await assert.rejects(
    db.query("update organisations set slug='new-name' where id=$1", [
      first.id,
    ]),
  );
  assert.deepEqual(await service("kiosk_restaurant($1)", [first.slug]), {
    id: first.id,
    name: "New name",
  });
  assert.equal(await service("kiosk_restaurant($1)", ["absent"]), null);
  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(
      rpc(role, null, "kiosk_restaurant($1)", [first.slug]),
      { code: "42501" },
    );
  }
});

test("application and kiosk actions require their configured host and exact browser origin", () => {
  const { app, kiosk } = origins();
  const h = new Headers({ host: app.host, origin: app.origin });
  assert(expectedHost(h, "app", true));
  assert(!expectedHost(h, "kiosk", true));
  h.set("origin", kiosk.origin);
  assert(!expectedHost(h, "app", true));
  h.set("host", kiosk.host);
  assert(expectedHost(h, "kiosk", true));
  h.set("host", "unconfigured.example");
  h.set("x-forwarded-host", kiosk.host);
  assert(!expectedHost(h, "kiosk", true));
  h.set("host", kiosk.host);
  h.delete("origin");
  assert(!expectedHost(h, "kiosk", true));
});

test("voiding an open kiosk session retains its receipt and lets the employee clock in again", async () => {
  const f = await workplace(db),
    device = await paired(f),
    verifier = await assign(f);
  const challenge = (await heartbeat(device)).challenge,
    request = randomUUID();
  const original = await clock(device, verifier, challenge, request);
  const [shift] = (
    await db.query(
      "select id,revision from work_sessions where employee_id=$1",
      [f.employee],
    )
  ).rows;
  await admin(
    f,
    "manage_work_session($1,$2,$3,'void',$4,null,null,null,'Incorrect clock-in')",
    [f.org, f.employee, shift.id, shift.revision],
  );
  assert.deepEqual(await receipt(device, challenge, request), original);
  assert.equal((await clock(device, verifier)).action, "in");
  const [counts] = (
    await db.query(
      "select count(*)::int as total, count(*) filter (where voided_at is null)::int as active from work_sessions where employee_id=$1",
      [f.employee],
    )
  ).rows;
  assert.deepEqual(counts, { total: 2, active: 1 });
});
