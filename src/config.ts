/**
 * When calls can be booked. Currently: any time, any day, UK time.
 *
 * This is the file to edit to change availability -- times are the owner's own
 * wall clock in `timeZone`, and the arithmetic in scheduling.ts resolves them
 * through the IANA database, so they stay correct across the clock changes
 * without anyone touching this file twice a year.
 *
 * Availability here is the OUTER bound. The real calendar is read on every
 * request and anything already in it is subtracted, so blocking time in the
 * calendar app is the normal way to make a day unavailable. `closed` is only
 * for dates known far enough ahead to be worth writing down.
 */

import type { Schedule } from "./scheduling.ts";

export const SCHEDULE: Schedule = {
  /**
   * Everything below is UK time. Slots are generated on this clock and then
   * shown to each visitor in their own, so someone in Karachi books 20:00
   * their time and it lands at 15:00 here -- one call, two correct labels.
   */
  timeZone: "Europe/London",
  slotMinutes: 30,
  /** A quarter hour after each call, so two can never run back to back. */
  bufferMinutes: 15,
  /**
   * Open round the clock, every day, UK time.
   *
   * "24:00" is the midnight that ends the day. The windows do not wrap past
   * it: each local day is generated on its own, which is what keeps the clock
   * changes right -- the day the UK springs forward is 23 hours long, and this
   * produces 23 hours of slots for it rather than 24.
   */
  hours: {
    0: [["00:00", "24:00"]], // Sunday
    1: [["00:00", "24:00"]],
    2: [["00:00", "24:00"]],
    3: [["00:00", "24:00"]],
    4: [["00:00", "24:00"]],
    5: [["00:00", "24:00"]],
    6: [["00:00", "24:00"]], // Saturday
  },
  /**
   * Two hours. Round-the-clock availability with half a day of notice would
   * still have shown nothing bookable today, which is not what 24/7 means to
   * anyone looking at the page.
   */
  leadTimeHours: 2,
  horizonDays: 21,
  /**
   * No cap, and written as Infinity rather than a big number on purpose.
   *
   * 48 looked like "a day's worth of half-hours" and was wrong: the day the
   * clocks go back is twenty-FIVE hours long, so it holds 50, and the cap is
   * applied in time order -- it would have silently dropped the last hour of
   * that one day a year, which is close to undiagnosable. A cap also does not
   * spread calls out; it just takes the earliest N and hides the rest.
   *
   * To limit calls per day, set a number here (e.g. 4). It will apply from
   * midnight UK time onward.
   */
  maxPerDay: Number.POSITIVE_INFINITY,
  /**
   * Empty on purpose. 24/7 means no closed days; block time in the calendar
   * instead and it disappears from the site on the next request. This list is
   * only for dates worth committing to the repo well in advance.
   */
  closed: [],
};

/** How long a call runs, in minutes, for anything that needs it outside SCHEDULE. */
export const CALL_MINUTES = SCHEDULE.slotMinutes;
