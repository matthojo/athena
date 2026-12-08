// Run: npx tsx --test app/src/lib/nudge-link.test.ts
// A nudge with its own link (a sign-in reminder) opens that page; one without keeps opening Ask.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nudgeLink, openLabel } from "./nudge-link";
import { signInSoon } from "#lib/proactive/sign-in";

test("a sign-in reminder's card opens the account's page, with its own words", () => {
  const [n] = signInSoon({ today: "2026-12-07", tz: "Europe/London", signIns: [{ connector_id: "acc-1", name: "Example Arcade", provider: "example-arcade", ends: "2026-12-12T10:00:00Z" }] });
  assert.equal(nudgeLink(n), "#/settings/sources?account=acc-1");
  assert.equal(openLabel(n), "Sign in again");
});

test("without a link: Ask, or the conversation a routine kept", () => {
  assert.equal(nudgeLink({}), null);
  assert.equal(openLabel({}), "Ask about it");
  assert.equal(openLabel({ thread_id: "t1" }), "Open it");
});

test("a link with no words of its own says Open it", () => {
  assert.equal(nudgeLink({ url: "#/team/chat/4" }), "#/team/chat/4");
  assert.equal(openLabel({ url: "/#/team/chat/4" }), "Open it");
});

test("only links inside Athena are followed", () => {
  for (const url of ["https://example.com/#/x", "javascript:alert(1)", "//example.com", "#/a b", ""]) assert.equal(nudgeLink({ url }), null, url);
});
