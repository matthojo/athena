/**
 * Games (#/games), in the Library beside Music: how much the owner plays,
 * from Days' played entries of any source (GET /api/life/games,
 * lib/games-data.ts; the rules are lib/games.ts). No provider is named here:
 * a platform is the name Days shows for the entry's source.
 *
 * One period at a time (This week, This month, This year, earlier years
 * with play, All time): This month until the owner picks one, then kept per
 * device. In order: the time played with a chip against the same span
 * before and one line of words; the most played game; the timeline (days
 * for a week or month, months for a year) with its takeaway; the other top
 * games as ranked bars; time by platform; the last days with a game, each
 * linking to its Day. Tapping a game opens a sheet: its time over time,
 * platforms, first and last played, and Ask about it.
 *
 * A game with no minutes counts as played, on its days, never as zero time.
 * Charts are house-charts' barChart; the headline and card are House's.
 * Nothing new is sent anywhere.
 */

import "../styles/life.css";
import "../styles/house.css";
import "../styles/games.css";
import { h } from "../lib/dom";
import { icons } from "../components/icons";
import { librarySegments } from "../components/library-nav";
import { pageHead } from "../components/page-head";
import { barChart } from "../components/house-charts";
import { artTile, initialsOf } from "../components/day-art";
import { openSheet } from "../components/sheet";
import { platformMark } from "../components/platform-mark";
import { openAsk } from "../lib/open-ask";
import { dayHref } from "../lib/day-link";
import { loadGame, loadGames, type GameDetail, type GamesData, type GamesDay, type GameStat, type GamesPoint, type PlatformStat } from "../db/games";
import { bucketLabel, DEFAULT_PERIOD, duration, historyNote, periodId, sinceWords, spokenDuration } from "#lib/games";
import { monthWord } from "#lib/music";
import type { ViewId } from "../components/nav";
import { locale as ownerLocale } from "#lib/region";

const PERIOD_KEY = "athena.games.period";
const read = () => {
  try {
    return localStorage.getItem(PERIOD_KEY);
  } catch {
    return null;
  }
};
const keep = (v: string) => {
  const id = periodId(v);
  if (!id) return;
  try {
    localStorage.setItem(PERIOD_KEY, id);
  } catch {
    // Private mode: kept until the page reloads.
  }
};

const num = (n: number) => n.toLocaleString(ownerLocale());
const days = (n: number) => `${num(n)} ${n === 1 ? "day" : "days"}`;
const noon = (d: string) => new Date(`${d}T12:00:00Z`);
const dayMonth = (d: string, year = false) => noon(d).toLocaleDateString(ownerLocale(), { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const weekdayShort = (d: string) => noon(d).toLocaleDateString(ownerLocale(), { weekday: "short", timeZone: "UTC" });
const andList = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** "Mon 9 Nov", or "Today" / "Yesterday"; the year only when it isn't `year` (this one, or the earlier year on show). */
function when(date: string, today: string, year = today.slice(0, 4)): string {
  const diff = Math.round((noon(today).getTime() - noon(date).getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return `${weekdayShort(date)} ${dayMonth(date, date.slice(0, 4) !== year)}`;
}

/** A game's time, or its days when no time was given. */
const timeOrDays = (g: { minutes: number; timed: boolean; days: number }) => (g.timed && g.minutes > 0 ? duration(g.minutes) : `${days(g.days)}`);
const spokenTimeOrDays = (g: { minutes: number; timed: boolean; days: number; since?: string }) => `${g.timed && g.minutes > 0 ? spokenDuration(g.minutes) : `played on ${days(g.days)}`}${g.since ? ` ${sinceWords(g.since)}` : ""}`;

const ico = (make: () => SVGSVGElement, cls = "ga-ico") => {
  const s = make();
  s.classList.add(...cls.split(" "));
  s.setAttribute("aria-hidden", "true");
  return s;
};

/** Platform names, each after its source's mark: "[mark] Steam and [mark] Xbox". The mark is decorative; the name says it. */
function named(names: string[], sources: Record<string, string>, sep: string): Array<HTMLElement | string> {
  return names.flatMap((n, i) => [...(i ? [sep] : []), h("span", { class: "ga-plat" }, platformMark(sources[n]), n)]);
}

/** A game's cover, in a 16:9 frame (a store header's shape) so a row of them lines up. */
function cover(art: GameStat["art"], title: string, cls: string): HTMLElement {
  return artTile(art, { frame: [16, 9], initials: initialsOf(title), className: cls });
}

// ---------- The headline ----------

function eyebrow(g: GamesData): string {
  const p = g.period;
  // "Since" only when the history starts partway through the period: the rest of it has nothing to count.
  const s = g.since;
  if (p.kind === "week") return s ? `Since ${weekdayShort(s)} ${dayMonth(s)}` : "This week so far";
  if (p.kind === "month") return s ? `Since ${dayMonth(s)}` : `${monthWord(g.today)} so far`;
  if (p.kind === "year") return s ? `Since ${monthWord(s)}` : `${p.label} so far`;
  if (p.kind === "past") return s ? `In ${p.label}, since ${monthWord(s)}` : `In ${p.label}`;
  return "All time";
}

/**
 * "↑ 18% on last week": a rise or fall in time played, neither good nor bad. When the history starts partway through
 * the span before, a percentage would mislead: the earlier time as it is ("2024: 18h"), with where the history starts.
 */
function changeChip(g: GamesData): HTMLElement | null {
  const prev = g.previous;
  if (!prev || !g.timed) return null;
  const Label = prev.label.replace(/^./, (c) => c.toUpperCase());
  if (prev.history_from) {
    if (!prev.minutes) return null;
    const said = `${Label}: ${spokenDuration(prev.minutes)}. ${historyNote(prev.history_from)}`;
    return h(
      "span",
      { class: "ga-compare", role: "group", "aria-label": said },
      h("span", { class: "ga-chip is-same", "aria-hidden": "true" }, `${Label}: ${duration(prev.minutes)}`),
      h("span", { class: "ga-compare__note", "aria-hidden": "true" }, historyNote(prev.history_from))
    );
  }
  if (prev.change === null) return null;
  const p = Math.round(Math.abs(prev.change) * 100);
  const same = p < 3;
  const up = prev.change > 0;
  const words = same ? `About the same as ${prev.label}` : `${p}% ${up ? "more" : "less"} than ${prev.label}`;
  return h("span", { class: `ga-chip${same ? " is-same" : ""}`, "aria-label": words, title: words }, h("span", { "aria-hidden": "true" }, same ? "≈" : up ? "↑" : "↓"), h("span", { "aria-hidden": "true" }, same ? Label : `${p}% on ${prev.label}`));
}

/** The big figure: "12h 40m" with the units small, or days played when nothing has a time. */
function bigTime(g: GamesData): HTMLElement[] {
  if (!g.timed || !g.minutes) return [h("span", { class: "tc-headline__big" }, num(g.days)), h("span", { class: "tc-headline__unit" }, g.days === 1 ? "day played" : "days played")];
  const m = Math.round(g.minutes);
  const hrs = Math.floor(m / 60);
  const rest = m % 60;
  const big = (v: string) => h("span", { class: "tc-headline__big", "aria-hidden": "true" }, v);
  const unit = (v: string) => h("span", { class: "tc-headline__unit ga-unit", "aria-hidden": "true" }, v);
  const said = h("span", { class: "visually-hidden" }, spokenDuration(m));
  if (hrs >= 100) return [said, big(num(Math.round(m / 60))), unit("hours")];
  if (!hrs) return [said, big(String(rest)), unit("min")];
  return [said, h("span", { class: "ga-big" }, big(String(hrs)), unit("h"), ...(rest ? [big(String(rest)), unit("m")] : []))];
}

/** An average, to the nearest five minutes: it's "about", so it shouldn't look exact. */
const roughly = (minutes: number) => duration(Math.max(5, Math.round(minutes / 5) * 5)).replace(" ", "\u00a0");

function heroLine(g: GamesData): string {
  if (!g.days) {
    if (g.period.kind === "week") return "Nothing played this week yet.";
    if (g.period.kind === "month") return "Nothing played this month yet.";
    if (g.period.kind === "past") return `Nothing played in ${g.period.label}.`;
    return "Nothing played this year yet.";
  }
  const top = g.top_games[0];
  const gamesWord = `${num(g.games)} ${g.games === 1 ? "game" : "games"}`;
  const span = g.span_days && g.period.kind !== "year" && g.period.kind !== "past" ? g.span_days : null;
  const onDays = span === 1 ? "today" : span && g.days === span ? "every day so far" : span ? `on ${num(g.days)} of ${days(span)}` : `on ${days(g.days)}`;
  const parts: string[] = [`${gamesWord} ${onDays}${top && g.games > 1 ? `, mostly ${top.title}` : ""}.`];
  // Hours a day and a week, from the days with a time; a week's worth once there's more than a fortnight to average.
  const timedDays = g.per_day >= 1 ? Math.round(g.minutes / g.per_day) : 0;
  if (g.timed && timedDays >= 2) {
    const week = g.per_week !== null && g.per_week >= 1 && (g.span_days === null || g.span_days > 14) ? `About ${roughly(g.per_week)} a week, ` : "About ";
    parts.push(`${week}${roughly(g.per_day)} on a day you played.`);
  }
  if (g.new_count && g.games > 1) parts.push(`${g.new_count === g.games ? (g.games === 2 ? "Both were" : "All were") : g.new_count === 1 ? "One was" : `${num(g.new_count)} of them were`} new to you.`);
  else if (g.new_count) parts.push("It's new to you.");
  return parts.join(" ");
}

function hero(g: GamesData): HTMLElement {
  const untimed = g.timed && g.untimed_games ? `${g.untimed_games === 1 ? "One game has" : `${num(g.untimed_games)} games have`} no time recorded, so ${g.untimed_games === 1 ? "it counts" : "they count"} by days.` : "";
  return h(
    "section",
    { class: "ga-hero", "aria-label": "Time played" },
    h("div", { class: "tc-headline" }, h("p", { class: "tc-headline__eyebrow" }, eyebrow(g)), h("p", { class: "tc-headline__row" }, ...bigTime(g), changeChip(g))),
    h("p", { class: "ga-hero__line" }, heroLine(g)),
    untimed ? h("p", { class: "ga-hero__note" }, untimed) : null,
    g.capped ? h("p", { class: "ga-hero__note" }, "Your earliest games aren't counted: there's more history than this page reads at once.") : null
  );
}

// ---------- The most played ----------

function featureCard(g: GamesData, open: (title: string) => void): HTMLElement | null {
  const top = g.top_games[0];
  if (!top) return null;
  const share = g.games > 1 && g.timed && top.timed && g.minutes ? pct(top.minutes, g.minutes) : 0;
  // On an earlier year's page the last day may be in another year: say which.
  const last = g.period.kind === "past" ? dayMonth(top.last, true) : when(top.last, g.today);
  const rest = [g.timed && top.timed && top.days > 1 ? `on ${days(top.days)}` : null, `last played ${/^(Today|Yesterday)$/.test(last) ? last.toLowerCase() : last}`].filter(Boolean).join(" · ");
  const b = h(
    "button",
    { class: "ga-feature", type: "button", "aria-label": `Most played: ${top.title}, ${spokenTimeOrDays(top)}${share ? `, ${share}% of your time` : ""}. Open` },
    h("span", { class: "ga-feature__art-wrap", "aria-hidden": "true" }, cover(top.art, top.title, "ga-feature__art")),
    h(
      "span",
      { class: "ga-feature__body", "aria-hidden": "true" },
      h("span", { class: "ga-feature__eyebrow" }, "Most played"),
      h("span", { class: "ga-feature__title" }, top.title),
      h("span", { class: "ga-feature__meta" }, ...named(top.platforms, g.platform_sources, " and "), ` · ${rest}`),
      h(
        "span",
        { class: "ga-feature__stat" },
        h("span", { class: "ga-feature__time" }, top.timed && top.minutes ? duration(top.minutes) : `Played on ${days(top.days)}`),
        top.since || share ? h("span", { class: "ga-feature__share" }, [top.since ? sinceWords(top.since) : null, share ? `${share}% of your time` : null].filter(Boolean).join(" · ")) : null
      ),
      share ? h("span", { class: "ga-meter" }, h("span", { class: "ga-meter__fill", style: `width:${Math.max(2, share)}%` })) : null
    )
  );
  // The card takes a breath of the cover's own colour.
  if (top.art?.tone) b.style.setProperty("--ga-tone", top.art.tone);
  b.addEventListener("click", () => open(top.title));
  return h("section", { class: "ga-card--feature", "aria-label": "Most played" }, b);
}

// ---------- The timeline ----------

const UNIT_TITLE = { day: "Time each day", month: "Time each month", year: "Time each year" } as const;
const UNIT_TITLE_DAYS = { day: "Days played", month: "Days played each month", year: "Days played each year" } as const;

function timelineChart(unit: "day" | "month" | "year", points: GamesPoint[], label: string, running: boolean, timed: boolean, opts: { height?: number; onPick?: (i: number) => void; usual?: number } = {}): HTMLElement {
  const long = unit === "month" && points.length > 12;
  const step = points.length > 24 ? 6 : 3;
  let firstTick = true;
  const week = unit === "day" && points.length <= 7;
  const tickFor = (from: string): string | undefined => {
    if (week) return weekdayShort(from);
    // A month of days: the 1st, 8th, 15th, 22nd and 29th.
    if (unit === "day") return (Number(from.slice(8, 10)) - 1) % 7 === 0 ? bucketLabel("day", from) : undefined;
    if (!long) return bucketLabel(unit, from);
    const month = Number(from.slice(5, 7));
    if ((month - 1) % step !== 0) return undefined;
    const withYear = firstTick || month === 1;
    firstTick = false;
    return withYear ? `${bucketLabel("month", from)} ${from.slice(0, 4)}` : bucketLabel("month", from);
  };
  const now = points.reduce((last, p, i) => (p.ahead ? last : i), 0);
  return barChart({
    label,
    series: [{ name: timed ? "Time played" : "Days played", cls: "is-electric" }],
    points: points.map((p, i) => ({
      label: bucketLabel(unit, p.from, true),
      tick: tickFor(p.from),
      values: [p.ahead ? null : timed ? p.minutes : p.days],
      // The stretch still running is drawn fainter: it isn't finished.
      faint: running && i === now && unit !== "day",
    })),
    format: (v) => (timed ? (v ? duration(v) : "Nothing") : days(v)),
    note: (i) => (points[i].ahead ? "Still to come" : timed && points[i].days && !points[i].minutes ? `Played on ${days(points[i].days)}, no time recorded` : unit !== "day" && timed && points[i].days ? `On ${days(points[i].days)}` : ""),
    ...(opts.usual ? { line: { name: "A usual day you played", values: points.map(() => opts.usual!) } } : {}),
    height: opts.height ?? 168,
    ...(opts.onPick ? { onPick: opts.onPick } : {}),
  });
}

function timelineCard(g: GamesData): HTMLElement | null {
  const t = g.timeline;
  if (!g.days || t.points.length < 2) return null;
  const title = g.timed ? UNIT_TITLE[t.unit] : UNIT_TITLE_DAYS[t.unit];
  // On days, tapping a bar opens that Day.
  const onPick = t.unit === "day" ? (i: number) => !t.points[i].ahead && t.points[i].days && (location.hash = dayHref(t.points[i].from)) : undefined;
  // The usual day as a line, once there are enough days for "usual" to mean something.
  const usual = t.unit === "day" && g.timed && g.per_day >= 1 && t.points.filter((p) => p.minutes > 0).length >= 3 ? g.per_day : undefined;
  const chart = timelineChart(t.unit, t.points, `${title}, ${g.period.label}`, g.period.kind !== "past", g.timed, { onPick, usual });
  return h(
    "section",
    { class: "house-card ga-card ga-timeline" },
    h("div", { class: "ga-card__head" }, h("h2", { class: "house-card__title" }, title), usual ? h("span", { class: "ga-legend" }, h("span", { class: "ga-legend__line", "aria-hidden": "true" }), "A usual day you played") : null),
    t.takeaway ? h("p", { class: "house-card__take" }, t.takeaway) : null,
    chart
  );
}

// ---------- Top games ----------

function gamesCard(g: GamesData, open: (title: string) => void): HTMLElement | null {
  const rest = g.top_games.slice(1);
  if (!rest.length) return null;
  const max = Math.max(1, ...g.top_games.map((x) => x.minutes));
  const maxDays = Math.max(1, ...g.top_games.map((x) => x.days));
  return h(
    "section",
    { class: "house-card ga-card ga-card--games", "aria-labelledby": "ga-games" },
    h("h2", { class: "house-card__title", id: "ga-games" }, "Also played"),
    h(
      "ol",
      { class: "ga-ranks", role: "list", start: "2" },
      ...rest.map((x, i) => {
        const timed = x.timed && x.minutes > 0;
        const width = timed ? (x.minutes / max) * 100 : 0;
        const b = h(
          "button",
          { class: "ga-rank", type: "button", "aria-label": `${i + 2}. ${x.title}, ${spokenTimeOrDays(x)}, on ${x.platforms.join(" and ")}` },
          h("span", { class: "ga-rank__n", "aria-hidden": "true" }, String(i + 2)),
          cover(x.art, x.title, "ga-rank__art"),
          h(
            "span",
            { class: "ga-rank__body", "aria-hidden": "true" },
            h("span", { class: "ga-rank__top" }, h("span", { class: "ga-rank__name" }, x.title), h("span", { class: "ga-rank__time" }, timeOrDays(x))),
            h("span", { class: "ga-rank__sub" }, h("span", { class: "ga-rank__where" }, ...named(x.platforms, g.platform_sources, " · "), x.since ? " · " : "", x.since ? h("span", { class: "ga-since" }, sinceWords(x.since)) : null), timed ? null : h("span", { class: "ga-rank__flag" }, "No time recorded")),
            h("span", { class: `ga-rank__track${timed ? "" : " is-untimed"}` }, h("span", { class: "ga-rank__fill", style: `width:${Math.max(2, timed ? width : (x.days / maxDays) * 100).toFixed(1)}%` }))
          )
        );
        b.addEventListener("click", () => open(x.title));
        return h("li", {}, b);
      })
    )
  );
}

// ---------- Platforms ----------

const SERIES = 5;

function platformLine(ps: PlatformStat[], timed: boolean, total: number): string {
  const top = ps[0];
  if (!timed) return `Most days on ${top.name}.`;
  const share = pct(top.minutes, total);
  return share >= 50 ? `Mostly ${top.name}, ${share}% of your time.` : `Spread across ${num(ps.length)} platforms, ${top.name} the most.`;
}

function platformsCard(g: GamesData): HTMLElement | null {
  const ps = g.platforms;
  // One platform says nothing a game's own line doesn't.
  if (ps.length < 2) return null;
  const total = ps.reduce((s, p) => s + p.minutes, 0);
  const timed = g.timed && total > 0;
  const size = (p: PlatformStat) => (timed ? p.minutes : p.days);
  const whole = ps.reduce((s, p) => s + size(p), 0) || 1;
  const sw = (i: number) => `--ga-c: var(--chart-${(i % SERIES) + 1})`;
  const bar = h(
    "div",
    { class: "ga-split", "aria-hidden": "true" },
    ...ps.filter((p) => size(p) > 0).map((p) => h("span", { class: "ga-split__seg", style: `${sw(ps.indexOf(p))}; flex-grow: ${size(p) / whole}`, title: p.name }))
  );
  return h(
    "section",
    { class: "house-card ga-card ga-card--platforms", "aria-labelledby": "ga-platforms" },
    h("h2", { class: "house-card__title", id: "ga-platforms" }, "Platforms"),
    h("p", { class: "house-card__take" }, platformLine(ps, timed, total)),
    bar,
    h(
      "ul",
      { class: "ga-platforms", role: "list" },
      ...ps.map((p, i) => {
        const value = timed && p.minutes ? duration(p.minutes) : days(p.days);
        const share = timed && p.minutes ? `${pct(p.minutes, total)}%` : "";
        const sub = [`${num(p.games)} ${p.games === 1 ? "game" : "games"}`, timed && p.minutes ? days(p.days) : null, timed && !p.minutes ? "no time recorded" : null, p.since ? sinceWords(p.since) : null].filter(Boolean).join(" · ");
        return h(
          "li",
          { class: "ga-platform", style: sw(i) },
          h("span", { class: "ga-platform__dot", "aria-hidden": "true" }),
          h("span", { class: "ga-platform__body" }, h("span", { class: "ga-platform__name" }, ...named([p.name], g.platform_sources, "")), h("span", { class: "ga-platform__sub" }, sub)),
          h("span", { class: "ga-platform__value" }, value, share ? h("span", { class: "ga-platform__share" }, share) : null)
        );
      })
    )
  );
}

// ---------- Recent days ----------

const SHORT_DAYS = 7;

function recentRow(d: GamesDay, today: string, year: string): HTMLElement {
  const more = d.count - d.games.length;
  const who = `${andList(d.games)}${more > 0 ? ` and ${num(more)} more` : ""}`;
  return h(
    "li",
    {},
    h(
      "a",
      { class: "ga-day", href: dayHref(d.date) },
      cover(d.art, d.games[0] ?? "", "ga-day__art"),
      h("span", { class: "ga-day__body" }, h("span", { class: "ga-day__when" }, when(d.date, today, year)), h("span", { class: "ga-day__who" }, who)),
      h("span", { class: "ga-day__time" }, d.timed && d.minutes ? duration(d.minutes) : ""),
      ico(icons.chevronRight, "ga-ico ga-day__go")
    )
  );
}

function recentCard(g: GamesData): HTMLElement | null {
  if (!g.recent.length) return null;
  const list = h("ul", { class: "ga-days", role: "list" });
  // An earlier year's heading names the year, so its rows don't repeat it.
  const year = g.period.kind === "past" ? g.period.label : g.today.slice(0, 4);
  const rows = g.recent.map((d) => recentRow(d, g.today, year));
  list.append(...rows.slice(0, SHORT_DAYS));
  const out: HTMLElement[] = [list];
  if (rows.length > SHORT_DAYS) {
    const b = h("button", { class: "btn btn--ghost btn--sm ga-more", type: "button" }, "Show more", icons.chevronDown());
    b.addEventListener("click", () => {
      const first = rows[SHORT_DAYS];
      list.append(...rows.slice(SHORT_DAYS));
      b.remove();
      first.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    });
    out.push(b);
  }
  const title = g.period.kind === "past" ? `Last days played in ${g.period.label}` : "Recently played";
  return h("section", { class: "house-card ga-card ga-card--recent", "aria-labelledby": "ga-recent" }, h("h2", { class: "house-card__title", id: "ga-recent" }, title), ...out);
}

// ---------- The game sheet ----------

function gameBody(d: GameDetail, today: string): HTMLElement {
  const ask = h("button", { class: "btn btn--soft ga-sheet__ask", type: "button" }, icons.chat(), "Ask about this game");
  ask.addEventListener("click", () => openAsk({ prompt: `How much have I played ${d.title}? When did I play it most?` }));
  const lastWord = when(d.last, today);
  const timed = d.timed && d.minutes > 0;
  const unitWord = timed ? UNIT_TITLE[d.unit] : UNIT_TITLE_DAYS[d.unit];
  return h(
    "div",
    { class: "ga-sheet" },
    cover(d.art, d.title, "ga-sheet__art"),
    h(
      "div",
      { class: "ga-sheet__words" },
      h("p", { class: "ga-sheet__big" }, timed ? duration(d.minutes) : `Played on ${days(d.days)}`, ...(d.since ? [" ", h("span", { class: "ga-sheet__since" }, sinceWords(d.since))] : [])),
      h("p", { class: "ga-sheet__meta" }, timed ? `On ${days(d.days)}` : "No time recorded", " · ", ...named(d.platforms.map((p) => p.name), d.platform_sources, " and "))
    ),
    h(
      "dl",
      { class: "ga-sheet__facts" },
      // Before a platform's history starts, Athena can't know when the game was first played.
      h("div", {}, h("dt", {}, d.since ? "First recorded" : "First played"), h("dd", {}, dayMonth(d.first, true))),
      h("div", {}, h("dt", {}, "Last played"), h("dd", {}, lastWord === "Today" || lastWord === "Yesterday" ? lastWord : dayMonth(d.last, true))),
      d.best ? h("div", {}, h("dt", {}, "Longest day"), h("dd", {}, h("a", { href: dayHref(d.best.date), class: "ga-sheet__link", "aria-label": `${spokenDuration(d.best.minutes)} on ${dayMonth(d.best.date, true)}. Open the day` }, duration(d.best.minutes), h("span", { class: "ga-sheet__when" }, dayMonth(d.best.date, d.best.date.slice(0, 4) !== today.slice(0, 4)))))) : null
    ),
    d.points.length > 1 ? h("div", { class: "ga-sheet__chart" }, h("h3", { class: "ga-sheet__sub" }, unitWord), timelineChart(d.unit, d.points, `${unitWord} for ${d.title}`, false, timed, { height: 132 })) : null,
    d.platforms.length > 1
      ? h(
          "div",
          { class: "ga-sheet__chart" },
          h("h3", { class: "ga-sheet__sub" }, "Platforms"),
          h("ul", { class: "ga-pills", role: "list" }, ...d.platforms.map((p) => h("li", { class: "ga-pill" }, ...named([p.name], d.platform_sources, ""), h("span", { class: "ga-pill__n" }, p.minutes ? duration(p.minutes) : days(p.days)))))
        )
      : null,
    ask
  );
}

function openGameSheet(title: string, today: string): void {
  const body = h("div", { class: "ga-sheet", "aria-busy": "true" }, h("span", { class: "skeleton ga-sk ga-sk--sheet" }));
  openSheet({ label: title, title, body });
  loadGame(title).then(
    (d) => {
      body.removeAttribute("aria-busy");
      body.replaceChildren(d ? gameBody(d, today) : h("p", { class: "life-empty__text" }, `No play of ${title} yet.`));
    },
    () => {
      body.removeAttribute("aria-busy");
      body.replaceChildren(h("p", { class: "life-empty__text" }, "This didn't load. Check you're online, then try again."));
    }
  );
}

// ---------- Opening a game from elsewhere ----------

/** A game Ask cited, waiting for the page to load; and the mounted page's own way to open one. */
let pendingGame: string | null = null;
let openOnPage: ((title: string) => void) | null = null;

/**
 * The Games page with this game's sheet open on it (an Ask source, components/ask-answer.ts through lib/open-item.ts).
 * The sheet covers everything held, so the page behind it shows All time for this visit; the saved period stays the
 * owner's own.
 */
export function showGame(title: string): void {
  if (openOnPage && location.hash === "#/games") {
    openOnPage(title);
    return;
  }
  pendingGame = title;
  location.hash = "#/games";
}

// ---------- The page ----------

function emptyState(): HTMLElement {
  return h(
    "div",
    { class: "life-empty ga-empty" },
    h("span", { class: "ga-empty__icon" }, ico(icons.game, "ga-ico ga-ico--lg")),
    h("p", { class: "life-empty__title" }, "No games yet"),
    h("p", { class: "life-empty__text" }, "Connect a games account in Sources to see how long you play and what you play most."),
    h("a", { class: "btn btn--soft btn--sm", href: "#/settings/sources?add=entertainment" }, icons.plug(), "Open Sources")
  );
}

function quietState(g: GamesData): HTMLElement {
  const word = g.period.kind === "week" ? "this week" : g.period.kind === "month" ? "this month" : g.period.kind === "past" ? `in ${g.period.label}` : "this year";
  return h("div", { class: "life-empty ga-empty ga-quiet" }, h("span", { class: "ga-empty__icon" }, ico(icons.game, "ga-ico ga-ico--lg")), h("p", { class: "life-empty__title" }, `Nothing played ${word}`), h("p", { class: "life-empty__text" }, g.previous?.minutes ? `${g.period.kind === "past" ? `In ${g.previous.label} you played ${duration(g.previous.minutes)}` : `${g.period.kind === "month" ? `By this day in ${g.previous.label}` : `By ${g.previous.label === "last week" ? "this point last week" : g.previous.label}`}, you'd played ${duration(g.previous.minutes)}`}.${g.previous.history_from ? ` ${historyNote(g.previous.history_from)}.` : ""} Try a longer period to see more.` : "Try a longer period to see more."));
}

function skeleton(): HTMLElement {
  return h("div", { class: "ga-skeleton", "aria-hidden": "true" }, h("span", { class: "skeleton ga-sk ga-sk--hero" }), h("span", { class: "skeleton ga-sk ga-sk--feature" }), h("span", { class: "skeleton ga-sk ga-sk--card" }));
}

export function renderGames(ctx: { go: (view: ViewId) => void }): { el: HTMLElement; destroy: () => void } {
  let dead = false;
  // Opened for a game from Ask: All time behind its sheet, without changing the saved period.
  let period = pendingGame ? "all" : (read() ?? DEFAULT_PERIOD);
  let seq = 0;
  const switcher = h("div", { class: "segmented segmented--sub ga-periods", role: "radiogroup", "aria-label": "Period" });
  const body = h("div", { class: "ga-page", "aria-busy": "true" }, skeleton());
  const el = h("div", { class: "view lists games-view" }, pageHead({ segments: librarySegments("games", ctx.go), title: "Games" }), switcher, body);

  const paintSwitch = (g: GamesData) => {
    const choices = g.periods;
    switcher.hidden = !g.has_games;
    switcher.replaceChildren(
      ...choices.map((c, i) => {
        const on = c.id === g.period.id;
        const b = h("button", { class: "segmented__item", type: "button", role: "radio", "aria-checked": String(on), tabindex: on ? "0" : "-1" }, c.label) as HTMLButtonElement;
        b.addEventListener("click", () => choose(c.id));
        b.addEventListener("keydown", (ev) => {
          const to = ev.key === "ArrowRight" ? choices[(i + 1) % choices.length] : ev.key === "ArrowLeft" ? choices[(i + choices.length - 1) % choices.length] : null;
          if (!to) return;
          ev.preventDefault();
          choose(to.id, true);
        });
        return b;
      })
    );
    // With earlier years the switch scrolls on a phone: keep the chosen one in view.
    switcher.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const paint = (g: GamesData, animate: boolean) => {
    body.removeAttribute("aria-busy");
    paintSwitch(g);
    if (!g.has_games) {
      body.replaceChildren(emptyState());
      return;
    }
    const open = (title: string) => openGameSheet(title, g.today);
    openOnPage = (title) => {
      choose("all", false, false);
      open(title);
    };
    if (pendingGame) {
      const t = pendingGame;
      pendingGame = null;
      open(t);
    }
    const some = (xs: Array<HTMLElement | null>) => xs.filter((x): x is HTMLElement => !!x);
    if (!g.days) body.replaceChildren(h("div", { class: "ga-grid" }, hero(g), quietState(g)));
    // Two stacks on a wide screen (other games on the left, platforms and days on the right); one column on a phone, in reading order.
    else body.replaceChildren(h("div", { class: "ga-grid" }, ...some([hero(g), featureCard(g, open), timelineCard(g)]), h("div", { class: "ga-col" }, ...some([gamesCard(g, open)])), h("div", { class: "ga-col" }, ...some([platformsCard(g), recentCard(g)]))));
    if (animate) {
      body.classList.remove("is-entering");
      void body.offsetWidth;
      body.classList.add("is-entering");
    }
  };

  const load = (animate = false, focus = false) => {
    const mine = ++seq;
    body.setAttribute("aria-busy", "true");
    loadGames(period).then(
      (g) => {
        if (dead || mine !== seq) return;
        // A kept year with no play now falls back to this month on the server; keep what it answered.
        if (g.period.id !== period) {
          period = g.period.id;
          if (period !== "all") keep(period);
        }
        paint(g, animate);
        if (focus) switcher.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
      },
      () => {
        if (dead || mine !== seq) return;
        body.removeAttribute("aria-busy");
        body.replaceChildren(h("div", { class: "life-empty" }, h("p", { class: "life-empty__title" }, "Games didn't load"), h("p", { class: "life-empty__text" }, "Check you're online, then come back to this page.")));
      }
    );
  };
  const choose = (id: string, focus = false, save = true) => {
    if (id === period) return;
    period = id;
    if (save) keep(id);
    load(true, focus);
  };
  load();
  return {
    el,
    destroy: () => {
      dead = true;
      openOnPage = null;
    },
  };
}
