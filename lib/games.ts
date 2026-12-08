/**
 * Games in the Library (#/games, GET /api/life/games): how much the owner
 * plays, built only from Days' `played` entries (lib/days.ts), whichever
 * source wrote them. No store of its own, and no provider named here: a
 * source that writes played entries with minutes shows up by itself.
 *
 * An entry is one game on one day: title = the game, minutes = time played
 * that day (none when the source can't say). A game with entries but no
 * minutes still counts as played, on its days, never as zero time. The
 * platform is the name Days shows for the entry's source (the manifest's
 * label, or the name its plays.writes gives).
 *
 * Pure: lib/games-data.ts reads the rows on the server, db/sample-games.ts
 * makes them up in sample mode, and both hand them to buildGames.
 */
import type { DayArt } from "./day-types";
import { change, mondayOf, monthWord, nameKey } from "./music";
import { entrySourceName, manifestOf } from "./capabilities/plays-registry";
import { locale as ownerLocale } from "./region";

export { change, nameKey };

/** One played entry, opened. Art only for rows in the period (the rest only need the title). */
export interface GameRow {
  date: string;
  /** `day_entries.source`. */
  source: string;
  title: string | null;
  /** Minutes played that day; null when the source didn't say. */
  minutes: number | null;
  art: DayArt | null;
}

/** The name a platform shows: the source's own, else its key in words ("game_pass" → "Game pass"). */
export type NameOf = (source: string) => string;
export const platformName: NameOf = (source) => entrySourceName(source) ?? (source.charAt(0).toUpperCase() + source.slice(1)).replace(/_/g, " ");

/** "past" is an earlier year, whole: its id is the year ("2025"). */
/**
 * Does a source's history start when it was connected? True when its manifest has no history load and no file import
 * (it writes only what it sees from then on), so its first day held is where its history starts. False when it can
 * hold earlier play, or isn't known: then nothing is said about where it starts.
 */
export type StartsFresh = (source: string) => boolean;
export const startsFresh: StartsFresh = (source) => {
  const m = manifestOf(source);
  return !!m && !m.loadsHistory && !m.importer;
};

export type GamesPeriodKind = "week" | "month" | "year" | "past" | "all";
export interface GamesPeriod {
  /** week, month, year, all, or an earlier year ("2025"). */
  id: string;
  kind: GamesPeriodKind;
  label: string;
  /** null for all time. */
  from: string | null;
  to: string;
}

export interface GameStat {
  title: string;
  /** Minutes in the period; 0 with `timed` false when no entry gave any. */
  minutes: number;
  timed: boolean;
  days: number;
  /** Platform names, most played first. */
  platforms: string[];
  /** The first day this game was ever played (across everything held). */
  first: string;
  last: string;
  /** When its platforms' history starts after the period does (a source connected later): its time counts from this day. */
  since?: string;
  art?: DayArt;
}

export interface PlatformStat {
  name: string;
  minutes: number;
  days: number;
  games: number;
  /** When this platform's history starts after the period does: its first day held. */
  since?: string;
}

export interface GamesPoint {
  /** The bucket's first day. */
  from: string;
  minutes: number;
  /** Days in the bucket with a game, timed or not. */
  days: number;
  /** Still to come: an empty slot, so the chart keeps its width. */
  ahead?: boolean;
}

export interface GamesTimeline {
  unit: "day" | "month" | "year";
  points: GamesPoint[];
  takeaway: string;
}

export interface GamesDay {
  date: string;
  minutes: number;
  timed: boolean;
  /** Most played first, at most three. */
  games: string[];
  /** Every game that day. */
  count: number;
  platforms: string[];
  art?: DayArt;
}

export interface GamesData {
  today: string;
  period: GamesPeriod;
  /** The switch: this week, this month, this year, earlier years with play (newest first), all time. */
  periods: Array<{ id: string; label: string }>;
  /** Any game at all, in any period. False: no games source yet. */
  has_games: boolean;
  minutes: number;
  /** Some entry in the period gave minutes. */
  timed: boolean;
  /** Days with a game. */
  days: number;
  /** Days in the period so far, from where the history starts when that's later (null for all time). */
  span_days: number | null;
  /** The first day held, when the history starts after the period does (never for all time, which starts there). */
  since?: string;
  games: number;
  /** Games played with no time given by any entry. */
  untimed_games: number;
  /** Minutes on an average day with timed play. */
  per_day: number;
  /** Minutes in an average week of the period (null for a week). */
  per_week: number | null;
  /**
   * The same span before (last week to the same weekday, last month to the same day, last year to the same date, the
   * year before an earlier year). None for all time, or when the history starts after that span. `history_from` is
   * the first day played, when the history starts partway through it (a source connected last spring): the earlier
   * time is given as it is, with historyNote beside it, and never as a change.
   */
  previous?: { label: string; minutes: number; days: number; change: number | null; history_from?: string };
  top_games: GameStat[];
  platforms: PlatformStat[];
  timeline: GamesTimeline;
  /** Games first played in the period; 0 for all time. */
  new_count: number;
  recent: GamesDay[];
  /** Each platform name on the page with the entry source it comes from, for the app to draw its mark. */
  platform_sources: Record<string, string>;
  capped?: boolean;
}

export interface GameDetail {
  title: string;
  minutes: number;
  timed: boolean;
  days: number;
  first: string;
  last: string;
  /** When its platforms' history starts after everything else's: its time counts from this day. */
  since?: string;
  unit: "day" | "month" | "year";
  points: GamesPoint[];
  platforms: PlatformStat[];
  /** Each platform name with the entry source it comes from, for the app to draw its mark. */
  platform_sources: Record<string, string>;
  /** The longest day with this game. */
  best?: { date: string; minutes: number };
  art?: DayArt;
}

export const TOP_GAMES = 10;
export const RECENT_DAYS = 20;

// ---------- Dates ----------

const pad = (n: number) => String(n).padStart(2, "0");
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
function monthBefore(date: string): string {
  let y = Number(date.slice(0, 4));
  let m = Number(date.slice(5, 7)) - 1;
  if (m === 0) {
    m = 12;
    y--;
  }
  return `${y}-${pad(m)}-${pad(Math.min(Number(date.slice(8, 10)), lastDay(y, m)))}`;
}
function yearBefore(date: string): string {
  const y = Number(date.slice(0, 4)) - 1;
  const m = Number(date.slice(5, 7));
  return `${y}-${pad(m)}-${pad(Math.min(Number(date.slice(8, 10)), lastDay(y, m)))}`;
}

// ---------- Periods ----------

/** The switch, with the earlier years that have play between this year and all time. */
export function periodChoices(years: string[]): Array<{ id: string; label: string }> {
  return [{ id: "week", label: "This week" }, { id: "month", label: "This month" }, { id: "year", label: "This year" }, ...years.map((y) => ({ id: y, label: y })), { id: "all", label: "All time" }];
}

const YEAR = /^\d{4}$/;
/** The period a page opens on before the owner picks one. */
export const DEFAULT_PERIOD = "month";

const PERIOD_IDS = ["week", "month", "year", "all"] as const;
/** A period id worth keeping on this device: one of the fixed ones or a year, rebuilt from scratch; anything else is null. */
export function periodId(v: string | null | undefined): string | null {
  const known = PERIOD_IDS.find((p) => p === v);
  if (known) return known;
  return v && YEAR.test(v) ? String(Number(v)) : null;
}

/** A period id as asked for, checked against today. Unknown ids fall back to this month. Weeks start on Monday. */
export function resolvePeriod(id: string | null | undefined, today: string): GamesPeriod {
  const y = today.slice(0, 4);
  if (id === "week") return { id, kind: "week", label: "This week", from: mondayOf(today), to: today };
  if (id === "year") return { id, kind: "year", label: y, from: `${y}-01-01`, to: today };
  if (id === "all") return { id, kind: "all", label: "All time", from: null, to: today };
  if (id && YEAR.test(id) && id < y && id >= "1990") return { id, kind: "past", label: id, from: `${id}-01-01`, to: `${id}-12-31` };
  return { id: "month", kind: "month", label: `${monthWord(today)} ${y}`, from: `${today.slice(0, 7)}-01`, to: today };
}

/** The span to compare against: the same days before. None for all time. */
export function previousSpan(p: GamesPeriod): { from: string; to: string; label: string } | null {
  if (!p.from) return null;
  if (p.kind === "week") return { from: addDays(p.from, -7), to: addDays(p.to, -7), label: "last week" };
  if (p.kind === "month") {
    const from = monthBefore(p.from);
    return { from, to: monthBefore(p.to), label: monthWord(from) };
  }
  if (p.kind === "year") return { from: yearBefore(p.from), to: yearBefore(p.to), label: "this point last year" };
  const y = String(Number(p.from.slice(0, 4)) - 1);
  return { from: `${y}-01-01`, to: `${y}-12-31`, label: y };
}

// ---------- Words ----------

/**
 * One game as Ask cites it (games:game:<title>, lib/ask-tools.ts): its title, encoded so the ref is one plain token.
 * The app opens it as that game's sheet on the Games page.
 */
export const gameRefId = (title: string): string => `game:${encodeURIComponent(title.trim())}`;
/** The title in a gameRefId; null when it isn't one. */
export function gameOfRefId(id: string): string | null {
  const m = /^game:(.+)$/i.exec(id);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).trim() || null;
  } catch {
    return null;
  }
}

/** Said beside a comparison whose span starts before the history does: "Your games history starts in June 2024". */
export const historyNote = (first: string): string => `Your games history starts in ${historyMonth(first)}`;

/** "December 2026": the month a history starts, as "since" says it. */
export const historyMonth = (date: string): string => `${monthWord(date)} ${date.slice(0, 4)}`;

/** A figure that only covers part of what's on show: "since December 2026". */
export const sinceWords = (date: string): string => `since ${historyMonth(date)}`;

const n = (v: number) => v.toLocaleString(ownerLocale());

/** "45m", "3h", "3h 20m"; past 100 hours just the hours: "142h". */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}m`;
  const hrs = Math.floor(m / 60);
  const rest = m % 60;
  if (hrs >= 100) return `${n(Math.round(m / 60))}h`;
  return rest ? `${hrs}h ${rest}m` : `${hrs}h`;
}

/** The same, read aloud: "3 hours 20 minutes". */
export function spokenDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(m / 60);
  const rest = m % 60;
  const h = hrs ? `${n(hrs)} ${hrs === 1 ? "hour" : "hours"}` : "";
  const mm = rest || !hrs ? `${rest} ${rest === 1 ? "minute" : "minutes"}` : "";
  return [h, mm].filter(Boolean).join(" ");
}

const shortDay = (d: string) => `${Number(d.slice(8, 10))} ${SHORT[Number(d.slice(5, 7)) - 1]}`;
const weekday = (d: string) => WEEKDAY[new Date(`${d}T12:00:00Z`).getUTCDay()];

export function bucketLabel(unit: GamesTimeline["unit"], from: string, long = false): string {
  if (unit === "day") return long ? `${weekday(from).slice(0, 3)} ${shortDay(from)}` : shortDay(from);
  if (unit === "month") return long ? `${monthWord(from)} ${from.slice(0, 4)}` : SHORT[Number(from.slice(5, 7)) - 1];
  return from.slice(0, 4);
}

/** One plain line about the timeline: the biggest stretch, by time (by days when nothing has a time). */
export function timelineTakeaway(t: Omit<GamesTimeline, "takeaway">, p: GamesPeriod): string {
  const pts = t.points.filter((x) => !x.ahead);
  const timed = pts.some((x) => x.minutes > 0);
  const size = (x: GamesPoint) => (timed ? x.minutes : x.days);
  const played = pts.filter((x) => size(x) > 0);
  if (!played.length) return "";
  const best = played.reduce((b, x) => (size(x) > size(b) ? x : b), played[0]);
  // Within a week the weekday says it; within one year the month does.
  // A week or month runs to today: the last two days are "today" and "yesterday".
  const running = p.kind === "week" || p.kind === "month";
  const near = running && t.unit === "day" ? (best.from === p.to ? "today" : best.from === addDays(p.to, -1) ? "yesterday" : null) : null;
  const name = near ?? (t.unit === "day" ? (p.kind === "week" ? weekday(best.from) : `${weekday(best.from)} ${shortDay(best.from)}`) : t.unit === "month" && p.kind !== "all" ? monthWord(best.from) : bucketLabel(t.unit, best.from, true));
  if (played.length === 1) return t.unit === "day" ? `You only played ${near ?? `on ${name}`}.` : `You only played in ${name}.`;
  if (!timed) return t.unit === "day" ? `You played on ${n(played.length)} days.` : `You played most often in ${name}, on ${n(best.days)} days.`;
  if (t.unit === "day") return `Your longest day was ${name}, at ${duration(best.minutes)}.`;
  return `${name} was your biggest ${t.unit}, at ${duration(best.minutes)}.`;
}

// ---------- The timeline ----------

function buckets(p: GamesPeriod, rows: GameRow[]): { unit: GamesTimeline["unit"]; starts: string[] } {
  if (p.kind === "week" || p.kind === "month") {
    const end = p.kind === "week" ? addDays(p.from!, 6) : `${p.from!.slice(0, 7)}-${pad(lastDay(Number(p.from!.slice(0, 4)), Number(p.from!.slice(5, 7))))}`;
    const starts: string[] = [];
    for (let d = p.from!; d <= end; d = addDays(d, 1)) starts.push(d);
    return { unit: "day", starts };
  }
  const from = p.from ?? rows.reduce((m, r) => (r.date < m ? r.date : m), p.to);
  // A year runs January to December, the months still to come as empty slots.
  const to = p.kind === "year" || p.kind === "past" ? `${p.to.slice(0, 4)}-12-01` : p.to;
  const months: string[] = [];
  for (let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7)); `${y}-${pad(m)}` <= to.slice(0, 7); m === 12 ? (y++, (m = 1)) : m++) months.push(`${y}-${pad(m)}-01`);
  // Over three years of months is too many columns for a phone: years instead.
  if (months.length > 36) {
    const years: string[] = [];
    for (let y = Number(from.slice(0, 4)); y <= Number(p.to.slice(0, 4)); y++) years.push(`${y}-01-01`);
    return { unit: "year", starts: years };
  }
  return { unit: "month", starts: months };
}

const bucketOf = (unit: GamesTimeline["unit"], d: string) => (unit === "day" ? d : unit === "month" ? `${d.slice(0, 7)}-01` : `${d.slice(0, 4)}-01-01`);

function timeline(p: GamesPeriod, rows: GameRow[]): GamesTimeline {
  const { unit, starts } = buckets(p, rows);
  const sums = new Map(starts.map((s) => [s, { minutes: 0, days: new Set<string>() }]));
  for (const r of rows) {
    let b = bucketOf(unit, r.date);
    if (b < starts[0]) b = starts[0];
    const s = sums.get(b);
    if (!s) continue;
    s.minutes += r.minutes ?? 0;
    s.days.add(r.date);
  }
  const t = { unit, points: starts.map((from) => ({ from, minutes: sums.get(from)!.minutes, days: sums.get(from)!.days.size, ...(from > p.to ? { ahead: true } : {}) })) };
  return { ...t, takeaway: timelineTakeaway(t, p) };
}

// ---------- Grouping ----------

interface GameAcc {
  title: string;
  minutes: number;
  timed: boolean;
  days: Set<string>;
  byPlatform: Map<string, number>;
  art?: DayArt;
  artMinutes: number;
}

const inSpan = (d: string, from: string | null, to: string) => (!from || d >= from) && d <= to;
const titled = (r: GameRow): r is GameRow & { title: string } => !!r.title?.trim();
/** By time, then by days (an untimed game ranks by its days, after every timed one), then by name. */
const byTime = (a: { minutes: number; days: number; title?: string; name?: string }, b: typeof a) => b.minutes - a.minutes || b.days - a.days || (a.title ?? a.name ?? "").localeCompare(b.title ?? b.name ?? "");

function accumulate(rows: GameRow[], nameOf: NameOf): Map<string, GameAcc> {
  const games = new Map<string, GameAcc>();
  for (const r of rows) {
    if (!titled(r)) continue;
    const k = nameKey(r.title);
    const g = games.get(k) ?? { title: r.title.trim(), minutes: 0, timed: false, days: new Set<string>(), byPlatform: new Map<string, number>(), artMinutes: -1 };
    const mins = r.minutes ?? 0;
    g.minutes += mins;
    g.timed ||= r.minutes !== null;
    g.days.add(r.date);
    const name = nameOf(r.source);
    g.byPlatform.set(name, (g.byPlatform.get(name) ?? 0) + mins);
    // The art of the longest session carries the game.
    if (r.art && mins > g.artMinutes) {
      g.art = r.art;
      g.artMinutes = mins;
    }
    games.set(k, g);
  }
  return games;
}

const platformsOf = (g: GameAcc) => [...g.byPlatform.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);

/** Each platform name with an entry source behind it (the first seen), so the app can draw that source's mark. */
function platformSources(rows: GameRow[], nameOf: NameOf): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (!titled(r)) continue;
    const name = nameOf(r.source);
    if (!(name in out)) out[name] = r.source;
  }
  return out;
}

/**
 * Where each platform's history starts: its first day held, for a platform whose sources only hold play from when they
 * were connected (StartsFresh). A platform with a source that can hold earlier play has none: a later first day there
 * just means the owner started playing on it later.
 */
function platformStarts(rows: GameRow[], nameOf: NameOf, fresh: StartsFresh): Map<string, string> {
  const first = new Map<string, string>();
  const older = new Set<string>();
  for (const r of rows) {
    if (!titled(r)) continue;
    const name = nameOf(r.source);
    if (!fresh(r.source)) older.add(name);
    const f = first.get(name);
    if (!f || r.date < f) first.set(name, r.date);
  }
  for (const name of older) first.delete(name);
  return first;
}

/**
 * "Since" only where part of what's on show has no data: the earliest start among these platforms, when it's after
 * the view's own start (the period's first day, or the first day held for all time and a game's sheet).
 */
function sinceOf(platforms: string[], starts: Map<string, string>, viewStart: string | null): string | undefined {
  const first = platforms.map((p) => starts.get(p)).filter((d): d is string => !!d).sort()[0];
  return first && viewStart && first > viewStart ? first : undefined;
}

function platformStats(rows: GameRow[], nameOf: NameOf, since?: (name: string) => string | undefined): PlatformStat[] {
  const by = new Map<string, { minutes: number; days: Set<string>; games: Set<string> }>();
  for (const r of rows) {
    if (!titled(r)) continue;
    const name = nameOf(r.source);
    const p = by.get(name) ?? { minutes: 0, days: new Set<string>(), games: new Set<string>() };
    p.minutes += r.minutes ?? 0;
    p.days.add(r.date);
    p.games.add(nameKey(r.title));
    by.set(name, p);
  }
  return [...by.entries()]
    .map(([name, p]) => {
      const from = since?.(name);
      return { name, minutes: p.minutes, days: p.days.size, games: p.games.size, ...(from ? { since: from } : {}) };
    })
    .sort(byTime);
}

/** First and last day each game was played, over every row held. */
function firstLast(rows: GameRow[]): Map<string, { first: string; last: string }> {
  const out = new Map<string, { first: string; last: string }>();
  for (const r of rows) {
    if (!titled(r)) continue;
    const k = nameKey(r.title);
    const f = out.get(k);
    if (!f) out.set(k, { first: r.date, last: r.date });
    else {
      if (r.date < f.first) f.first = r.date;
      if (r.date > f.last) f.last = r.date;
    }
  }
  return out;
}

// ---------- The page ----------

export function buildGames(all: GameRow[], periodId: string | null | undefined, today: string, opts: { capped?: boolean; nameOf?: NameOf; fresh?: StartsFresh } = {}): GamesData {
  const nameOf = opts.nameOf ?? platformName;
  const period = resolvePeriod(periodId, today);
  const rows = all.filter((r) => r.date <= today && titled(r));
  const here = rows.filter((r) => inSpan(r.date, period.from, period.to));
  const seen = firstLast(rows);
  const firstEver = rows.reduce<string | null>((m, r) => (!m || r.date < m ? r.date : m), null);
  // No span to compare against when the history starts after it.
  const span = previousSpan(period);
  const prev = span && !(firstEver && firstEver > span.to) ? span : null;
  const starts = platformStarts(rows, nameOf, opts.fresh ?? startsFresh);
  // Where the view's data starts: the period's first day, or the history's when that's later (the hero says "since" then).
  const startsInside = !!(period.from && firstEver && firstEver > period.from && firstEver <= period.to);
  const viewStart = startsInside ? firstEver : (period.from ?? firstEver);
  const since = (platforms: string[]) => sinceOf(platforms, starts, viewStart);

  const games = accumulate(here, nameOf);
  const ranked = [...games.entries()].map(([k, g]) => ({ k, g, minutes: g.minutes, days: g.days.size, title: g.title })).sort(byTime);
  const minutes = here.reduce((s, r) => s + (r.minutes ?? 0), 0);
  const timed = here.some((r) => r.minutes !== null);
  const dayMap = new Map<string, GameRow[]>();
  for (const r of here) dayMap.set(r.date, [...(dayMap.get(r.date) ?? []), r]);
  const timedDays = [...dayMap.values()].filter((rs) => rs.some((r) => (r.minutes ?? 0) > 0)).length;
  // Counted from where the history starts, when that's inside the period: days before it have nothing to count.
  const spanDays = period.from ? daysBetween(startsInside ? firstEver! : period.from, period.to) + 1 : null;
  // Weeks so far: the period's days (from the first game, for all time) over seven, at least one.
  const weeks = period.kind === "week" ? null : Math.max(1, ((spanDays ?? (firstEver ? daysBetween(firstEver, today) + 1 : 7)) as number) / 7);
  const before = prev ? rows.filter((r) => inSpan(r.date, prev.from, prev.to)) : [];
  const beforeMinutes = before.reduce((s, r) => s + (r.minutes ?? 0), 0);

  return {
    today,
    period,
    periods: periodChoices([...new Set(rows.map((r) => r.date.slice(0, 4)))].filter((y) => y < today.slice(0, 4)).sort().reverse()),
    has_games: rows.length > 0,
    minutes,
    timed,
    days: dayMap.size,
    span_days: spanDays,
    ...(startsInside ? { since: firstEver! } : {}),
    games: games.size,
    untimed_games: [...games.values()].filter((g) => !g.timed).length,
    per_day: timedDays ? minutes / timedDays : 0,
    per_week: weeks === null ? null : minutes / weeks,
    ...(prev ? { previous: { label: prev.label, minutes: beforeMinutes, days: new Set(before.map((r) => r.date)).size, ...(firstEver && firstEver > prev.from ? { change: null, history_from: firstEver } : { change: change(minutes, beforeMinutes) }) } } : {}),
    top_games: ranked.slice(0, TOP_GAMES).map(({ k, g }) => {
      const from = since(platformsOf(g));
      return {
        title: g.title,
        minutes: g.minutes,
        timed: g.timed,
        days: g.days.size,
        platforms: platformsOf(g),
        first: seen.get(k)!.first,
        last: seen.get(k)!.last,
        ...(from ? { since: from } : {}),
        ...(g.art ? { art: g.art } : {}),
      };
    }),
    platforms: platformStats(here, nameOf, (name) => since([name])),
    timeline: timeline(period, here),
    new_count: period.from ? ranked.filter(({ k }) => seen.get(k)!.first >= period.from!).length : 0,
    recent: [...dayMap.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, RECENT_DAYS)
      .map(([date, rs]) => {
        const day = [...accumulate(rs, nameOf).values()].sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title));
        const art = day.find((g) => g.art)?.art;
        return {
          date,
          minutes: rs.reduce((s, r) => s + (r.minutes ?? 0), 0),
          timed: rs.some((r) => r.minutes !== null),
          games: day.slice(0, 3).map((g) => g.title),
          count: day.length,
          platforms: [...new Set(day.flatMap(platformsOf))],
          ...(art ? { art } : {}),
        };
      }),
    platform_sources: platformSources(here, nameOf),
    ...(opts.capped ? { capped: true } : {}),
  };
}

/** One game over everything held: time by month (by day inside one month, by year past three years), platforms, first and last day. Null when never played. */
export function gameDetail(all: GameRow[], title: string, today: string, nameOf: NameOf = platformName, fresh: StartsFresh = startsFresh): GameDetail | null {
  const key = nameKey(title);
  const held = all.filter((r) => r.date <= today && titled(r));
  const rows = held.filter((r) => nameKey(r.title!) === key).sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) return null;
  const g = accumulate(rows, nameOf).get(key)!;
  // The sheet covers everything held: "since" when this game's platforms start after the rest do.
  const firstEver = held.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date);
  const starts = platformStarts(held, nameOf, fresh);
  const since = (name: string) => sinceOf([name], starts, firstEver);
  const from = sinceOf(platformsOf(g), starts, firstEver);
  const first = rows[0].date;
  const last = rows[rows.length - 1].date;
  // A game played inside one month reads best by day.
  const p: GamesPeriod = first.slice(0, 7) === last.slice(0, 7) ? { id: "month", kind: "month", label: "", from: `${first.slice(0, 7)}-01`, to: last } : { id: "all", kind: "all", label: "", from: `${first.slice(0, 7)}-01`, to: last };
  const t = timeline(p, rows);
  const perDay = new Map<string, number>();
  for (const r of rows) perDay.set(r.date, (perDay.get(r.date) ?? 0) + (r.minutes ?? 0));
  const best = [...perDay.entries()].reduce<[string, number] | null>((b, x) => (!b || x[1] > b[1] ? x : b), null);
  return {
    title: rows[rows.length - 1].title!.trim(),
    minutes: g.minutes,
    timed: g.timed,
    days: g.days.size,
    first,
    last,
    ...(from ? { since: from } : {}),
    unit: t.unit,
    points: t.points.filter((x) => !x.ahead),
    platforms: platformStats(rows, nameOf, since),
    platform_sources: platformSources(rows, nameOf),
    ...(best && best[1] > 0 ? { best: { date: best[0], minutes: best[1] } } : {}),
    ...(g.art ? { art: g.art } : {}),
  };
}
