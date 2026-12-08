// Run: npx tsx --test sources/playstation/adapter.test.ts
// PlayStation, with fetch stubbed and recorded replies (shapes as Sony's sign-in service and the PlayStation App's
// gamelist returned them, trimmed; every game, id, code and token made up).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { CONNECTOR_PRESETS, classifyTool } from "#lib/connector-presets";
import { AppSignInPasteError, SignInAgain, asAppSignIn } from "#lib/sources/app-sign-in";
import { AthenaInputError } from "#lib/db";
import { directFailure, directFor } from "#netlify/lib/connectors/direct";
import { signInWithPaste } from "#netlify/lib/connectors/app-sign-in";
import { lifeRetryWaits, lifeTokenStore } from "#netlify/lib/connectors/lifelog-b-http";
import { adapter, coverOf, durationMinutes, npssoOf, openPlaystation, platformOf, playstationSignIn } from "./adapter";
import manifest from "./manifest";

const NPSSO = "Ex4mpleNpssoCode0000000000000000000000000000000000000000000000AB";
const T0 = Date.parse("2026-11-12T10:00:00Z");
const DAY = 86_400_000;

type Seen = { url: URL; init: RequestInit };
let seen: Seen[] = [];
let reply: (url: URL, init: RequestInit) => Response;
const realFetch = globalThis.fetch;
const realSave = lifeTokenStore.save;
let stored: ConnectorSecrets = {};

beforeEach(() => {
  seen = [];
  lifeRetryWaits.ms = [1, 1];
  lifeTokenStore.save = async (_id, mutate) => mutate(stored);
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    seen.push({ url, init });
    return reply(url, init);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  lifeTokenStore.save = realSave;
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const form = (init: RequestInit) => new URLSearchParams(String(init.body));

// Sony's sign-in service, as recorded: a redirect to the App with a code, or with login_required.
const AUTHORIZE_OK = () => new Response(null, { status: 302, headers: { Location: "com.scee.psxandroid.scecompcall://redirect/?code=v3.ExAmPl&cid=00000000-0000-4000-8000-000000000000" } });
const AUTHORIZE_REFUSED = () => new Response(null, { status: 302, headers: { Location: "com.scee.psxandroid.scecompcall://redirect/?error=login_required&error_code=4165&error_description=Login+required&cid=00000000-0000-4000-8000-000000000000" } });
const TOKENS = (access: string, refresh = "refresh-1", refreshLeft = 5_183_999) =>
  json({ access_token: access, token_type: "bearer", expires_in: 3599, scope: "psn:mobile.v2.core psn:clientapp", id_token: "id-made-up", refresh_token: refresh, refresh_token_expires_in: refreshLeft });
const INVALID_GRANT = () => json({ error: "invalid_grant", error_description: "Invalid refresh token", error_code: 4127 }, 400);

// The gamelist, as recorded: newest first, PS5 and PS4.
const TITLES = [
  {
    titleId: "PPSA00001_00",
    name: "Lantern Coast™",
    localizedName: "Lantern Coast™",
    imageUrl: "https://image.api.playstation.com/vulcan/ap/rnd/000000/0001/lantern-coast.png",
    localizedImageUrl: "https://image.api.playstation.com/vulcan/ap/rnd/000000/0001/lantern-coast.png",
    category: "ps5_native_game",
    service: "none_purchased",
    playCount: 41,
    concept: { id: 1000001, titleIds: ["PPSA00001_00", "CUSA00001_00"], name: "Lantern Coast" },
    media: {},
    firstPlayedDateTime: "2026-10-02T19:12:00Z",
    lastPlayedDateTime: "2026-11-11T21:40:12.5Z",
    playDuration: "PT12H30M10S",
  },
  {
    titleId: "CUSA00002_00",
    name: "Moonlit Harbour®",
    localizedName: "Moonlit Harbour®",
    imageUrl: "https://image.api.playstation.com/cdn/EP0000/CUSA00002_00/moonlit-harbour.png",
    localizedImageUrl: "",
    category: "ps4_game",
    service: "ps_plus",
    playCount: 3,
    concept: { id: 1000002, titleIds: ["CUSA00002_00"], name: "Moonlit Harbour" },
    media: {},
    firstPlayedDateTime: "2026-11-11T18:00:00Z",
    lastPlayedDateTime: "2026-11-11T19:05:00Z",
    playDuration: "PT1H5M",
  },
  {
    titleId: "CUSA00003_00",
    name: "An Old Puzzle",
    localizedName: "An Old Puzzle",
    imageUrl: "http://elsewhere.example.com/cover.png",
    category: "ps4_game",
    concept: { id: 1000003 },
    firstPlayedDateTime: "2024-01-01T10:00:00Z",
    lastPlayedDateTime: "2024-02-01T10:00:00Z",
    playDuration: "PT45M",
  },
];
const GAMELIST = (titles = TITLES) => json({ titles, nextOffset: titles.length, previousOffset: 0, totalItemCount: titles.length });

const connector = { id: "acc-ps", name: "PlayStation", provider: "playstation", auth_type: "token", url: manifest.url, scope: "" } as Connector;

async function signedIn(): Promise<ConnectorSecrets> {
  reply = (url) => (url.pathname.endsWith("/authorize") ? AUTHORIZE_OK() : TOKENS("access-1"));
  stored = await signInWithPaste("playstation", NPSSO, { now: T0 });
  seen = [];
  return structuredClone(stored);
}

test("presets: PlayStation sits in Entertainment, signs in with a code, says Sony can change it", () => {
  const p = CONNECTOR_PRESETS.find((x) => x.id === "playstation")!;
  assert.equal(p.category, "entertainment");
  assert.equal(p.auth, "token");
  assert.match(p.help, /Sony can change or stop this without notice/);
  assert.match(manifest.appSignIn.owner, /without notice/);
  assert.equal(manifest.appSignIn.lastsDays, 60);
  assert.equal((manifest.appSignIn.steps.at(-1) as { fields?: string }).fields, "key");
  for (const t of adapter.tools(connector)) assert.equal(classifyTool("playstation", t.name, t.annotations), "read");
  assert.equal(directFor(connector), adapter);
  assert.equal(directFor(connector)?.appSignIn, playstationSignIn);
});

test("the paste: the code alone, or the whole line Sony's page shows; anything else says what to copy", () => {
  assert.equal(npssoOf(NPSSO), NPSSO);
  assert.equal(npssoOf(` {"npsso":"${NPSSO}"} `), NPSSO);
  assert.throws(() => npssoOf("https://ca.account.sony.com/api/v1/ssocookie"), (e: unknown) => e instanceof AppSignInPasteError && /page's address/.test(e.message));
  assert.throws(() => npssoOf('{"error":"invalid_request","error_description":"Missing session"}'), (e: unknown) => e instanceof AppSignInPasteError && /showed an error/.test(e.message));
  assert.throws(() => npssoOf("my password"), (e: unknown) => e instanceof AppSignInPasteError && /64 letters and numbers/.test(e.message));
});

test("sign-in swap: the code for the App's tokens; Sony's own end of the sign-in kept; the code itself never stored", async () => {
  const s = await signedIn().then(() => stored);
  const t = asAppSignIn(s.tokens)!;
  assert.equal(t.access_token, "access-1");
  assert.equal(t.refresh_token, "refresh-1");
  assert.ok(Math.abs(t.access_ends_at! - (Date.now() + 3599_000)) < 60_000);
  assert.equal(t.signed_in_at, T0);
  assert.ok(Math.abs(t.sign_in_ends_at! - (Date.now() + 5_183_999_000)) < 60_000);
  assert.ok(!JSON.stringify(s).includes(NPSSO));
});

test("sign-in swap: what goes to Sony, and only to Sony", async () => {
  reply = (url) => (url.pathname.endsWith("/authorize") ? AUTHORIZE_OK() : TOKENS("access-1"));
  await playstationSignIn.exchange(NPSSO);
  const [auth, token] = seen;
  assert.equal(auth.url.hostname, "ca.account.sony.com");
  assert.equal(auth.url.searchParams.get("response_type"), "code");
  assert.equal(auth.url.searchParams.get("access_type"), "offline");
  assert.equal((auth.init.headers as Record<string, string>).Cookie, `npsso=${NPSSO}`);
  assert.equal(auth.init.redirect, "manual");
  assert.equal(token.url.href, "https://ca.account.sony.com/api/authz/v3/oauth/token");
  assert.equal(token.init.method, "POST");
  assert.deepEqual([form(token.init).get("grant_type"), form(token.init).get("code"), form(token.init).get("token_format")], ["authorization_code", "v3.ExAmPl", "jwt"]);
  assert.match((token.init.headers as Record<string, string>).Authorization, /^Basic /);
});

test("refusal: a code Sony won't take asks for a new one, in words the owner can act on", async () => {
  reply = () => AUTHORIZE_REFUSED();
  await assert.rejects(signInWithPaste("playstation", NPSSO), (e: unknown) => e instanceof AthenaInputError && /Sony didn't accept that code\. Open Sony's code page again/.test(e.message));
  assert.equal(seen.length, 1);
  seen = [];
  await assert.rejects(signInWithPaste("playstation", "https://www.playstation.com/"), (e: unknown) => e instanceof AthenaInputError && /page's address/.test(e.message));
  assert.equal(seen.length, 0, "a wrong paste never leaves Athena");
});

test("refresh: the refresh token for new tokens, and Sony's new end of the sign-in", async () => {
  reply = () => TOKENS("access-2", "refresh-1", 4_000_000);
  const fresh = await playstationSignIn.refresh({ access_token: "access-1", refresh_token: "refresh-1" });
  assert.equal(fresh.access_token, "access-2");
  assert.ok(Math.abs(fresh.sign_in_ends_at! - (Date.now() + 4_000_000_000)) < 60_000);
  const sent = form(seen[0].init);
  assert.deepEqual([sent.get("grant_type"), sent.get("refresh_token"), sent.get("scope")], ["refresh_token", "refresh-1", "psn:mobile.v2.core psn:clientapp"]);
});

test("refresh refused (invalid_grant): sign in again; Sony down: try later, the sign-in kept", async () => {
  reply = () => INVALID_GRANT();
  await assert.rejects(playstationSignIn.refresh({ access_token: "a", refresh_token: "refresh-gone" }), (e: unknown) => e instanceof SignInAgain);
  await assert.rejects(playstationSignIn.refresh({ access_token: "a" }), (e: unknown) => e instanceof SignInAgain);
  reply = () => json({}, 503);
  await assert.rejects(playstationSignIn.refresh({ access_token: "a", refresh_token: "refresh-1" }), (e: unknown) => !(e instanceof SignInAgain) && /having trouble/.test((e as Error).message));
});

test("totals to minutes: Sony's running total, as whole minutes", () => {
  assert.equal(durationMinutes("PT12H30M10S"), 750);
  assert.equal(durationMinutes("PT228H56M33S"), 13737);
  assert.equal(durationMinutes("P1DT2H"), 1560);
  assert.equal(durationMinutes("PT45S"), 1);
  assert.equal(durationMinutes("PT0S"), 0);
  for (const bad of [undefined, "", "P", "PT", "12:30", "PT1.5H"]) assert.equal(durationMinutes(bad), undefined, String(bad));
  assert.deepEqual([platformOf("ps5_native_game"), platformOf("ps4_game"), platformOf("pspc_game")], ["PS5", "PS4", undefined]);
});

test("covers: the one Sony sends, only from its own image host", () => {
  assert.equal(coverOf(TITLES[0]), "https://image.api.playstation.com/vulcan/ap/rnd/000000/0001/lantern-coast.png");
  assert.equal(coverOf(TITLES[1]), "https://image.api.playstation.com/cdn/EP0000/CUSA00002_00/moonlit-harbour.png");
  assert.equal(coverOf(TITLES[2]), undefined);
});

test("played_games: a day's games with platform, totals, cover and store link, read with the stored sign-in", async () => {
  const secrets = await signedIn();
  reply = () => GAMELIST();
  const acct = await openPlaystation(connector, secrets, "Europe/London");
  const out = JSON.parse((await acct.call("played_games", { date: "2026-11-11" })).text);
  assert.deepEqual(out.items[0], {
    game: "Lantern Coast",
    platform: "PS5",
    last_played_date: "2026-11-11",
    last_played_time: "21:40",
    last_played_at: "2026-11-11T21:40:12Z",
    first_played_date: "2026-10-02",
    hours_total: 12.5,
    minutes_total: 750,
    title_id: "PPSA00001_00",
    cover: "https://image.api.playstation.com/vulcan/ap/rnd/000000/0001/lantern-coast.png",
    link: "https://store.playstation.com/concept/1000001",
  });
  assert.deepEqual(out.items.map((i: { game: string; platform: string }) => [i.game, i.platform]), [["Lantern Coast", "PS5"], ["Moonlit Harbour", "PS4"]]);
  assert.equal(out.count, 2);
  // Only the gamelist is read, PS4 and PS5, with the stored access token; it's read once for the open account.
  assert.ok(seen.every((s) => s.url.hostname === "m.np.playstation.com" && s.url.pathname === "/api/gamelist/v2/users/me/titles"));
  assert.equal(seen[0].url.searchParams.get("categories"), "ps4_game,ps5_native_game");
  assert.equal((seen[0].init.headers as Record<string, string>).Authorization, "Bearer access-1");
  assert.equal(seen.length, 1);
});

test("a read refused with 401 refreshes once, saves the new sign-in, and reads again", async () => {
  const secrets = await signedIn();
  reply = (url, init) => {
    if (url.hostname === "ca.account.sony.com") return TOKENS("access-2");
    return (init.headers as Record<string, string>).Authorization === "Bearer access-1" ? json({ error: { code: 2241025, message: "Invalid token" } }, 401) : GAMELIST();
  };
  const acct = await openPlaystation(connector, secrets, "UTC");
  const out = JSON.parse((await acct.call("recently_played", {})).text);
  assert.ok(Array.isArray(out.items));
  assert.equal(asAppSignIn(stored.tokens)!.access_token, "access-2");
  assert.equal(asAppSignIn(stored.tokens)!.signed_in_at, T0);
});

test("refusal: when Sony ends the sign-in, the account says Sign in again and keeps it", async () => {
  const secrets = await signedIn();
  reply = (url) => (url.hostname === "ca.account.sony.com" ? INVALID_GRANT() : json({ error: { code: 2241025 } }, 401));
  const err = await openPlaystation(connector, secrets, "UTC").catch((e) => e);
  assert.equal(adapter.accountProblem(err), true);
  assert.deepEqual(directFailure(err), { status: "needs_auth", detail: "PlayStation ended Athena's sign-in. Sign in again to keep it up to date." });
  assert.equal(asAppSignIn(stored.tokens)!.access_token, "access-1");
});

test("a sign-in that has run out is renewed before the read", async () => {
  const secrets = await signedIn();
  const t = asAppSignIn(secrets.tokens)!;
  secrets.tokens = { ...t, access_ends_at: Date.now() - DAY };
  reply = (url) => (url.hostname === "ca.account.sony.com" ? TOKENS("access-3") : GAMELIST());
  await openPlaystation(connector, secrets, "UTC");
  assert.deepEqual(seen.map((s) => s.url.hostname), ["ca.account.sony.com", "m.np.playstation.com"]);
  assert.equal((seen[1].init.headers as Record<string, string>).Authorization, "Bearer access-3");
});

test("a long library is read page by page, and stops once past the window", async () => {
  const secrets = await signedIn();
  const many = Array.from({ length: 250 }, (_, i) => ({ ...TITLES[1], titleId: `CUSA1${String(i).padStart(4, "0")}_00`, lastPlayedDateTime: new Date(T0 - i * DAY).toISOString() }));
  reply = (url) => {
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    const titles = many.slice(offset, offset + limit);
    return json({ titles, nextOffset: offset + titles.length < many.length ? offset + titles.length : undefined, totalItemCount: many.length });
  };
  const acct = await openPlaystation(connector, secrets, "UTC");
  const week = JSON.parse((await acct.call("played_games", { after: new Date(T0 - 7 * DAY).toISOString(), limit: 100 })).text);
  assert.equal(week.count, 8);
  assert.equal(seen.length, 1, "the first page held the whole week");
  const all = JSON.parse((await acct.call("played_games", { limit: 100 })).text);
  assert.equal(all.count, 250);
  assert.equal(seen.length, 3);
});
