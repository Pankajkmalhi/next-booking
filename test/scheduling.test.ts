import { test } from "node:test";
import assert from "node:assert/strict";
import {
  localDateKey,
  localDayOfWeek,
  openSlots,
  overlaps,
  wallTimeToUtc,
  zoneOffsetMs,
  type Schedule,
} from "../src/scheduling.ts";

/**
 * The arithmetic behind the booking page.
 *
 * The cases that earn their place are the daylight-saving ones. A scheduler
 * that stores a fixed UTC offset works perfectly for about five months and then
 * starts offering 10:00 calls that are really 09:00, which nobody notices until
 * someone misses one. So the clock changes in both directions are asserted
 * directly, as is the buffer, because "no back-to-back calls" is the rule a
 * calendar most often breaks.
 */

const LONDON = "Europe/London";

const schedule: Schedule = {
  timeZone: LONDON,
  slotMinutes: 30,
  bufferMinutes: 15,
  leadTimeHours: 0,
  horizonDays: 7,
  maxPerDay: 99,
  hours: {
    0: [],
    1: [["09:00", "11:00"]],
    2: [["09:00", "11:00"]],
    3: [["09:00", "11:00"]],
    4: [["09:00", "11:00"]],
    5: [["09:00", "11:00"]],
    6: [],
  },
  closed: [],
};

test("zoneOffsetMs tracks British Summer Time", () => {
  // 15 Jan 2026, GMT: no offset.
  assert.equal(zoneOffsetMs(Date.UTC(2026, 0, 15, 12), LONDON), 0);
  // 15 Jul 2026, BST: one hour ahead.
  assert.equal(zoneOffsetMs(Date.UTC(2026, 6, 15, 12), LONDON), 3_600_000);
});

test("a wall-clock time resolves to the right instant in winter and summer", () => {
  // 09:30 London in January is 09:30 UTC.
  assert.equal(wallTimeToUtc(2026, 1, 15, 9, 30, LONDON), Date.UTC(2026, 0, 15, 9, 30));
  // 09:30 London in July is 08:30 UTC.
  assert.equal(wallTimeToUtc(2026, 7, 15, 9, 30, LONDON), Date.UTC(2026, 6, 15, 8, 30));
});

test("the spring-forward day is still an hour out of the naive answer", () => {
  // Clocks go forward 01:00 -> 02:00 on 29 March 2026. A 10:00 call that day is
  // 09:00 UTC, not 10:00. This is the exact case a fixed offset gets wrong.
  assert.equal(wallTimeToUtc(2026, 3, 29, 10, 0, LONDON), Date.UTC(2026, 2, 29, 9, 0));
});

test("the autumn-back day resolves too", () => {
  // Clocks go back on 25 October 2026; 10:00 that day is 10:00 UTC.
  assert.equal(wallTimeToUtc(2026, 10, 25, 10, 0, LONDON), Date.UTC(2026, 9, 25, 10, 0));
});

test("a zone behind UTC resolves the other way", () => {
  // 09:00 in New York on a winter day is 14:00 UTC.
  assert.equal(wallTimeToUtc(2026, 1, 15, 9, 0, "America/New_York"), Date.UTC(2026, 0, 15, 14, 0));
});

test("local date and weekday follow the zone, not UTC", () => {
  // 23:30 UTC on a Monday is already Tuesday in Tokyo.
  const instant = Date.UTC(2026, 0, 12, 23, 30); // Monday
  assert.equal(localDateKey(instant, LONDON), "2026-01-12");
  assert.equal(localDateKey(instant, "Asia/Tokyo"), "2026-01-13");
  assert.equal(localDayOfWeek(instant, LONDON), 1);
  assert.equal(localDayOfWeek(instant, "Asia/Tokyo"), 2);
});

test("overlapping is exclusive at the boundary, so adjacent intervals do not collide", () => {
  assert.equal(overlaps({ start: 0, end: 10 }, { start: 10, end: 20 }), false);
  assert.equal(overlaps({ start: 0, end: 11 }, { start: 10, end: 20 }), true);
});

test("open slots fall inside the window and stop before it ends", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0); // Monday 00:00 UTC
  const slots = openSlots({ ...schedule, horizonDays: 1 }, [], now);
  const monday = slots.filter((s) => localDateKey(s, LONDON) === "2026-01-12");
  assert.deepEqual(
    monday.map((s) => new Date(s).toISOString()),
    [
      "2026-01-12T09:00:00.000Z",
      "2026-01-12T09:30:00.000Z",
      "2026-01-12T10:00:00.000Z",
      "2026-01-12T10:30:00.000Z",
    ],
  );
});

test("a busy interval removes its slot and the one whose buffer would run into it", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0);
  const busy = [{ start: Date.UTC(2026, 0, 12, 10, 0), end: Date.UTC(2026, 0, 12, 10, 30) }];
  const slots = openSlots({ ...schedule, horizonDays: 1 }, busy, now)
    .filter((s) => localDateKey(s, LONDON) === "2026-01-12")
    .map((s) => new Date(s).toISOString());

  // 10:00 is taken. 09:30 goes too: it runs to 10:00 and its 15-minute buffer
  // would land inside the booked call.
  assert.deepEqual(slots, ["2026-01-12T09:00:00.000Z", "2026-01-12T10:30:00.000Z"]);
});

test("lead time hides slots that are too soon", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0);
  const slots = openSlots({ ...schedule, horizonDays: 1, leadTimeHours: 10 }, [], now)
    .filter((s) => localDateKey(s, LONDON) === "2026-01-12");
  // Earliest bookable is 10:00 UTC, so 09:00 and 09:30 are gone.
  assert.deepEqual(slots.map((s) => new Date(s).toISOString()), [
    "2026-01-12T10:00:00.000Z",
    "2026-01-12T10:30:00.000Z",
  ]);
});

test("maxPerDay caps a day without touching the next", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0);
  const slots = openSlots({ ...schedule, horizonDays: 2, maxPerDay: 2 }, [], now);
  const byDay = new Map<string, number>();
  for (const s of slots) {
    const k = localDateKey(s, LONDON);
    byDay.set(k, (byDay.get(k) ?? 0) + 1);
  }
  assert.equal(byDay.get("2026-01-12"), 2);
  assert.equal(byDay.get("2026-01-13"), 2);
});

test("a closed date yields nothing while its neighbours still do", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0);
  const slots = openSlots({ ...schedule, horizonDays: 2, closed: ["2026-01-13"] }, [], now);
  const days = new Set(slots.map((s) => localDateKey(s, LONDON)));
  assert.equal(days.has("2026-01-12"), true);
  assert.equal(days.has("2026-01-13"), false);
});

test("weekends are closed and the weekday either side is not", () => {
  const now = Date.UTC(2026, 0, 16, 0, 0); // Friday
  const slots = openSlots({ ...schedule, horizonDays: 4 }, [], now);
  const days = new Set(slots.map((s) => localDateKey(s, LONDON)));
  assert.equal(days.has("2026-01-16"), true); // Fri
  assert.equal(days.has("2026-01-17"), false); // Sat
  assert.equal(days.has("2026-01-18"), false); // Sun
  assert.equal(days.has("2026-01-19"), true); // Mon
});

test("slots over the spring-forward weekend stay on the owner's clock", () => {
  // Monday 30 March 2026, the first working day after the change. 09:00 London
  // is now 08:00 UTC; a scheduler holding a winter offset would say 09:00 UTC.
  const now = Date.UTC(2026, 2, 30, 0, 0);
  const slots = openSlots({ ...schedule, horizonDays: 1 }, [], now)
    .filter((s) => localDateKey(s, LONDON) === "2026-03-30");
  assert.equal(new Date(slots[0]).toISOString(), "2026-03-30T08:00:00.000Z");
});

test("slots are chronological and unique", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0);
  const slots = openSlots({ ...schedule, hours: { ...schedule.hours, 1: [["09:00", "10:00"], ["14:00", "15:00"]] } }, [], now);
  assert.deepEqual(slots, [...new Set(slots)].sort((a, b) => a - b));
});

/**
 * Round-the-clock availability, which is what the site runs. It reaches two
 * boundaries the weekday schedule never did: midnight, and the short and long
 * days either side of a clock change.
 */
const allHours: Schedule = {
  ...schedule,
  // Uncapped, like the real config. A fixed 48 here hid the 25-hour day.
  maxPerDay: Number.POSITIVE_INFINITY,
  hours: {
    0: [["00:00", "24:00"]],
    1: [["00:00", "24:00"]],
    2: [["00:00", "24:00"]],
    3: [["00:00", "24:00"]],
    4: [["00:00", "24:00"]],
    5: [["00:00", "24:00"]],
    6: [["00:00", "24:00"]],
  },
};

test("a 24:00 end runs the day out to midnight without spilling into the next", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0);
  const slots = openSlots({ ...allHours, horizonDays: 1, bufferMinutes: 0 }, [], now)
    .filter((s) => localDateKey(s, LONDON) === "2026-01-12");
  assert.equal(slots.length, 48, "a 24-hour day holds 48 half-hour slots");
  assert.equal(new Date(slots[0]).toISOString(), "2026-01-12T00:00:00.000Z");
  assert.equal(new Date(slots[47]).toISOString(), "2026-01-12T23:30:00.000Z");
});

test("midnight is offered, and belongs to the day it starts", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0);
  const slots = openSlots({ ...allHours, horizonDays: 2, bufferMinutes: 0 }, [], now);
  const midnight = Date.UTC(2026, 0, 13, 0, 0);
  assert.ok(slots.includes(midnight), "00:00 must be bookable");
  assert.equal(localDateKey(midnight, LONDON), "2026-01-13");
});

test("the day the clocks go forward is 23 hours long, not 24", () => {
  // 29 March 2026: 01:00 becomes 02:00, so that local day has 46 half-hours.
  const now = Date.UTC(2026, 2, 29, 0, 0);
  const slots = openSlots({ ...allHours, horizonDays: 1, bufferMinutes: 0, leadTimeHours: 0 }, [], now)
    .filter((s) => localDateKey(s, LONDON) === "2026-03-29");
  assert.equal(slots.length, 46);
});

test("the day the clocks go back is 25 hours long", () => {
  // 25 October 2026: 02:00 becomes 01:00, so that local day has 50 half-hours.
  //
  // `now` is the day before, deliberately. Midnight UTC on the 25th is already
  // 01:00 in London -- the clocks have not gone back yet at that instant -- so
  // starting there would correctly drop the first two slots as past, and the
  // count would say 48 for a reason that has nothing to do with the clocks.
  const now = Date.UTC(2026, 9, 24, 12, 0);
  const slots = openSlots({ ...allHours, horizonDays: 2, bufferMinutes: 0, leadTimeHours: 0 }, [], now)
    .filter((s) => localDateKey(s, LONDON) === "2026-10-25");
  assert.equal(slots.length, 50);
  // The day opens at 23:00 UTC the night before, because that is 00:00 BST.
  assert.equal(new Date(slots[0]).toISOString(), "2026-10-24T23:00:00.000Z");
  assert.equal(new Date(slots[49]).toISOString(), "2026-10-25T23:30:00.000Z");
});

test("a slot already in the past is never offered", () => {
  // The guard that made the test above read 48 until its `now` was moved.
  const now = Date.UTC(2026, 0, 12, 9, 15);
  const slots = openSlots({ ...allHours, horizonDays: 1, bufferMinutes: 0, leadTimeHours: 0 }, [], now);
  assert.ok(slots.every((s) => s >= now), "every slot must be at or after now");
  assert.equal(new Date(slots[0]).toISOString(), "2026-01-12T09:30:00.000Z");
});

test("weekends are open when every day is", () => {
  const now = Date.UTC(2026, 0, 16, 0, 0); // Friday
  const days = new Set(
    openSlots({ ...allHours, horizonDays: 3 }, [], now).map((s) => localDateKey(s, LONDON)),
  );
  assert.equal(days.has("2026-01-17"), true, "Saturday");
  assert.equal(days.has("2026-01-18"), true, "Sunday");
});

test("a busy block still carves a hole out of a 24/7 day", () => {
  const now = Date.UTC(2026, 0, 12, 0, 0);
  const busy = [{ start: Date.UTC(2026, 0, 12, 2, 0), end: Date.UTC(2026, 0, 12, 6, 0) }];
  const slots = openSlots({ ...allHours, horizonDays: 1, bufferMinutes: 0 }, busy, now)
    .filter((s) => localDateKey(s, LONDON) === "2026-01-12");
  assert.equal(slots.length, 48 - 8);
  assert.equal(slots.includes(Date.UTC(2026, 0, 12, 3, 0)), false);
  assert.equal(slots.includes(Date.UTC(2026, 0, 12, 6, 0)), true);
});
