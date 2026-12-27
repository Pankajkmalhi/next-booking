/**
 * Slot generation for the booking page.
 *
 * Pure: no network, no clock of its own beyond the `now` you pass in. The
 * Google Calendar side lives in googleCalendar.ts and hands this module a list
 * of busy intervals; everything here is arithmetic, so it can be tested
 * exhaustively without credentials.
 *
 * Timezones are the whole difficulty. Availability is written in the owner's
 * wall clock ("Tuesdays, 09:30 to 12:30"), which is NOT a fixed offset from
 * UTC -- it shifts twice a year, and the shift days are exactly the days a
 * naive scheduler offers a call at the wrong hour. So every wall-clock time is
 * resolved to an instant through the IANA zone, via Intl, at the date it falls
 * on. No date library is needed for this and none is added.
 */

export interface Interval {
  /** Inclusive start, as an epoch milliseconds value. */
  start: number;
  /** Exclusive end. */
  end: number;
}

export interface Schedule {
  /** IANA zone the `hours` below are written in. */
  timeZone: string;
  /** Length of a call. */
  slotMinutes: number;
  /** Quiet gap kept after every call, so two calls never abut. */
  bufferMinutes: number;
  /** Nothing bookable sooner than this, so a call is never a surprise. */
  leadTimeHours: number;
  /** Nothing bookable further out than this. */
  horizonDays: number;
  /** Cap on calls in any one local day. */
  maxPerDay: number;
  /** Local wall clock, keyed by JS day number (0 = Sunday). "HH:MM" pairs. */
  hours: Record<number, Array<[string, string]>>;
  /** Local YYYY-MM-DD dates with no availability at all. */
  closed: string[];
}

/*
 * A note on `timeZone: zone` below, which looks redundant.
 *
 * It is load-bearing. These helpers used to name the parameter `timeZone` and
 * pass it to Intl with the ES6 shorthand `{ timeZone, ... }`. That is correct
 * TypeScript and correct JavaScript, and it shipped a production-only
 * ReferenceError: SWC inlined `localDayOfWeek` into `openSlots`, renamed the
 * parameter to `d` at every ordinary use -- `f(g,d)`, `e(l,o,w,g,j,d)` -- and
 * left the shorthand standing as the literal name `timeZone`, which no longer
 * existed in that scope. Slots then failed with
 * `ReferenceError: timeZone is not defined` in production only; the source,
 * tsc, and every unminified test pass, because the bug is created by the
 * minifier.
 *
 * Naming the parameter `zone` makes the shorthand impossible to write, so the
 * property is always emitted explicitly and the inliner has nothing to drop.
 * Do not "simplify" these back to shorthand.
 */

/**
 * How far the zone's wall clock is ahead of UTC at a given instant, in ms.
 * Negative west of Greenwich.
 */
export function zoneOffsetMs(utcMs: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));

  const got: Record<string, string> = {};
  for (const p of parts) if (p.type !== "literal") got[p.type] = p.value;

  // Some engines render midnight as hour 24 rather than 00.
  const hour = got.hour === "24" ? 0 : Number(got.hour);
  const asIfUtc = Date.UTC(
    Number(got.year),
    Number(got.month) - 1,
    Number(got.day),
    hour,
    Number(got.minute),
    Number(got.second),
  );
  return asIfUtc - utcMs;
}

/**
 * Resolve a wall-clock time in `timeZone` to the instant it names.
 *
 * Two passes, not one. The offset has to be sampled at the answer, but the
 * answer is what we are solving for, so the first pass samples at the guess
 * and the second corrects it. That second pass is what makes the DST changeover
 * days come out right rather than an hour off.
 */
export function wallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  zone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const once = guess - zoneOffsetMs(guess, zone);
  return guess - zoneOffsetMs(once, zone);
}

/** The local calendar date, as YYYY-MM-DD, that an instant falls on in a zone. */
export function localDateKey(utcMs: number, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(utcMs));
  const got: Record<string, string> = {};
  for (const p of parts) if (p.type !== "literal") got[p.type] = p.value;
  return `${got.year}-${got.month}-${got.day}`;
}

/** The day of week (0 = Sunday) an instant falls on in a zone. */
export function localDayOfWeek(utcMs: number, zone: string): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" }).format(
    new Date(utcMs),
  );
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
}

const HHMM = /^(\d{2}):(\d{2})$/;

function parseHHMM(value: string): [number, number] {
  const m = HHMM.exec(value);
  if (!m) throw new Error(`schedule hours must be "HH:MM", got ${JSON.stringify(value)}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  // "24:00" is the midnight that ENDS the day, which is the only way to write
  // a window running to the end of it -- "23:59" would drop the last slot, and
  // "00:00" would be the same day's beginning. Date.UTC normalises hour 24 to
  // 00:00 the next day, so no special case is needed past this point.
  if (h === 24 && min === 0) return [24, 0];
  if (h > 23 || min > 59) throw new Error(`schedule hours out of range: ${value}`);
  return [h, min];
}

/** True when the two intervals share any instant at all. */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Every slot that is open for booking.
 *
 * `busy` comes from the owner's real calendar, so a slot is offered only when
 * the owner is genuinely free -- the one thing a hand-rolled scheduler usually
 * gets wrong. A slot is withheld when the call itself OR its trailing buffer
 * collides with something, so back-to-back calls cannot be booked.
 */
export function openSlots(schedule: Schedule, busy: Interval[], now: number): number[] {
  const {
    timeZone,
    slotMinutes,
    bufferMinutes,
    leadTimeHours,
    horizonDays,
    maxPerDay,
    hours,
    closed,
  } = schedule;

  const earliest = now + leadTimeHours * 3_600_000;
  const latest = now + horizonDays * 86_400_000;
  const slotMs = slotMinutes * 60_000;
  const blockMs = (slotMinutes + bufferMinutes) * 60_000;
  const closedSet = new Set(closed);

  const open: number[] = [];
  const perDay = new Map<string, number>();

  // Walk local days rather than UTC days: a day is a day in the owner's zone,
  // and the two disagree for part of every day.
  for (let d = 0; d <= horizonDays + 1; d += 1) {
    const probe = now + d * 86_400_000;
    const dateKey = localDateKey(probe, timeZone);
    if (closedSet.has(dateKey)) continue;

    const windows = hours[localDayOfWeek(probe, timeZone)];
    if (!windows || windows.length === 0) continue;

    const [y, m, dd] = dateKey.split("-").map(Number);

    for (const [from, to] of windows) {
      const [fh, fm] = parseHHMM(from);
      const [th, tm] = parseHHMM(to);
      const windowStart = wallTimeToUtc(y, m, dd, fh, fm, timeZone);
      const windowEnd = wallTimeToUtc(y, m, dd, th, tm, timeZone);

      for (let s = windowStart; s + slotMs <= windowEnd; s += slotMs) {
        if (s < earliest || s > latest) continue;

        const key = localDateKey(s, timeZone);
        if ((perDay.get(key) ?? 0) >= maxPerDay) continue;

        // The call plus its buffer must be clear.
        const guarded: Interval = { start: s, end: s + blockMs };
        if (busy.some((b) => overlaps(guarded, b))) continue;

        open.push(s);
        perDay.set(key, (perDay.get(key) ?? 0) + 1);
      }
    }
  }

  // Local days are walked in order but windows within a day are not guaranteed
  // to be, and a caller rendering a list wants them chronological.
  return [...new Set(open)].sort((a, b) => a - b);
}

/** Human label for a slot, rendered in whichever zone the reader is in. */
export function formatSlot(utcMs: number, zone: string, locale = "en-GB"): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(utcMs));
}
