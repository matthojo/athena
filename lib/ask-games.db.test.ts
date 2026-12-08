// Ask's `games` tool (lib/ask-tools.ts) on a real database: the Games page's own figures (lib/games-data.ts) for a
// period or one game, the refs it cites (the Games page, and Days for single days), and what it says when there's
// nothing to answer from.
// Run: ATHENA_TEST_DB_URL=postgres://… npx tsx --test lib/ask-games.db.test.ts
// Skipped without ATHENA_TEST_DB_URL. Empties Days' played and listened entries first.
import { test } from "node:test";
import assert from "node:assert/strict";

const url = process.env.ATHENA_TEST_DB_URL;
if (url) {
  process.env.NETLIFY_DB_URL = url;
  process.env.ATHENA_DATA_KEY = "22".repeat(32);
}
const TZ = "Europe/London";
const NOW = new Date("2026-12-09T10:00:00Z");

test("Ask's games tool: the page's figures for a period or one game, cited as the Games page", { skip: !url && "set ATHENA_TEST_DB_URL" }, async () => {
  const { qRaw } = await import("./db");
  const { seedPlay } = await import("./games.fixtures");
  const { ReadTools, READ_TOOL_NAMES, READ_SEARCHED } = await import("./ask-tools");
  const { gamesData } = await import("./games-data");
  await qRaw(`DELETE FROM day_entries WHERE kind IN ('played', 'listened')`);

  const cited = new Map<string, string>();
  const t = new ReadTools({ tz: TZ, now: NOW, cite: (kind, id, title) => (cited.set(`${kind}:${id}`, title), `${kind}:${id}`) });
  assert.ok(READ_TOOL_NAMES.has("games"));
  assert.equal(READ_SEARCHED.games, "your games");
  assert.match(await t.run("games", {}), /no games for the owner yet/, "nothing played: says so, cites nothing");
  assert.equal(cited.size, 0);

  await seedPlay();
  const out = JSON.parse(await t.run("games", {}));
  const page = await gamesData("month", "2026-12-09");
  assert.equal(out.ref, "games:month", "this month by default, like the page");
  assert.equal(cited.get("games:month"), "Games · This month");
  assert.deepEqual({ time: out.time, minutes: out.minutes, days: out.days_played, games: out.games }, { time: "2h 45m", minutes: page.minutes, days: page.days, games: page.games }, "the page's own figures");
  assert.equal(out.new_games, 2);
  assert.equal(out.games_with_no_time, 1);
  assert.deepEqual(out.before, { label: "November", time: "1h", minutes: 60, days_played: 1, change: "175% more" });
  assert.deepEqual(
    out.top_games.map((g: { title: string; time: string }) => [g.title, g.time]),
    [
      ["Moss Garden", "2h"],
      ["Harbour Lights", "45m"],
      ["Pocket Racer", "no time recorded"],
    ],
  );
  assert.equal(out.recent_days[0].date, "2026-12-05");
  assert.equal(out.recent_days[0].ref, "day:2026-12-05", "a day it names is cited as that Day");

  const past = JSON.parse(await t.run("games", { period: "2025" }));
  assert.equal(past.ref, "games:2025");
  assert.equal(cited.get("games:2025"), "Games · 2025");
  assert.deepEqual({ time: past.time, games: past.top_games.map((g: { title: string }) => g.title) }, { time: "2h", games: ["Harbour Lights"] });
  assert.equal(past.before, undefined, "the history starts after 2024: nothing to compare against");
  assert.equal(JSON.parse(await t.run("games", { period: "2026" })).ref, "games:year", "this year by its number is This year");
  assert.match(await t.run("games", { period: "2027" }), /2027 hasn't happened yet/);

  const one = JSON.parse(await t.run("games", { game: "harbour lights" }));
  assert.equal(one.ref, "games:game:Harbour%20Lights", "one game is cited as its own sheet, by the title the page shows");
  assert.equal(cited.get("games:game:Harbour%20Lights"), "Harbour Lights");
  assert.deepEqual({ title: one.title, time: one.time, days: one.days_played, first: one.first_played, last: one.last_played }, { title: "Harbour Lights", time: "3h 45m", days: 3, first: "2025-03-02", last: "2026-12-02" });
  assert.equal(one.since, undefined, "its platform holds everything since the history starts: no \"since\"");
  assert.deepEqual(one.longest_day, { date: "2025-03-02", time: "2h", ref: "day:2025-03-02" });
  assert.ok(Array.isArray(one.time_each_month) && one.time_each_month.length === 3, "only the months it was played");
  // Its source carries the cover its played entries hold.
  const { sourceCovers } = await import("./answer-art");
  const [src] = await sourceCovers([{ n: 1, kind: "games", id: "game:Harbour%20Lights", url: null, title: "Harbour Lights", date: one.last_played, account: null }]);
  assert.deepEqual(src.art, { id: "art-harbour", w: 460, h: 215 });
  assert.match(await t.run("games", { game: "Hidden Game" }), /no play of a game called "Hidden Game"/, "a hidden entry isn't there");

  await assert.rejects(t.run("games", { period: "last week" }));
  await assert.rejects(t.run("games", { game: "" }));
});
