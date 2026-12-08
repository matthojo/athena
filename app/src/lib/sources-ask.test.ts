// Run: npx tsx --test app/src/lib/sources-ask.test.ts
// The links that open Sources at a group, or at one account's own page (an App sign-in reminder).
import { test } from "node:test";
import assert from "node:assert/strict";
import { noteSourcesAsk, takeAccountAsk, takeSourcesAsk } from "./sources-ask";
import { parseRoute } from "./routes";
import { accountLink } from "#lib/proactive/sign-in";

test("a reminder's link lands on Sources, and opens that account once", () => {
  const hash = accountLink("acc-1").slice(1);
  assert.equal(parseRoute(hash).view, "settings");
  assert.equal(parseRoute(hash).noteId, "sources");
  noteSourcesAsk(hash);
  assert.equal(takeAccountAsk(), "acc-1");
  assert.equal(takeAccountAsk(), null);
  assert.equal(takeSourcesAsk(), null);
});

test("an escaped id comes back as it was; a group link opens no account", () => {
  noteSourcesAsk(accountLink("a b&c").slice(1));
  assert.equal(takeAccountAsk(), "a b&c");
  noteSourcesAsk("#/settings/sources?add=travel");
  assert.equal(takeAccountAsk(), null);
  assert.equal(takeSourcesAsk(), "travel");
});
