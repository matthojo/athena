/**
 * Sample Games: two years of made-up play across a dozen invented games on
 * four platforms, the same every time for a given date (seeded per day).
 * A couple of long-running favourites, games that arrive, get played hard
 * and fade, longer sessions at weekends, quiet weeks, a game that gives no
 * times (it counts as played, not as zero), and one platform connected two
 * months ago (its games count "since"). Rows go through
 * the same rules as the server's (lib/games.ts). Covers are drawn by
 * sample-days.
 */

import { addSampleArt } from "./sample-days";
import { buildGames, gameDetail, platformName, type GameDetail, type GameRow, type GamesData } from "#lib/games";

const pad = (n: number) => String(n).padStart(2, "0");
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
let fixedToday: string | null = null;
/** For the screenshot mocks: pretend today is this date. */
export function setSampleGamesToday(date: string | null): void {
  fixedToday = date;
}
const today = () => fixedToday ?? localToday();
let empty = false;
/** For the screenshot mocks: no games at all, so the page shows its empty state. */
export function setSampleGamesEmpty(on: boolean): void {
  empty = on;
}
function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function seeded(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- The catalogue (all invented) ----------

/** Sources the sample writes that may not be in this copy's catalogue, with the names Days would show. */
const NAMES: Record<string, string> = { xbox: "Xbox", playstation: "PlayStation", nintendo_switch: "Nintendo Switch" };
/** Days ago each source was connected, when later than the rest: it has nothing from before (so its games count "since"). */
const CONNECTED: Record<string, number> = { nintendo_switch: 60 };
/** The sample's other platforms hold play from the start of its history, whatever the catalogue's sources can do. */
const fresh = (source: string) => source in CONNECTED;
const nameOf = (source: string) => NAMES[source] ?? platformName(source);

interface Game {
  title: string;
  source: string;
  weight: number;
  /** Days before today it first turns up, and the days ago it fades out (0: still played). */
  from: number;
  until: number;
  /** Typical session, in minutes. */
  session: number;
  hue: number;
  /** Its platform gives no times. */
  untimed?: boolean;
}

const G = (title: string, source: string, weight: number, session: number, hue: number, from = 730, until = 0, untimed = false): Game => ({ title, source, weight, session, hue, from, until, ...(untimed ? { untimed } : {}) });

const GAMES: Game[] = [
  G("Lumen Drift", "steam", 16, 75, 205),
  G("Hollow Peaks", "steam", 18, 90, 35, 520, 140),
  G("Stackyard", "steam", 10, 40, 95),
  G("Tidebreaker", "xbox", 22, 70, 190, 60),
  G("Ember & Ash", "playstation", 16, 85, 15, 240, 30),
  G("Paper Kingdoms", "nintendo_switch", 40, 95, 330),
  G("Night Courier", "xbox", 12, 55, 265, 400, 210),
  G("Orbit Gardens", "steam", 9, 35, 150, 120),
  G("Saltwind", "playstation", 18, 60, 175, 25),
  G("Kettle Quest", "nintendo_switch", 14, 30, 50, 90, 0, true),
  G("Ironvale Tactics", "steam", 8, 110, 0, 300, 120),
  G("Lantern Run", "xbox", 6, 25, 60, 730, 380),
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const tone = (hue: number, l: number, c: number) => `oklch(${l} ${c} ${hue})`;

/** Each game's header, registered with sample-days so artUrl draws it (16:9, as a store header would be). */
function cover(g: Game) {
  const id = `game-g-${slug(g.title)}`;
  const tone1 = tone(g.hue, 0.32, 0.09);
  addSampleArt({ id, title: g.title, tone: tone1, tone2: tone((g.hue + 150) % 360, 0.8, 0.12), w: 16, h: 9 });
  return { id, w: 460, h: 215, tone: tone1 };
}

// ---------- The days ----------

const DAYS = 730;
let cache: { today: string; rows: GameRow[] } | null = null;

function weightOn(g: Game, ago: number): number {
  if (ago > g.from || ago < g.until || ago > (CONNECTED[g.source] ?? Infinity)) return 0;
  let w = g.weight;
  // A new game gets played a lot at first, and fades towards its end.
  if (g.from - ago < 30) w *= 2.5;
  if (g.until && ago - g.until < 30) w *= 0.4;
  return w;
}

function rows(): GameRow[] {
  const t = today();
  if (cache?.today === t) return cache.rows;
  const out: GameRow[] = [];
  for (let ago = DAYS - 1; ago >= 0; ago--) {
    const date = addDays(t, -ago);
    const r = seeded(`games:${date}`);
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    const weekend = dow === 0 || dow === 6 || dow === 5;
    // Busy stretches of work: a quiet week now and then.
    const quietWeek = ago > 21 && seeded(`games-week:${addDays(date, -((dow + 6) % 7))}`)() < 0.12;
    // Today always has a game, so a week just begun still has something to show.
    if (ago > 0 && r() < (quietWeek ? 0.85 : weekend ? 0.12 : 0.38)) continue;
    const pool = GAMES.map((g) => ({ g, w: weightOn(g, ago) })).filter((x) => x.w > 0);
    if (!pool.length) continue;
    const total = pool.reduce((s, x) => s + x.w, 0);
    const sessions = weekend && r() > 0.45 ? 2 : 1;
    const used = new Set<string>();
    for (let s = 0; s < sessions; s++) {
      let pick = r() * total;
      const g = (pool.find((x) => (pick -= x.w) <= 0) ?? pool[0]).g;
      if (used.has(g.title)) continue;
      used.add(g.title);
      const minutes = Math.round(g.session * (0.5 + r()) * (weekend ? 1.6 : 1));
      out.push({ date, source: g.source, title: g.title, minutes: g.untimed ? null : minutes, art: cover(g) });
    }
  }
  cache = { today: t, rows: out };
  return out;
}

export async function sampleGames(period: string): Promise<GamesData> {
  return buildGames(empty ? [] : rows(), period, today(), { nameOf, fresh });
}

/** Every sample game's title, for sample Ask to spot one named in a question. */
export const sampleGameTitles = (): string[] => GAMES.map((g) => g.title);

export async function sampleGame(title: string): Promise<GameDetail | null> {
  return gameDetail(rows(), title, today(), nameOf, fresh);
}
