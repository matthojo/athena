// Run: npx tsx --test lib/proactive/sign-in.test.ts
// The week-before and on-the-day reminders for App sign-in (sign-in.ts), and its switch (registry.ts), with a made-up source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { accountLink, signInSoon, type SignInInput } from "./sign-in";
import { sourceSwitches } from "./registry";
import type { SourceManifest } from "../sources/types";

const tz = "Europe/London";
const arcade = (ends: string): SignInInput => ({ connector_id: "acc-1", name: "Example Arcade", provider: "example-arcade", ends });

test("a week before the end: one reminder under the source's own switch, opening the account's own page", () => {
  const [n, ...rest] = signInSoon({ today: "2026-12-05", tz, signIns: [arcade("2026-12-12T10:00:00Z")] });
  assert.equal(rest.length, 0);
  assert.equal(n.rule, "source:example_arcade:sign_in");
  assert.equal(n.key, "signin:acc-1:2026-12-12:7");
  assert.equal(n.title, "Your Example Arcade sign-in ends in 7 days");
  assert.equal(n.body, "Sign in again by 12 December so Athena keeps reading it.");
  assert.equal(n.url, "/#/settings/sources?account=acc-1");
  // Leaves Home when the day's own reminder takes over.
  assert.equal(n.expires_at, "2026-12-12T00:00:00.000Z");
  assert.ok(n.why.some((l) => /keeps the account and everything it's read/.test(l)));
  assert.ok(n.why.includes("You'll hear about it again on the day."));
});

test("the week's reminder is one key all week, so it's said once however late in the week it's first seen", () => {
  const keys = ["2026-12-05", "2026-12-08", "2026-12-11"].map((today) => signInSoon({ today, tz, signIns: [arcade("2026-12-12T10:00:00Z")] })[0].key);
  assert.deepEqual(new Set(keys), new Set(["signin:acc-1:2026-12-12:7"]));
  assert.equal(signInSoon({ today: "2026-12-09", tz, signIns: [arcade("2026-12-12T10:00:00Z")] })[0].title, "Your Example Arcade sign-in ends in 3 days");
  assert.equal(signInSoon({ today: "2026-12-11", tz, signIns: [arcade("2026-12-12T10:00:00Z")] })[0].title, "Your Example Arcade sign-in ends tomorrow");
});

test("on the day, a second reminder with its own key says it ends today, and is the last", () => {
  const [n, ...rest] = signInSoon({ today: "2026-12-12", tz, signIns: [arcade("2026-12-12T18:00:00Z")] });
  assert.equal(rest.length, 0);
  assert.equal(n.key, "signin:acc-1:2026-12-12:0");
  assert.equal(n.title, "Your Example Arcade sign-in ends today");
  assert.equal(n.body, "Sign in again today so Athena keeps reading it.");
  assert.equal(n.url, "/#/settings/sources?account=acc-1");
  assert.equal(n.expires_at, "2026-12-13T00:00:00.000Z");
  assert.ok(n.why.includes("This is the last reminder."));
});

test("the end day is the owner's: just after midnight in London is that day, not the one before", () => {
  const [n] = signInSoon({ today: "2026-06-12", tz, signIns: [arcade("2026-06-11T23:30:00Z")] });
  assert.equal(n.key, "signin:acc-1:2026-06-12:0");
});

test("outside the week, once it's ended, or with no sign-ins: nothing", () => {
  assert.equal(signInSoon({ today: "2026-12-04", tz, signIns: [arcade("2026-12-12T10:00:00Z")] }).length, 0);
  assert.equal(signInSoon({ today: "2026-12-13", tz, signIns: [arcade("2026-12-12T10:00:00Z")] }).length, 0);
  assert.equal(signInSoon({ today: "2026-12-07", tz, signIns: [arcade("not a date")] }).length, 0);
  assert.equal(signInSoon({ today: "2026-12-07", tz }).length, 0);
});

test("the link names the account, and survives an id that needs escaping", () => {
  assert.equal(accountLink("acc-1"), "/#/settings/sources?account=acc-1");
  assert.equal(accountLink("a b&c"), "/#/settings/sources?account=a%20b%26c");
  // The service worker only opens links that start /#/ (app/public/sw.js safeRoute).
  assert.ok(accountLink("acc-1").startsWith("/#/"));
});

test("a source with App sign-in gets a Sign-in reminders switch, on by default; others don't", () => {
  const base = { id: "example-arcade", label: "Example Arcade", connections: [], capabilities: {} } as unknown as SourceManifest;
  assert.deepEqual(sourceSwitches(base), []);
  const withSignIn = { ...base, appSignIn: { owner: "x", paste: "Code", steps: [] } } as SourceManifest;
  assert.deepEqual(sourceSwitches(withSignIn), [{ id: "source:example_arcade:sign_in", name: "Sign-in reminders", meta: "A week before your sign-in ends, and on the day.", default: true }]);
});
