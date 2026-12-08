// PlayStation's hourly check, faked at its own tools (netlify/lib/connectors/recent-test-kit.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { all, ctx, fake, NOW } from "#netlify/lib/connectors/recent-test-kit";
import { playstationRecent, totalWords } from "./recent";

type Row = Record<string, unknown>;

const lantern = (minutes: number, day: string, at = `${day}T20:00:00Z`): Row => ({
  game: "Lantern Coast",
  platform: "PS5",
  title_id: "PPSA00001_00",
  minutes_total: minutes,
  hours_total: Math.round(minutes / 6) / 10,
  first_played_date: "2026-10-02",
  last_played_date: day,
  last_played_at: at,
  cover: "https://image.api.playstation.com/vulcan/ap/rnd/000000/0001/lantern-coast.png",
  link: "https://store.playstation.com/concept/1000001",
});
const harbour = (minutes: number, day: string, first = "2026-09-01"): Row => ({ game: "Moonlit Harbour", platform: "PS4", title_id: "CUSA00002_00", minutes_total: minutes, first_played_date: first, last_played_date: day, link: "https://store.playstation.com/concept/1000002" });

test("totals in words, for the subtitle", () => {
  assert.deepEqual([totalWords(1), totalWords(40), totalWords(60), totalWords(750), totalWords(13737)], ["1 minute", "40 minutes", "1 hour", "12.5 hours", "229 hours"]);
});

test("PlayStation: the day's minutes from the total at the end of the day before; the total and platform in the subtitle, never the note", async () => {
  let rows: Row[] = [lantern(600, "2026-11-10"), harbour(120, "2026-11-12")];
  const acct = fake((_n, a) => ({ items: a.after ? rows.filter((g) => String(g.last_played_date) >= String(a.after).slice(0, 10)) : rows }));
  const state: Record<string, unknown> = {};
  const s = all(playstationRecent, acct)[0];
  // First check, from yesterday: Lantern Coast's total is remembered; Moonlit Harbour, played since, has no earlier figure.
  const r1 = await s.read(Date.parse("2026-11-11T00:00:00Z"), ctx(state));
  assert.deepEqual(r1.entries, [{ date: "2026-11-12", entry: { kind: "played", source: "playstation", external_id: "2026-11-12:CUSA00002_00", title: "Moonlit Harbour", subtitle: "PS4 · 2 hours in total", url: "https://store.playstation.com/concept/1000002" } }]);
  // Lantern Coast played today: 600 → 690 minutes is 90. Read again later the same day at 750: still from 600.
  rows = [lantern(690, "2026-11-12")];
  const r2 = await s.read(Date.parse("2026-11-12T13:00:00Z"), ctx(state));
  assert.equal(r2.entries[0].entry.minutes, 90);
  rows = [lantern(750, "2026-11-12", "2026-11-12T22:10:00Z")];
  const r3 = await s.read(Date.parse("2026-11-12T14:00:00Z"), ctx(state));
  const e = r3.entries[0].entry;
  assert.deepEqual([e.external_id, e.minutes, e.subtitle, e.note, e.at], ["2026-11-12:PPSA00001_00", 150, "PS5 · 12.5 hours in total", undefined, "2026-11-12T22:10:00Z"]);
  // The next day starts from the day before's last total.
  rows = [lantern(780, "2026-11-13")];
  const r4 = await s.read(Date.parse("2026-11-13T09:00:00Z"), ctx(state));
  assert.equal(r4.entries[0].entry.minutes, 30);
});

test("PlayStation: a game first played that day counts all its time, even on the first check", async () => {
  const acct = fake(() => ({ items: [harbour(65, "2026-11-12", "2026-11-12")] }));
  const r = await all(playstationRecent, acct)[0].read(NOW - 3600_000, ctx());
  assert.deepEqual([r.entries[0].entry.minutes, r.entries[0].entry.subtitle], [65, "PS4 · 1.1 hours in total"]);
});

test("PlayStation: a row without a title id or a total is left out", async () => {
  const acct = fake(() => ({ items: [{ game: "No Id", minutes_total: 5, last_played_date: "2026-11-12" }, { game: "No Total", title_id: "X", last_played_date: "2026-11-12" }] }));
  const r = await all(playstationRecent, acct)[0].read(NOW - 3600_000, ctx());
  assert.deepEqual(r.entries, []);
});
