import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIcs, fold, icsStamp } from "../src/ics.ts";

/**
 * The three things RFC 5545 clients reject silently rather than loudly: a line
 * over 75 octets, a CR-less newline, and an unescaped comma or semicolon. Each
 * one produces an invitation that simply never appears in someone's calendar,
 * with no error anywhere, so each is asserted here.
 */

const base = {
  uid: "abc-123@example.com",
  startMs: Date.UTC(2026, 11, 23, 14, 0),
  endMs: Date.UTC(2026, 11, 23, 14, 30),
  summary: "Intro call",
  description: "A chat",
  organizerName: "Acme",
  organizerEmail: "hello@example.com",
  attendeeName: "Sam",
  attendeeEmail: "sam@example.com",
};

test("timestamps are basic-format UTC", () => {
  assert.equal(icsStamp(Date.UTC(2026, 11, 23, 14, 0, 0)), "20261223T140000Z");
});

test("every line ends CRLF", () => {
  const ics = buildIcs(base);
  const bare = ics.split("\r\n").join("");
  assert.equal(bare.includes("\n"), false, "a lone LF would break strict parsers");
});

test("no line exceeds 75 octets", () => {
  const ics = buildIcs({ ...base, description: "x".repeat(400), summary: "y".repeat(120) });
  for (const line of ics.split("\r\n")) {
    assert.ok(Buffer.from(line, "utf8").length <= 75, `line too long: ${line.slice(0, 40)}...`);
  }
});

test("folding never splits a multi-byte character", () => {
  // 40 three-byte characters: 120 octets, so it must fold, and every piece
  // must still decode.
  const folded = fold(`DESCRIPTION:${"\u00e9".repeat(80)}`);
  for (const piece of folded.split("\r\n ")) {
    assert.equal(piece.includes("\ufffd"), false, "folding produced a replacement character");
  }
  assert.equal(folded.replace(/\r\n /g, "").endsWith("\u00e9".repeat(80)), true);
});

test("commas, semicolons and newlines in a value are escaped", () => {
  const ics = buildIcs({ ...base, description: "One, two; three\nfour\\five" });
  const unfolded = ics.replace(/\r\n /g, "");
  const line = unfolded.split("\r\n").find((l) => l.startsWith("DESCRIPTION:"));
  assert.equal(line, "DESCRIPTION:One\\, two\\; three\\nfour\\\\five");
});

test("a request carries organizer, attendee and an alarm", () => {
  const ics = buildIcs(base).replace(/\r\n /g, "");
  assert.match(ics, /METHOD:REQUEST/);
  assert.match(ics, /STATUS:CONFIRMED/);
  assert.match(ics, /ORGANIZER;CN=Acme:mailto:hello@example\.com/);
  assert.match(ics, /ATTENDEE;CN=Sam;.*:mailto:sam@example\.com/);
  assert.match(ics, /BEGIN:VALARM/);
  assert.match(ics, /DTSTART:20261223T140000Z/);
  assert.match(ics, /DTEND:20261223T143000Z/);
});

test("a cancellation says so, and bumps its sequence", () => {
  const ics = buildIcs({ ...base, method: "CANCEL", sequence: 1 }).replace(/\r\n /g, "");
  assert.match(ics, /METHOD:CANCEL/);
  assert.match(ics, /STATUS:CANCELLED/);
  assert.match(ics, /SEQUENCE:1/);
});
