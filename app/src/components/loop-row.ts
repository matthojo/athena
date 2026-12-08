/**
 * One open loop: a check circle, the title, and a line saying who it's with,
 * when it's due (and whether it repeats) and how many of its steps are done. Ticking it plays the check, rests a moment, folds the
 * row away, then saves and offers Undo; the list it lives in repaints without
 * it. The same row (and motion) is used on To do, Home and a person's sheet. Decisions have no check — they're
 * a record, not something to close.
 */

import { h } from "../lib/dom";
import { icons } from "./icons";
import { showToast } from "./toast";
import { setCommitmentStatus } from "../db/memory";
import { COMMITMENT_META } from "../lib/memory-meta";
import { calendarDate, relativeTime } from "../lib/format";
import { daysBetween } from "#lib/dates";
import { localToday } from "../lib/time";
import { collapse, dur, expand, finishPlan, finishQueue, motionWait } from "../lib/finish-motion";
import { prefersReducedMotion } from "../lib/motion";
import { stepProgress } from "#lib/todo-details";
import { describeRepeat, isRepeating, nextDueOn, repeatAnchor, ruleOf, shortRepeat } from "#lib/todo-repeat";
import "../styles/todo-detail.css";
import type { Commitment } from "../types";
import { locale as ownerLocale } from "#lib/region";

/**
 * To-dos coming back (Undo, or reopened from Done): whichever list shows one
 * next opens its row out rather than dropping it in. Cleared once it has
 * played, or after a couple of seconds if no list shows it.
 */
const restoring = new Set<string>();

function markRestoring(id: string) {
  restoring.add(id);
  setTimeout(() => restoring.delete(id), 2000);
}

/** Open a coming-back row out once it's on screen, unless its whole group is already opening. */
function openWhenShown(row: HTMLElement, id: string) {
  requestAnimationFrame(() => {
    if (!row.isConnected || !restoring.has(id)) return;
    restoring.delete(id);
    if (row.closest(".is-unfolding")) return;
    void expand(row);
  });
}

/** The group a row is the last one in (To do's "Today", "Next 7 days"…), if ticking it empties it. */
function emptiedGroup(row: HTMLElement): HTMLElement | null {
  const group = row.closest<HTMLElement>(".group");
  if (!group) return null;
  const others = [...group.querySelectorAll<HTMLElement>(".loop")].filter((r) => r !== row && r.dataset.folded === undefined);
  return others.length ? null : group;
}

const firstName = (name: string) => name.replace(/^(dr|mr|mrs|ms)\.?\s+/i, "").split(/\s+/)[0];

/** "Today", "Tomorrow", "Fri", "12 Dec"; "Yesterday" / "3 days late" once it's passed. */
export function dueLabel(due: string, today = localToday()): { text: string; tone: "late" | "soon" | "" } {
  const n = daysBetween(today, due);
  if (n < -1) return { text: `${-n} days late`, tone: "late" };
  if (n === -1) return { text: "Yesterday", tone: "late" };
  if (n === 0) return { text: "Today", tone: "soon" };
  if (n === 1) return { text: "Tomorrow", tone: "soon" };
  if (n < 7) return { text: new Intl.DateTimeFormat(ownerLocale(), { weekday: "short", timeZone: "UTC" }).format(new Date(`${due}T12:00:00Z`)), tone: "" };
  return { text: calendarDate(due), tone: "" };
}

/**
 * What the toast says when a to-do is ticked off: "Done: Put the bins out", and for a
 * repeating one when the next is due, worked out the way the server does (lib/todo-repeat.ts).
 */
export function doneWords(c: Pick<Commitment, "title" | "due_on" | "repeat" | "repeat_every" | "repeat_days" | "repeat_last_day" | "repeat_day" | "kind">, today = localToday()): string {
  if (c.kind === "decision" || !isRepeating(c.repeat)) return `Done: ${c.title}`;
  const next = nextDueOn({ due: c.due_on, rule: ruleOf(c), today, anchorDay: repeatAnchor(c.due_on, c.repeat_day) });
  // Always after today, so "Tomorrow", a weekday or a date; a year away, with its year.
  const when = daysBetween(today, next) > 300 ? calendarDate(next, true) : dueLabel(next, today).text;
  return `Done: ${c.title}. Next one due ${when === "Tomorrow" ? "tomorrow" : when}`;
}

/** A small ↻ after the date of a to-do that repeats; it's part of when it's due. Null when it doesn't. */
function repeatMark(c: Commitment): HTMLElement | null {
  if (c.status === "done" || !isRepeating(c.repeat)) return null;
  const label = `Repeats ${describeRepeat(ruleOf(c)).toLowerCase()}`;
  return h("span", { class: "loop__repeat", title: label, role: "img", "aria-label": label }, icons.repeat());
}

/** "For Priya" / "Waiting on Marcus" — or, on a person's own page, "For them" / "Waiting on them". */
export function loopRelation(c: Commitment, showPerson = true): string {
  const who = showPerson && c.person ? firstName(c.person.name) : "";
  switch (c.kind) {
    case "i_owe":
      return who ? `For ${who}` : showPerson ? "" : "For them";
    case "waiting_on":
      return who ? `Waiting on ${who}` : showPerson ? "Waiting on" : "Waiting on them";
    case "decision":
      return who ? `Decided with ${who}` : "Decision";
    default:
      return "";
  }
}

/** "2/5" with a ring that fills as steps are ticked. Null when it has no steps. */
function stepMark(c: Commitment): HTMLElement | null {
  const p = stepProgress(c.steps);
  if (!p.total) return null;
  const ring = h("span", { class: "loop__progress", "aria-hidden": "true" });
  ring.style.setProperty("--p", String(p.done / p.total));
  return h("span", { class: "loop__marks" }, h("span", { class: "loop__mark-item", "data-complete": String(p.done === p.total), title: `${p.done} of ${p.total} steps done`, "aria-label": `${p.done} of ${p.total} steps done` }, ring, `${p.done}/${p.total}`));
}

export function loopRow(c: Commitment, opts: { onOpen: (c: Commitment) => void; showPerson?: boolean; today?: string }): HTMLElement {
  const done = c.status === "done";
  const decision = c.kind === "decision";
  const relation = loopRelation(c, opts.showPerson ?? true);
  const meta: Node[] = [];
  // A decision's flag already leads the row; its relation line needs no icon.
  if (relation) meta.push(h("span", { class: "loop__rel", "data-kind": c.kind }, decision ? null : icons[COMMITMENT_META[c.kind].icon](), relation));
  if (done && c.done_at && !decision) meta.push(h("span", { class: "loop__due" }, `Done ${relativeTime(c.done_at)}`));
  else if (c.due_on && !decision) {
    const due = dueLabel(c.due_on, opts.today);
    meta.push(h("span", { class: "loop__due", "data-tone": due.tone || undefined }, due.tone === "late" ? icons.clock() : null, due.text, repeatMark(c)));
  } else if (!decision && !done && isRepeating(c.repeat)) meta.push(h("span", { class: "loop__due", title: `Repeats ${describeRepeat(ruleOf(c)).toLowerCase()}` }, h("span", { class: "loop__repeat", "aria-hidden": "true" }, icons.repeat()), shortRepeat(ruleOf(c))));
  // Three things and no more: who it's for, when it's due, how far along. Its priority, links,
  // description, area and where are on its own page, and To do's filters and groups sort by them.
  if (!decision && !done) {
    const steps = stepMark(c);
    if (steps) meta.push(steps);
  }

  const body = h(
    "button",
    { class: "loop__body", type: "button" },
    h("span", { class: "loop__title" }, c.title),
    meta.length ? h("span", { class: "loop__meta" }, ...meta) : null
  );
  body.addEventListener("click", () => opts.onOpen(c));

  const row = h("div", { class: "loop", "data-kind": c.kind, "data-state": done ? "done" : "open", "data-flip": `loop:${c.id}` });
  if (decision) {
    row.append(h("span", { class: "loop__mark", "aria-hidden": "true" }, icons.flag()), body);
    return row;
  }

  const check = h(
    "button",
    { class: "loop__check", type: "button", role: "checkbox", "aria-checked": String(done), "aria-label": done ? `Reopen “${c.title}”` : `Mark “${c.title}” done` },
    h("span", { class: "loop__ring", "aria-hidden": "true" }, icons.check())
  ) as HTMLButtonElement;
  // Tick: the check lands, the row rests ticked for a moment (a second tap
  // there takes it back), then folds away and the rows below slide up. An
  // emptied group's heading folds after it. Only then is it saved, so the
  // list's repaint has nothing left to jump. Undo opens it back out.
  // If the page is hidden or closed while it waits, it saves at once
  // (lib/finish-motion.ts, finishQueue) and skips the rest of the motion.
  let pending: number | undefined;
  let state: "rest" | "holding" | "folding" = "rest";
  let committed = false;
  let unqueue: (() => void) | null = null;
  let group: HTMLElement | null = null;
  const show = (s: "done" | "open") => {
    row.dataset.state = s;
    check.setAttribute("aria-checked", String(s === "done"));
  };
  check.addEventListener("click", () => {
    if (state === "folding") return;
    if (state === "holding") {
      clearTimeout(pending);
      unqueue?.();
      unqueue = null;
      state = "rest";
      row.classList.remove("is-ticked");
      show(done ? "done" : "open");
      return;
    }
    const next = done ? "open" : "done";
    state = "holding";
    show(next);
    if (next === "done") {
      row.classList.remove("is-ticked");
      void row.offsetWidth;
      row.classList.add("is-ticked");
    }
    unqueue = finishQueue().add(() => {
      clearTimeout(pending);
      void commit(next);
    });
    // Reopening a done one doesn't need the pause: it's going back to work.
    const plan = finishPlan({ fast: dur("--dur-fast"), hold: next === "done" ? dur("--dur-hold") : dur("--dur-fast"), base: dur("--dur-base"), lastInGroup: false, reduced: prefersReducedMotion() });
    pending = window.setTimeout(() => void finish(next), plan.collapseAt);
  });

  async function finish(next: "done" | "open") {
    state = "folding";
    check.disabled = true;
    group = emptiedGroup(row);
    const g = group;
    const folding = row.isConnected ? collapse(row) : Promise.resolve();
    // The group heading goes after the row, starting halfway through its fold.
    const groupFold = g ? motionWait(prefersReducedMotion() ? 0 : dur("--dur-base") / 2).then(() => collapse(g)) : Promise.resolve();
    await Promise.all([folding, groupFold]);
    await commit(next);
  }

  /** Save the tick, once: after the fold, or straight away if the page is hidden first. */
  async function commit(next: "done" | "open") {
    if (committed) return;
    committed = true;
    unqueue?.();
    unqueue = null;
    try {
      if (next === "open") markRestoring(c.id);
      await setCommitmentStatus(c, next);
      if (next === "done") {
        showToast(doneWords(c), {
          icon: "check",
          action: {
            label: "Undo",
            run: () => {
              markRestoring(c.id);
              void setCommitmentStatus(c, "open").catch(() => showToast("Couldn't undo", { icon: "wifiOff" }));
            },
          },
        });
      }
    } catch (error) {
      // Not saved: open it back out as it was.
      committed = false;
      state = "rest";
      row.classList.remove("is-ticked");
      show(done ? "done" : "open");
      check.disabled = false;
      if (group) void expand(group);
      if (row.dataset.folded !== undefined) void expand(row);
      showToast(error instanceof Error ? error.message : "Couldn't save", { icon: "wifiOff", timeoutMs: 4000 });
    }
  }
  row.append(check, body);
  if (restoring.has(c.id) && !done) openWhenShown(row, c.id);
  return row;
}
