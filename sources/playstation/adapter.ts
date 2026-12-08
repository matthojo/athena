/**
 * PlayStation without MCP: a narrow, read-only adapter over the routes the PlayStation App uses, signed in with App
 * sign-in (lib/sources/app-sign-in.ts), registered in direct.ts.
 *
 * Why this way: Sony has no developer API for people's own play history. The owner signs in at playstation.com, copies
 * the code Sony's page shows (the "npsso"), and pastes it. Athena swaps it for the App's own tokens at
 * ca.account.sony.com and keeps those, sealed; the code itself is never stored. The sign-in lasts about two months.
 * The open-source psn-api project (MIT) documents these routes.
 *
 * Only one read route is called: the games the owner played (gamelist), PS4 and PS5. Never trophies, friends,
 * messages or the profile. Sony keeps a running total of time per game, not sessions: the hourly check
 * (./recent.ts) works out each day's minutes from it, as Steam's does.
 *
 * Tokens, the pasted code and request URLs are never logged.
 */
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { AppSignInPasteError, SignInAgain, type AppSignIn, type AppSignInTokens } from "#lib/sources/app-sign-in";
import { arg, clean } from "#netlify/lib/connectors/tool-kit";
import type { DirectAccount, DirectAdapter } from "#netlify/lib/connectors/direct";
import { bodyUpTo } from "#netlify/lib/body-limit";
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
  lifeRetryWaits,
  ownerZone,
  readOnly,
  when,
  windowOf,
  withItems,
  type GetOptions,
  type LifeTool,
} from "#netlify/lib/connectors/lifelog-b-http";
import { PLAYSTATION_COVER_HOSTS } from "./manifest";

const SERVICE = "playstation";
const LABEL = "PlayStation";

// ---------- Signing in ----------

/** Sony's sign-in service, as the PlayStation App calls it. */
const SONY_AUTH = "https://ca.account.sony.com/api/authz/v3/oauth";
/** The PlayStation App's own client, as psn-api documents it: public, the same in every copy of the App. */
const APP_CLIENT_ID = "09515159-7237-4370-9b40-3806e67c0891";
const APP_CLIENT_PASS = "ucPjka5tntB2KqsP"; // gitleaks:allow (the PlayStation App's public client, not a secret of anyone's)
const APP_REDIRECT = "com.scee.psxandroid.scecompcall://redirect";
const APP_SCOPE = "psn:mobile.v2.core psn:clientapp";
const TIMEOUT_MS = 30_000;
const MAX_TOKEN_BYTES = 64 * 1024;

const NOT_ACCEPTED = "Sony didn't accept that code. Open Sony's code page again, copy the new code and paste it here.";
const TROUBLE = "PlayStation is having trouble right now. Try again in a few minutes.";
const UNREACHABLE = "Couldn't reach PlayStation. Try again in a few minutes.";

/**
 * The code from what the owner pasted: the code alone, or the whole line Sony's page shows ({"npsso":"…"}).
 * Throws AppSignInPasteError, in the owner's words, for anything else.
 */
export function npssoOf(pasted: string): string {
  const text = pasted.trim();
  if (/^https?:\/\//i.test(text)) throw new AppSignInPasteError("That's the page's address. Open it in the browser you signed in with, then copy the code it shows.");
  const inLine = /"npsso"\s*:\s*"([^"]*)"/i.exec(text)?.[1]?.trim();
  if (!inLine && /error/i.test(text)) throw new AppSignInPasteError("Sony's page showed an error, not a code. Sign in at playstation.com first, then open the code page again.");
  const code = inLine ?? text;
  if (!/^[A-Za-z0-9]{32,128}$/.test(code)) throw new AppSignInPasteError("That isn't the code. On Sony's code page, copy the 64 letters and numbers after “npsso”.");
  return code;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A request to Sony's sign-in service, with the retries every other read has for dropped connections, 429 and 5xx. */
async function sonyAuth(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      if (attempt < lifeRetryWaits.ms.length) {
        await sleep(lifeRetryWaits.ms[attempt]);
        continue;
      }
      throw new LifeApiError(SERVICE, 503, UNREACHABLE);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < lifeRetryWaits.ms.length) {
      await res.body?.cancel().catch(() => undefined);
      await sleep(lifeRetryWaits.ms[attempt]);
      continue;
    }
    if (res.status === 429 || res.status >= 500) throw new LifeApiError(SERVICE, res.status, TROUBLE);
    return res;
  }
}

/** The code swapped for a one-time sign-in code: Sony answers with a redirect to the App, carrying it. */
async function appCodeFor(npsso: string): Promise<string> {
  const query = new URLSearchParams({ access_type: "offline", client_id: APP_CLIENT_ID, redirect_uri: APP_REDIRECT, response_type: "code", scope: APP_SCOPE });
  const res = await sonyAuth(`${SONY_AUTH}/authorize?${query}`, { method: "GET", headers: { Cookie: `npsso=${npsso}` }, redirect: "manual" });
  await res.body?.cancel().catch(() => undefined);
  const location = res.headers.get("location") ?? "";
  const code = /[?&]code=([^&#]+)/.exec(location)?.[1];
  // Sony sends the App an error instead (login_required) when the code has run out or was never right.
  if (!code) throw new SignInAgain(NOT_ACCEPTED);
  return decodeURIComponent(code);
}

/** The App's token endpoint: a sign-in code or a refresh token, swapped for tokens. Refused means sign in again. */
async function appTokens(params: Record<string, string>, refused: string, now = Date.now()): Promise<AppSignInTokens> {
  const basic = Buffer.from(`${APP_CLIENT_ID}:${APP_CLIENT_PASS}`).toString("base64");
  const res = await sonyAuth(`${SONY_AUTH}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", Authorization: `Basic ${basic}` },
    body: new URLSearchParams({ ...params, token_format: "jwt" }).toString(),
    redirect: "error",
  });
  const bytes = await bodyUpTo(res, MAX_TOKEN_BYTES).catch(() => null);
  let body: Record<string, unknown> | null = null;
  try {
    body = bytes ? (JSON.parse(bytes.toString("utf8")) as Record<string, unknown>) : null;
  } catch {
    body = null;
  }
  if (!res.ok || typeof body?.access_token !== "string" || !body.access_token) throw new SignInAgain(refused);
  const seconds = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : Number(v) > 0 ? Number(v) : undefined);
  const access = seconds(body.expires_in);
  const signIn = seconds(body.refresh_token_expires_in);
  return {
    access_token: body.access_token,
    ...(access ? { access_ends_at: now + access * 1000 } : {}),
    ...(typeof body.refresh_token === "string" && body.refresh_token ? { refresh_token: body.refresh_token } : {}),
    // Sony says how long the sign-in has left with every answer: its own end wins over the manifest's two months.
    ...(signIn ? { sign_in_ends_at: now + signIn * 1000 } : {}),
  };
}

/** App sign-in's contract (lib/sources/app-sign-in.ts) for PlayStation. */
export const playstationSignIn: AppSignIn = {
  async exchange(pasted) {
    const code = await appCodeFor(npssoOf(pasted));
    return appTokens({ code, redirect_uri: APP_REDIRECT, grant_type: "authorization_code" }, NOT_ACCEPTED);
  },
  async refresh(tokens) {
    if (!tokens.refresh_token) throw new SignInAgain();
    return appTokens({ refresh_token: tokens.refresh_token, grant_type: "refresh_token", scope: APP_SCOPE }, "");
  },
};

// ---------- Reading ----------

/** The games the owner played, as the PlayStation App lists them: PS4 and PS5, newest first. */
const PLAYED = "https://m.np.playstation.com/api/gamelist/v2/users/me/titles";
const CATEGORIES = "ps4_game,ps5_native_game";
const PAGE = 100;
const MAX_PAGES = 20;

/** One game as Sony sends it (only the fields Athena reads). */
export interface PsTitle {
  titleId?: string;
  name?: string;
  localizedName?: string;
  imageUrl?: string;
  localizedImageUrl?: string;
  category?: string;
  concept?: { id?: number };
  firstPlayedDateTime?: string;
  lastPlayedDateTime?: string;
  playDuration?: string;
}

interface PsPage {
  titles?: PsTitle[];
  nextOffset?: number;
  totalItemCount?: number;
}

/** Sony's refusal of a read. `again` is what the account says when the owner has to sign in again. */
const refusedWith = (again: string) => (status: number): LifeApiError => {
  if (status === 401) return new LifeApiError(SERVICE, 401, again);
  if (status === 403) return new LifeApiError(SERVICE, 403, again, true);
  if (status === 429) return new LifeApiError(SERVICE, 429, "PlayStation is limiting how often Athena can ask right now. Try again in a few minutes.");
  if (status >= 500) return new LifeApiError(SERVICE, status, TROUBLE);
  return new LifeApiError(SERVICE, status, `PlayStation refused that (${status})`);
};

/** "PT228H56M33S" (and "P1DT2H") as whole minutes; undefined when it isn't a duration. */
export function durationMinutes(iso: string | undefined): number | undefined {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso ?? "");
  if (!m || !m.slice(1).some(Boolean)) return undefined;
  const seconds = Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
  return Math.round(seconds / 60);
}

/** "PS5", "PS4", or undefined for anything else. */
export const platformOf = (category: string | undefined): string | undefined => (category === "ps5_native_game" ? "PS5" : category === "ps4_game" ? "PS4" : undefined);

/** The game's name without the ™ and ® Sony keeps in it. */
const nameOf = (t: PsTitle): string | undefined => (t.localizedName || t.name)?.replace(/[™®©]/g, "").replace(/\s+/g, " ").trim() || undefined;

/** The cover Sony sends with the game: only its own image host, over https. */
export function coverOf(t: PsTitle): string | undefined {
  for (const raw of [t.localizedImageUrl, t.imageUrl]) {
    try {
      const u = new URL(raw ?? "");
      if (u.protocol === "https:" && PLAYSTATION_COVER_HOSTS.includes(u.hostname) && !u.username && !u.password) return u.href;
    } catch {
      // not an address
    }
  }
  return undefined;
}

/** The game's page on the PlayStation Store, for the owner to open. */
const storeLink = (t: PsTitle): string | undefined => (t.concept?.id ? `https://store.playstation.com/concept/${t.concept.id}` : undefined);

const ms = (iso: string | undefined): number | undefined => {
  const n = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

export interface PlaystationContext {
  /** The played list, newest first, back to `after` (epoch ms) when the list is in that order, else all of it. */
  played(after?: number): Promise<PsTitle[]>;
  tz: string;
}

/** One game for the tools: what was played, on what, when, and the running total. */
function gameRow(t: PsTitle, tz: string) {
  const minutes = durationMinutes(t.playDuration);
  const last = ms(t.lastPlayedDateTime);
  const first = ms(t.firstPlayedDateTime);
  const at = last !== undefined ? when(last, tz) : undefined;
  return clean({
    game: nameOf(t),
    platform: platformOf(t.category),
    last_played_date: at?.date,
    last_played_time: at?.time,
    last_played_at: at?.at,
    first_played_date: first !== undefined ? when(first, tz).date : undefined,
    hours_total: minutes !== undefined ? Math.round(minutes / 6) / 10 : undefined,
    minutes_total: minutes,
    title_id: t.titleId,
    cover: coverOf(t),
    link: storeLink(t),
  });
}

const DAY_MS = 86_400_000;

async function recentlyPlayed(ctx: PlaystationContext) {
  const since = Date.now() - 14 * DAY_MS;
  const titles = (await ctx.played(since)).filter((t) => (ms(t.lastPlayedDateTime) ?? 0) >= since);
  return withItems(
    titles.map((t) => gameRow(t, ctx.tz)),
    { count: titles.length, note: "PlayStation keeps a running total per game, not sessions: hours_total is all the time ever played." },
  );
}

/** Games last played in a window, most recent first; PlayStation only records the latest time each game was played. */
async function playedGames(ctx: PlaystationContext, args: Record<string, unknown>) {
  const w = windowOf(args, ctx.tz);
  const limit = arg.int(args, "limit", { min: 1, max: 100, fallback: 50 });
  const offset = decodeCursor<number>("playstation:played", args.cursor) ?? 0;
  const played = (await ctx.played(w.after)).filter((t) => {
    const at = ms(t.lastPlayedDateTime);
    return at !== undefined && inWindow(at, w);
  });
  const page = played.slice(offset, offset + limit);
  return withItems(
    page.map((t) => gameRow(t, ctx.tz)),
    { count: played.length, next_cursor: offset + limit < played.length ? encodeCursor("playstation:played", offset + limit) : undefined },
  );
}

export const PLAYSTATION_TOOLS: LifeTool<PlaystationContext>[] = [
  {
    name: "recently_played",
    summary: "See what you played lately",
    description:
      "PS4 and PS5 games the owner played on PlayStation in the last two weeks, newest first: game, platform, when last played (local date and time), total hours, cover image and store link. PlayStation keeps a running total per game, not sessions.",
    inputSchema: { type: "object", properties: {} },
    annotations: readOnly,
    run: (ctx) => recentlyPlayed(ctx),
  },
  {
    name: "played_games",
    summary: "See when you last played",
    description:
      "The owner's PS4 and PS5 games last played in a window, most recent first: game, platform, last played (local date and time), first played date, total hours and minutes, cover image, store link. PlayStation only records the latest time each game was played, so a game played on 3 and 6 November shows once, on the 6th. Filter with date (one local day) or after/before.",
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

/** The played list, page by page, stopping once it's past `after` (when Sony sends it newest first). Remembered for the open account. */
function playedList(get: <T>(url: string) => Promise<T>): PlaystationContext["played"] {
  const pages: PsPage[] = [];
  let done = false;
  const pageAt = async (n: number): Promise<PsPage> => {
    if (pages[n]) return pages[n];
    const url = new URL(PLAYED);
    url.searchParams.set("categories", CATEGORIES);
    url.searchParams.set("limit", String(PAGE));
    url.searchParams.set("offset", String(n * PAGE));
    pages[n] = await get<PsPage>(url.toString());
    return pages[n];
  };
  return async (after) => {
    const out: PsTitle[] = [];
    let newestFirst = true;
    let previous = Infinity;
    for (let n = 0; n < MAX_PAGES; n++) {
      if (done && !pages[n]) break;
      const page = await pageAt(n);
      const titles = page.titles ?? [];
      out.push(...titles);
      for (const t of titles) {
        const at = ms(t.lastPlayedDateTime) ?? 0;
        if (at > previous) newestFirst = false;
        previous = at;
      }
      const more = titles.length > 0 && (page.nextOffset !== undefined ? page.nextOffset > n * PAGE : titles.length === PAGE);
      if (!more) {
        done = true;
        break;
      }
      if (after !== undefined && newestFirst && previous < after) break;
    }
    return out;
  };
}

/** Open the account: the sign-in, and the first page of the played list, which proves it works and is kept for the tools. */
export async function openPlaystation(connector: Connector, secrets: ConnectorSecrets, tz?: string): Promise<DirectAccount> {
  // Loaded here, not at the top: app-sign-in.ts reads every source's server (direct.ts), this one included.
  const { AppSignInSession, signInAgainText } = await import("#netlify/lib/connectors/app-sign-in");
  const refused = refusedWith(signInAgainText(LABEL));
  const session = new AppSignInSession(SERVICE, LABEL, playstationSignIn, connector, secrets);
  const opts: GetOptions = { service: SERVICE, hosts: ["m.np.playstation.com"], refused, unreachable: UNREACHABLE, redirect: "error" };
  const get = <T>(url: string): Promise<T> => session.get<T>(url, opts);
  const played = playedList(get);
  const [, zone] = await Promise.all([played(Date.now()), tz ? Promise.resolve(tz) : ownerZone()]);
  return account(SERVICE, PLAYSTATION_TOOLS, { played, tz: zone });
}

export const adapter: DirectAdapter = {
  id: SERVICE,
  /** Your activity: read every hour without a model (./recent.ts). */
  handles: (c) => c.provider === SERVICE && c.auth_type === "token",
  tools: () => PLAYSTATION_TOOLS,
  serverInfo: () => ({ website_url: "https://www.playstation.com/" }),
  appSignIn: playstationSignIn,
  open: (connector, secrets) => openPlaystation(connector, secrets),
  accountProblem: (e) => lifeAccountProblem(SERVICE, e),
  failure: (e) => lifeFailure(SERVICE, e),
};
