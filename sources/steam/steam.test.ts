// Steam against the plays contract (lib/capabilities/plays.test-kit.ts), on a made-up library.
import { test } from "node:test";
import assert from "node:assert/strict";
import { playsContract } from "#lib/capabilities/plays.test-kit";
import manifest from "./manifest";
import server from "./server";

const games = [
  { game: "A Made-Up Game", link: "https://store.steampowered.com/app/1000001", image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1000001/header.jpg", hours_total: 12.5, last_played_date: "2026-11-11" },
  { game: "An Invented Puzzle", link: "https://store.steampowered.com/app/1000002", hours_total: 0.5, last_played_date: "2026-11-12" },
];

test("Steam: a played entry per game and day with its total in the subtitle and its cover, under the contract", async () => {
  const { recent } = await playsContract({ manifest, server, tools: () => ({ items: games }) });
  assert.deepEqual(recent.entries.map((e) => [e.date, e.entry.kind, e.entry.external_id, e.entry.subtitle, e.entry.note, e.entry.image]), [
    ["2026-11-11", "played", "2026-11-11:1000001", "12.5 hours in total", undefined, "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1000001/header.jpg"],
    ["2026-11-12", "played", "2026-11-12:1000002", "30 minutes in total", undefined, undefined],
  ]);
  // The first check has no earlier total for a game played since then: no minutes.
  assert.ok(recent.entries.every((e) => e.entry.minutes === undefined));
});

test("Steam: a private profile writes nothing", async () => {
  const { recent } = await playsContract({ manifest, server, tools: () => ({ items: [], private: true, note: "The profile's game details are private." }) });
  assert.deepEqual(recent.entries, []);
});
