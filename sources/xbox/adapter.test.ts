// Run: npx tsx --test sources/xbox/adapter.test.ts
// Xbox, with fetch stubbed and recorded replies. The shapes are the Xbox services' as the Xbox app reads them,
// trimmed, with made-up people, games and tokens.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { CONNECTOR_PRESETS, classifyTool } from "#lib/connector-presets";
import { directFailure, directFor } from "#netlify/lib/connectors/direct";
import { lifeRetryWaits, lifeTokenStore } from "#netlify/lib/connectors/lifelog-b-http";
import { openXbox, storeLink, xboxAdapter } from "./adapter";
import { XBOX_SCOPE, exchangeXboxCode, xboxAuthorizationUrl } from "./auth";
import manifest from "./manifest";

type Reply = { status?: number; body: unknown };
type Call = { url: URL; method: string; headers: Record<string, string>; body: string };
const realFetch = globalThis.fetch;
const realSave = lifeTokenStore.save;
let routes: Array<(c: Call) => Reply | undefined> = [];
let calls: Call[] = [];
let saved: ConnectorSecrets[] = [];

beforeEach(() => {
  calls = [];
  routes = [];
  saved = [];
  lifeRetryWaits.ms = [1, 1];
  lifeTokenStore.save = async (_id, mutate) => {
    const s: ConnectorSecrets = { tokens: { refresh_token: "made-up-refresh" } };
    mutate(s);
    saved.push(s);
  };
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const c: Call = { url: new URL(String(input)), method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: String(init.body ?? "") };
    calls.push(c);
    for (const r of routes) {
      const reply = r(c);
      if (reply) return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error(`No fixture for ${c.url.host}${c.url.pathname}`);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  lifeTokenStore.save = realSave;
});

const XUID = "2535400000000001";
const on = (host: string, path: string | RegExp, body: unknown, status = 200) => (c: Call) =>
  c.url.host === host && (typeof path === "string" ? c.url.pathname === path : path.test(c.url.pathname)) ? { status, body } : undefined;

const USER = on("user.auth.xboxlive.com", "/user/authenticate", { IssueInstant: "2026-11-12T09:00:00Z", NotAfter: "2026-11-26T09:00:00Z", Token: "made-up-user-token", DisplayClaims: { xui: [{ uhs: "1111111111111111111" }] } });
const XSTS = on("xsts.auth.xboxlive.com", "/xsts/authorize", { IssueInstant: "2026-11-12T09:00:00Z", NotAfter: "2026-11-13T01:00:00Z", Token: "made-up-xsts-token", DisplayClaims: { xui: [{ gtg: "SampleGamer", xid: XUID, uhs: "1111111111111111111", agg: "Adult", usr: "195 234", prv: "185 186 187" }] } });
// 12 Nov 2026 19:40 UTC; 11 Nov 2026 21:05 UTC; 2025; and an app, which isn't a game.
const TITLES = on("titlehub.xboxlive.com", `/users/xuid(${XUID})/titles/titlehistory/decoration/detail`, {
  xuid: XUID,
  titles: [
    { titleId: "1000000002", pfn: null, name: "Hollow Peaks", type: "Game", devices: ["PC", "XboxSeries"], displayImage: "https://store-images.s-microsoft.com/image/apps.made-up-2", titleHistory: { lastTimePlayed: "2026-11-11T21:05:00.0000000Z", visible: true }, detail: { availabilities: [{ ProductId: "9XMPL0000002" }] } },
    { titleId: "1000000001", name: "Lumen Drift", type: "Game", devices: ["XboxSeries"], displayImage: "http://store-images.s-microsoft.com/image/apps.made-up-1", titleHistory: { lastTimePlayed: "2026-11-12T19:40:12.1234567Z", visible: true }, productId: "9XMPL0000001" },
    { titleId: "1000000003", name: "Stackyard", type: "Game", devices: ["Xbox360"], displayImage: "https://images.example.com/stackyard.png", titleHistory: { lastTimePlayed: "2025-03-01T10:00:00Z", visible: true } },
    { titleId: "1000000099", name: "A Video App", type: "App", devices: ["XboxSeries"], titleHistory: { lastTimePlayed: "2026-11-12T20:00:00Z" } },
  ],
});
const STATS = (c: Call) => {
  if (c.url.host !== "userstats.xboxlive.com" || c.url.pathname !== "/batch") return undefined;
  const asked = (JSON.parse(c.body) as { stats: Array<{ titleId: string }> }).stats.map((s) => s.titleId);
  const known: Record<string, string> = { "1000000001": "750", "1000000002": "2430" };
  return {
    body: {
      groups: [],
      statlistscollection: [
        { arrangebyfield: "xuid", arrangebyfieldid: XUID, stats: asked.map((t) => ({ groupproperties: {}, xuid: XUID, scid: "00000000-0000-0000-0000-00000000000a", titleid: t, name: "MinutesPlayed", type: "Integer", ...(known[t] ? { value: known[t] } : {}), properties: {} })) },
      ],
    },
  };
};

const connector = () => ({ id: "c9", name: "Xbox", provider: "xbox", auth_type: "oauth", url: manifest.url, scope: manifest.scope }) as Connector;
const signedIn = (): ConnectorSecrets => ({ ownClient: { client_id: "00000000-0000-0000-0000-000000000001", client_secret: "made-up-secret" }, tokens: { access_token: "made-up-access", refresh_token: "made-up-refresh", expires_in: 3600, obtained_at: Date.now() } });

test("preset: Xbox sits in Entertainment, reuses the Microsoft setup, and asks only to sign in to Xbox", () => {
  const p = CONNECTOR_PRESETS.find((x) => x.id === "xbox")!;
  assert.equal(p.category, "entertainment");
  assert.equal(p.ownClientLabel, "Microsoft");
  assert.equal(manifest.scope, XBOX_SCOPE);
  assert.match(p.help, /If Microsoft changes that, this could stop working/);
  assert.match(p.help, /never your achievements/);
  for (const t of xboxAdapter.tools(connector())) assert.equal(classifyTool("xbox", t.name, t.annotations), "read");
  assert.equal(directFor(connector()), xboxAdapter);
});

test("sign-in: Microsoft's consumer page with PKCE and the Xbox scope, whatever scope is passed", () => {
  const url = new URL(xboxAuthorizationUrl({ clientId: "app-id", redirectUri: "https://athena.example.com/api/oauth/callback", scope: "anything", state: "s", challenge: "c" }));
  assert.equal(`${url.origin}${url.pathname}`, "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize");
  assert.equal(url.searchParams.get("scope"), "XboxLive.signin offline_access");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("prompt"), "select_account");
});

test("sign-in: the code is swapped for tokens, then checked with Xbox before it's kept", async () => {
  routes = [on("login.microsoftonline.com", "/consumers/oauth2/v2.0/token", { token_type: "Bearer", scope: "XboxLive.signin offline_access", expires_in: 3600, access_token: "made-up-access", refresh_token: "made-up-refresh" }), USER, XSTS];
  const t = await exchangeXboxCode({ code: "code", redirectUri: "https://athena.example.com/cb", verifier: "v", client: { client_id: "app-id", client_secret: "made-up-secret" } });
  assert.equal(t.refresh_token, "made-up-refresh");
  const form = new URLSearchParams(calls[0].body);
  assert.deepEqual([form.get("grant_type"), form.get("client_id"), form.get("client_secret"), form.get("scope")], ["authorization_code", "app-id", "made-up-secret", XBOX_SCOPE]);
  assert.equal(JSON.parse(calls[1].body).Properties.RpsTicket, "d=made-up-access");
  assert.deepEqual(JSON.parse(calls[2].body).Properties.UserTokens, ["made-up-user-token"]);
});

test("sign-in: an account with no gamertag fails while the owner is looking, in words they can act on", async () => {
  routes = [on("login.microsoftonline.com", "/consumers/oauth2/v2.0/token", { access_token: "a", refresh_token: "r", expires_in: 3600 }), USER, on("xsts.auth.xboxlive.com", "/xsts/authorize", { Identity: "0", XErr: 2148916233, Message: "", Redirect: "https://start.ui.xboxlive.com/CreateAccount" }, 401)];
  await assert.rejects(exchangeXboxCode({ code: "c", redirectUri: "https://athena.example.com/cb", verifier: "v", client: { client_id: "app-id" } }), /no Xbox profile/);
  routes = [on("login.microsoftonline.com", "/consumers/oauth2/v2.0/token", { access_token: "a", refresh_token: "r" }), USER, on("xsts.auth.xboxlive.com", "/xsts/authorize", { XErr: 2148916238 }, 401)];
  const e = await exchangeXboxCode({ code: "c", redirectUri: "https://athena.example.com/cb", verifier: "v", client: { client_id: "app-id" } }).catch((x) => x);
  assert.deepEqual(directFailure(e), { status: "needs_auth", detail: "This is a child's account. An adult in the family needs to allow it at account.microsoft.com/family first." });
});

test("sign-in: an app that doesn't take personal accounts says how to fix it", async () => {
  routes = [on("login.microsoftonline.com", "/consumers/oauth2/v2.0/token", { error: "unauthorized_client", error_description: "AADSTS700054: The app isn't configured for personal accounts.", error_codes: [700054] }, 400)];
  const e = await exchangeXboxCode({ code: "c", redirectUri: "https://athena.example.com/cb", verifier: "v", client: { client_id: "app-id" } }).catch((x) => x);
  assert.equal(directFailure(e)?.status, "needs_auth");
  assert.match(directFailure(e)!.detail, /only accepts accounts from its own organisation, and Xbox needs a personal account/);
});

test("tools: games only, most recent first, with minutes and hours played, a store link and the cover Xbox sends", async () => {
  routes = [USER, XSTS, TITLES, STATS];
  const a = await openXbox(connector(), signedIn(), "Europe/London", "de-DE");
  const r = JSON.parse((await a.call("recently_played", {})).text);
  assert.deepEqual(r.items, [
    { game: "Lumen Drift", title_id: "1000000001", last_played_date: "2026-11-12", last_played_time: "19:40", minutes_total: 750, hours_total: 12.5, link: "https://www.xbox.com/games/store/lumen-drift/9XMPL0000001", image: "https://store-images.s-microsoft.com/image/apps.made-up-1?w=800" },
    { game: "Hollow Peaks", title_id: "1000000002", last_played_date: "2026-11-11", last_played_time: "21:05", minutes_total: 2430, hours_total: 40.5, link: "https://www.xbox.com/games/store/hollow-peaks/9XMPL0000002", image: "https://store-images.s-microsoft.com/image/apps.made-up-2?w=800" },
    // A cover on any other host is left out.
    { game: "Stackyard", title_id: "1000000003", last_played_date: "2025-03-01", last_played_time: "10:00" },
  ]);
  const titlehub = calls.find((c) => c.url.host === "titlehub.xboxlive.com")!;
  assert.equal(titlehub.method, "GET");
  assert.equal(titlehub.headers.Authorization, "XBL3.0 x=1111111111111111111;made-up-xsts-token");
  assert.equal(titlehub.headers["x-xbl-contract-version"], "2");
  // Game names in the owner's language, not a fixed one.
  assert.equal(titlehub.headers["Accept-Language"], "de-DE");
  // Only sign-in endpoints and the stats query are POSTs; the app's title is never asked about.
  for (const c of calls.filter((x) => x.method === "POST")) assert.ok(["user.auth.xboxlive.com", "xsts.auth.xboxlive.com", "userstats.xboxlive.com"].includes(c.url.host), c.url.host);
  const asked = calls.filter((c) => c.url.host === "userstats.xboxlive.com").flatMap((c) => (JSON.parse(c.body) as { stats: Array<{ name: string; titleId: string }> }).stats);
  assert.deepEqual(asked.map((s) => [s.name, s.titleId]), [["MinutesPlayed", "1000000001"], ["MinutesPlayed", "1000000002"], ["MinutesPlayed", "1000000003"]]);
});

test("tools: played_games keeps to its window, in the owner's time zone", async () => {
  routes = [USER, XSTS, TITLES, STATS];
  const a = await openXbox(connector(), signedIn(), "Europe/London");
  const day = JSON.parse((await a.call("played_games", { date: "2026-11-11" })).text);
  assert.deepEqual(day.items.map((g: { game: string }) => g.game), ["Hollow Peaks"]);
  assert.equal(day.count, 1);
  assert.equal(day.games_played_ever, 3);
  const since = JSON.parse((await a.call("played_games", { after: "2026-11-01" })).text);
  assert.deepEqual(since.items.map((g: { game: string }) => g.game), ["Lumen Drift", "Hollow Peaks"]);
});

test("tokens: an expired Microsoft token is renewed and saved sealed before Xbox is asked", async () => {
  routes = [on("login.microsoftonline.com", "/consumers/oauth2/v2.0/token", { access_token: "renewed-access", refresh_token: "renewed-refresh", expires_in: 3600 }), USER, XSTS];
  const s = signedIn();
  s.tokens = { ...s.tokens, obtained_at: Date.now() - 2 * 3600_000 };
  await openXbox(connector(), s, "Europe/London");
  const form = new URLSearchParams(calls[0].body);
  assert.deepEqual([form.get("grant_type"), form.get("refresh_token"), form.get("scope")], ["refresh_token", "made-up-refresh", XBOX_SCOPE]);
  assert.equal(JSON.parse(calls[1].body).Properties.RpsTicket, "d=renewed-access");
  assert.equal((saved[0].tokens as { refresh_token: string }).refresh_token, "renewed-refresh");
});

test("tokens: an Xbox token turned down mid-read is made again once", async () => {
  let refusedOnce = false;
  routes = [
    on("login.microsoftonline.com", "/consumers/oauth2/v2.0/token", { access_token: "renewed-access", refresh_token: "renewed-refresh", expires_in: 3600 }),
    USER,
    XSTS,
    (c) => {
      if (c.url.host !== "titlehub.xboxlive.com" || refusedOnce) return undefined;
      refusedOnce = true;
      return { status: 401, body: {} };
    },
    TITLES,
    STATS,
  ];
  const a = await openXbox(connector(), signedIn(), "Europe/London");
  const r = await a.call("recently_played", { limit: 1 });
  assert.equal(r.isError, false);
  assert.equal(calls.filter((c) => c.url.host === "xsts.auth.xboxlive.com").length, 2);
});

test("failures: a refused sign-in needs the owner; Xbox's own trouble doesn't", async () => {
  routes = [on("user.auth.xboxlive.com", "/user/authenticate", {}, 401)];
  const e = await openXbox(connector(), signedIn(), "Europe/London").catch((x) => x);
  assert.deepEqual(xboxAdapter.failure(e), { status: "needs_auth", detail: "Xbox didn't accept the sign-in. Sign in again." });
  assert.equal(xboxAdapter.accountProblem(e), true);
  routes = [USER, XSTS, on("titlehub.xboxlive.com", /titlehistory/, {}, 503)];
  const a = await openXbox(connector(), signedIn(), "Europe/London");
  const down = await a.call("recently_played", {}).catch((x) => x);
  assert.deepEqual(xboxAdapter.failure(down), { status: "error", detail: "Xbox is having trouble right now. Try again in a few minutes." });
  await assert.rejects(openXbox(connector(), {}, "Europe/London"), /Not signed in yet/);
});

test("store links: only a real product ID makes one", () => {
  assert.equal(storeLink("Hollow Peaks: Director's Cut", "9xmpl0000002"), "https://www.xbox.com/games/store/hollow-peaks-directors-cut/9XMPL0000002");
  assert.equal(storeLink("Stackyard", undefined), undefined);
  assert.equal(storeLink("Stackyard", "not-an-id"), undefined);
});
