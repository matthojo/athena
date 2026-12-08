// Run: npx tsx --test sources/nintendo-switch/nintendo-switch.test.ts
// Nintendo Switch against the plays contract (lib/capabilities/plays.test-kit.ts), and its hourly check, on made-up games.
import { test } from "node:test";
import assert from "node:assert/strict";
import { playsContract } from "#lib/capabilities/plays.test-kit";
import manifest from "./manifest";
import server from "./server";
import { switchRows } from "./recent";

const days = [
  { date: "2026-11-12", game: "Lantern Valley", minutes: 95, console: "Switch and Switch 2", application_id: "0100AAAA00000000", cover: "https://images.example.com/a.jpg" },
  { date: "2026-11-11", game: "Tiny Kart Rally", minutes: 30, console: "Switch", application_id: "0100BBBB00000000" },
];

test("Nintendo Switch: a played entry per game and day, its time in the subtitle, never the note", async () => {
  const { recent } = await playsContract({ manifest, server, tools: () => ({ items: days }) });
  assert.deepEqual(
    recent.entries.map((e) => [e.date, e.entry.external_id, e.entry.title, e.entry.subtitle, e.entry.minutes, e.entry.note]),
    [
      ["2026-11-12", "2026-11-12:0100AAAA00000000", "Lantern Valley", "Switch and Switch 2 · 1h 35m", 95, undefined],
      ["2026-11-11", "2026-11-11:0100BBBB00000000", "Tiny Kart Rally", "Switch · 30 min", 30, undefined],
    ],
  );
});

test("Nintendo Switch: no console linked writes nothing", async () => {
  const { recent } = await playsContract({ manifest, server, tools: () => ({ items: [], no_console: true, note: "No console is linked." }) });
  assert.deepEqual(recent.entries, []);
});

test("Nintendo Switch: a game with no name or no minutes is left out", () => {
  assert.deepEqual(switchRows([{ date: "2026-11-12", minutes: 5, application_id: "x" }, { date: "2026-11-12", game: "A", minutes: 0, application_id: "y" }]), []);
});
