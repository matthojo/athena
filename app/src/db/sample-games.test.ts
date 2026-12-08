// Run: npx tsx --test app/src/db/sample-games.test.ts
// Sample Games: enough made-up play across a few platforms for every period, one platform with no times.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleGame, sampleGames, setSampleGamesToday } from "./sample-games";

test("every period has play, on several platforms, and a game with no time counts by days", async () => {
  setSampleGamesToday("2026-12-09");
  for (const p of ["week", "month", "year", "all"]) {
    const g = await sampleGames(p);
    assert.equal(g.has_games, true, p);
    assert.ok(g.days > 0 && g.timed, p);
  }
  const year = await sampleGames("year");
  assert.ok(year.platforms.length >= 4, "four platforms");
  assert.ok(year.platforms.some((x) => x.name === "Steam"), "a catalogue source's own name");
  const month = await sampleGames("month");
  assert.ok(month.top_games.some((x) => !x.timed && x.days > 0), "a game with no time, counted by days");
  const top = await sampleGame(year.top_games[0].title);
  assert.ok(top && top.minutes > 0 && top.points.length > 1);
  // Two years of play: the switch offers the earlier year, and it's a whole year by month.
  assert.ok(year.periods.some((p) => p.id === "2025"));
  const past = await sampleGames("2025");
  assert.ok(past.period.kind === "past" && past.days > 0 && past.timeline.points.length === 12);
  assert.ok(past.previous && past.previous.minutes > 0, "compared with 2024, though the sample starts partway through it");
  assert.match(past.previous.history_from ?? "", /^2024-12-/, "and says where the history starts");
  assert.equal(past.previous.change, null, "never as a change");
  // The Switch was connected two months ago: its games and the platform count "since" on all time, nothing else does.
  const all = await sampleGames("all");
  const since = all.platforms.filter((x) => x.since);
  assert.deepEqual(since.map((x) => x.name), ["Nintendo Switch"]);
  assert.match(since[0].since!, /^2026-10-/);
  assert.equal(all.since, undefined);
  assert.equal((await sampleGame("Paper Kingdoms"))?.since, since[0].since);
  assert.ok(all.top_games.some((g) => g.title === "Paper Kingdoms" && g.since), "a \"since\" game in the All time top ten");
  assert.equal((await sampleGame("Lumen Drift"))?.since, undefined);
  setSampleGamesToday(null);
});
