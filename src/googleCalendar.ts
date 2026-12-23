/**
 * The booking store.
 *
 * There is no database here, and deliberately so: the owner's calendar IS the
 * record. A booking is an event on it, cancelling in the calendar app frees
 * the slot on the site, and availability is read from the same place the owner
 * actually keeps their diary -- so the site cannot offer a time they have
 * already given away to something booked elsewhere.
 *
 * No SDK. `googleapis` is a very large dependency for four REST calls, so the
 * service-account JWT is signed here with node:crypto and the endpoints are
 * called directly. That is about forty lines and no supply-chain surface.
 *
 * freeBusy is also the privacy-preserving read: it returns busy intervals and
 * nothing else -- no titles, no attendees, no descriptions. The public slots
 * endpoint therefore cannot leak what the owner is doing, only that they are
 * unavailable, which is all a visitor needs.
 */

import { createSign } from "node:crypto";
import type { Interval } from "./scheduling.ts";
import { branding } from "./branding.ts";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const SCOPE = "https://www.googleapis.com/auth/calendar";

const env = (name: string): string => (process.env[name] || "").trim();

/** The calendar bookings are written to. */
export const calendarId = (): string => env("GOOGLE_CALENDAR_ID");

/**
 * Whether the integration can run at all.
 *
 * Checked before every route so an unconfigured deployment degrades to "no
 * calendar connected" rather than a 500. The site shipped for months without a
 * scheduler; it must not start erroring because one is half-configured.
 */
export function calendarConfigured(): boolean {
  return Boolean(env("GOOGLE_SA_EMAIL") && env("GOOGLE_SA_PRIVATE_KEY") && calendarId());
}

const b64url = (input: string | Buffer): string => Buffer.from(input).toString("base64url");

/**
 * A pasted PEM arrives with literal backslash-n rather than newlines, because
 * that is the only way to get a multi-line value through most dashboards.
 */
function privateKey(): string {
  return env("GOOGLE_SA_PRIVATE_KEY").replace(/\\n/g, "\n");
}

let cached: { token: string; expires: number } | null = null;

/** An access token, reused until it is nearly stale. */
export async function accessToken(): Promise<string> {
  const now = Date.now();
  if (cached && cached.expires > now + 60_000) return cached.token;

  const iat = Math.floor(now / 1000);
  const claims = {
    iss: env("GOOGLE_SA_EMAIL"),
    scope: SCOPE,
    aud: TOKEN_ENDPOINT,
    iat,
    exp: iat + 3600,
  };

  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const assertion = `${unsigned}.${signer.sign(privateKey()).toString("base64url")}`;

  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!res.ok) {
    // The body can echo the assertion; only the status is safe to surface.
    throw new Error(`google token exchange failed: ${res.status}`);
  }

  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error("google token exchange returned no access_token");

  cached = { token: body.access_token, expires: now + (body.expires_in ?? 3600) * 1000 };
  return cached.token;
}

/** Reset the memoised token. Tests only. */
export function resetTokenCache(): void {
  cached = null;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${CALENDAR_API}${path}`, {
    ...init,
    headers: {
      ...(init.headers || {}),
      Authorization: `Bearer ${await accessToken()}`,
      "Content-Type": "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`google calendar ${init.method ?? "GET"} ${path.split("?")[0]} failed: ${res.status}`);
  }
  return (await res.json()) as T;
}

/** Busy intervals on the booking calendar, titles and attendees excluded. */
export async function busyIntervals(fromMs: number, toMs: number): Promise<Interval[]> {
  const body = await call<{ calendars?: Record<string, { busy?: Array<{ start: string; end: string }> }> }>(
    "/freeBusy",
    {
      method: "POST",
      body: JSON.stringify({
        timeMin: new Date(fromMs).toISOString(),
        timeMax: new Date(toMs).toISOString(),
        items: [{ id: calendarId() }],
      }),
    },
  );

  const busy = body.calendars?.[calendarId()]?.busy ?? [];
  return busy.map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }));
}

export interface BookingEvent {
  id: string;
  summary: string;
  start: number;
  end: number;
  attendeeEmail: string;
  attendeeName: string;
  reminded: string[];
}

interface RawEvent {
  id: string;
  summary?: string;
  status?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
  extendedProperties?: { private?: Record<string, string> };
}

function toBooking(e: RawEvent): BookingEvent | null {
  const start = e.start?.dateTime ? Date.parse(e.start.dateTime) : NaN;
  const end = e.end?.dateTime ? Date.parse(e.end.dateTime) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const priv = e.extendedProperties?.private ?? {};
  return {
    id: e.id,
    summary: e.summary ?? "",
    start,
    end,
    attendeeEmail: priv.attendeeEmail ?? "",
    attendeeName: priv.attendeeName ?? "",
    reminded: (priv.reminded ?? "").split(",").filter(Boolean),
  };
}

/**
 * Bookings this site created, in a window.
 *
 * Filtered on a private extended property rather than returning everything on
 * the calendar: the reminder cron must never email someone about a dentist
 * appointment the owner put in by hand.
 */
export async function listBookings(fromMs: number, toMs: number): Promise<BookingEvent[]> {
  const params = new URLSearchParams({
    timeMin: new Date(fromMs).toISOString(),
    timeMax: new Date(toMs).toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
    privateExtendedProperty: `source=${branding().sourceTag}`,
  });
  const body = await call<{ items?: RawEvent[] }>(
    `/calendars/${encodeURIComponent(calendarId())}/events?${params}`,
  );
  return (body.items ?? [])
    .filter((e) => e.status !== "cancelled")
    .map(toBooking)
    .filter((b): b is BookingEvent => b !== null);
}

export interface NewBooking {
  startMs: number;
  endMs: number;
  name: string;
  email: string;
  company: string;
  topic: string;
  timeZone: string;
  cancelToken: string;
}

/** Write the booking onto the calendar. Returns the event id. */
export async function createBooking(b: NewBooking): Promise<string> {
  const description = [
    `Booked from ${branding().siteOrigin}`,
    ``,
    `Name:    ${b.name}`,
    `Email:   ${b.email}`,
    b.company ? `Company: ${b.company}` : null,
    `Their timezone: ${b.timeZone}`,
    ``,
    `What they want to talk about:`,
    b.topic,
  ]
    .filter((line) => line !== null)
    .join("\n");

  const created = await call<{ id: string }>(
    `/calendars/${encodeURIComponent(calendarId())}/events`,
    {
      method: "POST",
      body: JSON.stringify({
        summary: `Intro call — ${b.name}${b.company ? ` (${b.company})` : ""}`,
        description,
        start: { dateTime: new Date(b.startMs).toISOString() },
        end: { dateTime: new Date(b.endMs).toISOString() },
        // Google's own popup reminders, independent of our email ones, so the
        // owner is nudged even if the cron is down.
        reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 30 }] },
        extendedProperties: {
          private: {
            source: branding().sourceTag,
            attendeeEmail: b.email,
            attendeeName: b.name,
            cancelToken: b.cancelToken,
            reminded: "",
          },
        },
      }),
    },
  );
  return created.id;
}

/** Record that a reminder of this kind has gone out, so it goes out once. */
export async function markReminded(eventId: string, kind: string, already: string[]): Promise<void> {
  const next = [...new Set([...already, kind])].join(",");
  await call(`/calendars/${encodeURIComponent(calendarId())}/events/${encodeURIComponent(eventId)}`, {
    method: "PATCH",
    body: JSON.stringify({ extendedProperties: { private: { reminded: next } } }),
  });
}

/** Look a booking up by the token in its cancellation link. */
export async function findByCancelToken(token: string): Promise<BookingEvent | null> {
  const params = new URLSearchParams({
    timeMin: new Date(Date.now() - 86_400_000).toISOString(),
    timeMax: new Date(Date.now() + 365 * 86_400_000).toISOString(),
    singleEvents: "true",
    maxResults: "10",
    privateExtendedProperty: `cancelToken=${token}`,
  });
  const body = await call<{ items?: RawEvent[] }>(
    `/calendars/${encodeURIComponent(calendarId())}/events?${params}`,
  );
  const found = (body.items ?? []).filter((e) => e.status !== "cancelled").map(toBooking);
  return found[0] ?? null;
}

/** Remove the booking, which frees the slot on the next availability read. */
export async function cancelBooking(eventId: string): Promise<void> {
  const res = await fetch(
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId())}/events/${encodeURIComponent(eventId)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${await accessToken()}` } },
  );
  // 410 means it was already gone, which is the outcome the caller wanted.
  if (!res.ok && res.status !== 410) {
    throw new Error(`google calendar DELETE event failed: ${res.status}`);
  }
}
