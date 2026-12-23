/**
 * POST /api/book — take a slot.
 *
 * The re-check against live availability before writing is the important part:
 * two people can load the page, see the same slot, and submit seconds apart.
 */
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  SCHEDULE,
  openSlots,
  busyIntervals,
  createBooking,
  calendarConfigured,
  visitorConfirmation,
  hostNotification,
  type BookingDetails,
} from "next-booking";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  // TODO: your own rate limiting and bot protection belong here.

  if (!calendarConfigured()) {
    return NextResponse.json({ error: "Booking is not available." }, { status: 503 });
  }

  const body = (await req.json().catch(() => null)) as {
    startMs?: number; name?: string; email?: string; topic?: string; timeZone?: string;
  } | null;

  if (!body?.startMs || !body.name || !body.email) {
    return NextResponse.json({ error: "Missing required fields." }, { status: 400 });
  }

  const now = Date.now();
  const busy = await busyIntervals(now, now + SCHEDULE.horizonDays * 864e5);

  // Still free? Someone may have taken it since the page loaded.
  if (!openSlots(SCHEDULE, busy, now).includes(body.startMs)) {
    return NextResponse.json({ error: "That time has just been taken." }, { status: 409 });
  }

  const cancelToken = randomUUID();
  const eventId = await createBooking({
    startMs: body.startMs,
    name: body.name,
    email: body.email,
    topic: body.topic ?? "",
    cancelToken,
  });

  const details: BookingDetails = {
    eventId,
    cancelToken,
    startMs: body.startMs,
    endMs: body.startMs + SCHEDULE.slotMinutes * 60_000,
    name: body.name,
    email: body.email,
    topic: body.topic ?? "",
    timeZone: body.timeZone || SCHEDULE.timeZone,
    hostEmail: process.env.BOOKING_HOST_EMAIL ?? "",
  };

  // These return messages; sending them is yours. See the README.
  const toVisitor = visitorConfirmation(details);
  const toHost = hostNotification(details);
  // await yourMailer(toVisitor); await yourMailer(toHost);
  void toVisitor; void toHost;

  return NextResponse.json({ ok: true, eventId });
}
