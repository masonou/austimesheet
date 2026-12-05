import assert from "node:assert/strict";
import test from "node:test";
import { getWeek, weeklyHours } from "../src/lib/timesheets.ts";

const hour = 60 * 60 * 1000;
const zone = "Australia/Brisbane";
const session = (started_at, ended_at, extra = {}) => ({
  id: "shift",
  employee_id: "employee",
  started_at,
  ended_at,
  reviewed_at: null,
  voided_at: null,
  note: null,
  revision: 1,
  created_by: null,
  ...extra,
});

test("weekly hours split a Friday overnight shift at workplace midnight", () => {
  const week = getWeek("2026-11-30", zone);
  // Friday 22:00 to Saturday 03:00 in Brisbane, both on Friday in UTC.
  const totals = weeklyHours([
    session("2026-12-04T12:00:00Z", "2026-12-04T17:00:00Z"),
    session("2026-12-06T09:00:00+10:00", "2026-12-06T11:00:00+10:00"),
  ], week, zone);
  assert.deepEqual(totals, { total: 7 * hour, weekday: 2 * hour, weekend: 5 * hour });
});

test("weekly hours clip to the selected week and exclude open and voided sessions", () => {
  const week = getWeek("2026-11-30", zone);
  const totals = weeklyHours([
    session("2026-11-29T23:00:59+10:00", "2026-11-30T02:00:01+10:00"),
    session("2026-12-06T22:01:59+10:00", "2026-12-07T02:00:01+10:00"),
    session("2026-12-01T09:00:00+10:00", null),
    session("2026-12-02T09:00:00+10:00", "2026-12-02T17:00:00+10:00", {
      voided_at: "2026-12-03T00:00:00Z",
    }),
  ], week, zone);
  assert.deepEqual(totals, {
    total: 4 * hour - 60000,
    weekday: 2 * hour,
    weekend: 2 * hour - 60000,
  });
  assert.deepEqual(weeklyHours([], week, zone), { total: 0, weekday: 0, weekend: 0 });
});

test("weekend hours use actual elapsed time across daylight saving changes", () => {
  const dstZone = "Australia/Sydney";
  const week = getWeek("2026-10-04", dstZone);
  const totals = weeklyHours([
    session("2026-10-04T00:00:00+10:00", "2026-10-04T04:00:00+11:00"),
  ], week, dstZone);
  assert.deepEqual(totals, { total: 3 * hour, weekday: 0, weekend: 3 * hour });
});
