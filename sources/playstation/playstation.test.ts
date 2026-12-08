// Run: npx tsx --test sources/playstation/playstation.test.ts
// PlayStation against the plays contract (lib/capabilities/plays.test-kit.ts), on a made-up library.
import { test } from "node:test";
import assert from "node:assert/strict";
import { playsContract } from "#lib/capabilities/plays.test-kit";
import manifest from "./manifest";
import server from "./server";
import { adapter } from "./adapter";

const games = [
  { game: "A Made-Up Game", platform: "PS5", title_id: "PPSA90001_00", cover: "https://image.api.playstation.com/vulcan/ap/rnd/000000/9001/made-up.png", link: "https://store.playstation.com/concept/9000001", minutes_total: 750, first_played_date: "2026-10-01", last_played_date: "2026-11-11" },
  { game: "An Invented Puzzle", platform: "PS4", title_id: "CUSA90002_00", link: "https://store.playstation.com/concept/9000002", minutes_total: 180, first_played_date: "2026-11-12", last_played_date: "2026-11-12" },
];

test("PlayStation: a played entry per game and day with its platform and total, under the contract", async () => {
  const { recent } = await playsContract({ manifest, server, tools: () => ({ items: games }) });
  assert.deepEqual(recent.entries.map((e) => [e.date, e.entry.kind, e.entry.external_id, e.entry.subtitle, e.entry.minutes]), [
    ["2026-11-11", "played", "2026-11-11:PPSA90001_00", "PS5 · 12.5 hours in total", undefined],
    ["2026-11-12", "played", "2026-11-12:CUSA90002_00", "PS4 · 3 hours in total", 180],
  ]);
  assert.ok(recent.entries.every((e) => e.entry.note === undefined));
  // The cover, on Sony's own image host, which the manifest lists.
  assert.deepEqual(recent.entries.map((e) => e.entry.image), ["https://image.api.playstation.com/vulcan/ap/rnd/000000/9001/made-up.png", undefined]);
});

test("PlayStation: a refused sign-in is one the adapter names", async () => {
  const secrets = { token: "app-sign-in", tokens: { app_sign_in: true, signed_in_at: 1, access_token: "kit", refresh_token: "kit-refresh" } };
  await playsContract({ manifest, server, secrets, tools: () => ({ items: games }), refusal: 401 });
});

test("PlayStation: the adapter takes its own accounts", () => {
  assert.equal(adapter.handles({ provider: manifest.id, auth_type: manifest.auth, oauth: {} }), true);
  assert.equal(adapter.handles({ provider: "steam", auth_type: "token", oauth: {} }), false);
});
