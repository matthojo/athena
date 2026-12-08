/**
 * The contract kit for `plays`, `library` and `habits` (lib/capabilities/plays.ts, library.ts, habits.ts). A source's
 * own test (sources/<id>/<id>.test.ts) runs it on made-up fixtures:
 *
 *   await playsContract({ manifest, server, tools: (name, args) => ({ items: [...] }) });
 *
 * It opens the source's hourly check (and history load, when it has one) on a made-up account whose tools answer
 * from `tools`, or whose requests `fetch` answers, and checks:
 *  - the server implements what the manifest says: an hourly check or a history load (`loadsHistory`) or an import;
 *  - every entry fits the contract: a Day entry of a kind the manifest lists, under the source's own storage key or a
 *    `writes`, with a stable id, and a habit under `<day>:<key>`;
 *  - every title for Watch & read fits the library contract;
 *  - the same read twice gives the same ids (what makes writing again change nothing);
 *  - a history load's pages end, each cursor new;
 *  - no request leaves for a host the manifest doesn't list;
 *  - a service that refuses is a failure the adapter recognises (`refusal`).
 *
 * Test code: it patches the adapter's `open` and the global fetch for the length of one check, and puts them back.
 */
import assert from "node:assert/strict";
import type { SourceManifest } from "../sources/types";
import { storageKeyOf } from "../sources/types";
import type { SourceServer } from "#netlify/lib/sources";
import type { RecentRead, RecentStream } from "#netlify/lib/connectors/media-sync";
import type { BackfillPage } from "#netlify/lib/connectors/backfill";
import { playProblems, playSources, type DatedEntry } from "./plays";
import { libraryProblems, librarySources, type WatchReadInput } from "./library";
import { habitProblems } from "./habits";

type Row = Record<string, unknown>;

export interface PlaysKitOptions {
  manifest: SourceManifest;
  server: SourceServer;
  /** The made-up account's tools: what each answers, as the adapter's own JSON. */
  tools?: (name: string, args: Row) => unknown;
  /** Or its requests, for a source that calls its API without tools: the body for each URL. */
  fetch?: (url: URL, init?: RequestInit) => unknown;
  /** The account's sign-in and what the owner allows; every read tool by default. */
  connector?: Row;
  secrets?: Row;
  /** When the check reads from, and its clock. */
  since?: number;
  now?: number;
  tz?: string;
  /** History streams to leave out, by id, with the reason in the test (one that writes outside Days). */
  skipHistory?: string[];
  /** A refusal: answering every request with this status (at the network, through the real adapter) must fail in a way the adapter names. */
  refusal?: number;
}

/** Everything a check and a history load read, from one source's made-up account. */
export interface KitRead {
  entries: DatedEntry[];
  watchRead: WatchReadInput[];
}

const NOW = Date.parse("2026-11-12T10:00:00Z");

/** Run `fn` with the adapter's account and the network made up; restores both after. */
async function withMadeUp<T>(o: PlaysKitOptions, fn: () => Promise<T>): Promise<{ value: T; hosts: string[] }> {
  const adapter = o.server.adapter;
  const hosts: string[] = [];
  const realFetch = globalThis.fetch;
  const realOpen = adapter?.open;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    hosts.push(url.hostname);
    if (o.refusal) return new Response("{}", { status: o.refusal, headers: { "content-type": "application/json" } });
    if (!o.fetch) throw new Error(`no made-up answer for ${url.hostname}`);
    const body = o.fetch(url, init);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  if (adapter && o.tools) {
    adapter.open = async () => ({
      tools: [],
      async call(name: string, args: Row) {
        if (o.refusal) throw Object.assign(new Error("refused"), { status: o.refusal });
        return { text: JSON.stringify(o.tools!(name, args) ?? {}), isError: false };
      },
    });
  }
  try {
    return { value: await fn(), hosts };
  } finally {
    globalThis.fetch = realFetch;
    if (adapter && realOpen) adapter.open = realOpen;
  }
}

function connectorOf(o: PlaysKitOptions): Row {
  const m = o.manifest;
  const conn = m.connections.find((c) => c.via === "direct");
  return { id: "kit-account", provider: m.id, name: m.label, account_label: "kit", auth_type: conn?.auth ?? m.auth, oauth: {}, scope: m.scope, url: m.url, allowed_tools: m.readTools, status: "connected", ...o.connector };
}

async function readRecent(o: PlaysKitOptions, streams: RecentStream[]): Promise<KitRead> {
  const out: KitRead = { entries: [], watchRead: [] };
  const now = o.now ?? NOW;
  for (const s of streams) {
    const r: RecentRead = await s.read(o.since ?? now - 2 * 86_400_000, { tz: o.tz ?? "Europe/London", now, state: {}, allowed: new Set(o.manifest.readTools) });
    out.entries.push(...r.entries);
    // Music comes as single plays, each under its album-and-day entry's id; the check folds them into that one entry.
    const folded = new Map<string, DatedEntry>();
    for (const p of r.plays ?? []) folded.set(`${p.date}\u0000${p.entry.source}\u0000${p.entry.external_id}`, { date: p.date, entry: p.entry });
    out.entries.push(...folded.values());
    out.watchRead.push(...(r.watchRead ?? []));
  }
  return out;
}

async function readHistory(o: PlaysKitOptions): Promise<KitRead> {
  const load = o.server.capabilities?.plays?.backfill;
  const out: KitRead = { entries: [], watchRead: [] };
  if (!load) return out;
  const streams = await load.open(connectorOf(o) as never, (o.secrets ?? { tokens: { access_token: "kit" } }) as never, { tz: o.tz ?? "Europe/London" });
  for (const s of streams.filter((x) => !o.skipHistory?.includes(x.id))) {
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let n = 0; ; n++) {
      assert.ok(n < 50, `${o.manifest.id}: ${s.id}'s pages end`);
      const page: BackfillPage = await s.page(cursor);
      assert.ok(page.read >= 0, `${o.manifest.id}: ${s.id} says how many items it read`);
      out.entries.push(...page.entries);
      out.watchRead.push(...(page.watchRead ?? []));
      if (!page.next || !page.read) break;
      assert.ok(!seen.has(page.next), `${o.manifest.id}: ${s.id}'s cursor moves on`);
      seen.add(page.next);
      cursor = page.next;
    }
  }
  return out;
}

/** Check a read against the contracts; returns it for the source's own assertions. */
export function checkRead(manifest: SourceManifest, read: KitRead): KitRead {
  const key = storageKeyOf(manifest.id);
  const plays = manifest.capabilities.plays;
  const sources = playSources(key, plays);
  const ids = new Set<string>();
  for (const p of read.entries) {
    const where = `${manifest.id}: ${p.date} ${p.entry.kind} ${p.entry.external_id}`;
    const problems = p.entry.kind === "habit" && manifest.capabilities.habits ? habitProblems(p, key) : playProblems(p, { sources, kinds: plays?.kinds, covers: plays?.covers });
    assert.deepEqual(problems, [], where);
    const id = `${p.date}\u0000${p.entry.source}\u0000${p.entry.external_id}`;
    assert.ok(!ids.has(id), `${where}: once per read`);
    ids.add(id);
  }
  const lib = manifest.capabilities.library;
  if (read.watchRead.length) assert.ok(lib, `${manifest.id}: titles for Watch & read, but the manifest has no library`);
  for (const w of read.watchRead) assert.deepEqual(libraryProblems(w, { sources: librarySources(key, lib), kinds: lib?.kinds }), [], `${manifest.id}: ${w.kind} ${w.title}`);
  return read;
}

/** Run the kit. Resolves to what the check and the history load read, already checked. */
export async function playsContract(o: PlaysKitOptions): Promise<{ recent: KitRead; history: KitRead }> {
  const m = o.manifest;
  const caps = o.server.capabilities ?? {};
  const impl = caps.plays ?? caps.habits;
  assert.ok(impl, `${m.id}: implements plays or habits`);
  assert.ok(impl.recent || "backfill" in impl || impl.importer, `${m.id}: has a way in`);
  if (m.loadsHistory) assert.ok(caps.plays?.backfill, `${m.id}: loadsHistory says it has a history load`);
  if (caps.plays?.backfill) assert.ok(m.loadsHistory, `${m.id}: a history load needs loadsHistory in the manifest`);
  if (m.capabilities.library) assert.ok(caps.library, `${m.id}: implements library`);

  const recent = impl.recent;
  const open = async () => (recent ? recent.open(connectorOf(o) as never, (o.secrets ?? { tokens: { access_token: "kit" } }) as never, { tz: o.tz ?? "Europe/London" }) : []);
  const plain: PlaysKitOptions = { ...o, refusal: undefined };
  const first = await withMadeUp(plain, async () => ({ recent: checkRead(m, await readRecent(plain, await open())), history: checkRead(m, await readHistory(plain)) }));
  const again = await withMadeUp(plain, async () => ({ recent: await readRecent(plain, await open()), history: await readHistory(plain) }));
  const idsOf = (r: KitRead) => r.entries.map((e) => `${e.date} ${e.entry.source} ${e.entry.external_id}`).sort();
  assert.deepEqual(idsOf(again.value.recent), idsOf(first.value.recent), `${m.id}: the same read twice gives the same ids`);
  assert.deepEqual(idsOf(again.value.history), idsOf(first.value.history), `${m.id}: the same history twice gives the same ids`);

  // "*": the owner's own server (Jellyfin, Mastodon), at the account's address.
  const hostOk = (h: string) => m.hosts.includes("*") || m.hosts.some((x) => h === x || h.endsWith(`.${x}`)) || (typeof o.connector?.url === "string" && new URL(o.connector.url).hostname === h);
  for (const h of first.hosts) assert.ok(hostOk(h), `${m.id}: called ${h}, which the manifest's hosts don't list`);

  // A service that refuses, at the network: the real adapter opens the account, and its failure() names what went wrong.
  if (o.refusal && recent && o.server.adapter) {
    const refused: PlaysKitOptions = { ...o, tools: undefined };
    let thrown: unknown;
    await withMadeUp(refused, async () => {
      try {
        await readRecent(refused, await open());
      } catch (e) {
        thrown = e;
      }
    });
    assert.ok(thrown, `${m.id}: a refused read fails`);
    assert.ok(o.server.adapter.failure(thrown), `${m.id}: its adapter names a refusal (${o.refusal})`);
  }
  return { recent: first.value.recent, history: first.value.history };
}
