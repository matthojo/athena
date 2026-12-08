/**
 * A to-do that repeats (migration 0110): "Put the bins out" every week, "Pay
 * the window cleaner" every month. It uses the same repeats as a reminder
 * (lib/reminders.ts): daily, weekdays, weekly, monthly, yearly.
 *
 * A repeating to-do is one to-do at a time. Ticking it off leaves it done, in
 * the record of what was done, and adds the next one: the same words, person,
 * area, where, priority, description and links, its steps unticked, due on
 * the next date in the series (nextDueOn). Reopening the done one takes back
 * the next one, as long as nothing about it has changed since. Dropping a
 * repeating to-do ends the series; so does setting it to repeat "none".
 *
 * These are the pure rules, shared by the server (lib/memory.ts), the app's
 * sample mode and the MCP and Ask tools.
 */

import { REMINDER_REPEATS, REPEAT_LABELS, stepDate, type ReminderRepeat } from "./reminders";
import { TodoDetailsError } from "./todo-details";

export type TodoRepeat = ReminderRepeat;
export const TODO_REPEATS: readonly TodoRepeat[] = REMINDER_REPEATS;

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

/**
 * The day of the month a monthly or yearly series comes back to: the one it
 * already keeps, else its due date's. So a to-do due on the 31st is due on the
 * 30th in a 30-day month and back on the 31st after.
 */
export function repeatAnchor(due: string | null, kept: number | null | undefined): number | null {
  if (kept && kept >= 1 && kept <= 31) return kept;
  return due ? Number(due.slice(8, 10)) : null;
}

/**
 * When the next one in the series is due, ticked off on `today`: the first
 * date in the series after today, counted from its due date. Done early, the
 * next is one step on from the due date; done late, the dates missed in the
 * meantime are skipped. With no due date, the series counts from today.
 */
export function nextDueOn(opts: { due: string | null; repeat: Exclude<TodoRepeat, "none">; today: string; anchorDay?: number | null }): string {
  const anchor = repeatAnchor(opts.due, opts.anchorDay) ?? Number(opts.today.slice(8, 10));
  let next = stepDate(opts.due ?? opts.today, opts.repeat, anchor);
  // Bounded: a decade of daily steps is far more than any real backlog.
  for (let i = 0; i < 4000 && next <= opts.today; i++) next = stepDate(next, opts.repeat, anchor);
  return next;
}
