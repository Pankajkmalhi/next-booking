/**
 * Calendar invitations for the booked call.
 *
 * The event already exists on the owner's calendar; this is how it reaches the
 * visitor's. We send it ourselves rather than having Google invite them,
 * because a service account cannot invite attendees without domain-wide
 * delegation -- and an .ics attachment works in Outlook, Apple Mail and
 * anything else, which an invite from Google does less reliably.
 *
 * RFC 5545 is fussy in three ways that break clients silently: lines end CRLF,
 * no line may exceed 75 octets, and commas, semicolons and backslashes inside a
 * value must be escaped. All three are handled here.
 */

import { branding } from "./branding.ts";

export interface IcsEvent {
  uid: string;
  startMs: number;
  endMs: number;
  summary: string;
  description: string;
  organizerName: string;
  organizerEmail: string;
  attendeeName: string;
  attendeeEmail: string;
  url?: string;
  /** Bumped when an invitation is replaced, so clients update rather than duplicate. */
  sequence?: number;
  method?: "REQUEST" | "CANCEL";
}

/** RFC 5545 escaping. Backslash first, or it escapes the escapes. */
function esc(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** UTC stamp in the basic form the spec wants: 20261223T140000Z. */
export function icsStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/**
 * Fold to 75 octets. The limit counts bytes, not characters, so a name with an
 * accent in it folds earlier than its length suggests -- measured in UTF-8
 * here rather than assuming one byte per character.
 */
export function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;

  const out: string[] = [];
  let start = 0;
  let limit = 75;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // Never split a multi-byte sequence: continuation bytes are 10xxxxxx.
    while (end > start && end < bytes.length && (bytes[end] & 0b1100_0000) === 0b1000_0000) end -= 1;
    out.push(bytes.subarray(start, end).toString("utf8"));
    start = end;
    limit = 74; // continuation lines carry a leading space
  }
  return out.join("\r\n ");
}

export function buildIcs(event: IcsEvent): string {
  const method = event.method ?? "REQUEST";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${branding().brand}//Booking//EN`,
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${esc(event.uid)}`,
    `DTSTAMP:${icsStamp(Date.now())}`,
    `DTSTART:${icsStamp(event.startMs)}`,
    `DTEND:${icsStamp(event.endMs)}`,
    `SEQUENCE:${event.sequence ?? 0}`,
    `STATUS:${method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    `SUMMARY:${esc(event.summary)}`,
    `DESCRIPTION:${esc(event.description)}`,
    `ORGANIZER;CN=${esc(event.organizerName)}:mailto:${event.organizerEmail}`,
    `ATTENDEE;CN=${esc(event.attendeeName)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${event.attendeeEmail}`,
    event.url ? `URL:${esc(event.url)}` : null,
    "BEGIN:VALARM",
    "TRIGGER:-PT30M",
    "ACTION:DISPLAY",
    "DESCRIPTION:Reminder",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter((line): line is string => line !== null);

  return `${lines.map(fold).join("\r\n")}\r\n`;
}
