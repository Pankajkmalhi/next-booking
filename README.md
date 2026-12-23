# next-booking

A booking scheduler that stores nothing.

Your calendar is the database. A booking is an event on it. Cancelling in your
calendar app frees the slot on your site. Availability is read from the place
you actually keep your diary — so the page can never offer a time you have
already given away to something booked elsewhere.

**No database. No SDK. No npm dependencies.** `node:crypto` and `fetch`.

```
dependencies: {}
```

---

## Why this exists

Hosted scheduling services are excellent and cost per seat per month forever.
The self-hosted alternatives mostly bring a database, a migration story and a
container to run. For the common case — *let people book a call with me* —
neither is necessary. The calendar already is the state.

The service-account JWT is signed here in about forty lines rather than pulling
in `googleapis`, which is a very large dependency for four REST calls. That is
a deliberate trade: less capability, no supply-chain surface.

Availability is read with Google's `freeBusy` endpoint, which returns busy
intervals and *nothing else* — no titles, no attendees, no descriptions. A
public slots endpoint built on it cannot leak what you are doing, only that you
are unavailable, which is all a visitor needs.

## The part that is actually hard

Timezone arithmetic across daylight-saving boundaries. Most booking code gets
this wrong in ways nobody notices until a customer joins a call an hour late
twice a year.

Slots are generated on **your** wall clock and rendered in **theirs**. Each
local day is generated independently and resolved through the IANA database, so:

```
the day the clocks go forward is 23 hours long, not 24
the day the clocks go back   is 25 hours long
"24:00" ends the day without spilling into the next
midnight belongs to the day it starts
```

Each of those is a test in `test/scheduling.test.ts`. There are 29 tests and no
mocking of time — they run real zone arithmetic over real transition dates.

```
$ npm test
ℹ tests 29
ℹ pass 29
ℹ fail 0
```

## Install

```bash
git clone https://github.com/axyntro/next-booking
cd next-booking && cp .env.example .env
```

Create a Google service account, enable the Calendar API, then share your
calendar with the service account's address and grant *Make changes to events*.
Put the three values in `.env`. That is the entire setup — there is nothing to
migrate.

## Use

```ts
import { SCHEDULE, openSlots, busyIntervals, createBooking } from "next-booking";

// What is free in the next three weeks
const busy = await busyIntervals(Date.now(), Date.now() + 21 * 864e5);
const slots = openSlots(SCHEDULE, busy, Date.now());

// Take one
const eventId = await createBooking({
  startMs: slots[0],
  name: "Sam",
  email: "sam@example.com",
  topic: "Migrating off a legacy platform",
});
```

Availability lives in `src/config.ts` and is the **outer** bound — the real
calendar is subtracted from it on every request, so blocking time in your
calendar app is the normal way to make a day unavailable:

```ts
export const SCHEDULE: Schedule = {
  timeZone: "Europe/London",
  slotMinutes: 30,
  bufferMinutes: 15,        // nothing runs back to back
  leadTimeHours: 2,
  horizonDays: 21,
  hours: { 1: [["09:00", "17:30"]], /* 0 = Sunday */ },
  closed: ["2026-12-25"],
};
```

Branding is one file (`src/branding.ts`) or five environment variables.

## Email and invitations

`src/mail.ts` builds the confirmation, the notification to you, 24-hour and
1-hour reminders, and both cancellation messages — each with a valid iCalendar
attachment.

It does **not** send them. Returning a message rather than delivering it is
deliberate: sending mail is the one part of a booking flow every codebase
already has an opinion about, and a library that picks a provider for you is a
library you have to fight.

The ICS builder handles the three things calendar clients reject *silently*:

- lines folded at 75 octets
- CRLF, not `\n`
- commas, semicolons and backslashes escaped

Get any of them wrong and the invitation simply never appears in someone's
calendar, with no error anywhere.

## What it does not do

Being honest about this is cheaper than an issue thread.

- **One calendar, one event type.** No round-robin, no team pooling, no
  per-event-type rules.
- **No payments.**
- **Google Calendar only.** The provider is isolated in
  `src/googleCalendar.ts`; another would be a new file against the same
  interface, but nobody has written one.
- **No UI.** It is the engine. `examples/next-app-router/` has the three API
  routes; the front end is yours.
- **Rate limiting is yours.** The slots endpoint is cheap but not free — it
  calls Google on each request.

## Reminders

`markReminded` records what has already been sent on the event itself, so
reminders are idempotent and a cron that runs twice does not email twice. Drive
it from whatever you already use for scheduled work.

## Licence

MIT.
