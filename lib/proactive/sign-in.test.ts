// Run: npx tsx --test lib/proactive/sign-in.test.ts
// The week-before reminder for App sign-in (sign-in.ts), and its switch (registry.ts), with a made-up source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { signInSoon, type SignInInput } from "./sign-in";
import { sourceSwitches } from "./registry";
import type { SourceManifest } from "../sources/types";

const tz = "Europe/London";
const arcade = (ends: string): SignInInput => ({ connector_id: "acc-1", name: "Example Arcade", provider: "example-arcade", ends });

test("a week before the end: one reminder under the source's own switch, opening the account", () => {
  const [n, ...rest] = signInSoon({ today: "2026-12-07", tz, signIns: [arcade("2026-12-12T10:00:00Z")] });
  assert.equal(rest.length, 0);
  assert.equal(n.rule, "source:example_arcade:sign_in");
  assert.equal(n.key, "signin:acc-1:2026-12-12");
  assert.equal(n.title, "Your Example Arcade sign-in ends in 5 days");
  assert.match(n.body, /^Sign in again by 12 December so Athena keeps reading it\.$/);
  assert.equal(n.url, "/#/settings/sources?account=acc-1");
  assert.equal(n.expires_at, "2026-12-13T00:00:00.000Z");
  assert.ok(n.why.some((l) => /keeps the account and everything it's read/.test(l)));
});

test("on the day it says today; outside the week, or once it's ended, nothing", () => {
  assert.equal(signInSoon({ today: "2026-12-12", tz, signIns: [arcade("2026-12-12T18:00:00Z")] })[0].title, "Your Example Arcade sign-in ends today");
  assert.equal(signInSoon({ today: "2026-12-04", tz, signIns: [arcade("2026-12-12T10:00:00Z")] }).length, 0);
  assert.equal(signInSoon({ today: "2026-12-13", tz, signIns: [arcade("2026-12-12T10:00:00Z")] }).length, 0);
  assert.equal(signInSoon({ today: "2026-12-07", tz }).length, 0);
});

test("a source with App sign-in gets a Sign-in reminders switch, on by default; others don't", () => {
  const base = { id: "example-arcade", label: "Example Arcade", connections: [], capabilities: {} } as unknown as SourceManifest;
  assert.deepEqual(sourceSwitches(base), []);
  const withSignIn = { ...base, appSignIn: { owner: "x", paste: "Code", steps: [] } } as SourceManifest;
  assert.deepEqual(sourceSwitches(withSignIn), [{ id: "source:example_arcade:sign_in", name: "Sign-in reminders", meta: "A week before you need to sign in again.", default: true }]);
});
