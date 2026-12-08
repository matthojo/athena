// Run: npx tsx --test sources/xbox/xbox.test.ts
// Xbox against the plays contract (lib/capabilities/plays.test-kit.ts), on a made-up library.
import { test } from "node:test";
import assert from "node:assert/strict";
import { playsContract } from "#lib/capabilities/plays.test-kit";
import manifest from "./manifest";
import { xboxAdapter } from "./adapter";
import server from "./server";

const games = [
  { game: "Lumen Drift", title_id: "1000000001", link: "https://www.xbox.com/games/store/lumen-drift/9XMPL0000001", image: "https://store-images.s-microsoft.com/image/apps.made-up-1?w=800", minutes_total: 750, hours_total: 12.5, last_played_date: "2026-11-11" },
  { game: "Stackyard", title_id: "1000000003", minutes_total: 180, hours_total: 3, last_played_date: "2026-11-12" },
];

test("Xbox: a played entry per game and day with its total in the subtitle and its cover, under the contract", async () => {
  const { recent } = await playsContract({ manifest, server, tools: () => ({ items: games }), refusal: 401 });
  assert.deepEqual(
    recent.entries.map((e) => [e.date, e.entry.kind, e.entry.external_id, e.entry.subtitle, e.entry.note, e.entry.image]),
    [
      ["2026-11-11", "played", "2026-11-11:1000000001", "12.5 hours in total", undefined, "https://store-images.s-microsoft.com/image/apps.made-up-1?w=800"],
      ["2026-11-12", "played", "2026-11-12:1000000003", "3 hours in total", undefined, undefined],
    ],
  );
  // The first check has no earlier total for a game played since then: no minutes.
  assert.ok(recent.entries.every((e) => e.entry.minutes === undefined));
});

test("Xbox: the adapter takes its own OAuth accounts only", () => {
  assert.equal(xboxAdapter.handles({ provider: "xbox", auth_type: "oauth", oauth: {} }), true);
  assert.equal(xboxAdapter.handles({ provider: "xbox", auth_type: "token", oauth: {} }), false);
  assert.equal(xboxAdapter.handles({ provider: "outlook-mail", auth_type: "oauth", oauth: {} }), false);
});
