// Run: npx tsx --test sources/nintendo-switch/adapter.test.ts
// Nintendo Switch, with fetch stubbed and made-up replies in the shapes Parental Controls sends (trimmed). No real
// service, account, console or game: names, ids and tokens are invented.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { AthenaInputError } from "#lib/db";
import { asAppSignIn } from "#lib/sources/app-sign-in";
import { CONNECTOR_PRESETS, classifyTool } from "#lib/connector-presets";
import { directFailure, directFor } from "#netlify/lib/connectors/direct";
import { signInWithPaste } from "#netlify/lib/connectors/app-sign-in";
import { lifeRetryWaits, lifeTokenStore } from "#netlify/lib/connectors/lifelog-b-http";
import { adapter, consoleName, coverOf, nintendoSignIn, openNintendo, sessionCodeOf } from "./adapter";
import manifest, { nintendoSignInPage } from "./manifest";

type Reply = { status?: number; body: unknown };
const realFetch = globalThis.fetch;
const realSave = lifeTokenStore.save;
let routes: Array<(url: URL, init: RequestInit) => Reply | undefined> = [];
let calls: Array<{ url: URL; init: RequestInit }> = [];
let saved: ConnectorSecrets = {};

beforeEach(() => {
  calls = [];
  routes = [];
  saved = {};
  lifeRetryWaits.ms = [1, 1];
  lifeTokenStore.save = async (_id, mutate) => mutate(saved);
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    for (const r of routes) {
      const reply = r(url, init);
      if (reply) return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error(`No fixture for ${url.hostname}${url.pathname}`);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  lifeTokenStore.save = realSave;
});

const at = (p: string, body: unknown, status = 200) => (url: URL) => (url.pathname === p ? { status, body } : undefined);
const CODE = "made.up.session-token-code_0123456789abcdef";
const LINK = `npf54789befb391a838://auth#session_state=abc123&session_token_code=${CODE}&state=xyz`;
const SESSION = at("/connect/1.0.0/api/session_token", { code: "x", session_token: "made-up-session-token" });
const TOKEN = (id = "id-1") => at("/connect/1.0.0/api/token", { access_token: "access-unused", id_token: id, expires_in: 900, token_type: "Bearer" });

const connector = () => ({ id: "c9", name: "Nintendo Switch", provider: "nintendo-switch", auth_type: "token", url: manifest.url, scope: "" }) as Connector;
const signedIn = (over: Record<string, unknown> = {}): ConnectorSecrets => ({
  token: "app-sign-in",
  tokens: { access_token: "id-1", access_ends_at: Date.now() + 600_000, refresh_token: "made-up-session-token", app_sign_in: true, signed_in_at: Date.now() - 1000, ...over },
});

// Two consoles: a Switch (P00) and a Switch 2 (P01). Daily minutes per player per game.
const DEVICES = at("/v2/actions/user/fetchOwnedDevices", {
  ownedDevices: [
    { deviceId: "DEV0000000000001", label: "Living room", platformGeneration: "P00" },
    { deviceId: "DEV0000000000002", label: "Upstairs", platformGeneration: "P01" },
  ],
});
const DAILY = (url: URL) => {
  if (url.pathname !== "/v2/actions/playSummary/fetchDailySummaries") return undefined;
  const one = url.searchParams.get("deviceId") === "DEV0000000000001";
  return {
    body: {
      dailySummaries: one
        ? [
            { date: "2026-11-12", players: [{ profile: { nickname: "Player One" }, playingTime: 75, playedGames: [{ applicationId: "0100AAAA00000000", playingTime: 45 }, { applicationId: "0100BBBB00000000", playingTime: 30 }] }] },
            { date: "2026-11-11", players: [{ profile: { nickname: "Player One" }, playingTime: 20, playedGames: [{ applicationId: "0100AAAA00000000", playingTime: 20 }] }] },
          ]
        : [{ date: "2026-11-12", players: [{ profile: { nickname: "Player Two" }, playingTime: 50, playedGames: [{ meta: { applicationId: "0100AAAA00000000" }, playingTime: 50 }] }] }],
    },
  };
};
const SETTINGS = at("/v2/actions/parentalControlSetting/fetchParentalControlSetting", {
  parentalControlSetting: {
    whitelistedApplicationList: [
      { applicationId: "0100AAAA00000000", title: "Lantern Valley", imageUri: { small: "https://images.example.com/a-s.jpg", large: "https://images.example.com/a-l.jpg" } },
      { applicationId: "0100BBBB00000000", title: "Tiny Kart Rally", imageUri: "https://images.example.com/b.jpg" },
    ],
  },
});

test("manifest: Entertainment, App sign-in with a link, steps before anything else say Parental Controls must be set up", () => {
  const p = CONNECTOR_PRESETS.find((x) => x.id === "nintendo-switch")!;
  assert.equal(p.category, "entertainment");
  assert.equal(manifest.order, 573);
  assert.equal(manifest.icon, "game");
  assert.equal(manifest.appSignIn.paste, "Link");
  assert.match(manifest.appSignIn.steps[0].title, /Parental Controls/);
  assert.match(manifest.help, /without notice/);
  assert.match(manifest.appSignIn.owner, /without notice/);
  for (const t of adapter.tools(connector())) assert.equal(classifyTool("nintendo-switch", t.name, t.annotations), "read");
  assert.equal(directFor(connector()), adapter);
  // The sign-in page asks for reading only.
  const scope = new URL(nintendoSignInPage).searchParams.get("scope")!;
  assert.doesNotMatch(scope, /:update|:create|Pairing/);
});

test("the link: the code from Select this person; the page's address or a cut link says what to paste instead", () => {
  assert.equal(sessionCodeOf(LINK), CODE);
  assert.throws(() => sessionCodeOf("https://accounts.nintendo.com/connect/1.0.0/authorize?x=1"), /address of Nintendo's page/);
  assert.throws(() => sessionCodeOf("hello"), /isn't the link/);
  assert.throws(() => sessionCodeOf("npf54789befb391a838://auth#session_state=abc"), /cut short/);
});

test("link swap: the code for a session token, then an ID token; the link isn't kept", async () => {
  routes = [SESSION, TOKEN()];
  const s = await signInWithPaste("nintendo-switch", `  ${LINK} `, { now: 1_000 });
  const t = asAppSignIn(s.tokens)!;
  assert.equal(t.access_token, "id-1");
  assert.equal(t.refresh_token, "made-up-session-token");
  assert.ok(t.access_ends_at! > Date.now());
  assert.ok(!JSON.stringify(s).includes(CODE));
  const sent = new URLSearchParams(String(calls[0].init.body));
  assert.equal(sent.get("session_token_code"), CODE);
  assert.equal(sent.get("client_id"), "54789befb391a838");
  assert.ok(sent.get("session_token_code_verifier"));
  assert.ok(calls.every((c) => c.url.hostname === "accounts.nintendo.com" && c.init.method === "POST"));
});

test("a link Nintendo refuses (used, or too old) asks for a new one", async () => {
  routes = [at("/connect/1.0.0/api/session_token", { error: "invalid_request" }, 400)];
  await assert.rejects(signInWithPaste("nintendo-switch", LINK), (e: unknown) => e instanceof AthenaInputError && /didn't accept that link\. Sign in again.*straight away/.test(e.message));
  await assert.rejects(signInWithPaste("nintendo-switch", "https://accounts.nintendo.com/"), (e: unknown) => e instanceof AthenaInputError && /Select this person/.test(e.message));
});

test("refresh: a new ID token from the session token before a read, saved back", async () => {
  routes = [TOKEN("id-2"), DEVICES, DAILY, SETTINGS];
  const secrets = signedIn({ access_ends_at: Date.now() - 1 });
  const acct = await openNintendo(connector(), secrets, "Europe/London");
  await acct.call("played_games", {});
  assert.equal(asAppSignIn(saved.tokens ?? secrets.tokens)!.access_token, "id-2");
  const reads = calls.filter((c) => c.url.hostname === "app.lp1.znma.srv.nintendo.net");
  assert.ok(reads.length && reads.every((c) => (c.init.headers as Record<string, string>).Authorization === "Bearer id-2"));
  assert.equal((reads[0].init.headers as Record<string, string>)["X-Moon-TimeZone"], "Europe/London");
});

test("refusal: Nintendo ends the session token, and the account says Sign in again", async () => {
  routes = [at("/connect/1.0.0/api/token", { error: "invalid_grant" }, 400)];
  const acct = await openNintendo(connector(), signedIn({ access_ends_at: Date.now() - 1 }), "UTC");
  const err = await acct.call("played_games", {}).catch((e) => e);
  assert.equal(adapter.accountProblem(err), true);
  assert.deepEqual(directFailure(err), { status: "needs_auth", detail: "Nintendo Switch ended Athena's sign-in. Sign in again to keep it up to date." });
  await assert.rejects(nintendoSignIn.refresh({ access_token: "x" }));
});

test("no console linked: no_console, with what to do, not nothing played", async () => {
  routes = [DEVICES, at("/v2/actions/user/fetchOwnedDevices", { ownedDevices: [] })];
  routes.shift();
  const acct = await openNintendo(connector(), signedIn(), "UTC");
  for (const tool of ["played_games", "recently_played"]) {
    const out = JSON.parse((await acct.call(tool, {})).text);
    assert.equal(out.no_console, true, tool);
    assert.deepEqual(out.items, []);
    assert.match(out.note, /No console is linked to Parental Controls/);
  }
});

test("daily minutes: per game per day, consoles and players added up, names and covers from the settings", async () => {
  routes = [DEVICES, DAILY, SETTINGS];
  const acct = await openNintendo(connector(), signedIn(), "UTC");
  const out = JSON.parse((await acct.call("played_games", { after: "2026-11-01" })).text);
  assert.deepEqual(out.items, [
    { date: "2026-11-12", game: "Lantern Valley", minutes: 95, console: "Switch and Switch 2", cover: "https://images.example.com/a-l.jpg", application_id: "0100AAAA00000000" },
    { date: "2026-11-12", game: "Tiny Kart Rally", minutes: 30, console: "Switch", cover: "https://images.example.com/b.jpg", application_id: "0100BBBB00000000" },
    { date: "2026-11-11", game: "Lantern Valley", minutes: 20, console: "Switch", cover: "https://images.example.com/a-l.jpg", application_id: "0100AAAA00000000" },
  ]);
  assert.equal(out.minutes, 145);
  // Players' nicknames never leave the adapter.
  assert.doesNotMatch(JSON.stringify(out), /Player/);
  const day = JSON.parse((await acct.call("played_games", { date: "2026-11-11" })).text);
  assert.deepEqual(day.items.map((i: { minutes: number }) => i.minutes), [20]);
  const paged = JSON.parse((await acct.call("played_games", { limit: 1 })).text);
  assert.equal(paged.items.length, 1);
  const next = JSON.parse((await acct.call("played_games", { limit: 1, cursor: paged.next_cursor })).text);
  assert.equal(next.items[0].game, "Tiny Kart Rally");
  assert.ok(calls.every((c) => c.init.method === "GET"));
});

test("names and covers are a nicety: without the settings, minutes still count", async () => {
  routes = [DEVICES, DAILY, at("/v2/actions/parentalControlSetting/fetchParentalControlSetting", { detail: "nope" }, 400)];
  const acct = await openNintendo(connector(), signedIn(), "UTC");
  const out = JSON.parse((await acct.call("played_games", {})).text);
  assert.equal(out.minutes, 145);
  assert.equal(out.items[0].game, undefined);
});

test("consoles by what they are; covers https only, largest first", () => {
  assert.equal(consoleName("P00"), "Switch");
  assert.equal(consoleName("P01"), "Switch 2");
  assert.equal(coverOf({ small: "https://images.example.com/s.jpg", extraLarge: "https://images.example.com/xl.jpg" }), "https://images.example.com/xl.jpg");
  assert.equal(coverOf("http://images.example.com/a.jpg"), undefined);
  assert.equal(coverOf(null), undefined);
});
