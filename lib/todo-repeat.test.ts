// A repeating to-do's rules (lib/todo-repeat.ts). No database.
// Run: npx tsx --test lib/todo-repeat.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRepeat, cleanRepeatRule, describeRepeat, isRepeating, nextDueOn, NO_REPEAT, repeatAnchor, ruleOf, shortRepeat, type RepeatRule, type TodoRepeat } from "./todo-repeat";
import { TodoDetailsError } from "./todo-details";

const rule = (repeat: TodoRepeat, more: Partial<RepeatRule> = {}): RepeatRule => ({ ...NO_REPEAT, repeat, ...more });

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
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("daily"), today: "2026-12-08" }), "2026-12-09");
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("weekly"), today: "2026-12-08" }), "2026-12-15");
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("monthly"), today: "2026-12-08" }), "2027-01-08");
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("yearly"), today: "2026-12-08" }), "2027-12-08");
});

test("nextDueOn: done early counts from the due date", () => {
  // Due Friday, done on Tuesday: next Friday, not next Tuesday.
  assert.equal(nextDueOn({ due: "2026-12-11", rule: rule("weekly"), today: "2026-12-08" }), "2026-12-18");
});

test("nextDueOn: done late skips the dates missed", () => {
  // Due on a Monday three weeks ago, done on a Tuesday: the coming Monday.
  assert.equal(nextDueOn({ due: "2026-11-16", rule: rule("weekly"), today: "2026-12-08" }), "2026-12-14");
  assert.equal(nextDueOn({ due: "2026-12-01", rule: rule("daily"), today: "2026-12-08" }), "2026-12-09");
});

test("nextDueOn: no due date counts from today", () => {
  assert.equal(nextDueOn({ due: null, rule: rule("weekly"), today: "2026-12-08" }), "2026-12-15");
  assert.equal(nextDueOn({ due: null, rule: rule("monthly"), today: "2026-12-08" }), "2027-01-08");
});

test("nextDueOn: weekdays skip the weekend", () => {
  // Friday 11 December 2026 → Monday 14th.
  assert.equal(nextDueOn({ due: "2026-12-11", rule: rule("weekdays"), today: "2026-12-11" }), "2026-12-14");
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("weekdays"), today: "2026-12-08" }), "2026-12-09");
});

test("nextDueOn: monthly on the 31st comes back to the 31st", () => {
  const feb = nextDueOn({ due: "2027-01-31", rule: rule("monthly"), today: "2027-01-31" });
  assert.equal(feb, "2027-02-28");
  // The series keeps its day: from the 28th of February, March is the 31st again.
  assert.equal(nextDueOn({ due: feb, rule: rule("monthly"), today: feb, anchorDay: 31 }), "2027-03-31");
  assert.equal(repeatAnchor(feb, 31), 31);
  assert.equal(repeatAnchor(feb, null), 28);
  assert.equal(repeatAnchor(null, null), null);
});

test("nextDueOn: yearly on 29 February", () => {
  assert.equal(nextDueOn({ due: "2028-02-29", rule: rule("yearly"), today: "2028-02-29" }), "2029-02-28");
  assert.equal(nextDueOn({ due: "2031-02-28", rule: rule("yearly"), today: "2031-02-28", anchorDay: 29 }), "2032-02-29");
});

test("cleanRepeatRule: written whole, defaults for the rest, parts that don't fit dropped", () => {
  assert.equal(cleanRepeatRule({}), undefined);
  assert.deepEqual(cleanRepeatRule({ repeat: "weekly" }), rule("weekly"));
  assert.deepEqual(cleanRepeatRule({ repeat: null }), NO_REPEAT);
  assert.deepEqual(cleanRepeatRule({ repeat: "weekly", repeat_every: 2, repeat_days: ["Thursday", "tue", "TUE"] }), rule("weekly", { every: 2, days: ["tue", "thu"] }));
  assert.deepEqual(cleanRepeatRule({ repeat: "weekly", repeat_days: "mon, thu" }), rule("weekly", { days: ["mon", "thu"] }));
  assert.deepEqual(cleanRepeatRule({ repeat: "weekly", repeat_days: [] }), rule("weekly"));
  assert.deepEqual(cleanRepeatRule({ repeat: "monthly", repeat_last_day: true, repeat_every: "3" }), rule("monthly", { every: 3, last_day: true }));
  // Days only go with weekly, the last day only with monthly, an interval not with weekdays.
  assert.deepEqual(cleanRepeatRule({ repeat: "monthly", repeat_days: ["mon"] }), rule("monthly"));
  assert.deepEqual(cleanRepeatRule({ repeat: "weekly", repeat_last_day: true }), rule("weekly"));
  assert.deepEqual(cleanRepeatRule({ repeat: "weekdays", repeat_every: 3 }), rule("weekdays"));
  assert.deepEqual(cleanRepeatRule({ repeat: "none", repeat_every: 3 }), NO_REPEAT);
  // Weekly on Monday to Friday is weekdays.
  assert.deepEqual(cleanRepeatRule({ repeat: "weekly", repeat_days: ["fri", "thu", "wed", "tue", "mon"] }), rule("weekdays"));
  assert.deepEqual(cleanRepeatRule({ repeat: "weekly", repeat_every: 2, repeat_days: ["mon", "tue", "wed", "thu", "fri"] })?.repeat, "weekly");
});

test("cleanRepeatRule: bad parts are refused", () => {
  assert.throws(() => cleanRepeatRule({ repeat_every: 2 }), /Send 'repeat'/);
  assert.throws(() => cleanRepeatRule({ repeat: "weekly", repeat_every: 0 }), TodoDetailsError);
  assert.throws(() => cleanRepeatRule({ repeat: "weekly", repeat_every: 100 }), TodoDetailsError);
  assert.throws(() => cleanRepeatRule({ repeat: "weekly", repeat_every: 1.5 }), TodoDetailsError);
  assert.throws(() => cleanRepeatRule({ repeat: "weekly", repeat_days: ["someday"] }), TodoDetailsError);
  assert.throws(() => cleanRepeatRule({ repeat: "weekly", repeat_days: 3 }), TodoDetailsError);
  assert.throws(() => cleanRepeatRule({ repeat: "monthly", repeat_last_day: "yes" }), TodoDetailsError);
});

test("ruleOf reads a row, old rows included", () => {
  assert.deepEqual(ruleOf({ repeat: "weekly" }), rule("weekly"));
  assert.deepEqual(ruleOf({}), NO_REPEAT);
  assert.deepEqual(ruleOf({ repeat: "weekly", repeat_every: 2, repeat_days: ["thu", "mon"], repeat_last_day: false }), rule("weekly", { every: 2, days: ["mon", "thu"] }));
});

test("describeRepeat and shortRepeat", () => {
  const cases: Array<[RepeatRule, string, string]> = [
    [NO_REPEAT, "Doesn't repeat", "Repeat"],
    [rule("daily"), "Every day", "Daily"],
    [rule("weekdays"), "Every weekday", "Weekdays"],
    [rule("daily", { every: 3 }), "Every 3 days", "Every 3 days"],
    [rule("weekly", { every: 2 }), "Every 2 weeks", "Every 2 weeks"],
    [rule("weekly", { days: ["tue", "thu"] }), "Every week on Tue and Thu", "Tue, Thu"],
    [rule("weekly", { days: ["mon", "wed", "fri", "sat"] }), "Every week on Mon, Wed, Fri and Sat", "4 days a week"],
    [rule("weekly", { every: 2, days: ["sat"] }), "Every 2 weeks on Sat", "Every 2 weeks"],
    [rule("monthly", { last_day: true }), "Every month on the last day", "Month end"],
    [rule("monthly", { every: 3 }), "Every 3 months", "Every 3 months"],
    [rule("monthly", { every: 6, last_day: true }), "Every 6 months on the last day", "Every 6 months"],
    [rule("yearly", { every: 2 }), "Every 2 years", "Every 2 years"],
  ];
  for (const [r, long, short] of cases) {
    assert.equal(describeRepeat(r), long);
    assert.equal(shortRepeat(r), short);
  }
});

test("nextDueOn: every few days, weeks, months or years", () => {
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("daily", { every: 3 }), today: "2026-12-08" }), "2026-12-11");
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("weekly", { every: 2 }), today: "2026-12-08" }), "2026-12-22");
  assert.equal(nextDueOn({ due: "2026-11-30", rule: rule("monthly", { every: 3 }), today: "2026-11-30" }), "2027-02-28");
  assert.equal(nextDueOn({ due: "2027-02-28", rule: rule("monthly", { every: 3 }), today: "2027-02-28", anchorDay: 30 }), "2027-05-30");
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("yearly", { every: 2 }), today: "2026-12-08" }), "2028-12-08");
  // Done late, in step with the series: due 1 Dec every 3 days, done on the 8th → the 10th (1, 4, 7, 10).
  assert.equal(nextDueOn({ due: "2026-12-01", rule: rule("daily", { every: 3 }), today: "2026-12-08" }), "2026-12-10");
});

test("nextDueOn: weekly on chosen days", () => {
  const tueThu = rule("weekly", { days: ["tue", "thu"] });
  // Tuesday 8 December 2026 → Thursday 10th → Tuesday 15th.
  assert.equal(nextDueOn({ due: "2026-12-08", rule: tueThu, today: "2026-12-08" }), "2026-12-10");
  assert.equal(nextDueOn({ due: "2026-12-10", rule: tueThu, today: "2026-12-10" }), "2026-12-15");
  // Due on a day that isn't one of them (Wednesday): its next day that week.
  assert.equal(nextDueOn({ due: "2026-12-09", rule: tueThu, today: "2026-12-09" }), "2026-12-10");
  // Every 2 weeks: after the week's last day, its first day two weeks on.
  const fortnight = rule("weekly", { every: 2, days: ["tue", "thu"] });
  assert.equal(nextDueOn({ due: "2026-12-08", rule: fortnight, today: "2026-12-08" }), "2026-12-10");
  assert.equal(nextDueOn({ due: "2026-12-10", rule: fortnight, today: "2026-12-10" }), "2026-12-22");
  // Done late, the weeks off stay off: due Thu 10th, done Wed 16th → Tue 22nd, not Thu 17th.
  assert.equal(nextDueOn({ due: "2026-12-10", rule: fortnight, today: "2026-12-16" }), "2026-12-22");
  // No due date: the first of its days after today.
  assert.equal(nextDueOn({ due: null, rule: tueThu, today: "2026-12-08" }), "2026-12-10");
  assert.equal(nextDueOn({ due: null, rule: rule("weekly", { every: 3, days: ["mon"] }), today: "2026-12-08" }), "2026-12-14");
});

test("nextDueOn: the last day of the month", () => {
  const end = rule("monthly", { last_day: true });
  assert.equal(nextDueOn({ due: "2026-11-30", rule: end, today: "2026-11-30" }), "2026-12-31");
  assert.equal(nextDueOn({ due: "2027-01-31", rule: end, today: "2027-01-31" }), "2027-02-28");
  assert.equal(nextDueOn({ due: "2027-02-28", rule: end, today: "2027-02-28" }), "2027-03-31");
  // Due mid-month: the end of that month first.
  assert.equal(nextDueOn({ due: "2026-12-08", rule: end, today: "2026-12-08" }), "2026-12-31");
  assert.equal(nextDueOn({ due: "2026-12-08", rule: rule("monthly", { every: 3, last_day: true }), today: "2026-12-08" }), "2026-12-31");
  assert.equal(nextDueOn({ due: "2026-12-31", rule: rule("monthly", { every: 2, last_day: true }), today: "2026-12-31" }), "2027-02-28");
  // No due date: the end of this month, or the next when today is the last day.
  assert.equal(nextDueOn({ due: null, rule: end, today: "2026-12-08" }), "2026-12-31");
  assert.equal(nextDueOn({ due: null, rule: end, today: "2026-12-31" }), "2027-01-31");
});
