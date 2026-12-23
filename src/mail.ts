/**
 * The four emails a booking sends: confirmation to the visitor, notification
 * to us, a reminder, and a cancellation.
 *
 * Every time is rendered in the reader's own zone with the zone named, because
 * the two ends of an intro call are routinely in different ones and "14:00"
 * alone is how people miss them. The visitor's confirmation carries the .ics,
 * so the call lands in whatever calendar they actually use.
 */

import { buildIcs } from "./ics.ts";
import { formatSlot } from "./scheduling.ts";
import type { LeadMail } from "./types.ts";
import { branding } from "./branding.ts";

export interface BookingDetails {
  eventId: string;
  startMs: number;
  endMs: number;
  name: string;
  email: string;
  company: string;
  topic: string;
  /** The visitor's zone, as their browser reported it. */
  timeZone: string;
  /** The owner's zone, from SCHEDULE. */
  hostTimeZone: string;
  cancelToken: string;
  hostEmail: string;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const cancelUrl = (token: string): string => `${branding().siteOrigin}/book-demo/cancel?t=${encodeURIComponent(token)}`;

function shell(heading: string, rows: Array<[string, string]>, body: string[], footer: string): string {
  return `<div style="font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;color:#131313">
  <h1 style="font-size:20px;margin:0 0 16px">${esc(heading)}</h1>
  <table style="border-collapse:collapse;margin:0 0 18px">
    ${rows
      .map(
        ([k, v]) =>
          `<tr><td style="padding:4px 16px 4px 0;color:#6B6B72;font-size:14px">${esc(k)}</td><td style="padding:4px 0;font-size:14px"><strong>${esc(v)}</strong></td></tr>`,
      )
      .join("")}
  </table>
  ${body.map((p) => `<p style="font-size:14px;line-height:1.6;margin:0 0 12px">${p}</p>`).join("")}
  <p style="font-size:12px;color:#6B6B72;margin:20px 0 0">${footer}</p>
</div>`;
}

/** Confirmation to the person who booked, carrying the calendar invitation. */
export function visitorConfirmation(b: BookingDetails): LeadMail {
  const theirTime = formatSlot(b.startMs, b.timeZone);
  const ics = buildIcs({
    uid: `${b.eventId}@${branding().domain}`,
    startMs: b.startMs,
    endMs: b.endMs,
    summary: branding().eventSummary,
    description: `A 30-minute call about your project.\n\nWhat you told us:\n${b.topic}\n\nNeed to cancel or move it: ${cancelUrl(b.cancelToken)}`,
    organizerName: branding().brand,
    organizerEmail: b.hostEmail,
    attendeeName: b.name,
    attendeeEmail: b.email,
    url: `${branding().siteOrigin}/book-demo`,
  });

  const text = [
    `Your call is booked for ${theirTime}.`,
    ``,
    `It is 30 minutes. We will call you, or send a link if you would rather have video.`,
    ``,
    `What you told us you want to talk about:`,
    b.topic,
    ``,
    `Need to cancel? ${cancelUrl(b.cancelToken)}`,
    ``,
    `${branding().brand}`,
  ].join("\n");

  return {
    to: b.email,
    replyTo: b.hostEmail,
    subject: `Your call with ${branding().brand} — ${theirTime}`,
    text,
    html: shell(
      "Your call is booked",
      [
        ["When", theirTime],
        ["How long", "30 minutes"],
      ],
      [
        "We will call you, or send a video link if you would rather have one. There is nothing to install.",
        `<strong>What you told us:</strong><br>${esc(b.topic).replace(/\n/g, "<br>")}`,
      ],
      `Need to cancel or move it? <a href="${cancelUrl(b.cancelToken)}" style="color:#DC2626">Cancel this call</a>. The invitation is attached.`,
    ),
    attachments: [
      {
        filename: "call.ics",
        content: Buffer.from(ics, "utf8").toString("base64"),
        // METHOD is in the content type too, or some clients treat it as a file.
        contentType: 'text/calendar; charset=utf-8; method=REQUEST',
      },
    ],
  };
}

/** Notification to us. Reply-to is the visitor, so answering reaches them. */
export function hostNotification(b: BookingDetails): LeadMail {
  const ourTime = formatSlot(b.startMs, b.hostTimeZone);
  const theirTime = formatSlot(b.startMs, b.timeZone);
  const sameZone = b.timeZone === b.hostTimeZone;

  const text = [
    `New call booked: ${ourTime}`,
    sameZone ? "" : `Their local time: ${theirTime}`,
    ``,
    `Name:    ${b.name}`,
    `Email:   ${b.email}`,
    b.company ? `Company: ${b.company}` : "",
    ``,
    `What they want to talk about:`,
    b.topic,
    ``,
    `It is already on the calendar. Cancelling there frees the slot on the site.`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    replyTo: b.email,
    subject: `Call booked — ${b.name}${b.company ? ` (${b.company})` : ""}, ${ourTime}`,
    text,
    html: shell(
      "New call booked",
      [
        ["When (yours)", ourTime],
        ...(sameZone ? [] : ([["Their time", theirTime]] as Array<[string, string]>)),
        ["Name", b.name],
        ["Email", b.email],
        ...(b.company ? ([["Company", b.company]] as Array<[string, string]>) : []),
      ],
      [`<strong>What they want to talk about:</strong><br>${esc(b.topic).replace(/\n/g, "<br>")}`],
      "It is already on the calendar. Cancelling there frees the slot on the site.",
    ),
  };
}

/** Reminder, sent by the cron. `kind` is what the copy leads with. */
export function reminder(b: BookingDetails, kind: "24h" | "1h"): LeadMail {
  const theirTime = formatSlot(b.startMs, b.timeZone);
  const lead =
    kind === "24h"
      ? `Your call with ${branding().brand} is tomorrow`
      : `Your call with ${branding().brand} is in an hour`;

  return {
    to: b.email,
    replyTo: b.hostEmail,
    subject: `${lead} — ${theirTime}`,
    text: [
      `${lead}: ${theirTime}.`,
      ``,
      `What you told us you want to talk about:`,
      b.topic,
      ``,
      `Cannot make it? ${cancelUrl(b.cancelToken)}`,
      ``,
      `${branding().brand}`,
    ].join("\n"),
    html: shell(
      lead,
      [["When", theirTime], ["How long", "30 minutes"]],
      [`<strong>What you told us:</strong><br>${esc(b.topic).replace(/\n/g, "<br>")}`],
      `Cannot make it? <a href="${cancelUrl(b.cancelToken)}" style="color:#DC2626">Cancel this call</a> and the slot goes back.`,
    ),
  };
}

/** Sent to both sides when a booking is cancelled. */
export function cancellation(b: BookingDetails, to: "visitor" | "host"): LeadMail {
  const when = formatSlot(b.startMs, to === "host" ? b.hostTimeZone : b.timeZone);
  const ics = buildIcs({
    uid: `${b.eventId}@${branding().domain}`,
    startMs: b.startMs,
    endMs: b.endMs,
    summary: branding().eventSummary,
    description: "This call was cancelled.",
    organizerName: branding().brand,
    organizerEmail: b.hostEmail,
    attendeeName: b.name,
    attendeeEmail: b.email,
    method: "CANCEL",
    sequence: 1,
  });

  const base = {
    subject: `Cancelled — call on ${when}`,
    text: [
      `The call on ${when} has been cancelled.`,
      ``,
      to === "visitor"
        ? `No need to do anything. You can book another time whenever you like: ${branding().siteOrigin}/book-demo`
        : `${b.name} (${b.email}) cancelled. The slot is free again.`,
    ].join("\n"),
  };

  if (to === "host") {
    return {
      ...base,
      replyTo: b.email,
      html: shell("Call cancelled", [["When", when], ["Who", `${b.name} (${b.email})`]], [], "The slot is free again."),
    };
  }

  return {
    ...base,
    to: b.email,
    replyTo: b.hostEmail,
    html: shell(
      "Your call is cancelled",
      [["When", when]],
      [`No need to do anything. <a href="${branding().siteOrigin}/book-demo" style="color:#DC2626">Book another time</a> whenever suits.`],
      "The cancellation is attached, so it will clear from your calendar.",
    ),
    attachments: [
      {
        filename: "call-cancelled.ics",
        content: Buffer.from(ics, "utf8").toString("base64"),
        contentType: 'text/calendar; charset=utf-8; method=CANCEL',
      },
    ],
  };
}
