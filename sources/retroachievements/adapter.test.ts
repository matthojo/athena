// Run: npx tsx --test sources/retroachievements/adapter.test.ts
// RetroAchievements, with fetch stubbed and made-up replies in the shapes its API documents (trimmed).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { CONNECTOR_PRESETS, classifyTool } from "#lib/connector-presets";
import { directFailure, directFor } from "#netlify/lib/connectors/direct";
import { lifeRetryWaits } from "#netlify/lib/connectors/lifelog-b-http";
import { openRetroAchievements, raAdapter, raAddress, raCover, raGameLink, raTime } from "./adapter";
import art from "./art";

type Reply = { status?: number; body: unknown };
const realFetch = globalThis.fetch;
let routes: Array<(url: URL) => Reply | undefined> = [];
let calls: URL[] = [];

beforeEach(() => {
  calls = [];
  routes = [];
  lifeRetryWaits.ms = [1, 1];
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push(url);
    assert.equal(init.method, "GET");
    for (const r of routes) {
      const reply = r(url);
      if (reply) return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error(`No fixture for ${url.pathname}`);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const at = (p: string, body: unknown | ((url: URL) => unknown), status = 200) => (url: URL) => (url.pathname === `/API/${p}` ? { status, body: typeof body === "function" ? (body as (u: URL) => unknown)(url) : body } : undefined);
const connector = (url = "https://retroachievements.org/user/PixelExample") => ({ id: "c7", name: "RetroAchievements", provider: "retroachievements", auth_type: "token", url, scope: "" }) as Connector;
const secrets: ConnectorSecrets = { token: "AbCdEf0123456789AbCdEf0123456789" };
const ULID = "00000000000000000000000EXA";

const PROFILE = at("API_GetUserProfile.php", { User: "PixelExample", ULID, UserPic: "/UserPic/PixelExample.png", MemberSince: "2020-01-02 00:00:00", TotalPoints: 1234, Motto: "" });
// 6 Nov 2026 20:00 UTC; 2 Nov 2026 18:00 UTC; 2024.
const GAMES = [
  { GameID: 900001, ConsoleID: 1, ConsoleName: "Mega Drive", Title: "A Made-Up Platformer", ImageIcon: "/Images/900100.png", ImageTitle: "/Images/900102.png", ImageIngame: "/Images/900103.png", ImageBoxArt: "/Images/900101.png", LastPlayed: "2026-11-06 20:00:00", AchievementsTotal: 20, NumPossibleAchievements: 20, PossibleScore: 200, NumAchieved: 5, ScoreAchieved: 40, NumAchievedHardcore: 5, ScoreAchievedHardcore: 40 },
  { GameID: 900002, ConsoleID: 4, ConsoleName: "Game Boy", Title: "An Invented Puzzler", ImageIcon: "/Images/900200.png", ImageTitle: "/Images/000002.png", ImageIngame: "/Images/000002.png", ImageBoxArt: "/Images/000002.png", LastPlayed: "2026-11-02 18:00:00", NumPossibleAchievements: 10, PossibleScore: 50, NumAchieved: 0, ScoreAchieved: 0 },
  { GameID: 900003, ConsoleID: 7, ConsoleName: "NES/Famicom", Title: "A Pretend Racer", ImageIcon: "/Images/000001.png", ImageBoxArt: "/Images/000002.png", LastPlayed: "2024-03-01 09:00:00", NumPossibleAchievements: 8, NumAchieved: 8 },
];
const RECENT = at("API_GetUserRecentlyPlayedGames.php", (url: URL) => {
  const o = Number(url.searchParams.get("o") ?? 0);
  const c = Number(url.searchParams.get("c") ?? 10);
  return GAMES.slice(o, o + c);
});
// Seconds played in each game. Achievements are in the answer too; Athena never reads them.
const PLAYTIME: Record<string, number> = { "900001": 45_000, "900002": 2_400, "900003": 0 };
const PROGRESS = at("API_GetGameInfoAndUserProgress.php", (url: URL) => ({
  ID: Number(url.searchParams.get("g")),
  Title: "…",
  Achievements: { "1": { ID: 1, Title: "A made-up achievement", DateEarned: "2026-11-06 19:00:00" } },
  NumAwardedToUser: 5,
  UserCompletion: "25.00%",
  UserTotalPlaytime: PLAYTIME[url.searchParams.get("g")!],
}));

test("presets: RetroAchievements sits in Entertainment, asks for a username, and guides to the key's page", () => {
  const p = CONNECTOR_PRESETS.find((x) => x.id === "retroachievements")!;
  assert.equal(p.category, "entertainment");
  assert.equal(p.icon, "game");
  assert.equal(p.address?.label, "Username");
  assert.match(p.help, /doesn't read your achievements/);
  for (const t of raAdapter.tools(connector())) assert.equal(classifyTool("retroachievements", t.name, t.annotations), "read");
  assert.equal(directFor(connector()), raAdapter);
});

test("the username: typed bare, with @, or as a profile link; anything else is refused", () => {
  assert.equal(raAddress("PixelExample"), "https://retroachievements.org/user/PixelExample");
  assert.equal(raAddress(" @PixelExample "), "https://retroachievements.org/user/PixelExample");
  assert.equal(raAddress("https://retroachievements.org/user/PixelExample"), "https://retroachievements.org/user/PixelExample");
  assert.equal(raAddress("retroachievements.org/user/PixelExample/progress"), "https://retroachievements.org/user/PixelExample");
  for (const bad of ["https://evil.example/user/PixelExample", "Pixel Example", "", "a", "https://retroachievements.org/game/1"]) assert.throws(() => raAddress(bad), /RetroAchievements/, bad);
});

test("times are UTC; covers prefer box art, then the icon, never a placeholder", () => {
  assert.equal(raTime("2026-11-06 20:00:00"), Date.parse("2026-11-06T20:00:00Z"));
  assert.equal(raTime("yesterday"), undefined);
  assert.equal(raCover(GAMES[0]), "900101");
  assert.equal(raCover(GAMES[1]), "900200");
  assert.equal(raCover(GAMES[2]), undefined);
  assert.equal(raGameLink(GAMES[0]), "https://retroachievements.org/game/900001#art=900101");
  assert.equal(raGameLink(GAMES[2]), "https://retroachievements.org/game/900003");
});

test("art: a game link's cover, from the public image host, with no key", async () => {
  assert.equal(art.fromLink("https://retroachievements.org/game/900001#art=900101"), "900101");
  assert.equal(art.fromLink("https://retroachievements.org/game/900003"), null);
  assert.equal(art.fromLink("https://evil.example/game/1#art=900101"), null);
  assert.equal(art.key("900101"), "retroachievements:900101");
  assert.equal(art.key("../x"), null);
  let asked: { url: string; hosts?: readonly string[] } | undefined;
  const safeFetch = (async (url: string, opts: { hosts?: readonly string[] } = {}) => {
    asked = { url, hosts: opts.hosts };
    return Buffer.from("png");
  }) as never;
  await art.fetch("900101", { safeFetch } as never);
  assert.deepEqual(asked, { url: "https://media.retroachievements.org/Images/900101.png", hosts: ["media.retroachievements.org"] });
});

test("a bad username is refused before the key leaves Athena", async () => {
  const err = await openRetroAchievements(connector("https://evil.example/user/x"), secrets, "UTC").catch((e) => e);
  assert.equal(calls.length, 0);
  assert.equal(directFailure(err)?.status, "needs_auth");
});

test("recently_played: console, local last-played, total time, game links; never achievements or the key", async () => {
  routes = [PROFILE, RECENT, PROGRESS];
  const acct = await openRetroAchievements(connector(), secrets, "America/New_York");
  const r = await acct.call("recently_played", {});
  const out = JSON.parse(r.text);
  assert.deepEqual(out.items[0], { game: "A Made-Up Platformer", console: "Mega Drive", last_played_date: "2026-11-06", last_played_time: "15:00", minutes_total: 750, hours_total: 12.5, link: "https://retroachievements.org/game/900001#art=900101" });
  // No playtime recorded: no total at all, rather than zero.
  assert.equal(out.items[2].minutes_total, undefined);
  assert.doesNotMatch(r.text, /AbCdEf|Achieved|NumAwarded|Score|Completion|made-up achievement/i);
  // Called by the ULID, with the key as y, on the API host only.
  assert.equal(calls[0].searchParams.get("u"), "PixelExample");
  assert.ok(calls.slice(1).every((c) => c.searchParams.get("u") === ULID && c.searchParams.get("y") === secrets.token));
  assert.ok(calls.every((c) => c.hostname === "retroachievements.org"));
});

test("played_games: a window on last played, newest first, paged; totals only for the page", async () => {
  routes = [PROFILE, RECENT, PROGRESS];
  const acct = await openRetroAchievements(connector(), secrets, "UTC");
  const out = JSON.parse((await acct.call("played_games", { after: "2026-11-01", limit: 1 })).text);
  assert.deepEqual(out.items.map((i: { game: string }) => i.game), ["A Made-Up Platformer"]);
  assert.equal(out.count, 2);
  assert.equal(calls.filter((c) => c.pathname.endsWith("Progress.php")).length, 1);
  const next = JSON.parse((await acct.call("played_games", { after: "2026-11-01", limit: 1, cursor: out.next_cursor })).text);
  assert.deepEqual(next.items.map((i: { game: string; minutes_total: number }) => [i.game, i.minutes_total]), [["An Invented Puzzler", 40]]);
  assert.equal(next.next_cursor, undefined);
  const day = JSON.parse((await acct.call("played_games", { date: "2026-11-02" })).text);
  assert.deepEqual(day.items.map((i: { game: string }) => i.game), ["An Invented Puzzler"]);
});

test("a refused key is needs_auth; an unknown username says so", async () => {
  routes = [at("API_GetUserProfile.php", { message: "Unauthenticated.", errors: [{ status: "401", code: "unauthorized", title: "Unauthenticated." }] }, 401)];
  const err = await openRetroAchievements(connector(), secrets, "UTC").catch((e) => e);
  assert.equal(raAdapter.accountProblem(err), true);
  assert.deepEqual(directFailure(err), { status: "needs_auth", detail: "RetroAchievements didn't accept the key. Copy it again from Settings on retroachievements.org, then paste it under Edit." });

  routes = [at("API_GetUserProfile.php", {})];
  const missing = await openRetroAchievements(connector(), secrets, "UTC").catch((e) => e);
  assert.match(directFailure(missing)!.detail, /can't find that username/);

  const none = await openRetroAchievements(connector(), {}, "UTC").catch((e) => e);
  assert.match(directFailure(none)!.detail, /Paste your RetroAchievements web API key/);
});
