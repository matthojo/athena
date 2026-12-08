// Run: npx tsx --test app/src/components/ask-games-sample.test.ts
// Sample mode's games answer: the sample Games page's figures, cited as the Games page for the period asked about.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isGamesQuestion, sampleGamesAnswer } from "./ask-games-sample";
import { sampleGames, setSampleGamesToday } from "../db/sample-games";
import { duration } from "#lib/games";

test("a question about games, not about what was played at the weekend", () => {
  for (const q of ["How much have I played this month?", "Which games did I play most in 2025?", "How long did I play games this week?"]) assert.ok(isGamesQuestion(q), q);
  for (const q of ["What did I listen to at the weekend?", "Play some music"]) assert.ok(!isGamesQuestion(q), q);
});

test("this month by default, an earlier year when named; the page cited first, the longest day as a Day", async () => {
  setSampleGamesToday("2026-12-09");
  const page = await sampleGames("month");
  const a = await sampleGamesAnswer("How much have I played this month?");
  assert.deepEqual({ kind: a.sources[0].kind, id: a.sources[0].id, title: a.sources[0].title }, { kind: "games", id: "month", title: "Games · This month" });
  assert.ok(a.text.startsWith(`You've played for ${duration(page.minutes)} this month, on ${page.days} days [1].`), a.text);
  assert.equal(a.sources[1]?.kind, "day");
  const past = await sampleGamesAnswer("Which games did I play most in 2025?");
  assert.deepEqual([past.sources[0].id, past.sources[0].title], ["2025", "Games · 2025"]);
  assert.equal(past.sources.length, 1, "a year goes by month: no single longest day");
  setSampleGamesToday(null);
});
