// Run: npx tsx --test app/src/components/account-players.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { countsLine } from "./account-players";

test("the toast after a switch says how many players count", () => {
  assert.equal(countsLine(3, 3), "Counting every player");
  assert.equal(countsLine(2, 3), "Counting 2 of 3 players");
});
