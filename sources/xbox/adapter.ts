/**
 * Xbox without MCP: a narrow, read-only adapter over the services the Xbox
 * app itself reads, registered through ./server.ts.
 *
 * Why these: Microsoft offers no public API for play history. Athena signs in
 * with the owner's own Microsoft app (./auth.ts) and reads two things, as the
 * Xbox app does for its own profile page: the title history (each game and
 * when it was last played, titlehub.xboxlive.com) and each game's minutes
 * played in total (userstats.xboxlive.com). Microsoft can change either
 * without notice. Achievements, friends, messages and everything else are
 * never asked for.
 *
 * Each game's cover is the title image the title history sends with it, on
 * Microsoft's image hosts (XBOX_COVER_HOSTS); Days keeps a copy (lib/art.ts).
 * Game names come in the owner's language (their Region answer).
 *
 * Like Steam, Xbox keeps totals, not sessions: one last-played time and one
 * total per game. ./recent.ts works out each day's minutes from the totals.
 *
 * The stats read is a POST (a batch query for many games at once); it reads
 * and changes nothing. Tokens and bodies are never logged.
 */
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
import { loadOwnerRegion } from "#lib/profile";
import { FALLBACK_LOCALE } from "#lib/region";
import { XBOX_COVER_HOSTS } from "./manifest";
import { XboxSession, exchangeXboxCode, xboxAuthorizationUrl, xboxRequest, type XboxIdentity } from "./auth";

export const TITLEHUB_URL = "https://titlehub.xboxlive.com";
export const USERSTATS_URL = "https://userstats.xboxlive.com";
const API_HOSTS = ["titlehub.xboxlive.com", "userstats.xboxlive.com"];
/** Games asked about in one stats request. */
const STATS_BATCH = 25;

function refused(status: number): LifeApiError {
  if (status === 401) return new LifeApiError("xbox", 401, "Xbox didn't accept the sign-in. Sign in again.", true);
  if (status === 403) return new LifeApiError("xbox", 403, "Xbox wouldn't share this account's play history. Sign in again with the account your gamertag is on.", true);
  if (status === 429) return new LifeApiError("xbox", 429, "Xbox is limiting how often Athena can ask right now. Try again in a few minutes.");
  if (status >= 500) return new LifeApiError("xbox", status, "Xbox is having trouble right now. Try again in a few minutes.");
  return new LifeApiError("xbox", status, `Xbox refused that (${status})`);
}

export interface XboxContext {
  /** A signed request to one of Xbox's own services; a 401 makes the Xbox tokens again, once. */
  request<T>(url: string, init: { method: "GET" | "POST"; headers?: Record<string, string>; body?: string }): Promise<T>;
  xuid: string;
  /** The owner's language for game names ("en-GB", "de-DE"): their Region answer's, else Athena's default. */
  language: string;
  tz: string;
}

/** A title in the title history, as titlehub gives it (trimmed to what's read). */
interface Title {
  titleId?: string;
  name?: string;
  type?: string;
  productId?: string;
  displayImage?: string;
  titleHistory?: { lastTimePlayed?: string };
  detail?: { availabilities?: Array<{ ProductId?: string }> };
}

interface Game {
  titleId: string;
  name: string;
  lastPlayed?: number;
  productId?: string;
  image?: string;
  minutes?: number;
}

const hours = (min: number | undefined): number | undefined => (typeof min === "number" ? Math.round(min / 6) / 10 : undefined);
const slug = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "-") || "game";

/** The game's page in the Microsoft Store on xbox.com, when the title history names its product. */
export const storeLink = (name: string, productId: string | undefined): string | undefined =>
  productId && /^[A-Z0-9]{12}$/i.test(productId) ? `https://www.xbox.com/games/store/${slug(name)}/${productId.toUpperCase()}` : undefined;

/**
 * A title's cover as an https address on Microsoft's image hosts, sized for Days' largest copy; undefined otherwise.
 * The title history often gives it as http, or with no scheme at all.
 */
export function coverOf(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:" || url.username || url.password || !XBOX_COVER_HOSTS.includes(url.hostname)) return undefined;
    if (url.hostname === "store-images.s-microsoft.com" && !url.searchParams.has("w")) url.searchParams.set("w", "800");
    return url.toString();
  } catch {
    return undefined;
  }
}

/** Every game in the title history, most recently played first. Apps (video, music, the store) are left out. */
async function titleHistory(ctx: XboxContext): Promise<Game[]> {
  const body = await ctx.request<{ titles?: Title[] }>(`${TITLEHUB_URL}/users/xuid(${ctx.xuid})/titles/titlehistory/decoration/detail?maxItems=500`, {
    method: "GET",
    headers: { "x-xbl-contract-version": "2", "Accept-Language": ctx.language },
  });
  const games: Game[] = [];
  for (const t of body.titles ?? []) {
    if (!t.titleId || !t.name || (t.type && t.type !== "Game")) continue;
    const ms = Date.parse(t.titleHistory?.lastTimePlayed ?? "");
    games.push({
      titleId: String(t.titleId),
      name: t.name,
      lastPlayed: Number.isFinite(ms) ? ms : undefined,
      productId: t.productId ?? t.detail?.availabilities?.find((a) => a.ProductId)?.ProductId,
      image: coverOf(t.displayImage),
    });
  }
  return games.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
}

/** Minutes played in total for each game asked about, by title ID. A game that keeps no such figure is left out. */
async function minutesPlayed(ctx: XboxContext, titleIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < titleIds.length; i += STATS_BATCH) {
    const ids = titleIds.slice(i, i + STATS_BATCH);
    const body = await ctx.request<{ statlistscollection?: Array<{ stats?: Array<{ titleid?: string; name?: string; value?: string | number }> }> }>(`${USERSTATS_URL}/batch`, {
      method: "POST",
      headers: { "x-xbl-contract-version": "2" },
      body: JSON.stringify({ arrangebyfield: "xuid", xuids: [ctx.xuid], stats: ids.map((titleId) => ({ name: "MinutesPlayed", titleId })) }),
    });
    for (const list of body.statlistscollection ?? []) {
      for (const s of list.stats ?? []) {
        const minutes = Number(s.value);
        if (s.name === "MinutesPlayed" && s.titleid && s.value !== undefined && s.value !== "" && Number.isFinite(minutes) && minutes >= 0) out.set(String(s.titleid), Math.round(minutes));
      }
    }
  }
  return out;
}

async function withMinutes(ctx: XboxContext, games: Game[]): Promise<Game[]> {
  const minutes = await minutesPlayed(ctx, games.map((g) => g.titleId));
  return games.map((g) => ({ ...g, minutes: minutes.get(g.titleId) }));
}

function row(g: Game, tz: string) {
  const at = g.lastPlayed ? when(g.lastPlayed, tz) : undefined;
  return clean({
    game: g.name,
    title_id: g.titleId,
    last_played_date: at?.date,
    last_played_time: at?.time,
    minutes_total: g.minutes,
    hours_total: hours(g.minutes),
    link: storeLink(g.name, g.productId),
    image: g.image,
  });
}

async function recentlyPlayed(ctx: XboxContext, args: Record<string, unknown>) {
  const limit = arg.int(args, "limit", { min: 1, max: 50, fallback: 10 });
  const games = await withMinutes(ctx, (await titleHistory(ctx)).filter((g) => g.lastPlayed).slice(0, limit));
  return withItems(
    games.map((g) => row(g, ctx.tz)),
    { note: "Xbox keeps totals, not sessions: minutes_total is every minute played, ever." },
  );
}

/** Games last played in a window, most recent first; Xbox only records the latest time each game was played. */
async function playedGames(ctx: XboxContext, args: Record<string, unknown>) {
  const w = windowOf(args, ctx.tz);
  const limit = arg.int(args, "limit", { min: 1, max: 100, fallback: 50 });
  const offset = decodeCursor<number>("xbox:played", args.cursor) ?? 0;
  const all = await titleHistory(ctx);
  const played = all.filter((g) => g.lastPlayed && inWindow(g.lastPlayed, w));
  const page = await withMinutes(ctx, played.slice(offset, offset + limit));
  return withItems(
    page.map((g) => row(g, ctx.tz)),
    {
      count: played.length,
      games_played_ever: all.length,
      next_cursor: offset + limit < played.length ? encodeCursor("xbox:played", offset + limit) : undefined,
    },
  );
}

export const XBOX_TOOLS: LifeTool<XboxContext>[] = [
  {
    name: "recently_played",
    summary: "See what you played lately",
    description:
      "The games the owner played most recently on Xbox (consoles, PC and cloud, on this gamertag): game, when last played (local date and time), minutes and hours played in total, a link to the game on xbox.com and its cover image when known. Xbox keeps totals, not sessions. Optional limit (default 10).",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 50 } } },
    annotations: readOnly,
    run: recentlyPlayed,
  },
  {
    name: "played_games",
    summary: "See when you last played",
    description:
      "The owner's Xbox games last played in a window, most recent first: game, last played (local date and time), minutes and hours played in total, xbox.com link, cover image. Xbox only records the latest time each game was played, so a game played on 3 and 6 November shows once, on the 6th. Filter with date (one local day) or after/before.",
    inputSchema: {
      type: "object",
      properties: {
        ...WINDOW_PROPS,
        limit: { type: "integer", minimum: 1, maximum: 100 },
        ...CURSOR_PROP,
      },
    },
    annotations: readOnly,
    run: playedGames,
  },
];

/** Open the account: make the Xbox tokens, which proves the sign-in works and that the account has a gamertag. */
export async function openXbox(connector: Pick<Connector, "id">, secrets: ConnectorSecrets, tz?: string, language?: string): Promise<DirectAccount> {
  if (!secrets.tokens) throw new LifeApiError("xbox", 401, "Not signed in yet", true);
  const session = new XboxSession(connector, secrets);
  const [first, zone, region] = await Promise.all([session.xbox(), tz ? Promise.resolve(tz) : ownerZone(), language ? Promise.resolve(null) : loadOwnerRegion().catch(() => null)]);
  const send = <T>(id: XboxIdentity, url: string, init: { method: "GET" | "POST"; headers?: Record<string, string>; body?: string }) =>
    xboxRequest<T>(url, { ...init, hosts: API_HOSTS, headers: { ...init.headers, Authorization: id.authorization } }, refused);
  const ctx: XboxContext = {
    async request<T>(url: string, init: { method: "GET" | "POST"; headers?: Record<string, string>; body?: string }): Promise<T> {
      try {
        return await send<T>(await session.xbox(), url, init);
      } catch (error) {
        if (!(error instanceof LifeApiError) || error.status !== 401) throw error;
        return send<T>(await session.xbox(true), url, init);
      }
    },
    xuid: first.xuid,
    language: language ?? region?.language ?? FALLBACK_LOCALE,
    tz: zone,
  };
  return account("xbox", XBOX_TOOLS, ctx);
}

export const xboxAdapter: DirectAdapter = {
  id: "xbox",
  handles: (c) => c.provider === "xbox" && c.auth_type === "oauth",
  tools: () => XBOX_TOOLS,
  serverInfo: () => ({ website_url: "https://www.xbox.com/play" }),
  open: (connector, secrets) => openXbox(connector, secrets),
  authorizationUrl: xboxAuthorizationUrl,
  exchangeCode: exchangeXboxCode,
  accountProblem: (e) => lifeAccountProblem("xbox", e),
  failure: (e) => lifeFailure("xbox", e),
};
