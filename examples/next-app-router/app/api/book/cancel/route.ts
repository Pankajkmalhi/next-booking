/**
 * POST /api/book/cancel — give the slot back.
 *
 * The token is the authorisation: it was generated at booking time, stored on
 * the event, and sent only to the person who booked. No login required, and no
 * way to cancel someone else's call by guessing an id.
 */
import { NextResponse } from "next/server";
import {
  calendarConfigured,
  findByCancelToken,
  cancelBooking,
  cancellation,
  SCHEDULE,
  type BookingDetails,
} from "next-booking";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!calendarConfigured()) {
    return NextResponse.json({ error: "Booking is not available." }, { status: 503 });
  }

  const { token } = ((await req.json().catch(() => null)) ?? {}) as { token?: string };
  if (!token) return NextResponse.json({ error: "Missing token." }, { status: 400 });

  const booking = await findByCancelToken(token);
  // Same answer whether the token is wrong or the call is already cancelled.
  if (!booking) return NextResponse.json({ ok: true });

  await cancelBooking(booking.eventId);

  const details: BookingDetails = {
    eventId: booking.eventId,
    cancelToken: token,
    startMs: booking.startMs,
    endMs: booking.endMs,
    name: booking.name,
    email: booking.email,
    topic: booking.topic,
    timeZone: SCHEDULE.timeZone,
    hostEmail: process.env.BOOKING_HOST_EMAIL ?? "",
  };
  void cancellation(details, "visitor");
  void cancellation(details, "host");

  return NextResponse.json({ ok: true });
}
