// Run: npx tsx --test netlify/lib/connectors/app-sign-in.test.ts
// App sign-in's contract (lib/sources/app-sign-in.ts), proved with Example Arcade: a made-up source that lives only
// in this file. No real service is called: its "service" is the map below, and the only fetch is stubbed.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AppSignInPasteError, SignInAgain, START_MINUTES, asAppSignIn, type AppSignIn, type AppSignInTokens } from "#lib/sources/app-sign-in";
import { defineSource, type SourceManifest } from "#lib/sources/types";
import type { ConnectorSecrets } from "#lib/connectors";
import { AthenaInputError } from "#lib/db";
import { APP_SIGN_IN_TOKEN, AppSignInSession, signInWithPaste, startSignIn } from "./app-sign-in";
import { LifeApiError, lifeFailure, lifeOwnerWords, lifeRetryWaits, lifeTokenStore, type GetOptions } from "./lifelog-b-http";

const DAY = 86_400_000;
const T0 = Date.now();

const arcade = defineSource({
  id: "example-arcade",
  label: "Example Arcade",
  tagline: "What you played",
  icon: "game",
  category: "entertainment",
  order: 9999,
  regions: "*",
  hosts: ["api.example.com"],
  url: "https://api.example.com",
  auth: "token",
  connections: [{ id: "app", auth: "token", via: "direct", provides: [] }],
  capabilities: {},
  scope: "",
  readTools: [],
  recipes: ["custom"],
  help: "",
  appSignIn: {
    lastsDays: 60,
    owner: "Example Arcade can change how this works without notice.",
    paste: "Code",
    steps: [{ title: "Copy the code", open: "https://www.example.com/code" }],
  },
} as const satisfies SourceManifest);

/** Example Arcade's side: codes it hands out, and the refresh tokens it still honours. */
let service: { codes: Set<string>; live: Set<string>; refreshes: number; nextAccess: number };

const flow: AppSignIn = {
  async exchange(pasted) {
    if (/^https?:\/\//.test(pasted)) throw new AppSignInPasteError("That's the page's address, not the code. Copy the long string after “code” instead.");
    if (!service.codes.delete(pasted)) throw new SignInAgain();
    service.live.add("r1");
    return { access_token: "a1", access_ends_at: T0 + 3600_000, refresh_token: "r1", extra: { player: "p-42" } };
  },
  async refresh(t: AppSignInTokens) {
    service.refreshes++;
    if (!t.refresh_token || !service.live.has(t.refresh_token)) throw new SignInAgain();
    // Like most services, a refresh doesn't say when the sign-in ends, and keeps the same refresh token.
    return { access_token: `a${++service.nextAccess}`, access_ends_at: Date.now() + 3600_000 };
  },
};

const realFetch = globalThis.fetch;
const realSave = lifeTokenStore.save;
const realWaits = lifeRetryWaits.ms;
let stored: ConnectorSecrets;
beforeEach(() => {
  service = { codes: new Set(["good-code"]), live: new Set(), refreshes: 0, nextAccess: 1 };
  stored = {};
  lifeTokenStore.save = async (_id, mutate) => {
    mutate(stored);
  };
  lifeRetryWaits.ms = [];
});
afterEach(() => {
  globalThis.fetch = realFetch;
  lifeTokenStore.save = realSave;
  lifeRetryWaits.ms = realWaits;
});

const paste = (text: unknown, now = T0) => signInWithPaste(arcade.id, text, { now, source: arcade, flow });

test("a good paste is swapped for a sign-in, sealed with the account; the code itself isn't kept", async () => {
  const s = await paste('  "good-code"  ');
  assert.equal(s.token, APP_SIGN_IN_TOKEN);
  const t = asAppSignIn(s.tokens)!;
  assert.equal(t.access_token, "a1");
  assert.equal(t.refresh_token, "r1");
  assert.equal(t.signed_in_at, T0);
  // The service didn't say when it ends: the manifest's 60 days from now.
  assert.equal(t.sign_in_ends_at, T0 + 60 * DAY);
  assert.deepEqual(t.extra, { player: "p-42" });
  assert.ok(!JSON.stringify(s).includes("good-code"));
});

test("the service's own end wins over the manifest's guess", async () => {
  const own: AppSignIn = { ...flow, exchange: async () => ({ access_token: "a", sign_in_ends_at: T0 + 10 * DAY }) };
  const s = await signInWithPaste(arcade.id, "x", { now: T0, source: arcade, flow: own });
  assert.equal(asAppSignIn(s.tokens)!.sign_in_ends_at, T0 + 10 * DAY);
});

test("a wrong paste says what to paste instead, in the source's words", async () => {
  await assert.rejects(paste("https://www.example.com/code"), (e: unknown) => e instanceof AthenaInputError && /page's address, not the code/.test(e.message));
  await assert.rejects(paste("   "), (e: unknown) => e instanceof AthenaInputError && e.message === "Paste the code from Example Arcade");
  await assert.rejects(paste(42), (e: unknown) => e instanceof AthenaInputError);
  await assert.rejects(paste("x".repeat(5000)), (e: unknown) => e instanceof AthenaInputError);
});

test("a code the service refuses asks for a fresh one", async () => {
  await assert.rejects(paste("used-code"), (e: unknown) => e instanceof AthenaInputError && /didn't accept that code\. Get a new one/.test(e.message));
});

test("a source without App sign-in can't be signed in to this way", async () => {
  const { appSignIn: _, ...plain } = arcade;
  await assert.rejects(signInWithPaste("example-arcade", "good-code", { source: plain as SourceManifest }), (e: unknown) => e instanceof AthenaInputError);
});

async function session() {
  stored = await paste("good-code");
  const secrets: ConnectorSecrets = structuredClone(stored);
  return { secrets, s: new AppSignInSession("steam", "Example Arcade", flow, { id: "acc-1" }, secrets) };
}

test("a fresh access token is used as it is: no refresh", async () => {
  const { s } = await session();
  assert.equal(await s.accessToken(T0 + 1000), "a1");
  assert.equal(service.refreshes, 0);
});

test("refreshes before a read when the token is about to run out, once for every read waiting, and saves it back", async () => {
  const { s, secrets } = await session();
  const later = T0 + 3600_000 - 30_000;
  const tokens = await Promise.all([s.accessToken(later), s.accessToken(later), s.accessToken(later)]);
  assert.deepEqual(tokens, ["a2", "a2", "a2"]);
  assert.equal(service.refreshes, 1);
  const saved = asAppSignIn(stored.tokens)!;
  assert.equal(saved.access_token, "a2");
  // What the refresh didn't send back is kept: the refresh token, the end, who signed in, and when.
  assert.equal(saved.refresh_token, "r1");
  assert.equal(saved.sign_in_ends_at, T0 + 60 * DAY);
  assert.equal(saved.signed_in_at, T0);
  assert.deepEqual(saved.extra, { player: "p-42" });
  assert.equal(asAppSignIn(secrets.tokens)!.access_token, "a2");
});

test("a refresh never overwrites a newer sign-in", async () => {
  const { s } = await session();
  // The owner signed in again on another device while this read was running.
  stored.tokens = { ...asAppSignIn(stored.tokens)!, access_token: "newer", signed_in_at: T0 + 5000 };
  await s.renew();
  assert.equal(asAppSignIn(stored.tokens)!.access_token, "newer");
});

test("when the service refuses the sign-in, the account needs the owner: Sign in again, nothing deleted", async () => {
  const { s } = await session();
  service.live.clear();
  await assert.rejects(s.renew(), (e: unknown) => {
    assert.ok(e instanceof LifeApiError && e.owner && e.status === 401);
    assert.deepEqual(lifeFailure("steam", e), { status: "needs_auth", detail: "Example Arcade ended Athena's sign-in. Sign in again to keep it up to date." });
    return true;
  });
  // The stored sign-in is left alone: signing in again replaces it.
  assert.equal(asAppSignIn(stored.tokens)!.access_token, "a1");
});

test("when the service says why in its own words, the account's page shows them as written", async () => {
  const { secrets } = await session();
  const said = "This account has no Example Arcade profile yet. Make one on example.com, then sign in again.";
  const s = new AppSignInSession("steam", "Example Arcade", { ...flow, refresh: async () => { throw new SignInAgain(said); } }, { id: "acc-1" }, secrets);
  await assert.rejects(s.renew(), (e: unknown) => {
    assert.deepEqual(lifeFailure("steam", e), { status: "needs_auth", detail: said });
    assert.ok(lifeOwnerWords(e));
    return true;
  });
});

test("Athena's stock line, and an error the owner needn't act on, are never shown as the source's own words", async () => {
  assert.equal(lifeOwnerWords(new LifeApiError("steam", 503, "Example Arcade isn't answering")), false);
  const { s } = await session();
  service.live.clear();
  await assert.rejects(s.renew(), (e: unknown) => !lifeOwnerWords(e));
});

test("no sign-in stored reads as Sign in again", async () => {
  const s = new AppSignInSession("steam", "Example Arcade", flow, { id: "acc-1" }, {});
  await assert.rejects(s.accessToken(), (e: unknown) => e instanceof LifeApiError && e.owner);
});

const get: GetOptions = { service: "steam", hosts: ["api.example.com"], refused: (status) => new LifeApiError("steam", status, `refused ${status}`), unreachable: "Couldn't reach Example Arcade" };

test("a read refused with 401 refreshes once and tries again with the new token", async () => {
  const { s } = await session();
  const seen: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const auth = (init.headers as Record<string, string>).Authorization;
    seen.push(auth);
    return auth === "Bearer a1" ? new Response("{}", { status: 401 }) : Response.json({ games: 3 });
  }) as typeof fetch;
  assert.deepEqual(await s.get("https://api.example.com/games", get), { games: 3 });
  assert.deepEqual(seen, ["Bearer a1", "Bearer a2"]);
});

test("refused again with a fresh token: the sign-in is over", async () => {
  const { s } = await session();
  globalThis.fetch = (async () => new Response("{}", { status: 401 })) as typeof fetch;
  await assert.rejects(s.get("https://api.example.com/games", get), (e: unknown) => e instanceof LifeApiError && e.owner && /Sign in again/.test(e.message));
});

test("only the source's own hosts are read", async () => {
  const { s } = await session();
  await assert.rejects(s.get("https://elsewhere.example.org/x", get), /only reads from api\.example\.com/);
});

// ---------- A fresh link each time (start) ----------

/** Example Arcade with a link that carries a one-time proof: the code it hands out goes with the proof it was made for. */
function startingFlow() {
  const made = new Map<string, string>();
  let n = 0;
  const f: AppSignIn = {
    start() {
      n++;
      made.set(`code-${n}`, `proof-${n}`);
      return { url: `https://www.example.com/sign-in?challenge=${n}`, keep: { proof: `proof-${n}` } };
    },
    async exchange(pasted, kept) {
      if (made.get(pasted) !== kept?.proof) throw new SignInAgain();
      return { access_token: "a1" };
    },
    refresh: flow.refresh,
  };
  return f;
}

test("start: a fresh link, and a ticket the app can't read that brings back what the source kept", async () => {
  const prev = process.env.CONNECTOR_ENCRYPTION_KEY;
  process.env.CONNECTOR_ENCRYPTION_KEY = "33".repeat(32);
  try {
    const f = startingFlow();
    const one = startSignIn(arcade.id, { now: T0, source: arcade, flow: f });
    assert.match(one.url, /challenge=1$/);
    assert.ok(!one.ticket.includes("proof-1"));
    assert.equal(Date.parse(one.expires_at), T0 + START_MINUTES * 60_000);
    const s = await signInWithPaste(arcade.id, "code-1", { now: T0 + 60_000, source: arcade, flow: f, ticket: one.ticket });
    assert.equal(asAppSignIn(s.tokens)!.access_token, "a1");
    // A second start is a new link: its code doesn't go with the first ticket.
    startSignIn(arcade.id, { now: T0, source: arcade, flow: f });
    await assert.rejects(signInWithPaste(arcade.id, "code-2", { now: T0, source: arcade, flow: f, ticket: one.ticket }), (e: unknown) => e instanceof AthenaInputError && /didn't accept that code/.test(e.message));
    // No ticket, a ticket that ran out, another source's: start again from Athena.
    const again = /That sign-in has run out\. Open the sign-in page from here again, then paste the new code\./;
    await assert.rejects(signInWithPaste(arcade.id, "code-1", { now: T0, source: arcade, flow: f }), (e: unknown) => e instanceof AthenaInputError && again.test(e.message));
    await assert.rejects(signInWithPaste(arcade.id, "code-1", { now: T0 + (START_MINUTES + 1) * 60_000, source: arcade, flow: f, ticket: one.ticket }), (e: unknown) => e instanceof AthenaInputError && again.test(e.message));
    await assert.rejects(signInWithPaste("another-arcade", "code-1", { now: T0, source: { ...arcade, id: "another-arcade" }, flow: f, ticket: one.ticket }), (e: unknown) => e instanceof AthenaInputError && again.test(e.message));
  } finally {
    if (prev === undefined) delete process.env.CONNECTOR_ENCRYPTION_KEY;
    else process.env.CONNECTOR_ENCRYPTION_KEY = prev;
  }
});

test("start: a source whose steps open their own links has no start", () => {
  assert.throws(() => startSignIn(arcade.id, { source: arcade, flow }), (e: unknown) => e instanceof AthenaInputError);
});
