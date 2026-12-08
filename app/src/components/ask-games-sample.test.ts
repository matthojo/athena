// Run: npx tsx --test app/src/components/ask-games-sample.test.ts
// Sample mode's games answer: the sample Games page's figures, cited as the Games page for the period asked about.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isGamesQuestion, sampleGamesAnswer } from "./ask-games-sample";
import { sampleGame, sampleGames, setSampleGamesToday } from "../db/sample-games";
import { duration, gameOfRefId, historyNote } from "#lib/games";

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

test("a question naming one game is answered from that game, and cites it as its own sheet", async () => {
  setSampleGamesToday("2026-12-09");
  const d = (await sampleGame("Lumen Drift"))!;
  const a = await sampleGamesAnswer("How much have I played Lumen Drift? When did I play it most?");
  assert.equal(a.sources[0].kind, "games");
  assert.equal(gameOfRefId(a.sources[0].id!), "Lumen Drift", "the ref opens Lumen Drift's sheet");
  assert.equal(a.sources[0].title, "Lumen Drift");
  assert.ok(a.sources[0].art?.id, "with its cover");
  assert.ok(a.text.startsWith(`You've played Lumen Drift for ${duration(d.minutes)} on ${d.days} days [1].`), `no "since": its platform holds everything since the history starts. ${a.text}`);
  assert.match(a.text, /You played it most in \w+ \d{4}, for /);
  assert.equal(a.sources[1]?.kind, "day", "the longest day is cited as that Day");
  // Its platform was connected later, so its time is "since" then; a game with no time recorded counts by days.
  const s = await sampleGamesAnswer("How much have I played paper kingdoms?");
  assert.match(s.text, /^You've played Paper Kingdoms for .+ on \d+ days since October 2026 \[1\]\./);
  const u = await sampleGamesAnswer("How much have I played Kettle Quest?");
  assert.match(u.text, /^You've played Kettle Quest on \d+ days? since October 2026 \[1\]\. It has no time recorded, so it counts by days\./);
  setSampleGamesToday(null);
});

test("a comparison with a span the history starts partway through gives the earlier time and where the history starts, no percentage", async () => {
  setSampleGamesToday("2026-12-09");
  const page = await sampleGames("2025");
  const a = await sampleGamesAnswer("How much did I play games in 2025?");
  assert.ok(page.previous?.history_from);
  assert.ok(a.text.includes(`In 2024, you played ${duration(page.previous!.minutes)}. ${historyNote(page.previous!.history_from!)}.`), a.text);
  assert.doesNotMatch(a.text, /more than|less than|about the same/i);
  setSampleGamesToday(null);
});
