/**
 * Everything that makes a booking yours rather than someone else's.
 *
 * In the codebase this was extracted from, these values were literals scattered
 * through the mail templates and the calendar writes. They are gathered here so
 * that adopting this library is editing one file, not grepping for a company
 * name across four.
 *
 * All of it is optional. The defaults produce a working, if anonymous, booking
 * flow, so you can get the calendar integration running before you decide what
 * the emails should say.
 */

const env = (name: string, fallback: string): string =>
  (process.env[name] || "").trim() || fallback;

export interface Branding {
  /** Appears in subjects, invitations and email bodies. */
  brand: string;
  /** Used for iCalendar UIDs, which must be globally unique and stable. */
  domain: string;
  /** The calendar event's title. */
  eventSummary: string;
  /** Where the booking came from. Written to the event so you can filter later. */
  sourceTag: string;
  /** Public origin, for links inside emails. No trailing slash. */
  siteOrigin: string;
}

export function branding(): Branding {
  const brand = env("BOOKING_BRAND", "Our team");
  const domain = env("BOOKING_DOMAIN", "example.com");
  return {
    brand,
    domain,
    eventSummary: env("BOOKING_EVENT_SUMMARY", `Intro call with ${brand}`),
    sourceTag: env("BOOKING_SOURCE_TAG", "next-booking"),
    siteOrigin: env("APP_URL", "http://localhost:3000").replace(/\/$/, ""),
  };
}
