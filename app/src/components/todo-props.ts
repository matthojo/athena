/**
 * A to-do's properties as a row of pills under its title: when it's due,
 * how often it repeats, who it's with, its priority, its area and where it
 * gets done. Each pill
 * says its value (or, in grey with a dashed outline, what it's for) and
 * opens a small popover to change it: a month calendar with quick picks for
 * the date, the people picker, and short menus for the rest. Only the
 * property being changed shows its picker, so the sheet stays short.
 *
 * Popovers are `popover="auto"` panels put inside the open sheet's dialog,
 * so they sit in the top layer above it and dismiss on Escape or a tap
 * outside.
 */

import { h, svg } from "../lib/dom";
import { icons, type IconName } from "./icons";
import { personPicker } from "./person-picker";
import { contextById, liveContexts, type ContextKind } from "../db/todo-contexts";
import { KIND_WORDS } from "./todo-context-ui";
import { dueLabel } from "./loop-row";
import { addDays, daysBetween } from "#lib/dates";
import { localToday } from "../lib/time";
import { PRIORITY_LABEL, type TodoPriority } from "#lib/todo-details";
import {
  describeRepeat,
  isPlainRule,
  MAX_EVERY,
  nextDueOn,
  NO_REPEAT,
  REPEAT_UNIT,
  sameRule,
  shortRepeat,
  tidyRule,
  TODO_REPEAT_LABEL,
  TODO_REPEAT_SHORT,
  TODO_REPEATS,
  WEEKDAY_LONG,
  WEEKDAYS,
  type RepeatRule,
  type TodoRepeat,
  type Weekday,
} from "#lib/todo-repeat";
import type { PersonRef } from "../types";
import { dateFormat } from "#lib/region";

// ---------- the popover ----------

let popSeq = 0;

/** Open a panel by `anchor`, built fresh each time; gone again when it closes. */
export function openPopover(anchor: HTMLElement, build: (close: () => void) => HTMLElement, opts: { className?: string; label: string; width?: number } = { label: "" }): void {
  const host = anchor.closest("dialog") ?? document.body;
  const pop = h("div", { class: `menu todo-pop ${opts.className ?? ""}`, id: `todo-pop-${++popSeq}`, popover: "auto", role: "dialog", "aria-label": opts.label }) as HTMLElement & {
    showPopover: () => void;
    hidePopover: () => void;
  };
  const close = () => {
    try {
      pop.hidePopover();
    } catch {
      pop.remove();
    }
  };
  pop.append(build(close));
  host.append(pop);
  pop.addEventListener("toggle", (e) => {
    if ((e as ToggleEvent).newState === "closed") {
      pop.remove();
      anchor.setAttribute("aria-expanded", "false");
      if (document.activeElement === document.body || !document.activeElement) anchor.focus({ preventScroll: true });
    }
  });
  pop.showPopover();
  anchor.setAttribute("aria-expanded", "true");
  place(pop, anchor, opts.width);
  // Whatever wants the keyboard first (a search box, the selected day).
  requestAnimationFrame(() => pop.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true }));
}

/** Under the anchor, or over it when there's no room below; never off the side of the screen. */
function place(pop: HTMLElement, anchor: HTMLElement, width?: number) {
  const r = anchor.getBoundingClientRect();
  const w = Math.min(width ?? 272, window.innerWidth - 24);
  pop.style.width = `${w}px`;
  pop.style.right = "auto";
  pop.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - w - 12))}px`;
  const height = pop.offsetHeight;
  const below = window.innerHeight - r.bottom - 12;
  const top = below >= height || below > r.top ? r.bottom + 6 : Math.max(12, r.top - height - 6);
  pop.style.top = `${Math.min(top, Math.max(12, window.innerHeight - height - 12))}px`;
}

// ---------- the pill ----------

export interface PropPill {
  el: HTMLButtonElement;
  paint: () => void;
}

function pill(opts: { name: string; paint: (btn: HTMLButtonElement) => void; open: (btn: HTMLButtonElement) => void }): PropPill {
  const el = h("button", { class: "tprop", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", "data-prop": opts.name }) as HTMLButtonElement;
  el.addEventListener("click", () => opts.open(el));
  const paint = () => opts.paint(el);
  paint();
  return { el, paint };
}

/** A pill's insides: its mark, its words, and whether it holds a value. */
function fill(btn: HTMLButtonElement, mark: Node, text: string, set: boolean, aria: string, tone?: string) {
  btn.replaceChildren(mark, h("span", { class: "tprop__text" }, text));
  btn.dataset.set = String(set);
  if (tone) btn.dataset.tone = tone;
  else delete btn.dataset.tone;
  btn.setAttribute("aria-label", aria);
}

/** A menu row inside a popover: mark, label, an optional hint on the right, ticked when chosen. */
function popRow(opts: { mark: Node | null; label: string; hint?: string; on?: boolean; danger?: boolean; run: () => void }): HTMLButtonElement {
  const b = h(
    "button",
    { class: `menu__item todo-pop__row${opts.danger ? " menu__item--danger" : ""}`, type: "button", role: "menuitemradio", "aria-checked": String(!!opts.on) },
    opts.mark ?? h("span", { class: "todo-pop__blank", "aria-hidden": "true" }),
    h("span", { class: "menu__label" }, opts.label),
    opts.hint ? h("span", { class: "todo-pop__hint" }, opts.hint) : null,
    opts.on ? icons.check() : null
  ) as HTMLButtonElement;
  b.addEventListener("click", opts.run);
  return b;
}

/** Arrow keys between a popover's rows. */
function arrowRows(list: HTMLElement) {
  list.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...list.querySelectorAll<HTMLElement>(".todo-pop__row")];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    rows[(at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
  });
}

// ---------- due date ----------

const WEEKDAY = () => dateFormat({ weekday: "short", timeZone: "UTC" });
const DAY_MONTH = () => dateFormat({ weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const MONTH_YEAR = () => dateFormat({ month: "long", year: "numeric", timeZone: "UTC" });
const FULL = () => dateFormat({ weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const utc = (d: string) => new Date(`${d}T12:00:00Z`);
const weekday = (d: string) => utc(d).getUTCDay(); // 0 Sunday

/** The quick picks: today, tomorrow, this weekend (Saturday), next week (Monday); none that repeats another. */
export function quickDates(today = localToday()): { label: string; value: string; icon: IconName }[] {
  const wd = weekday(today);
  const tomorrow = addDays(today, 1);
  const picks: { label: string; value: string; icon: IconName }[] = [
    { label: "Today", value: today, icon: "star" },
    { label: "Tomorrow", value: tomorrow, icon: "calendar" },
  ];
  const saturday = addDays(today, (6 - wd + 7) % 7);
  if (wd >= 1 && wd <= 4) picks.push({ label: "This weekend", value: saturday, icon: "cup" });
  const monday = addDays(today, (8 - wd) % 7 || 7);
  if (monday !== tomorrow) picks.push({ label: "Next week", value: monday, icon: "arrowRight" });
  return picks;
}

/** A month grid, Monday first, with the chosen day filled and today ringed. */
function monthGrid(chosen: string | null, onPick: (d: string) => void): HTMLElement {
  const today = localToday();
  let month = (chosen ?? today).slice(0, 7);
  const title = h("span", { class: "tcal__title", "aria-live": "polite" });
  const prev = h("button", { class: "icon-btn icon-btn--sm icon-btn--ghost tcal__nav", type: "button", "aria-label": "Previous month" }, icons.back());
  const next = h("button", { class: "icon-btn icon-btn--sm icon-btn--ghost tcal__nav tcal__nav--next", type: "button", "aria-label": "Next month" }, icons.chevronRight());
  const grid = h("div", { class: "tcal__grid", role: "grid" });
  const shift = (n: number) => {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    paint();
  };
  prev.addEventListener("click", () => shift(-1));
  next.addEventListener("click", () => shift(1));

  function paint(focusDay?: string) {
    const first = `${month}-01`;
    title.textContent = MONTH_YEAR().format(utc(first));
    const lead = (weekday(first) + 6) % 7;
    const start = addDays(first, -lead);
    const heads = ["M", "T", "W", "T", "F", "S", "S"].map((l) => h("span", { class: "tcal__head", "aria-hidden": "true" }, l));
    const days: HTMLElement[] = [];
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      if (i >= 35 && d.slice(0, 7) !== month) break;
      const b = h(
        "button",
        {
          class: "tcal__day",
          type: "button",
          tabindex: d === (focusDay ?? chosen ?? today) ? 0 : -1,
          "data-day": d,
          "data-out": d.slice(0, 7) !== month ? "" : undefined,
          "data-past": d < today ? "" : undefined,
          "data-today": d === today ? "" : undefined,
          "aria-pressed": String(d === chosen),
          "aria-label": FULL().format(utc(d)),
        },
        String(Number(d.slice(8)))
      );
      b.addEventListener("click", () => onPick(d));
      days.push(b);
    }
    grid.replaceChildren(...heads, ...days);
    if (focusDay) grid.querySelector<HTMLElement>(`[data-day="${focusDay}"]`)?.focus();
  }
  // Arrow keys move by day and week, across months.
  grid.addEventListener("keydown", (e) => {
    const at = (document.activeElement as HTMLElement | null)?.dataset.day;
    if (!at) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const to = addDays(at, step);
    if (to.slice(0, 7) !== month) month = to.slice(0, 7);
    paint(to);
  });
  paint();
  return h("div", { class: "tcal" }, h("div", { class: "tcal__bar" }, title, h("span", { class: "tcal__navs" }, prev, next)), grid);
}

export function duePill(opts: { value: () => string | null; onChange: (d: string | null) => void }): PropPill {
  return pill({
    name: "due",
    paint(btn) {
      const v = opts.value();
      if (!v) return fill(btn, icons.calendar(), "Date", false, "Due date: none. Set one");
      const d = dueLabel(v);
      // Within the week the weekday reads best; further out, the date.
      const n = daysBetween(localToday(), v);
      const text = d.tone === "late" || n <= 1 ? d.text : n < 7 ? WEEKDAY().format(utc(v)) : DAY_MONTH().format(utc(v));
      fill(btn, d.tone === "late" ? icons.clock() : icons.calendar(), text, true, `Due ${FULL().format(utc(v))}. Change`, d.tone || undefined);
    },
    open(btn) {
      openPopover(
        btn,
        (close) => {
          const pick = (d: string | null) => {
            close();
            if (d !== opts.value()) opts.onChange(d);
          };
          const now = opts.value();
          const rows = h(
            "div",
            { class: "todo-pop__rows", role: "menu" },
            ...quickDates().map((q) => popRow({ mark: icons[q.icon](), label: q.label, hint: WEEKDAY().format(utc(q.value)), on: now === q.value, run: () => pick(q.value) })),
            now ? popRow({ mark: icons.close(), label: "Remove date", run: () => pick(null) }) : null
          );
          arrowRows(rows);
          const cal = monthGrid(now, (d) => pick(d));
          cal.querySelector<HTMLElement>('.tcal__day[tabindex="0"]')?.setAttribute("data-autofocus", "");
          return h("div", { class: "todo-pop__due" }, rows, h("div", { class: "menu__sep" }), cal);
        },
        { label: "Due date", className: "todo-pop--due", width: 288 }
      );
    },
  });
}

// ---------- repeat ----------

const DAY_MONTH_YEAR = () => dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const NARROW_DAY = () => dateFormat({ weekday: "narrow", timeZone: "UTC" });
const PLAIN = TODO_REPEATS.filter((r): r is Exclude<TodoRepeat, "none"> => r !== "none");
/** A Monday, so WEEKDAYS[i] is 5 Jan 2026 plus i days. */
const MONDAY = "2026-01-05";

/** "Then Fri 18 Dec": the date after this one's due date in the series, for the menu's hint; a year away, "Then 8 Dec 2027". None without a due date. */
function repeatHint(rule: RepeatRule, due: string | null): string | undefined {
  if (!due || rule.repeat === "none") return undefined;
  const next = nextDueOn({ due, rule, today: due });
  return `Then ${(daysBetween(due, next) > 300 ? DAY_MONTH_YEAR() : DAY_MONTH()).format(utc(next))}`;
}

export function repeatPill(opts: { value: () => RepeatRule; due: () => string | null; onChange: (r: RepeatRule) => void }): PropPill {
  return pill({
    name: "repeat",
    paint(btn) {
      const r = opts.value();
      if (r.repeat === "none") return fill(btn, icons.repeat(), TODO_REPEAT_SHORT.none, false, "Repeat: none. Set one");
      fill(btn, icons.repeat(), shortRepeat(r), true, `Repeats ${describeRepeat(r).toLowerCase()}. Change`);
    },
    open(btn) {
      openPopover(
        btn,
        (close) => {
          const now = opts.value();
          const due = opts.due();
          const pick = (r: RepeatRule) => {
            close();
            if (!sameRule(r, now)) opts.onChange(r);
          };
          const box = h("div", { class: "todo-pop__repeat" });
          const showMenu = () => {
            const custom = now.repeat !== "none" && !isPlainRule(now);
            const rows = h(
              "div",
              { class: "todo-pop__rows", role: "menu" },
              ...PLAIN.map((r) => {
                const rule = { ...NO_REPEAT, repeat: r };
                const on = sameRule(rule, now);
                const row = popRow({ mark: null, label: TODO_REPEAT_LABEL[r], hint: repeatHint(rule, due), on, run: () => pick(rule) });
                if (on) row.dataset.autofocus = "";
                return row;
              }),
              (() => {
                const row = popRow({ mark: null, label: "Custom…", hint: custom ? shortRepeat(now) : undefined, on: custom, run: showEditor });
                row.setAttribute("aria-haspopup", "dialog");
                if (custom) row.dataset.autofocus = "";
                return row;
              })(),
              now.repeat !== "none" ? h("div", { class: "menu__sep" }) : null,
              now.repeat !== "none" ? popRow({ mark: icons.close(), label: "Stop repeating", run: () => pick(NO_REPEAT) }) : null,
              h("p", { class: "todo-pop__note" }, due ? "Tick it off and Athena adds the next one." : "Tick it off and Athena adds the next one, dated from the day you tick it off.")
            );
            if (!rows.querySelector("[data-autofocus]")) rows.querySelector(".todo-pop__row")?.setAttribute("data-autofocus", "");
            arrowRows(rows);
            swap(rows);
          };
          const showEditor = () =>
            swap(
              repeatEditor({
                start: now.repeat === "none" ? { ...NO_REPEAT, repeat: "weekly" } : now,
                due,
                back: showMenu,
                save: (r) => pick(r),
              })
            );
          const swap = (inner: HTMLElement) => {
            box.replaceChildren(inner);
            const pop = box.closest<HTMLElement>(".todo-pop");
            if (!pop) return;
            place(pop, btn, 288);
            requestAnimationFrame(() => inner.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true }));
          };
          showMenu();
          return box;
        },
        { label: "Repeat", width: 288 }
      );
    },
  });
}

/**
 * The custom repeat: every how many days, weeks, months or years; for weeks, which days; for months, the
 * due date's day or the last day. The rule reads back in words with the date after the due date, and
 * nothing changes until Save.
 */
function repeatEditor(opts: { start: RepeatRule; due: string | null; back: () => void; save: (r: RepeatRule) => void }): HTMLElement {
  const { due } = opts;
  const dueDay: Weekday | null = due ? WEEKDAYS[(utc(due).getUTCDay() + 6) % 7] : null;
  let unit = (opts.start.repeat === "weekdays" ? "weekly" : opts.start.repeat) as keyof typeof REPEAT_UNIT;
  let every = opts.start.repeat === "weekdays" ? 1 : opts.start.every;
  // Weekdays opens as weekly on Monday to Friday; a plain weekly one shows its due date's day.
  let days: Weekday[] = opts.start.repeat === "weekdays" ? WEEKDAYS.slice(0, 5) : (opts.start.days ?? (dueDay ? [dueDay] : []));
  let lastDay = opts.start.last_day;

  /** The rule as set. Weekly on just the due date's day is plain weekly. */
  const rule = (): RepeatRule =>
    tidyRule({ repeat: unit, every, days: unit === "weekly" && days.length && !(days.length === 1 && days[0] === dueDay) ? days : null, last_day: unit === "monthly" && lastDay });

  const count = h("output", { class: "rpt__count", "aria-live": "polite" });
  const stepBtn = (dir: -1 | 1) => {
    const b = h("button", { class: "icon-btn icon-btn--sm icon-btn--ghost", type: "button", "aria-label": dir < 0 ? "One fewer" : "One more" }, dir < 0 ? icons.minus() : icons.plus()) as HTMLButtonElement;
    b.addEventListener("click", () => {
      every = Math.min(MAX_EVERY, Math.max(1, every + dir));
      paint();
    });
    return b;
  };
  const fewer = stepBtn(-1);
  const more = stepBtn(1);

  const units = (Object.keys(REPEAT_UNIT) as Array<keyof typeof REPEAT_UNIT>).map((u) => {
    const b = h("button", { class: "seg__item", type: "button", role: "radio", "data-unit": u }) as HTMLButtonElement;
    b.addEventListener("click", () => {
      unit = u;
      paint();
    });
    return b;
  });
  const unitRow = h("div", { class: "seg rpt__units", role: "radiogroup", "aria-label": "Repeat in" }, ...units);
  unitRow.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const at = units.findIndex((b) => b.dataset.unit === unit);
    const next = units[(at + (e.key === "ArrowRight" ? 1 : units.length - 1)) % units.length];
    next.click();
    next.focus();
  });

  const dayBtns = WEEKDAYS.map((d, i) => {
    const b = h("button", { class: "tcal__day rpt__day", type: "button", "aria-label": WEEKDAY_LONG[d] }, NARROW_DAY().format(utc(addDays(MONDAY, i)))) as HTMLButtonElement;
    b.addEventListener("click", () => {
      days = days.includes(d) ? days.filter((x) => x !== d) : WEEKDAYS.filter((x) => x === d || days.includes(x));
      paint();
    });
    return b;
  });
  const dayRow = h("div", { class: "rpt__section" }, h("p", { class: "todo-pop__label", id: "rpt-on" }, "On"), h("div", { class: "rpt__days", role: "group", "aria-labelledby": "rpt-on" }, ...dayBtns));

  const monthChoice = (last: boolean) => {
    const b = popRow({ mark: null, label: "", run: () => ((lastDay = last), paint()) });
    b.setAttribute("role", "radio");
    // Two choices, no marks: the words line up with the rest of the panel.
    b.querySelector(".todo-pop__blank")?.remove();
    return b;
  };
  const onDate = monthChoice(false);
  const onLast = monthChoice(true);
  const monthRow = h("div", { class: "rpt__section" }, h("div", { class: "todo-pop__rows", role: "radiogroup", "aria-label": "Which day of the month" }, onDate, onLast));

  const words = h("p", { class: "rpt__words" });
  const then = h("p", { class: "rpt__then" });
  const save = h("button", { class: "btn btn--primary btn--sm", type: "button" }, "Save") as HTMLButtonElement;
  save.addEventListener("click", () => opts.save(rule()));
  const back = h("button", { class: "icon-btn icon-btn--sm icon-btn--ghost", type: "button", "aria-label": "Back to the repeat menu" }, icons.back());
  back.addEventListener("click", opts.back);

  function paint() {
    const [one, many] = REPEAT_UNIT[unit];
    count.textContent = String(every);
    fewer.disabled = every <= 1;
    more.disabled = every >= MAX_EVERY;
    units.forEach((b) => {
      const u = b.dataset.unit as keyof typeof REPEAT_UNIT;
      b.textContent = (every === 1 ? REPEAT_UNIT[u][0] : REPEAT_UNIT[u][1]).replace(/^./, (c) => c.toUpperCase());
      b.setAttribute("aria-checked", String(u === unit));
      b.tabIndex = u === unit ? 0 : -1;
    });
    count.setAttribute("aria-label", `Every ${every} ${every === 1 ? one : many}`);
    dayRow.hidden = unit !== "weekly";
    dayBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(days.includes(WEEKDAYS[i]))));
    monthRow.hidden = unit !== "monthly";
    paintChoice(onDate, due ? `On day ${Number(due.slice(8, 10))}` : "On the same date", !lastDay);
    paintChoice(onLast, "On the last day", lastDay);
    const r = rule();
    words.textContent = describeRepeat(r);
    then.textContent = repeatHint(r, due) ?? "Counted from the day you tick it off";
  }
  function paintChoice(b: HTMLElement, label: string, on: boolean) {
    b.querySelector(".menu__label")!.textContent = label;
    b.setAttribute("aria-checked", String(on));
    b.querySelector("svg")?.remove();
    if (on) b.append(icons.check());
  }
  paint();
  units.find((b) => b.dataset.unit === unit)?.setAttribute("data-autofocus", "");

  return h(
    "div",
    { class: "rpt" },
    h("div", { class: "rpt__bar" }, back, h("p", { class: "rpt__title" }, "Custom repeat")),
    h("div", { class: "rpt__every" }, h("span", { class: "rpt__every-label", id: "rpt-every" }, "Every"), h("span", { class: "checkin-set__stepper rpt__stepper", role: "group", "aria-labelledby": "rpt-every" }, fewer, count, more)),
    unitRow,
    dayRow,
    monthRow,
    h("div", { class: "rpt__foot" }, h("div", { class: "rpt__summary" }, words, then), save)
  );
}

// ---------- person ----------

const firstName = (name: string) => name.replace(/^(dr|mr|mrs|ms)\.?\s+/i, "").split(/\s+/)[0];

export function personPill(opts: { value: () => PersonRef | null; label: () => string; onChange: (p: PersonRef | null) => void }): PropPill {
  return pill({
    name: "person",
    paint(btn) {
      const p = opts.value();
      if (!p) return fill(btn, icons.person(), opts.label(), false, `${opts.label()}: nobody. Choose someone`);
      // Reads as a phrase: "With Priya Shah", "Waiting on Marcus Webb".
      fill(btn, h("span", { class: "tprop__avatar", "aria-hidden": "true" }, firstName(p.name).slice(0, 1).toUpperCase()), `${opts.label()} ${p.name}`, true, `${opts.label()} ${p.name}. Change`);
    },
    open(btn) {
      openPopover(
        btn,
        (close) => {
          const current = opts.value();
          const picker = personPicker({
            value: null,
            label: opts.label(),
            placeholder: "Search people",
            onChange: (p) => {
              if (!p) return;
              close();
              opts.onChange(p);
            },
          });
          const wrap = h("div", { class: "todo-pop__person" }, picker.el);
          if (current) {
            wrap.prepend(
              h("p", { class: "todo-pop__label" }, opts.label()),
              h(
                "div",
                { class: "todo-pop__rows" },
                popRow({ mark: h("span", { class: "tprop__avatar", "aria-hidden": "true" }, firstName(current.name).slice(0, 1).toUpperCase()), label: current.name, on: true, run: close }),
                popRow({
                  mark: icons.close(),
                  label: "Remove",
                  run: () => {
                    close();
                    opts.onChange(null);
                  },
                })
              ),
              h("div", { class: "menu__sep" })
            );
          }
          requestAnimationFrame(() => picker.focus());
          return wrap;
        },
        { label: opts.label(), className: "todo-pop--person", width: 300 }
      );
    },
  });
}

// ---------- priority ----------

/** Three rising bars, as many filled as the priority is high. */
export function priorityMark(p: TodoPriority): SVGSVGElement {
  const bar = (i: number, x: number, hgt: number) => `<rect x="${x}" y="${19 - hgt}" width="3.6" height="${hgt}" rx="1.2" ${i <= p ? 'fill="currentColor"' : 'fill="currentColor" opacity="0.22"'}/>`;
  const el = svg(`<svg viewBox="0 0 24 24" aria-hidden="true">${bar(1, 4.5, 6)}${bar(2, 10.2, 10)}${bar(3, 15.9, 14)}</svg>`);
  el.classList.add("prio-mark");
  el.dataset.priority = String(p);
  return el;
}

export function priorityPill(opts: { value: () => TodoPriority; onChange: (p: TodoPriority) => void }): PropPill {
  return pill({
    name: "priority",
    paint(btn) {
      const p = opts.value();
      fill(btn, priorityMark(p), p ? PRIORITY_LABEL[p] : "Priority", p > 0, p ? `Priority ${PRIORITY_LABEL[p].toLowerCase()}. Change` : "Priority: none. Set one");
      btn.dataset.priority = String(p);
    },
    open(btn) {
      openPopover(
        btn,
        (close) => {
          const now = opts.value();
          const rows = h(
            "div",
            { class: "todo-pop__rows", role: "menu" },
            ...([3, 2, 1, 0] as TodoPriority[]).map((p) => {
              const row = popRow({
                mark: priorityMark(p),
                label: PRIORITY_LABEL[p],
                hint: String(p === 0 ? 0 : 4 - p),
                on: p === now,
                run: () => {
                  close();
                  if (p !== now) opts.onChange(p);
                },
              });
              if (p === now) row.dataset.autofocus = "";
              return row;
            })
          );
          arrowRows(rows);
          // Number keys pick: 1 high, 2 medium, 3 low, 0 none.
          rows.addEventListener("keydown", (e) => {
            const map: Record<string, TodoPriority> = { "1": 3, "2": 2, "3": 1, "0": 0 };
            if (!(e.key in map)) return;
            e.preventDefault();
            close();
            if (map[e.key] !== now) opts.onChange(map[e.key]);
          });
          return rows;
        },
        { label: "Priority", width: 220 }
      );
    },
  });
}

// ---------- area and where ----------

const ctxIcon = (name: string) => (icons[name as IconName] ?? icons.tag)();

export function contextPill(kind: ContextKind, opts: { value: () => string | null; onChange: (id: string | null) => void }): PropPill {
  const words = KIND_WORDS[kind];
  return pill({
    name: kind,
    paint(btn) {
      const c = contextById(opts.value());
      if (!c) return fill(btn, kind === "area" ? icons.target() : icons.pin(), words.label, false, `${words.label}: not set. Choose one`);
      const mark = kind === "area" ? h("span", { class: "ctx-dot", "data-colour": c.colour, "aria-hidden": "true" }) : ctxIcon(c.icon);
      fill(btn, mark, c.name, true, `${words.label}: ${c.name}. Change`);
      btn.dataset.colour = c.colour;
    },
    open(btn) {
      openPopover(
        btn,
        (close) => {
          const now = opts.value();
          const pick = (id: string | null) => {
            close();
            if (id !== now) opts.onChange(id);
          };
          const live = liveContexts(kind);
          const rows = h(
            "div",
            { class: "todo-pop__rows", role: "menu" },
            ...live.map((c) => {
              const row = popRow({
                mark: kind === "area" ? h("span", { class: "ctx-dot", "data-colour": c.colour, "aria-hidden": "true" }) : ctxIcon(c.icon),
                label: c.name,
                on: c.id === now,
                run: () => pick(c.id),
              });
              if (c.id === now) row.dataset.autofocus = "";
              return row;
            }),
            now ? h("div", { class: "menu__sep" }) : null,
            now ? popRow({ mark: icons.close(), label: kind === "area" ? "No area" : "Clear where", run: () => pick(null) }) : null
          );
          if (!live.length) rows.append(h("p", { class: "todo-pop__empty" }, "None yet. Add some in Settings → Features → To do."));
          if (!rows.querySelector("[data-autofocus]")) rows.querySelector(".todo-pop__row")?.setAttribute("data-autofocus", "");
          arrowRows(rows);
          return rows;
        },
        { label: words.label, width: 232 }
      );
    },
  });
}
