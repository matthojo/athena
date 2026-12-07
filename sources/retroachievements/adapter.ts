/**
 * RetroAchievements without MCP: a narrow, read-only adapter over its web API
 * (retroachievements.org/API), registered through sources/server.ts.
 *
 * Why not MCP: RetroAchievements runs no MCP server. The account is the
 * owner's web API key (auth_type "token", from their settings page) and their
 * username, kept as their profile address (checkAddress). Opening the account
 * reads their profile, which proves the key works and gives the ULID that
 * stays the same if they rename themselves. Only read endpoints are called:
 * API_GetUserProfile, API_GetUserRecentlyPlayedGames and
 * API_GetGameInfoAndUserProgress (for each game's total playtime).
 *
 * Time played only: RetroAchievements keeps the latest time each game was
 * played and a running total of playtime, in seconds. Athena never reads or
 * shows achievements, points or ranks, even where an answer carries them.
 *
 * The key travels in the query string, as RetroAchievements requires:
 * request URLs are never logged.
 */
import { RA_API_HOST, RA_HOSTS } from "./manifest";
import { chessUsername } from "../_shared/chess/chess";
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { arg, clean } from "#netlify/lib/connectors/tool-kit";
import type { DirectAccount, DirectAdapter } from "#netlify/lib/connectors/direct";
import {
  CURSOR_PROP,
  LifeApiError,
  WINDOW_PROPS,
  account,
  decodeCursor,
  encodeCursor,
  getJson,
  inWindow,
  lifeAccountProblem,
  lifeFailure,
  ownerZone,
  readOnly,
  when,
  windowOf,
  withItems,
  type LifeTool,
} from "#netlify/lib/connectors/lifelog-b-http";

export const RA_API_URL = `https://${RA_API_HOST}/API`;
/** Where the owner finds their web API key. */
export const RA_KEY_PAGE = "https://retroachievements.org/settings";

/** A username: letters and numbers, as RetroAchievements allows. */
const NAME = /^[A-Za-z0-9_]{2,32}$/;

/** The profile address Athena keeps, from a username or a retroachievements.org/user link. */
export function raAddress(raw: string): string {
  return `https://retroachievements.org/user/${chessUsername(raw, RA_HOSTS, /^\/user\//i, "RetroAchievements", NAME)}`;
}

/** The username in a kept address. */
export function raUsername(address: string): string {
  try {
    return new URL(raAddress(address)).pathname.split("/").pop()!;
  } catch (error) {
    throw new LifeApiError("retroachievements", 400, (error as Error).message, true);
  }
}

function refused(status: number): LifeApiError {
  if (status === 401 || status === 403) return new LifeApiError("retroachievements", 401, "RetroAchievements didn't accept the key. Copy it again from Settings on retroachievements.org, then paste it under Edit.", true);
  if (status === 404 || status === 422) return new LifeApiError("retroachievements", 404, "RetroAchievements can't find that username. Remove this account and add it again with the name you sign in with.", true);
  if (status === 429) return new LifeApiError("retroachievements", 429, "RetroAchievements is limiting how often Athena can ask right now. Try again in a few minutes.");
  if (status >= 500) return new LifeApiError("retroachievements", 503, "RetroAchievements is having trouble right now. Try again in a few minutes.");
  return new LifeApiError("retroachievements", status, `RetroAchievements refused that (${status})`);
}

export interface RaContext {
  get<T>(endpoint: string, params?: Record<string, string | number | undefined>): Promise<T>;
  /** The owner's ULID: their username can change, this can't. */
  user: string;
  tz: string;
}

/** One game in API_GetUserRecentlyPlayedGames. Achievement fields are there too; Athena ignores them. */
export interface RaRecentGame {
  GameID?: number;
  ConsoleName?: string;
  Title?: string;
  ImageIcon?: string;
  ImageBoxArt?: string;
  /** "2026-11-06 20:00:00", UTC. */
  LastPlayed?: string;
}

/** Pages of recently played games read at most for one window: 500 games. */
const MAX_PAGES = 10;
const PAGE = 50;
/** Playtime lookups at once. */
const PARALLEL = 4;

/** "2026-11-06 20:00:00" (UTC) as epoch ms. */
export function raTime(s: string | undefined): number | undefined {
  const m = s ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(s) : null;
  const ms = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
  return Number.isFinite(ms) ? ms : undefined;
}

/** RetroAchievements' stand-ins for a missing image ("No Screenshot Found", the blank icon): no art. */
const PLACEHOLDER = new Set(["000001", "000002"]);

/** A game's cover: its box art, else its icon, as the image's number ("046257"). */
export function raCover(g: Pick<RaRecentGame, "ImageBoxArt" | "ImageIcon">): string | undefined {
  for (const path of [g.ImageBoxArt, g.ImageIcon]) {
    const n = path ? /^\/Images\/(\d{1,9})\.png$/.exec(path)?.[1] : undefined;
    if (n && !PLACEHOLDER.has(n)) return n;
  }
  return undefined;
}

/**
 * The game's page, with its cover's number after #art= so Days can show the
 * cover without the owner's key (./art.ts). The page ignores the fragment.
 */
export function raGameLink(g: Pick<RaRecentGame, "GameID" | "ImageBoxArt" | "ImageIcon">): string | undefined {
  if (!g.GameID || !Number.isInteger(g.GameID) || g.GameID <= 0) return undefined;
  const cover = raCover(g);
  return `https://retroachievements.org/game/${g.GameID}${cover ? `#art=${cover}` : ""}`;
}

/** One page of games, most recently played first. */
const recentPage = (ctx: RaContext, offset: number, count = PAGE) => ctx.get<RaRecentGame[]>("API_GetUserRecentlyPlayedGames.php", { u: ctx.user, c: count, o: offset }).then((r) => (Array.isArray(r) ? r : []));

/** Games last played in a window, most recent first, reading pages until one ends before the window starts. */
async function playedIn(ctx: RaContext, w: { after?: number; before?: number }): Promise<RaRecentGame[]> {
  const out: RaRecentGame[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await recentPage(ctx, page * PAGE);
    for (const g of rows) {
      const at = raTime(g.LastPlayed);
      if (at !== undefined && inWindow(at, w)) out.push(g);
    }
    const oldest = raTime(rows.at(-1)?.LastPlayed);
    if (rows.length < PAGE || (w.after !== undefined && oldest !== undefined && oldest < w.after)) break;
  }
  return out;
}

/** The owner's total playtime in one game, in minutes; undefined when RetroAchievements has none. */
async function minutesIn(ctx: RaContext, gameId: number): Promise<number | undefined> {
  const r = await ctx.get<{ UserTotalPlaytime?: number }>("API_GetGameInfoAndUserProgress.php", { u: ctx.user, g: gameId });
  const s = r?.UserTotalPlaytime;
  return typeof s === "number" && Number.isFinite(s) && s > 0 ? Math.round(s / 60) : undefined;
}

/** Each game's total, a few at a time. */
async function withTotals(ctx: RaContext, games: RaRecentGame[]): Promise<Array<{ g: RaRecentGame; minutes?: number }>> {
  const out: Array<{ g: RaRecentGame; minutes?: number }> = games.map((g) => ({ g }));
  for (let i = 0; i < out.length; i += PARALLEL) {
    await Promise.all(
      out.slice(i, i + PARALLEL).map(async (x) => {
        if (x.g.GameID) x.minutes = await minutesIn(ctx, x.g.GameID);
      }),
    );
  }
  return out;
}

const hours = (min: number | undefined) => (min === undefined ? undefined : Math.round(min / 6) / 10);

function row(ctx: RaContext, x: { g: RaRecentGame; minutes?: number }) {
  const at = raTime(x.g.LastPlayed);
  const local = at === undefined ? undefined : when(at, ctx.tz);
  return clean({
    game: x.g.Title,
    console: x.g.ConsoleName,
    last_played_date: local?.date,
    last_played_time: local?.time,
    minutes_total: x.minutes,
    hours_total: hours(x.minutes),
    link: raGameLink(x.g),
  });
}

const NOTE = "RetroAchievements keeps a running total of time played in each game and the latest time it was played, not sessions.";

async function recentlyPlayed(ctx: RaContext, args: Record<string, unknown>) {
  const limit = arg.int(args, "limit", { min: 1, max: 50, fallback: 10 });
  const games = await recentPage(ctx, 0, limit);
  return withItems((await withTotals(ctx, games)).map((x) => row(ctx, x)), { note: NOTE });
}

/** Games last played in a window, most recent first; RetroAchievements only records the latest time each game was played. */
async function playedGames(ctx: RaContext, args: Record<string, unknown>) {
  const w = windowOf(args, ctx.tz);
  const limit = arg.int(args, "limit", { min: 1, max: 50, fallback: 25 });
  const offset = decodeCursor<number>("retroachievements:played", args.cursor) ?? 0;
  const played = await playedIn(ctx, w);
  const page = await withTotals(ctx, played.slice(offset, offset + limit));
  return withItems(
    page.map((x) => row(ctx, x)),
    { count: played.length, next_cursor: offset + limit < played.length ? encodeCursor("retroachievements:played", offset + limit) : undefined },
  );
}

export const RA_TOOLS: LifeTool<RaContext>[] = [
  {
    name: "recently_played",
    summary: "See what you played lately",
    description:
      "Games the owner played lately on RetroAchievements, most recent first: game, console, when last played (local date and time), total time played in it (minutes_total and hours_total) and a link to the game. RetroAchievements keeps running totals, not sessions. Never achievements.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 50 } } },
    annotations: readOnly,
    run: recentlyPlayed,
  },
  {
    name: "played_games",
    summary: "See when you last played",
    description:
      "The owner's RetroAchievements games last played in a window, most recent first: game, console, last played (local date and time), total time played (minutes_total and hours_total), link. RetroAchievements only records the latest time each game was played, so a game played on 3 and 6 November shows once, on the 6th. Filter with date (one local day) or after/before.",
    inputSchema: {
      type: "object",
      properties: {
        ...WINDOW_PROPS,
        limit: { type: "integer", minimum: 1, maximum: 50 },
        ...CURSOR_PROP,
      },
    },
    annotations: readOnly,
    run: playedGames,
  },
];

/** Open the account: the profile proves the key works and the username exists, and gives the ULID. */
export async function openRetroAchievements(connector: Connector, secrets: ConnectorSecrets, tz?: string): Promise<DirectAccount> {
  const username = raUsername(connector.url);
  const key = secrets.token?.trim();
  if (!key) throw new LifeApiError("retroachievements", 401, "Paste your RetroAchievements web API key under Edit.", true);
  const get = <T>(endpoint: string, params: Record<string, string | number | undefined> = {}): Promise<T> => {
    const url = new URL(`${RA_API_URL}/${endpoint}`);
    url.searchParams.set("y", key);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    return getJson<T>(url.toString(), {
      service: "retroachievements",
      hosts: [RA_API_HOST],
      refused,
      unreachable: "Couldn't reach RetroAchievements",
    });
  };
  const [profile, zone] = await Promise.all([get<{ User?: string; ULID?: string }>("API_GetUserProfile.php", { u: username }), tz ? Promise.resolve(tz) : ownerZone()]);
  if (!profile?.User) throw new LifeApiError("retroachievements", 404, "RetroAchievements can't find that username. Remove this account and add it again with the name you sign in with.", true);
  return account("retroachievements", RA_TOOLS, { get, user: profile.ULID || profile.User, tz: zone });
}

export const raAdapter: DirectAdapter = {
  id: "retroachievements",
  /** Your activity: read every hour without a model (activity-recent.ts). */
  handles: (c) => c.provider === "retroachievements" && c.auth_type === "token",
  tools: () => RA_TOOLS,
  serverInfo: () => ({ website_url: "https://retroachievements.org/" }),
  open: (connector, secrets) => openRetroAchievements(connector, secrets),
  checkAddress: raAddress,
  accountProblem: (e) => lifeAccountProblem("retroachievements", e),
  failure: (e) => lifeFailure("retroachievements", e),
};
