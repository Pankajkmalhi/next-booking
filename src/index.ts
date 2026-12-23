/**
 * next-booking: a booking scheduler that stores nothing.
 *
 * The calendar is the database. A booking is an event on it; cancelling in your
 * calendar app frees the slot on the site; availability is read from the same
 * place you actually keep your diary. There is no table to migrate and no state
 * to fall out of step with reality.
 */

export { SCHEDULE, CALL_MINUTES } from "./config.ts";
export { branding, type Branding } from "./branding.ts";
export type { LeadMail } from "./types.ts";

export {
  type Interval,
  type Schedule,
  openSlots,
  formatSlot,
  wallTimeToUtc,
  localDateKey,
  localDayOfWeek,
  zoneOffsetMs,
  overlaps,
} from "./scheduling.ts";

export { type IcsEvent, buildIcs, icsStamp, fold } from "./ics.ts";

export {
  type BookingEvent,
  type NewBooking,
  calendarId,
  calendarConfigured,
  accessToken,
  resetTokenCache,
  busyIntervals,
  listBookings,
  createBooking,
  markReminded,
  findByCancelToken,
  cancelBooking,
} from "./googleCalendar.ts";

export {
  type BookingDetails,
  visitorConfirmation,
  hostNotification,
  reminder,
  cancellation,
} from "./mail.ts";
