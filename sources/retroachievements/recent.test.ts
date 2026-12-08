// RetroAchievements' hourly check, faked at its own tools (netlify/lib/connectors/recent-test-kit.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { all, ctx, fake } from "#netlify/lib/connectors/recent-test-kit";
import { raRecent } from "./recent";

type Row = Record<string, unknown>;
const link = (id: number) => `https://retroachievements.org/game/${id}#art=9${id}`;
const game = (title: string, id: number, minutes: number | undefined, day: string): Row => ({ game: title, console: "Mega Drive", last_played_date: day, minutes_total: minutes, hours_total: minutes === undefined ? undefined : Math.round(minutes / 6) / 10, link: link(id) });

test("RetroAchievements: minutes from the total at the end of the day before; none without one", async () => {
  const platformer = (m: number, day: string) => game("A Made-Up Platformer", 900001, m, day);
  const seeded = [platformer(600, "2026-11-08")];
  let rows: Row[] = [game("An Invented Puzzler", 900002, 40, "2026-11-12")];
  const acct = fake((_n, a) => (a.before ? { items: seeded } : { items: rows.filter((g) => String(g.last_played_date) >= String(a.after).slice(0, 10)) }));
  const state: Record<string, unknown> = {};
  const s = all(raRecent, acct)[0];
  // First check, from yesterday: the fortnight before is remembered; the puzzler, played since, has no earlier figure.
  const r1 = await s.read(Date.parse("2026-11-11T00:00:00Z"), ctx(state));
  assert.deepEqual(r1.entries, [{ date: "2026-11-12", entry: { kind: "played", source: "retroachievements", external_id: "2026-11-12:900002", title: "An Invented Puzzler", subtitle: "Mega Drive", note: "40 minutes in total", url: link(900002) } }]);
  assert.ok(acct.calls[0].args.before, "the first check reads the fortnight before");
  // The platformer played today: 600 → 690 is 90 minutes. Read again later the same day at 720: still from 600.
  rows = [platformer(690, "2026-11-12")];
  const r2 = await s.read(Date.parse("2026-11-12T13:00:00Z"), ctx(state));
  assert.deepEqual([r2.entries[0].entry.minutes, r2.entries[0].entry.note], [90, "11.5 hours in total"]);
  rows = [platformer(720, "2026-11-12")];
  const r3 = await s.read(Date.parse("2026-11-12T14:00:00Z"), ctx(state));
  assert.deepEqual([r3.entries[0].entry.external_id, r3.entries[0].entry.minutes, r3.entries[0].entry.note], ["2026-11-12:900001", 120, "12 hours in total"]);
  assert.equal(acct.calls.filter((c) => c.args.before).length, 1, "only the first check seeds");
});

test("RetroAchievements: a game with no playtime recorded is a played entry without minutes or a note", async () => {
  const acct = fake(() => ({ items: [game("A Pretend Racer", 900003, undefined, "2026-11-12")] }));
  const r = await all(raRecent, acct)[0].read(Date.parse("2026-11-12T00:00:00Z"), ctx());
  assert.deepEqual(r.entries.map((e) => [e.entry.title, e.entry.minutes, e.entry.note]), [["A Pretend Racer", undefined, undefined]]);
});
