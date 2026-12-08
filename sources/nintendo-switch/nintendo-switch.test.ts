// Run: npx tsx --test sources/nintendo-switch/nintendo-switch.test.ts
// Nintendo Switch against the plays contract (lib/capabilities/plays.test-kit.ts), and its hourly check, on made-up games.
import { test } from "node:test";
import assert from "node:assert/strict";
import { playsContract } from "#lib/capabilities/plays.test-kit";
import { all, ctx, fake } from "#netlify/lib/connectors/recent-test-kit";
import manifest from "./manifest";
import server from "./server";
import { switchRecent, switchRows } from "./recent";

const COVER = "https://atum-img-lp1.cdn.nintendo.net/i/c/lantern-valley";
const days = [
  { date: "2026-11-12", game: "Lantern Valley", minutes: 95, console: "Switch and Switch 2", application_id: "0100AAAA00000000", cover: COVER },
  { date: "2026-11-11", game: "Lantern Valley", minutes: 445, console: "Switch", application_id: "0100AAAA00000000", cover: COVER },
  { date: "2026-11-11", game: "Tiny Kart Rally", minutes: 30, console: "Switch", application_id: "0100BBBB00000000" },
];

test("Nintendo Switch: a played entry per game and day, the game's total so far in the subtitle, the cover Nintendo sent, never the note", async () => {
  const { recent } = await playsContract({ manifest, server, tools: () => ({ items: days }) });
  assert.deepEqual(
    recent.entries.map((e) => [e.date, e.entry.external_id, e.entry.title, e.entry.subtitle, e.entry.minutes, e.entry.image, e.entry.note]),
    [
      ["2026-11-12", "2026-11-12:0100AAAA00000000", "Lantern Valley", "Switch and Switch 2 · 9 hours in total", 95, COVER, undefined],
      ["2026-11-11", "2026-11-11:0100AAAA00000000", "Lantern Valley", "Switch · 7.4 hours in total", 445, COVER, undefined],
      ["2026-11-11", "2026-11-11:0100BBBB00000000", "Tiny Kart Rally", "Switch · 30 minutes in total", 30, undefined, undefined],
    ],
  );
});

test("Nintendo Switch: the total is every day Athena has for the game, kept past the days Nintendo still has", async () => {
  let rows: Array<Record<string, unknown>> = [{ date: "2026-10-20", game: "Lantern Valley", minutes: 120, console: "Switch", application_id: "0100AAAA00000000" }];
  const acct = fake(() => ({ items: rows }));
  const state: Record<string, unknown> = {};
  const s = all(switchRecent, acct)[0];
  await s.read(Date.parse("2026-10-20T08:00:00Z"), { ...ctx(state), now: Date.parse("2026-10-20T22:00:00Z") });
  // A month on, Nintendo no longer has 20 October; the 2 hours that day still count.
  rows = [{ date: "2026-11-12", game: "Lantern Valley", minutes: 60, console: "Switch", application_id: "0100AAAA00000000" }];
  const r = await s.read(Date.parse("2026-11-12T08:00:00Z"), ctx(state));
  assert.equal(r.entries[0].entry.subtitle, "Switch · 3 hours in total");
  // Read again with more minutes that day: the day's own minutes are replaced, not added twice.
  rows = [{ date: "2026-11-12", game: "Lantern Valley", minutes: 90, console: "Switch", application_id: "0100AAAA00000000" }];
  const again = await s.read(Date.parse("2026-11-12T09:00:00Z"), ctx(state));
  assert.equal(again.entries[0].entry.subtitle, "Switch · 3.5 hours in total");
  // Only numbers and hashes are kept: no game names.
  assert.doesNotMatch(JSON.stringify(state), /Lantern|0100AAAA/);
});

test("Nintendo Switch: a game with no name or no minutes is left out", () => {
  assert.deepEqual(switchRows([{ date: "2026-11-12", minutes: 5, application_id: "x" }, { date: "2026-11-12", game: "A", minutes: 0, application_id: "y" }]).entries, []);
});
