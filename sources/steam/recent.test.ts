// Steam's hourly check, faked at its own tools (netlify/lib/connectors/recent-test-kit.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { all, ctx, fake, NOW } from "#netlify/lib/connectors/recent-test-kit";
import { steamRecent } from "./recent";

type Row = Record<string, unknown>;

test("Steam: minutes from the total at the end of the day before; none without one; a private profile writes nothing", async () => {
  const header = (app: number) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${app}/header.jpg`;
  const game = (total: number, day: string) => ({ game: "Balatro", last_played_date: day, hours_total: total, link: "https://store.steampowered.com/app/2379780", image: header(2379780) });
  const hades = { game: "Hades", last_played_date: "2026-11-12", hours_total: 12, link: "https://store.steampowered.com/app/1145360", image: header(1145360) };
  let rows: Row[] = [game(40.5, "2026-11-10"), hades];
  const acct = fake((_n, a) => (a.after ? { items: rows.filter((g) => String(g.last_played_date) >= String(a.after).slice(0, 10)) } : { items: [game(40.5, "2026-11-10"), hades] }));
  const state: Record<string, unknown> = {};
  const s = all(steamRecent, acct)[0];
  // First check, from yesterday: every game's total is remembered; Hades, played since, has no earlier figure.
  const r1 = await s.read(Date.parse("2026-11-11T00:00:00Z"), ctx(state));
  assert.deepEqual(r1.entries, [{ date: "2026-11-12", entry: { kind: "played", source: "steam", external_id: "2026-11-12:1145360", title: "Hades", subtitle: "12 hours in total", url: "https://store.steampowered.com/app/1145360", image: header(1145360) } }]);
  // Balatro played today: 40.5 → 42 is 90 minutes. Read again later the same day at 42.5: still from 40.5.
  rows = [game(42, "2026-11-12")];
  const r2 = await s.read(Date.parse("2026-11-12T13:00:00Z"), ctx(state));
  assert.deepEqual([r2.entries[0].entry.minutes, r2.entries[0].entry.subtitle], [90, "42 hours in total"]);
  rows = [game(42.5, "2026-11-12")];
  const r3 = await s.read(Date.parse("2026-11-12T14:00:00Z"), ctx(state));
  assert.deepEqual([r3.entries[0].entry.external_id, r3.entries[0].entry.minutes, r3.entries[0].entry.subtitle, r3.entries[0].entry.note], ["2026-11-12:2379780", 120, "42.5 hours in total", undefined]);
  const hidden = fake(() => ({ items: [], private: true, note: "Steam returned no games: the profile's game details are private." }));
  const p = await all(steamRecent, hidden)[0].read(NOW - 3600_000, ctx());
  assert.deepEqual([p.entries.length, p.private], [0, true]);
});
