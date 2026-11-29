import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase, roleQuery } from "./kiosk-db.mjs";

test("venue enquiries are private, deduplicated and rate limited per source", async () => {
  const db = await testDatabase();
  const fn = "select public.submit_venue_enquiry($1,$2,$3) as accepted";
  const email = " Owner@Example.Test ";
  const source = "a".repeat(64);
  const request = async (venue, key = source) =>
    (await roleQuery(db, "service_role", null, fn, [venue, email, key]))[0].accepted;
  try {
    for (const role of ["anon", "authenticated"]) {
      await assert.rejects(roleQuery(db, role, null, fn, ["Café", email, source]), { code: "42501" });
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      await assert.rejects(roleQuery(db, role, null, "select * from timesheet_private.venue_enquiries"), { code: "42501" });
    }
    assert.equal(await request("  Wattle Café  "), true);
    assert.equal(await request("wattle café", "b".repeat(64)), true);
    assert.deepEqual((await db.query("select venue_name, contact_email from timesheet_private.venue_enquiries")).rows, [
      { venue_name: "Wattle Café", contact_email: "owner@example.test" },
    ]);
    for (let i = 2; i <= 5; i++) assert.equal(await request("Venue " + i), true);
    assert.equal(await request("Venue 6"), false);
    assert.equal(await request("Wattle Café"), true);
    assert.equal(await request("Venue 6", "b".repeat(64)), true);
    await db.exec("update timesheet_private.venue_enquiries set received_at = now() - interval '2 hours', handled_at = now()");
    assert.equal(await request("Wattle Café"), true);
    assert.equal((await db.query("select count(*)::int n from timesheet_private.venue_enquiries")).rows[0].n, 7);
  } finally {
    await db.close();
  }
});
