/**
 * Nintendo Switch: minutes per game per day, read the way Nintendo Switch Parental Controls reads them, with App
 * sign-in (lib/sources/app-sign-in.ts). Nintendo has no developer API for play history.
 *
 * Signing in: start() makes a sign-in link with a new one-time proof (PKCE) each time; Athena's server keeps the proof
 * sealed until the link comes back. The owner signs in on Nintendo's page and copies the link on "Select this person".
 * exchange() checks it's the link from that sign-in and swaps its code, with the proof, for a session token, which lasts until Nintendo ends it, and
 * refresh() swaps the session token for a short-lived ID token, the bearer the Parental Controls service takes.
 *
 * Reading: the consoles linked to Parental Controls, each one's daily summaries (minutes per player per game, recent days
 * only, dated in the owner's time zone), and its settings, which carry each game's name and cover. Minutes add
 * up across consoles and the players the owner counts (the account's page lists them; the ones switched off are kept
 * in the account's `scope`). Players' nicknames are never read into a tool's answer: only the account's page shows
 * them. Only GETs, and nothing that changes a setting. With no console linked there is no play time at all: opening
 * the account says so in the owner's words (NO_CONSOLE), and the account's page shows it with Check again.
 *
 * Tokens and the pasted link are never logged.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { zonedToday, addDays } from "#lib/dates";
import { AppSignInPasteError, SignInAgain, type AppSignIn, type AppSignInTokens } from "#lib/sources/app-sign-in";
import { arg, clean } from "#netlify/lib/connectors/tool-kit";
import type { DirectAccount, DirectAdapter } from "#netlify/lib/connectors/direct";
import {
  CURSOR_PROP,
  LifeApiError,
  WINDOW_PROPS,
  account,
  decodeCursor,
  encodeCursor,
  lifeAccountProblem,
  lifeFailure,
  lifeRetryWaits,
  ownerZone,
  readOnly,
  when,
  windowOf,
  withItems,
  type LifeTool,
} from "#netlify/lib/connectors/lifelog-b-http";
import manifest, { NINTENDO_CLIENT_ID, NINTENDO_COVER_HOSTS, NINTENDO_REDIRECT, NO_CONSOLE, nintendoSignInLink } from "./manifest";

export const NINTENDO_ACCOUNTS = "https://accounts.nintendo.com/connect/1.0.0/api";
export const MOON_URL = "https://app.lp1.znma.srv.nintendo.net";
const SERVICE = "nintendo-switch" as const;
const LABEL = "Nintendo";

export const DAYS_NOTE = "Nintendo only keeps recent days of play time. Minutes add up across consoles and the players the owner counts.";

// ---------- Signing in ----------

/** What the owner pasted, read for the code and the sign-in it's from. Throws AppSignInPasteError saying what to paste instead. */
export function sessionCodeOf(pasted: string): { code: string; state?: string } {
  const text = pasted.trim();
  if (/^https?:\/\//i.test(text)) {
    throw new AppSignInPasteError("That's the address of Nintendo's page. Copy the link on “Select this person” instead: press and hold it, or right-click it.");
  }
  if (!text.toLowerCase().startsWith(NINTENDO_REDIRECT)) {
    throw new AppSignInPasteError("That isn't the link from “Select this person”. It starts with npf, followed by numbers and letters.");
  }
  const params = new URLSearchParams(text.slice(text.indexOf("#") + 1 || text.length));
  const code = params.get("session_token_code");
  if (!code || !/^[A-Za-z0-9._-]{20,}$/.test(code)) throw new AppSignInPasteError("That link is cut short. Copy it again, all of it, and paste it here.");
  return { code, state: params.get("state") ?? undefined };
}

/** POST to Nintendo's accounts service; the body parsed, or null when it isn't JSON. */
async function post(path: string, body: { form?: Record<string, string>; json?: Record<string, string> }): Promise<{ status: number; body: Record<string, unknown> | null }> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${NINTENDO_ACCOUNTS}${path}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": body.form ? "application/x-www-form-urlencoded" : "application/json",
        },
        body: body.form ? new URLSearchParams(body.form).toString() : JSON.stringify(body.json),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      if (attempt < lifeRetryWaits.ms.length) {
        await new Promise((r) => setTimeout(r, lifeRetryWaits.ms[attempt]));
        continue;
      }
      throw new LifeApiError(SERVICE, 503, "Couldn't reach Nintendo. Try again in a few minutes.");
    }
    const text = await res.text().catch(() => "");
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text.length <= 64_000 ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < lifeRetryWaits.ms.length) {
      await new Promise((r) => setTimeout(r, lifeRetryWaits.ms[attempt]));
      continue;
    }
    if (res.status >= 500) throw new LifeApiError(SERVICE, res.status, "Nintendo is having trouble right now. Try again in a few minutes.");
    if (res.status === 429) throw new LifeApiError(SERVICE, 429, "Nintendo is limiting how often Athena can ask. Try again in a few minutes.");
    return { status: res.status, body: parsed };
  }
}

/** A short-lived ID token for Parental Controls, from the session token. */
async function idToken(sessionToken: string): Promise<AppSignInTokens> {
  const r = await post("/token", {
    json: { client_id: NINTENDO_CLIENT_ID, session_token: sessionToken, grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer-session-token" },
  });
  const token = r.body?.id_token;
  if (r.status !== 200 || typeof token !== "string" || !token) throw new SignInAgain();
  const life = Number(r.body?.expires_in);
  return {
    access_token: token,
    ...(Number.isFinite(life) && life > 0 ? { access_ends_at: Date.now() + life * 1000 } : {}),
    refresh_token: sessionToken,
  };
}

/** Started again from here: a link from an earlier sign-in, or none started. */
const START_AGAIN = "That link is from an earlier sign-in. Open Nintendo's page from here again, then copy the new link.";

export const nintendoSignIn: AppSignIn = {
  start() {
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(24).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    return { url: nintendoSignInLink(challenge, state), keep: { verifier, state } };
  },
  async exchange(pasted, kept) {
    const { code, state } = sessionCodeOf(pasted);
    if (!kept?.verifier || (kept.state && state !== kept.state)) throw new AppSignInPasteError(START_AGAIN);
    const r = await post("/session_token", { form: { client_id: NINTENDO_CLIENT_ID, session_token_code: code, session_token_code_verifier: kept.verifier } });
    const session = r.body?.session_token;
    if (r.status !== 200 || typeof session !== "string" || !session) {
      throw new SignInAgain("Nintendo didn't accept that link. Open Nintendo's page from here again and paste the new link straight away.");
    }
    return idToken(session);
  },
  async refresh(t) {
    if (!t.refresh_token) throw new SignInAgain();
    return idToken(t.refresh_token);
  },
};

// ---------- Reading ----------

interface Device {
  deviceId?: string;
  platformGeneration?: string;
}
interface PlayedGame {
  applicationId?: string;
  playingTime?: number;
  meta?: { applicationId?: string; title?: string; imageUri?: unknown };
}
interface DailySummary {
  date?: string;
  players?: Array<{ profile?: { playerId?: string; nickname?: string }; playedGames?: PlayedGame[] }>;
}
interface Setting {
  parentalControlSetting?: { whitelistedApplicationList?: Listed[] };
}
interface Listed {
  applicationId?: string;
  title?: string;
  imageUri?: unknown;
}

export interface NintendoContext {
  get<T>(path: string, params?: Record<string, string>): Promise<T>;
  tz: string;
  /** Today, in the owner's zone. */
  today(): string;
  /** The consoles linked to Parental Controls, read once when the account opens. */
  devices?: Device[];
  /** Players the owner doesn't count, by Nintendo's player id. */
  off?: ReadonlySet<string>;
}

/** The players the owner switched off, as the account's `scope` keeps them: Nintendo's player ids, space-separated. */
export const playersOff = (scope: string | null | undefined): Set<string> => new Set((scope ?? "").split(/\s+/).filter((id) => /^[\w-]{1,100}$/.test(id)));

/** The consoles linked to Parental Controls, with an id. */
async function linkedDevices(ctx: NintendoContext): Promise<Device[]> {
  if (ctx.devices) return ctx.devices;
  const owned = await ctx.get<{ ownedDevices?: Device[] }>("/v2/actions/user/fetchOwnedDevices");
  return (owned.ownedDevices ?? []).filter((d) => typeof d.deviceId === "string" && d.deviceId);
}

/** No console linked: Nintendo keeps no play time, and the owner has something to do in Nintendo's app. */
const noConsole = () => new LifeApiError(SERVICE, 409, NO_CONSOLE, true);

/** "Switch", "Switch 2": what the console is, never the name it was given. */
export const consoleName = (generation: string | undefined) => (generation === "P01" ? "Switch 2" : "Switch");

/** A cover's address: https on Nintendo's own image host only, the largest size Nintendo sends. */
export function coverOf(image: unknown): string | undefined {
  const pick = (v: unknown) => {
    if (typeof v !== "string") return undefined;
    try {
      const u = new URL(v);
      return u.protocol === "https:" && NINTENDO_COVER_HOSTS.includes(u.hostname) && !u.username && !u.password ? u.href : undefined;
    } catch {
      return undefined;
    }
  };
  if (typeof image === "string") return pick(image);
  if (!image || typeof image !== "object") return undefined;
  const o = image as Record<string, unknown>;
  return pick(o.large) ?? pick(o.extraLarge) ?? pick(o.medium) ?? pick(o.small);
}

/** One game on one day, every console and player added up. */
export interface DayGame {
  date: string;
  application_id: string;
  game?: string;
  minutes: number;
  consoles: string[];
  cover?: string;
}

/** Every game played on every day Nintendo keeps, by the players the owner counts: newest day first, most played first. */
export async function playedDays(ctx: NintendoContext): Promise<DayGame[]> {
  const devices = await linkedDevices(ctx);
  if (!devices.length) throw noConsole();
  const byKey = new Map<string, DayGame>();
  await Promise.all(
    devices.map(async (d) => {
      const [daily, setting] = await Promise.all([
        ctx.get<{ dailySummaries?: DailySummary[] }>("/v2/actions/playSummary/fetchDailySummaries", { deviceId: d.deviceId! }),
        ctx
          .get<Setting>("/v2/actions/parentalControlSetting/fetchParentalControlSetting", { deviceId: d.deviceId! })
          .catch((error): Setting => {
            // Names and covers are a nicety: minutes still count without them, unless the sign-in itself is over.
            if (error instanceof LifeApiError && error.owner) throw error;
            return {};
          }),
      ]);
      const listed = new Map((setting.parentalControlSetting?.whitelistedApplicationList ?? []).map((a) => [a.applicationId, a]));
      const name = consoleName(d.platformGeneration);
      for (const day of daily.dailySummaries ?? []) {
        if (typeof day.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue;
        for (const player of day.players ?? []) {
          const who = player.profile?.playerId;
          if (who && ctx.off?.has(who)) continue;
          for (const g of player.playedGames ?? []) {
            const id = g.applicationId ?? g.meta?.applicationId;
            const minutes = typeof g.playingTime === "number" && Number.isFinite(g.playingTime) ? Math.max(0, Math.round(g.playingTime)) : 0;
            if (!id || !minutes) continue;
            const key = `${day.date}\u0000${id}`;
            const known = listed.get(id);
            const row = byKey.get(key) ?? { date: day.date, application_id: id, minutes: 0, consoles: [] };
            row.minutes += minutes;
            row.game ??= g.meta?.title ?? known?.title;
            row.cover ??= coverOf(g.meta?.imageUri) ?? coverOf(known?.imageUri);
            if (!row.consoles.includes(name)) row.consoles.push(name);
            byKey.set(key, row);
          }
        }
      }
    }),
  );
  return [...byKey.values()].sort((a, b) => (a.date === b.date ? b.minutes - a.minutes : a.date < b.date ? 1 : -1));
}

/** "Switch", "Switch 2", "Switch and Switch 2". */
const consolesWord = (c: string[]) => [...c].sort().join(" and ");

const row = (g: DayGame) => clean({ date: g.date, game: g.game, minutes: g.minutes, console: consolesWord(g.consoles), cover: g.cover, application_id: g.application_id });

/** The window as local days, first and last inclusive. */
function daysOf(args: Record<string, unknown>, tz: string): { first?: string; last?: string } {
  const w = windowOf(args, tz);
  return {
    first: w.after === undefined ? undefined : when(w.after, tz).date,
    last: w.before === undefined ? undefined : when(w.before - 1, tz).date,
  };
}

async function playedGames(ctx: NintendoContext, args: Record<string, unknown>) {
  const { first, last } = daysOf(args, ctx.tz);
  const limit = arg.int(args, "limit", { min: 1, max: 200, fallback: 100 });
  const offset = decodeCursor<number>("nintendo:played", args.cursor) ?? 0;
  const all = await playedDays(ctx);
  const inside = all.filter((g) => (!first || g.date >= first) && (!last || g.date <= last));
  return withItems(inside.slice(offset, offset + limit).map(row), {
    count: inside.length,
    minutes: inside.reduce((sum, g) => sum + g.minutes, 0),
    next_cursor: offset + limit < inside.length ? encodeCursor("nintendo:played", offset + limit) : undefined,
    note: DAYS_NOTE,
  });
}

async function recentlyPlayed(ctx: NintendoContext) {
  const all = await playedDays(ctx);
  const from = addDays(ctx.today(), -13);
  const games = new Map<string, { game?: string; minutes: number; days: number; last: string; consoles: string[]; cover?: string }>();
  for (const g of all.filter((x) => x.date >= from)) {
    const was = games.get(g.application_id) ?? { game: g.game, minutes: 0, days: 0, last: g.date, consoles: [], cover: g.cover };
    was.minutes += g.minutes;
    was.days += 1;
    if (g.date > was.last) was.last = g.date;
    for (const c of g.consoles) if (!was.consoles.includes(c)) was.consoles.push(c);
    was.game ??= g.game;
    was.cover ??= g.cover;
    games.set(g.application_id, was);
  }
  const items = [...games.values()]
    .sort((a, b) => b.minutes - a.minutes)
    .map((g) => clean({ game: g.game, minutes_last_2_weeks: g.minutes, days_played: g.days, last_played_date: g.last, console: consolesWord(g.consoles), cover: g.cover }));
  return withItems(items, { minutes_last_2_weeks: items.reduce((sum, g) => sum + (g.minutes_last_2_weeks as number), 0), note: DAYS_NOTE });
}

export const NINTENDO_TOOLS: LifeTool<NintendoContext>[] = [
  {
    name: "recently_played",
    summary: "See what you played lately",
    description:
      "Games the owner played on Nintendo Switch or Switch 2 in the last two weeks, most played first: game, minutes in those two weeks, days played, last day played, console, cover image. Minutes add up across consoles and the players the owner counts.",
    inputSchema: { type: "object", properties: {} },
    annotations: readOnly,
    run: (ctx) => recentlyPlayed(ctx),
  },
  {
    name: "played_games",
    summary: "See how long you played each day",
    description:
      "Minutes played per game per day on Nintendo Switch or Switch 2, newest day first: date (the owner's local day), game, minutes, console, cover image, plus the window's total minutes. Filter with date (one local day) or after/before. Nintendo only keeps recent days.",
    inputSchema: { type: "object", properties: { ...WINDOW_PROPS, limit: { type: "integer", minimum: 1, maximum: 200 }, ...CURSOR_PROP } },
    annotations: readOnly,
    run: playedGames,
  },
];

/** One of Nintendo's players on the account, for the account's page only: never a tool's answer. */
export interface NintendoPlayer {
  id: string;
  name: string;
}

/** Every player Nintendo's recent days name, across consoles, by name. */
export async function nintendoPlayers(ctx: NintendoContext): Promise<NintendoPlayer[]> {
  const devices = await linkedDevices(ctx);
  if (!devices.length) throw noConsole();
  const found = new Map<string, string>();
  await Promise.all(
    devices.map(async (d) => {
      const daily = await ctx.get<{ dailySummaries?: DailySummary[] }>("/v2/actions/playSummary/fetchDailySummaries", { deviceId: d.deviceId! });
      for (const day of daily.dailySummaries ?? []) {
        for (const p of day.players ?? []) {
          const id = p.profile?.playerId;
          if (id && /^[\w-]{1,100}$/.test(id) && !found.has(id)) found.set(id, (p.profile?.nickname ?? "").trim().slice(0, 40));
        }
      }
    }),
  );
  return [...found].map(([id, name]) => ({ id, name: name || "A player" })).sort((a, b) => a.name.localeCompare(b.name));
}

function refused(status: number, body: unknown): LifeApiError {
  if (status === 401 || status === 403) return new LifeApiError(SERVICE, 401, "Nintendo refused the sign-in.", true);
  if (status === 404) return new LifeApiError(SERVICE, 404, "Nintendo couldn't find that console. It may have been unlinked from Parental Controls.");
  if (status === 429) return new LifeApiError(SERVICE, 429, "Nintendo is limiting how often Athena can ask. Try again in a few minutes.");
  if (status >= 500) return new LifeApiError(SERVICE, status, "Nintendo is having trouble right now. Try again in a few minutes.");
  const detail = body && typeof body === "object" && typeof (body as { detail?: unknown }).detail === "string" ? (body as { detail: string }).detail.slice(0, 200) : "";
  return new LifeApiError(SERVICE, status, `Nintendo refused that (${status})${detail ? `: ${detail}` : ""}`);
}

/** The headers the Parental Controls app sends. */
const moonHeaders = (tz: string): Record<string, string> => ({
  "User-Agent": "moon_ANDROID/2.7.0 (com.nintendo.znma; build:740; ANDROID 34)",
  "X-Moon-App-Id": "com.nintendo.znma",
  "X-Moon-Os": "ANDROID",
  "X-Moon-Os-Version": "34",
  "X-Moon-Model": "Pixel 4 XL",
  "X-Moon-App-Display-Version": "2.7.0",
  "X-Moon-App-Internal-Version": "740",
  "X-Moon-TimeZone": tz,
  "X-Moon-Os-Language": "en-GB",
  "X-Moon-App-Language": "en-GB",
});

/**
 * Open the account: the sign-in, refreshed when it's needed, and the consoles linked to Parental Controls (one read,
 * which proves the sign-in works). None linked is the owner's to fix in Nintendo's app: NO_CONSOLE, as written.
 */
export async function openNintendo(connector: Connector, secrets: ConnectorSecrets, tz?: string): Promise<DirectAccount & { players(): Promise<NintendoPlayer[]> }> {
  const zone = tz ?? (await ownerZone());
  // Loaded here: app-sign-in.ts reads every source's server, this one included.
  const { AppSignInSession } = await import("#netlify/lib/connectors/app-sign-in");
  const session = new AppSignInSession(SERVICE, manifest.label, nintendoSignIn, connector, secrets);
  session.tokens; // No sign-in stored: Sign in again, before any read.
  const headers = moonHeaders(zone);
  const ctx: NintendoContext = {
    tz: zone,
    off: playersOff(connector.scope),
    today: () => zonedToday(new Date(), zone),
    get: <T>(path: string, params: Record<string, string> = {}) => {
      const url = new URL(`${MOON_URL}${path}`);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      return session.get<T>(url.toString(), { service: SERVICE, hosts: [new URL(MOON_URL).hostname], headers, refused, unreachable: `Couldn't reach ${LABEL}`, redirect: "error" });
    },
  };
  ctx.devices = await linkedDevices(ctx);
  if (!ctx.devices.length) throw noConsole();
  return { ...account(SERVICE, NINTENDO_TOOLS, ctx), players: () => nintendoPlayers(ctx) };
}

export const adapter: DirectAdapter = {
  id: manifest.id,
  handles: (c) => c.provider === manifest.id && c.auth_type === "token",
  tools: () => NINTENDO_TOOLS,
  serverInfo: () => ({ website_url: "https://www.nintendo.com/switch/parental-controls/" }),
  appSignIn: nintendoSignIn,
  open: (connector, secrets) => openNintendo(connector, secrets),
  accountProblem: (e) => lifeAccountProblem(SERVICE, e),
  failure: (e) => lifeFailure(SERVICE, e),
};
