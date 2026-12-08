// Run: npx tsx --test sources/retroachievements/retroachievements.test.ts
// RetroAchievements against the plays contract (lib/capabilities/plays.test-kit.ts), on made-up games.
import { test } from "node:test";
import assert from "node:assert/strict";
import { playsContract } from "#lib/capabilities/plays.test-kit";
import manifest from "./manifest";
import { raAdapter } from "./adapter";
import server from "./server";

const games = [
  { game: "A Made-Up Platformer", console: "Mega Drive", link: "https://retroachievements.org/game/900001", image: "https://media.retroachievements.org/Images/900101.png", minutes_total: 750, hours_total: 12.5, last_played_date: "2026-11-11" },
  { game: "An Invented Puzzler", console: "Game Boy", link: "https://retroachievements.org/game/900002", minutes_total: 40, hours_total: 0.7, last_played_date: "2026-11-12" },
];

test("RetroAchievements: a played entry per game and day, with its console and total in the subtitle and its cover, under the contract", async () => {
  const { recent } = await playsContract({ manifest, server, tools: () => ({ items: games }) });
  assert.deepEqual(
    recent.entries.map((e) => [e.date, e.entry.kind, e.entry.external_id, e.entry.subtitle, e.entry.note, e.entry.image]),
    [
      ["2026-11-11", "played", "2026-11-11:900001", "Mega Drive · 12.5 hours in total", undefined, "https://media.retroachievements.org/Images/900101.png"],
      ["2026-11-12", "played", "2026-11-12:900002", "Game Boy · 40 minutes in total", undefined, undefined],
    ],
  );
  assert.ok(recent.entries.every((e) => e.entry.minutes === undefined));
});

test("RetroAchievements: the adapter takes its own accounts", () => {
  assert.equal(raAdapter.handles({ provider: manifest.id, auth_type: manifest.auth, oauth: {} }), true);
  assert.equal(raAdapter.handles({ provider: "steam", auth_type: "token", oauth: {} }), false);
});
