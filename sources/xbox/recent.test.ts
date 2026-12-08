// Xbox's hourly check, faked at its own tools (netlify/lib/connectors/recent-test-kit.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { all, ctx, fake } from "#netlify/lib/connectors/recent-test-kit";
import { xboxRecent } from "./recent";

type Row = Record<string, unknown>;
const LINK = "https://www.xbox.com/games/store/hollow-peaks/9XMPL0000002";
const COVER = "https://store-images.s-microsoft.com/image/apps.made-up-2?w=800";

test("Xbox: minutes from the total at the end of the day before; none without one", async () => {
  const peaks = (minutes: number, day: string) => ({ game: "Hollow Peaks", title_id: "1000000002", last_played_date: day, minutes_total: minutes, link: LINK, image: COVER });
  const drift = { game: "Lumen Drift", title_id: "1000000001", last_played_date: "2026-11-12", minutes_total: 720 };
  let rows: Row[] = [peaks(2430, "2026-11-10"), drift];
  const acct = fake((_n, a) => (a.after ? { items: rows.filter((g) => String(g.last_played_date) >= String(a.after).slice(0, 10)) } : { items: [peaks(2430, "2026-11-10"), drift] }));
  const state: Record<string, unknown> = {};
  const s = all(xboxRecent, acct)[0];
  // First check, from yesterday: every game's total is remembered; Lumen Drift, played since, has no earlier figure.
  const r1 = await s.read(Date.parse("2026-11-11T00:00:00Z"), ctx(state));
  assert.deepEqual(r1.entries, [{ date: "2026-11-12", entry: { kind: "played", source: "xbox", external_id: "2026-11-12:1000000001", title: "Lumen Drift", subtitle: "12 hours in total" } }]);
  // Hollow Peaks played today: 2430 → 2520 is 90 minutes. Read again later the same day at 2550: still from 2430.
  rows = [peaks(2520, "2026-11-12")];
  const r2 = await s.read(Date.parse("2026-11-12T13:00:00Z"), ctx(state));
  assert.equal(r2.entries[0].entry.minutes, 90);
  rows = [peaks(2550, "2026-11-12")];
  const r3 = await s.read(Date.parse("2026-11-12T14:00:00Z"), ctx(state));
  const e = r3.entries[0].entry;
  assert.deepEqual([e.external_id, e.minutes, e.subtitle, e.note, e.url, e.image], ["2026-11-12:1000000002", 120, "42.5 hours in total", undefined, LINK, COVER]);
});

test("Xbox: a game that keeps no minutes is still played, with no minutes or total", async () => {
  const acct = fake(() => ({ items: [{ game: "Stackyard", title_id: "1000000003", last_played_date: "2026-11-12" }] }));
  const r = await all(xboxRecent, acct)[0].read(Date.parse("2026-11-12T09:00:00Z"), ctx());
  assert.deepEqual(r.entries, [{ date: "2026-11-12", entry: { kind: "played", source: "xbox", external_id: "2026-11-12:1000000003", title: "Stackyard" } }]);
});

