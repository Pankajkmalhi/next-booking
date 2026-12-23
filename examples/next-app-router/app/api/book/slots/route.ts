/**
 * GET /api/book/slots — what is free.
 *
 * Reads busy intervals from the calendar and subtracts them from SCHEDULE.
 * Returns epoch milliseconds; let the browser render them in the visitor's own
 * zone rather than formatting here.
 */
import { NextResponse } from "next/server";
import { SCHEDULE, openSlots, busyIntervals, calendarConfigured } from "next-booking";

export const dynamic = "force-dynamic";

export async function GET() {
  // Degrade to "no calendar connected" rather than 500 on a half-configured deploy.
  if (!calendarConfigured()) {
    return NextResponse.json({ configured: false, slots: [] });
  }

  const now = Date.now();
  const horizon = now + SCHEDULE.horizonDays * 864e5;

  try {
    const busy = await busyIntervals(now, horizon);
    return NextResponse.json({ configured: true, slots: openSlots(SCHEDULE, busy, now) });
  } catch (err) {
    console.error("book/slots failed", err);
    return NextResponse.json({ error: "Could not read availability." }, { status: 502 });
  }
}
