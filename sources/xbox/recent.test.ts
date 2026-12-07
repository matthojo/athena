// Xbox's hourly check, faked at its own tools (netlify/lib/connectors/recent-test-kit.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { all, ctx, fake } from "#netlify/lib/connectors/recent-test-kit";
import { totalNote, xboxRecent } from "./recent";

type Row = Record<string, unknown>;
const LINK = "https://www.xbox.com/games/store/hollow-peaks/9XMPL0000002";

test("Xbox: minutes from the total at the end of the day before; none without one", async () => {
  const peaks = (minutes: number, day: string) => ({ game: "Hollow Peaks", title_id: "1000000002", last_played_date: day, minutes_total: minutes, link: LINK });
  const drift = { game: "Lumen Drift", title_id: "1000000001", last_played_date: "2026-11-12", minutes_total: 720 };
  let rows: Row[] = [peaks(2430, "2026-11-10"), drift];
  const acct = fake((_n, a) => (a.after ? { items: rows.filter((g) => String(g.last_played_date) >= String(a.after).slice(0, 10)) } : { items: [peaks(2430, "2026-11-10"), drift] }));
  const state: Record<string, unknown> = {};
  const s = all(xboxRecent, acct)[0];
  // First check, from yesterday: every game's total is remembered; Lumen Drift, played since, has no earlier figure.
  const r1 = await s.read(Date.parse("2026-11-11T00:00:00Z"), ctx(state));
  assert.deepEqual(r1.entries, [{ date: "2026-11-12", entry: { kind: "played", source: "xbox", external_id: "2026-11-12:1000000001", title: "Lumen Drift", note: "12 hours in total" } }]);
  // Hollow Peaks played today: 2430 → 2520 is 90 minutes. Read again later the same day at 2550: still from 2430.
  rows = [peaks(2520, "2026-11-12")];
  const r2 = await s.read(Date.parse("2026-11-12T13:00:00Z"), ctx(state));
  assert.equal(r2.entries[0].entry.minutes, 90);
  rows = [peaks(2550, "2026-11-12")];
  const r3 = await s.read(Date.parse("2026-11-12T14:00:00Z"), ctx(state));
  assert.deepEqual([r3.entries[0].entry.external_id, r3.entries[0].entry.minutes, r3.entries[0].entry.note, r3.entries[0].entry.url], ["2026-11-12:1000000002", 120, "42.5 hours in total", LINK]);
});

test("Xbox: a game that keeps no minutes is still played, with no minutes or note", async () => {
  const acct = fake(() => ({ items: [{ game: "Stackyard", title_id: "1000000003", last_played_date: "2026-11-12" }] }));
  const r = await all(xboxRecent, acct)[0].read(Date.parse("2026-11-12T09:00:00Z"), ctx());
  assert.deepEqual(r.entries, [{ date: "2026-11-12", entry: { kind: "played", source: "xbox", external_id: "2026-11-12:1000000003", title: "Stackyard" } }]);
});

test("Xbox: the total, in words", () => {
  assert.deepEqual([totalNote(1), totalNote(45), totalNote(60), totalNote(750)], ["1 minute in total", "45 minutes in total", "1 hour in total", "12.5 hours in total"]);
});
