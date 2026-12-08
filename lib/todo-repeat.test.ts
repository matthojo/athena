// A repeating to-do's rules (lib/todo-repeat.ts). No database.
// Run: npx tsx --test lib/todo-repeat.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRepeat, isRepeating, nextDueOn, repeatAnchor } from "./todo-repeat";
import { TodoDetailsError } from "./todo-details";

test("cleanRepeat: left alone, cleared, kept or refused", () => {
  assert.equal(cleanRepeat(undefined), undefined);
  assert.equal(cleanRepeat(null), "none");
  assert.equal(cleanRepeat(""), "none");
  assert.equal(cleanRepeat("weekly"), "weekly");
  assert.equal(cleanRepeat("none"), "none");
  assert.throws(() => cleanRepeat("fortnightly"), TodoDetailsError);
  assert.throws(() => cleanRepeat(7), TodoDetailsError);
});

test("isRepeating", () => {
  assert.equal(isRepeating("daily"), true);
  assert.equal(isRepeating("none"), false);
  assert.equal(isRepeating(null), false);
  assert.equal(isRepeating(undefined), false);
});

test("nextDueOn: done on the day, the next step on", () => {
  assert.equal(nextDueOn({ due: "2026-12-08", repeat: "daily", today: "2026-12-08" }), "2026-12-09");
  assert.equal(nextDueOn({ due: "2026-12-08", repeat: "weekly", today: "2026-12-08" }), "2026-12-15");
  assert.equal(nextDueOn({ due: "2026-12-08", repeat: "monthly", today: "2026-12-08" }), "2027-01-08");
  assert.equal(nextDueOn({ due: "2026-12-08", repeat: "yearly", today: "2026-12-08" }), "2027-12-08");
});

test("nextDueOn: done early counts from the due date", () => {
  // Due Friday, done on Tuesday: next Friday, not next Tuesday.
  assert.equal(nextDueOn({ due: "2026-12-11", repeat: "weekly", today: "2026-12-08" }), "2026-12-18");
});

test("nextDueOn: done late skips the dates missed", () => {
  // Due on a Monday three weeks ago, done on a Tuesday: the coming Monday.
  assert.equal(nextDueOn({ due: "2026-11-16", repeat: "weekly", today: "2026-12-08" }), "2026-12-14");
  assert.equal(nextDueOn({ due: "2026-12-01", repeat: "daily", today: "2026-12-08" }), "2026-12-09");
});

test("nextDueOn: no due date counts from today", () => {
  assert.equal(nextDueOn({ due: null, repeat: "weekly", today: "2026-12-08" }), "2026-12-15");
  assert.equal(nextDueOn({ due: null, repeat: "monthly", today: "2026-12-08" }), "2027-01-08");
});

test("nextDueOn: weekdays skip the weekend", () => {
  // Friday 11 December 2026 → Monday 14th.
  assert.equal(nextDueOn({ due: "2026-12-11", repeat: "weekdays", today: "2026-12-11" }), "2026-12-14");
  assert.equal(nextDueOn({ due: "2026-12-08", repeat: "weekdays", today: "2026-12-08" }), "2026-12-09");
});

test("nextDueOn: monthly on the 31st comes back to the 31st", () => {
  const feb = nextDueOn({ due: "2027-01-31", repeat: "monthly", today: "2027-01-31" });
  assert.equal(feb, "2027-02-28");
  // The series keeps its day: from the 28th of February, March is the 31st again.
  assert.equal(nextDueOn({ due: feb, repeat: "monthly", today: feb, anchorDay: 31 }), "2027-03-31");
  assert.equal(repeatAnchor(feb, 31), 31);
  assert.equal(repeatAnchor(feb, null), 28);
  assert.equal(repeatAnchor(null, null), null);
});

test("nextDueOn: yearly on 29 February", () => {
  assert.equal(nextDueOn({ due: "2028-02-29", repeat: "yearly", today: "2028-02-29" }), "2029-02-28");
  assert.equal(nextDueOn({ due: "2031-02-28", repeat: "yearly", today: "2031-02-28", anchorDay: 29 }), "2032-02-29");
});
