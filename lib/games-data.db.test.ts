// Games' rows on a real database (lib/games-data.ts): played entries from any source, sealed titles grouped once
// opened, hidden and folded entries left out, art only for the period on the page (all of it for one game), an
// earlier year, and one game over everything.
// Run: ATHENA_TEST_DB_URL=postgres://… npx tsx --test lib/games-data.db.test.ts
// Skipped without ATHENA_TEST_DB_URL. Empties Days' played and listened entries first.
import { test } from "node:test";
import assert from "node:assert/strict";

const url = process.env.ATHENA_TEST_DB_URL;
if (url) {
  process.env.NETLIFY_DB_URL = url;
  process.env.ATHENA_DATA_KEY = "22".repeat(32);
}
const TODAY = "2026-12-09"; // a Wednesday
const { seedPlay } = await import("./games.fixtures");

test("Games from Days' played entries: sealed titles grouped, hidden and folded left out, art for the period", { skip: !url && "set ATHENA_TEST_DB_URL" }, async () => {
  const { qRaw } = await import("./db");
  const { gamesData, gameData } = await import("./games-data");
  const { platformName } = await import("./games");
  await seedPlay();

  // Titles are sealed at rest, so SQL can't group them: the page groups them once opened.
  const raw = await qRaw<{ title: string }>(`SELECT title FROM day_entries WHERE kind = 'played'`);
  assert.equal(raw.length, 9);
  assert.ok(raw.every((r) => r.title.startsWith("enc:")), "no title in the clear");

  const m = await gamesData("month", TODAY);
  assert.equal(m.period.id, "month");
  assert.equal(m.has_games, true);
  assert.equal(m.minutes, 165, "90 + 30 + 45: not the hidden, folded, future or listened rows");
  assert.equal(m.days, 4);
  assert.equal(m.games, 3);
  assert.equal(m.untimed_games, 1);
  assert.deepEqual(
    m.top_games.map((g) => [g.title, g.minutes, g.timed, g.days]),
    [
      ["Moss Garden", 120, true, 2],
      ["Harbour Lights", 45, true, 1],
      ["Pocket Racer", 0, false, 1],
    ],
    "names matched without case, the latest spelling shown; a game with no time ranks by its days, never as zero time",
  );
  assert.deepEqual(m.top_games[0].art, { id: "art-moss", w: 460, h: 215 });
  assert.equal(m.top_games[1].art, undefined, "art from before the period isn't read for the page");
  assert.equal(m.top_games[1].first, "2025-03-02", "first played looks at everything held");
  assert.deepEqual(m.top_games[2].platforms, [platformName("switch")]);
  assert.deepEqual(m.previous, { label: "November", minutes: 60, days: 1, change: 1.75 });
  assert.equal(m.new_count, 2, "Moss Garden and Pocket Racer are new this month; Harbour Lights isn't");
  assert.deepEqual(m.periods.map((p) => p.id), ["week", "month", "year", "2025", "all"]);

  const past = await gamesData("2025", TODAY);
  assert.deepEqual({ kind: past.period.kind, minutes: past.minutes, days: past.days, games: past.top_games.map((g) => g.title) }, { kind: "past", minutes: 120, days: 1, games: ["Harbour Lights"] });

  const week = await gamesData("week", TODAY);
  assert.deepEqual({ has: week.has_games, days: week.days, minutes: week.minutes }, { has: true, days: 0, minutes: 0 }, "the hidden and folded days this week don't count");
  assert.equal((await gamesData("nonsense", TODAY)).period.id, "month", "anything else is this month");

  const one = await gameData("HARBOUR LIGHTS", TODAY);
  assert.ok(one);
  assert.deepEqual({ title: one.title, minutes: one.minutes, days: one.days, first: one.first, last: one.last, best: one.best }, { title: "Harbour Lights", minutes: 225, days: 3, first: "2025-03-02", last: "2026-12-02", best: { date: "2025-03-02", minutes: 120 } });
  assert.equal(one.art?.id, "art-harbour", "one game reads art from every row");
  assert.equal(await gameData("Hidden Game", TODAY), null, "hidden: never played, as far as the page knows");
  assert.equal(await gameData("Tomorrow's Game", TODAY), null);
});
