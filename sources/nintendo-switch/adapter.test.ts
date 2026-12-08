// Run: npx tsx --test sources/nintendo-switch/adapter.test.ts
// Nintendo Switch, with fetch stubbed and made-up replies in the shapes Parental Controls sends (trimmed). No real
// service, account, console or game: names, ids and tokens are invented.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { AthenaInputError } from "#lib/db";
import { asAppSignIn } from "#lib/sources/app-sign-in";
import { CONNECTOR_PRESETS, classifyTool } from "#lib/connector-presets";
import { directFailure, directFor } from "#netlify/lib/connectors/direct";
import { signInWithPaste } from "#netlify/lib/connectors/app-sign-in";
import { lifeRetryWaits, lifeTokenStore } from "#netlify/lib/connectors/lifelog-b-http";
import { adapter, consoleName, coverOf, nintendoSignIn, openNintendo, playersOff, sessionCodeOf } from "./adapter";
import manifest, { NO_CONSOLE } from "./manifest";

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
const linkFor = (state: string) => `npf54789befb391a838://auth#session_state=abc123&session_token_code=${CODE}&state=${state}`;
const LINK = linkFor("xyz");
const KEPT = { verifier: "made-up-verifier", state: "xyz" };
const SESSION = at("/connect/1.0.0/api/session_token", { code: "x", session_token: "made-up-session-token" });
const TOKEN = (id = "id-1") => at("/connect/1.0.0/api/token", { access_token: "access-unused", id_token: id, expires_in: 900, token_type: "Bearer" });

const connector = (scope = "") => ({ id: "c9", name: "Nintendo Switch", provider: "nintendo-switch", auth_type: "token", url: manifest.url, scope }) as Connector;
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
            { date: "2026-11-12", players: [{ profile: { playerId: "PLAYER01", nickname: "Player One" }, playingTime: 75, playedGames: [{ applicationId: "0100AAAA00000000", playingTime: 45 }, { applicationId: "0100BBBB00000000", playingTime: 30 }] }] },
            { date: "2026-11-11", players: [{ profile: { playerId: "PLAYER01", nickname: "Player One" }, playingTime: 20, playedGames: [{ applicationId: "0100AAAA00000000", playingTime: 20 }] }] },
          ]
        : [{ date: "2026-11-12", players: [{ profile: { playerId: "PLAYER02", nickname: "Player Two" }, playingTime: 50, playedGames: [{ meta: { applicationId: "0100AAAA00000000" }, playingTime: 50 }] }] }],
    },
  };
};
const SETTINGS = at("/v2/actions/parentalControlSetting/fetchParentalControlSetting", {
  parentalControlSetting: {
    whitelistedApplicationList: [
      { applicationId: "0100AAAA00000000", title: "Lantern Valley", imageUri: { small: "https://atum-img-lp1.cdn.nintendo.net/i/c/a-s", large: "https://atum-img-lp1.cdn.nintendo.net/i/c/a-l" } },
      { applicationId: "0100BBBB00000000", title: "Tiny Kart Rally", imageUri: "https://atum-img-lp1.cdn.nintendo.net/i/c/b" },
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
  // The sign-in page asks for reading only, and opens from Athena with a fresh link.
  assert.ok(manifest.appSignIn.steps.some((x) => "start" in x && x.start));
  const scope = new URL(nintendoSignIn.start!().url).searchParams.get("scope")!;
  assert.doesNotMatch(scope, /:update|:create|Pairing/);
  // No console linked is fixed in Nintendo's app: the account's page offers Check again, not a new sign-in.
  assert.deepEqual(manifest.appSignIn.elsewhere, [NO_CONSOLE]);
});

test("start: a new proof and state for every sign-in, kept apart from the link", () => {
  const a = nintendoSignIn.start!();
  const b = nintendoSignIn.start!();
  const q = new URL(a.url).searchParams;
  assert.equal(new URL(a.url).hostname, "accounts.nintendo.com");
  assert.equal(q.get("state"), a.keep.state);
  assert.equal(q.get("session_token_code_challenge_method"), "S256");
  assert.equal(q.get("session_token_code_challenge"), createHash("sha256").update(a.keep.verifier).digest("base64url"));
  assert.ok(!a.url.includes(a.keep.verifier));
  assert.notEqual(a.keep.verifier, b.keep.verifier);
  assert.notEqual(a.keep.state, b.keep.state);
});

test("paste check: the shape of the link from Select this person, before it's sent", () => {
  const shape = manifest.app!.keyShape!;
  assert.ok(shape.test.test(LINK));
  assert.ok(shape.test.test(`  ${LINK}\n`));
  assert.ok(!shape.test.test("https://accounts.nintendo.com/connect/1.0.0/authorize?x=1"));
  assert.ok(!shape.test.test("npf54789befb391a838://auth#session_state=abc"));
  assert.match(shape.hint, /Select this person/);
});

test("the link: the code from Select this person; the page's address or a cut link says what to paste instead", () => {
  assert.deepEqual(sessionCodeOf(LINK), { code: CODE, state: "xyz" });
  assert.throws(() => sessionCodeOf("https://accounts.nintendo.com/connect/1.0.0/authorize?x=1"), /address of Nintendo's page/);
  assert.throws(() => sessionCodeOf("hello"), /isn't the link/);
  assert.throws(() => sessionCodeOf("npf54789befb391a838://auth#session_state=abc"), /cut short/);
});

test("link swap: the code and the sign-in's own proof for a session token, then an ID token; the link isn't kept", async () => {
  routes = [SESSION, TOKEN()];
  const s = await signInWithPaste("nintendo-switch", `  ${LINK} `, { now: 1_000, flow: { ...nintendoSignIn, start: undefined, exchange: (p) => nintendoSignIn.exchange(p, KEPT) } });
  const t = asAppSignIn(s.tokens)!;
  assert.equal(t.access_token, "id-1");
  assert.equal(t.refresh_token, "made-up-session-token");
  assert.ok(t.access_ends_at! > Date.now());
  assert.ok(!JSON.stringify(s).includes(CODE));
  const sent = new URLSearchParams(String(calls[0].init.body));
  assert.equal(sent.get("session_token_code"), CODE);
  assert.equal(sent.get("client_id"), "54789befb391a838");
  assert.equal(sent.get("session_token_code_verifier"), "made-up-verifier");
  assert.ok(calls.every((c) => c.url.hostname === "accounts.nintendo.com" && c.init.method === "POST"));
});

test("a link Nintendo refuses (used, or too old) asks for a new one", async () => {
  routes = [at("/connect/1.0.0/api/session_token", { error: "invalid_request" }, 400)];
  const kept = { ...nintendoSignIn, start: undefined, exchange: (p: string) => nintendoSignIn.exchange(p, KEPT) };
  await assert.rejects(signInWithPaste("nintendo-switch", LINK, { flow: kept }), (e: unknown) => e instanceof AthenaInputError && /didn't accept that link\. Open Nintendo's page from here again.*straight away/.test(e.message));
  await assert.rejects(signInWithPaste("nintendo-switch", "https://accounts.nintendo.com/", { flow: kept }), (e: unknown) => e instanceof AthenaInputError && /Select this person/.test(e.message));
});

test("a link from another sign-in, or none started here, says to start again", async () => {
  await assert.rejects(nintendoSignIn.exchange(linkFor("someone-elses"), KEPT), /from an earlier sign-in/);
  await assert.rejects(nintendoSignIn.exchange(LINK), /from an earlier sign-in/);
  assert.equal(calls.length, 0);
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
  // Opening reads the consoles, which renews the sign-in first.
  const err = await openNintendo(connector(), signedIn({ access_ends_at: Date.now() - 1 }), "UTC").catch((e) => e);
  assert.equal(adapter.accountProblem(err), true);
  assert.deepEqual(directFailure(err), { status: "needs_auth", detail: "Nintendo Switch ended Athena's sign-in. Sign in again to keep it up to date." });
  await assert.rejects(nintendoSignIn.refresh({ access_token: "x" }));
});

test("no console linked: opening the account says so in the owner's words, for its page to show with Check again", async () => {
  routes = [at("/v2/actions/user/fetchOwnedDevices", { ownedDevices: [] })];
  const err = await openNintendo(connector(), signedIn(), "UTC").catch((e) => e);
  assert.equal(adapter.accountProblem(err), true);
  assert.deepEqual(directFailure(err), { status: "needs_auth", detail: NO_CONSOLE });
});

test("players: every one Nintendo names, for the account's page; the ones switched off add nothing", async () => {
  routes = [DEVICES, DAILY, SETTINGS];
  const acct = await openNintendo(connector(), signedIn(), "UTC");
  assert.deepEqual(await acct.players(), [
    { id: "PLAYER01", name: "Player One" },
    { id: "PLAYER02", name: "Player Two" },
  ]);
  const off = await openNintendo(connector("PLAYER02"), signedIn(), "UTC");
  const out = JSON.parse((await off.call("played_games", { after: "2026-11-01" })).text);
  // Player Two's 50 minutes on the Switch 2 are left out, and so is the Switch 2.
  assert.deepEqual(out.items[0], { date: "2026-11-12", game: "Lantern Valley", minutes: 45, console: "Switch", cover: "https://atum-img-lp1.cdn.nintendo.net/i/c/a-l", application_id: "0100AAAA00000000" });
  assert.equal(out.minutes, 95);
  assert.deepEqual([...playersOff("PLAYER02  not-one! PLAYER03")], ["PLAYER02", "PLAYER03"]);
});

test("daily minutes: per game per day, consoles and players added up, names and covers from the settings", async () => {
  routes = [DEVICES, DAILY, SETTINGS];
  const acct = await openNintendo(connector(), signedIn(), "UTC");
  const out = JSON.parse((await acct.call("played_games", { after: "2026-11-01" })).text);
  assert.deepEqual(out.items, [
    { date: "2026-11-12", game: "Lantern Valley", minutes: 95, console: "Switch and Switch 2", cover: "https://atum-img-lp1.cdn.nintendo.net/i/c/a-l", application_id: "0100AAAA00000000" },
    { date: "2026-11-12", game: "Tiny Kart Rally", minutes: 30, console: "Switch", cover: "https://atum-img-lp1.cdn.nintendo.net/i/c/b", application_id: "0100BBBB00000000" },
    { date: "2026-11-11", game: "Lantern Valley", minutes: 20, console: "Switch", cover: "https://atum-img-lp1.cdn.nintendo.net/i/c/a-l", application_id: "0100AAAA00000000" },
  ]);
  assert.equal(out.minutes, 145);
  // Players' nicknames and ids never reach a tool's answer.
  assert.doesNotMatch(JSON.stringify(out), /Player|PLAYER/);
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

test("consoles by what they are; covers on Nintendo's image host over https only, largest first", () => {
  assert.equal(consoleName("P00"), "Switch");
  assert.equal(consoleName("P01"), "Switch 2");
  assert.equal(coverOf({ small: "https://atum-img-lp1.cdn.nintendo.net/i/c/s", extraLarge: "https://atum-img-lp1.cdn.nintendo.net/i/c/xl" }), "https://atum-img-lp1.cdn.nintendo.net/i/c/xl");
  assert.equal(coverOf("http://atum-img-lp1.cdn.nintendo.net/i/c/a"), undefined);
  assert.equal(coverOf("https://images.example.com/a.jpg"), undefined);
  assert.equal(coverOf(null), undefined);
});
