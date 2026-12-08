/**
 * A to-do that repeats (migration 0111): "Put the bins out" every week, "Pay
 * the window cleaner" every month, "Water the plants" every 3 days, "Run club"
 * every week on Tue and Thu, "Pay the rent" on the last day of every month.
 *
 * A repeat is a rule: how often (`repeat`: daily, weekdays, weekly, monthly or
 * yearly, the same words as a reminder's repeat in lib/reminders.ts), every how
 * many of those (`every`: 1 to 99), on which days of the week for a weekly one
 * (`days`), and whether a monthly one falls on the last day of the month
 * (`last_day`).
 *
 * Only one to-do in a series is open at a time. Ticking it off leaves it
 * done, in the record of what was done, and adds the next one: the same
 * words, person, area, where, priority, description and links, its steps
 * unticked, due on the next date in the series (nextDueOn). Reopening the done
 * one takes back the next one, as long as nothing about it has changed since.
 * Dropping a repeating to-do ends the series; so does setting it to repeat "none".
 *
 * These are the pure rules, shared by the server (lib/memory.ts), the app's
 * sample mode and the MCP and Ask tools.
 */

import { addDays } from "./dates";
import { addMonths, REMINDER_REPEATS, REPEAT_LABELS, stepDate, type ReminderRepeat } from "./reminders";
import { TodoDetailsError } from "./todo-details";

export type TodoRepeat = ReminderRepeat;
export const TODO_REPEATS: readonly TodoRepeat[] = REMINDER_REPEATS;

/** Days of the week, Monday first. */
export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export const WEEKDAYS: readonly Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export const WEEKDAY_SHORT: Record<Weekday, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
export const WEEKDAY_LONG: Record<Weekday, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

/** The most of a unit a repeat can skip: every 99 days, weeks, months or years. */
export const MAX_EVERY = 99;

export interface RepeatRule {
  repeat: TodoRepeat;
  /** Every how many days, weeks, months or years. Always 1 for none and weekdays. */
  every: number;
  /** A weekly one's days, Monday first; null for the due date's own day. */
  days: Weekday[] | null;
  /** A monthly one falls on the last day of the month. */
  last_day: boolean;
}

export const NO_REPEAT: RepeatRule = { repeat: "none", every: 1, days: null, last_day: false };

/** "Every week"; "Doesn't repeat" for none. */
export const TODO_REPEAT_LABEL: Record<TodoRepeat, string> = { ...REPEAT_LABELS, none: "Doesn't repeat" };

/** "Weekly", for the pill on a to-do. */
export const TODO_REPEAT_SHORT: Record<TodoRepeat, string> = {
  none: "Repeat",
  daily: "Daily",
  weekdays: "Weekdays",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

/** The unit each repeat counts in, one and many. */
export const REPEAT_UNIT: Record<Exclude<TodoRepeat, "none" | "weekdays">, [string, string]> = {
  daily: ["day", "days"],
  weekly: ["week", "weeks"],
  monthly: ["month", "months"],
  yearly: ["year", "years"],
};

export const isRepeating = (r: TodoRepeat | null | undefined): r is Exclude<TodoRepeat, "none"> => !!r && r !== "none";

/** A repeat from a write: undefined when left alone, null clears it to "none". Anything else is a TodoDetailsError. */
export function cleanRepeat(raw: unknown): TodoRepeat | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return "none";
  if (typeof raw !== "string" || !TODO_REPEATS.includes(raw as TodoRepeat)) {
    throw new TodoDetailsError(`'repeat' must be one of ${TODO_REPEATS.join(", ")}`);
  }
  return raw as TodoRepeat;
}

/** The fields a write can carry for a repeat. */
export interface RepeatInput {
  repeat?: unknown;
  repeat_every?: unknown;
  repeat_days?: unknown;
  repeat_last_day?: unknown;
}

/**
 * A whole repeat rule from a write, tidied: undefined when the write leaves the repeat alone. The rule is
 * written whole, so `repeat_every`, `repeat_days` and `repeat_last_day` go with `repeat`, and any left out
 * go back to their defaults. Parts that don't fit the repeat are dropped (days on a monthly one, say).
 * Bad input is a TodoDetailsError.
 */
export function cleanRepeatRule(input: RepeatInput): RepeatRule | undefined {
  const repeat = cleanRepeat(input.repeat);
  if (repeat === undefined) {
    if (input.repeat_every != null || input.repeat_days != null || input.repeat_last_day != null) {
      throw new TodoDetailsError("Send 'repeat' with 'repeat_every', 'repeat_days' or 'repeat_last_day'");
    }
    return undefined;
  }
  return tidyRule({ repeat, every: cleanEvery(input.repeat_every), days: cleanDays(input.repeat_days), last_day: cleanLastDay(input.repeat_last_day) });
}

function cleanEvery(raw: unknown): number {
  if (raw == null || raw === "") return 1;
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_EVERY) {
    throw new TodoDetailsError(`'repeat_every' must be a whole number from 1 to ${MAX_EVERY}`);
  }
  return n;
}

function cleanDays(raw: unknown): Weekday[] | null {
  if (raw == null || raw === "") return null;
  const list = typeof raw === "string" ? raw.split(/[\s,]+/).filter(Boolean) : raw;
  if (!Array.isArray(list)) throw new TodoDetailsError("'repeat_days' must be a list of days: mon, tue, wed, thu, fri, sat, sun");
  const days = new Set<Weekday>();
  for (const d of list) {
    // "Monday", "mon" and "MON" all name Monday.
    const day = typeof d === "string" ? (d.trim().toLowerCase().slice(0, 3) as Weekday) : null;
    if (!day || !WEEKDAYS.includes(day)) throw new TodoDetailsError("'repeat_days' must be a list of days: mon, tue, wed, thu, fri, sat, sun");
    days.add(day);
  }
  return days.size ? WEEKDAYS.filter((d) => days.has(d)) : null;
}

function cleanLastDay(raw: unknown): boolean {
  if (raw == null) return false;
  if (typeof raw !== "boolean") throw new TodoDetailsError("'repeat_last_day' must be true or false");
  return raw;
}

/** A rule with the parts that don't fit its repeat dropped. Weekly on Monday to Friday is weekdays. */
export function tidyRule(r: RepeatRule): RepeatRule {
  if (r.repeat === "none" || r.repeat === "weekdays") return { ...NO_REPEAT, repeat: r.repeat };
  const days = r.repeat === "weekly" && r.days?.length ? WEEKDAYS.filter((d) => r.days!.includes(d)) : null;
  if (r.every === 1 && days?.join() === "mon,tue,wed,thu,fri") return { ...NO_REPEAT, repeat: "weekdays" };
  return { repeat: r.repeat, every: Math.min(MAX_EVERY, Math.max(1, Math.trunc(r.every) || 1)), days, last_day: r.repeat === "monthly" && r.last_day };
}

/** The rule a to-do keeps, from its row's columns. */
export function ruleOf(c: { repeat?: TodoRepeat | null; repeat_every?: number | null; repeat_days?: readonly string[] | null; repeat_last_day?: boolean | null }): RepeatRule {
  return tidyRule({
    repeat: c.repeat ?? "none",
    every: c.repeat_every ?? 1,
    days: (c.repeat_days?.filter((d): d is Weekday => WEEKDAYS.includes(d as Weekday)) ?? null) as Weekday[] | null,
    last_day: !!c.repeat_last_day,
  });
}

/** A rule as the fields a write takes (lib/memory.ts CommitmentInput) and a row keeps. */
export function ruleFields(r: RepeatRule): { repeat: TodoRepeat; repeat_every: number; repeat_days: Weekday[] | null; repeat_last_day: boolean } {
  return { repeat: r.repeat, repeat_every: r.every, repeat_days: r.days, repeat_last_day: r.last_day };
}

/** Whether the rule is one of the plain five: every day, weekday, week, month or year. */
export const isPlainRule = (r: RepeatRule): boolean => r.every === 1 && !r.days && !r.last_day;

export const sameRule = (a: RepeatRule, b: RepeatRule): boolean =>
  a.repeat === b.repeat && a.every === b.every && (a.days ?? []).join() === (b.days ?? []).join() && a.last_day === b.last_day;

/** "Mon", "Mon and Thu", "Mon, Wed and Fri". */
export function dayList(days: readonly Weekday[], names: Record<Weekday, string> = WEEKDAY_SHORT): string {
  const words = days.map((d) => names[d]);
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** "Every 2 weeks on Tue and Thu", "Every month on the last day", "Doesn't repeat". */
export function describeRepeat(r: RepeatRule): string {
  if (r.repeat === "none" || r.repeat === "weekdays") return TODO_REPEAT_LABEL[r.repeat];
  const [one, many] = REPEAT_UNIT[r.repeat];
  let text = r.every === 1 ? `Every ${one}` : `Every ${r.every} ${many}`;
  if (r.days) text += ` on ${dayList(r.days)}`;
  if (r.last_day) text += " on the last day";
  return text;
}

/** The pill's few words: "Weekly", "Tue, Thu", "Month end", "Every 2 weeks". */
export function shortRepeat(r: RepeatRule): string {
  if (isPlainRule(r)) return TODO_REPEAT_SHORT[r.repeat];
  if (r.every === 1 && r.days) return r.days.length <= 3 ? r.days.map((d) => WEEKDAY_SHORT[d]).join(", ") : `${r.days.length} days a week`;
  if (r.every === 1 && r.last_day) return "Month end";
  const [, many] = REPEAT_UNIT[r.repeat as keyof typeof REPEAT_UNIT];
  return `Every ${r.every} ${many}`;
}

/**
 * The day of the month a monthly or yearly series comes back to: the one it
 * already keeps, else its due date's. So a to-do due on the 31st is due on the
 * 30th in a 30-day month and back on the 31st after.
 */
export function repeatAnchor(due: string | null, kept: number | null | undefined): number | null {
  if (kept && kept >= 1 && kept <= 31) return kept;
  return due ? Number(due.slice(8, 10)) : null;
}

/** 1 = Monday … 7 = Sunday, for a "YYYY-MM-DD" date. */
function isoWeekday(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}

/**
 * One step on in the series from `date`. A weekly one with days goes to its next day this week, else its
 * first day `every` weeks on; one on the last day goes to the end of the month, then `every` months on.
 */
function step(date: string, r: RepeatRule, anchor: number, every = r.every): string {
  switch (r.repeat) {
    case "none":
    case "weekdays":
      return stepDate(date, "weekdays");
    case "daily":
      return addDays(date, every);
    case "weekly": {
      if (!r.days) return addDays(date, 7 * every);
      const today = isoWeekday(date);
      const days = r.days.map((d) => WEEKDAYS.indexOf(d) + 1);
      const later = days.find((d) => d > today);
      return later ? addDays(date, later - today) : addDays(date, 7 * every - today + days[0]);
    }
    case "monthly": {
      if (!r.last_day) return addMonths(date, every, anchor);
      // Not yet at the end of its month: that month's last day comes first.
      const end = addMonths(date, 0, 31);
      return end > date ? end : addMonths(date, every, 31);
    }
    case "yearly":
      return addMonths(date, 12 * every, anchor);
  }
}

/**
 * When the next one in the series is due, ticked off on `today`: the first
 * date in the series after today, counted from its due date. Done early, the
 * next is one step on from the due date; done late, the dates missed in the
 * meantime are skipped. With no due date, the series counts from today: the
 * first of its days after today when it has days, the end of the month when it
 * falls on the last day, else one step on.
 */
export function nextDueOn(opts: { due: string | null; rule: RepeatRule; today: string; anchorDay?: number | null }): string {
  const r = opts.rule;
  const anchor = repeatAnchor(opts.due, opts.anchorDay) ?? Number(opts.today.slice(8, 10));
  let next: string;
  if (!opts.due && r.days) next = step(opts.today, r, anchor, 1);
  else next = step(opts.due ?? opts.today, r, anchor);
  // Bounded: a decade of daily steps is far more than any real backlog.
  for (let i = 0; i < 4000 && next <= opts.today; i++) next = step(next, r, anchor);
  return next;
}
