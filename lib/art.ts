/**
 * Artwork for Days and Watch & read: film and show posters, book covers,
 * album art and game headers. Never people's photos. docs: security/outside-services has the
 * rules.
 *
 * Fetched once, by the server. The browser never asks a third party for an
 * image: it asks GET /api/art/:id, behind the app's token, and gets a copy
 * Athena keeps.
 *
 *  - Where art comes from (ArtHint, first that works wins): the cover a
 *    source sent with an entry and the entry keeps (EntryInput.image, from
 *    the hosts its PlaysMeta.covers lists: Xbox, RetroAchievements, Steam),
 *    an image address an adapter returned (Letterboxd's poster in its RSS,
 *    Spotify's and Last.fm's album images), a link's own source's public art (its
 *    sources/<id>/art.ts: a Steam header, a Spotify cover, a Letterboxd
 *    poster, a YouTube thumbnail), a thumbnail on the owner's own
 *    Plex or Jellyfin server, and a lookup by name: an ISBN, a book's
 *    title, an album, a film or a show (lib/capabilities/art.ts). A lookup
 *    asks each source with the art capability that finds its kind, lowest
 *    manifest `order` first; one that isn't ready (no key yet) is skipped.
 *  - What's fetched: https only, from ART_HOSTS and the art sources' image
 *    hosts (or the owner's own media server for an `own` hint), every
 *    redirect hop checked again and every host resolved and refused if it's
 *    internal. 6 seconds and 6 MB at most; the bytes must be a JPEG, PNG,
 *    WebP or GIF.
 *  - What's kept: two WebP sizes (sm, 240 px on the long edge; lg, 800 px),
 *    sealed under the data key in Netlify Blobs (store "athena-art"), and an
 *    `art` row (blind-index id, the large size's pixels, a tone (average colour) for
 *    the placeholder). The id is a blind index of the original bytes, so the
 *    same cover from two addresses is kept once. `art_sources` maps a blind
 *    index of each source to its art, or to nothing for a fortnight when the
 *    source had none.
 *
 * attachArt() is the one way art gets onto entries: the days data session
 * calls it while it builds a day. It never throws.
 */
import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import sharp, { type Sharp } from "sharp";
import { assertPublicHost, publicFetch } from "../netlify/lib/connectors/icons";
import { blindIndex, blindIndexes, currentKeyId, dataKeyConfigured, openBytes, sealBytes } from "./data-box";
import { qRaw } from "./db";
import { NOT_MUSIC, TRACK_SOURCES } from "./music";
import { VIDEO_SOURCES } from "./capabilities/library-registry";
import { SOURCE_ART } from "../sources/art";
import { SOURCE_MANIFESTS } from "../sources/index";
import { artQueryKey, artQueryKind, hostListed, type ArtMeta, type ArtQuery, type LookupKit } from "./capabilities/art";
import { storageKeyOf, type CapabilityMeta } from "./sources/types";
import type { PlaysMeta } from "./capabilities/plays";
import type { CapabilityImplementations, SourceServer } from "../netlify/lib/sources";
import type {} from "./capabilities/art.server";
import type {} from "./capabilities/metadata.server";
import type {} from "./capabilities/genres.server";

import { musicKey } from "./capabilities/art";

export { musicKey };

// ---------- Shapes ----------

/** What a day entry carries (DayEntry.art in lib/day-types.ts). */
export interface ArtRef {
  id: string;
  w: number;
  h: number;
  /** "#rrggbb": the placeholder's colour while the image loads. */
  tone?: string;
}

/** Where an entry's art might come from. The first that gives an image wins. */
export type ArtHint =
  /** An image address. With `hosts`, fetched from those hosts only (a played entry's cover, from its source's PlaysMeta.covers). */
  | { url: string; hosts?: readonly string[] }
  /** A source's own public art for one of its links (sources/<id>/art.ts): `lookup` is the source id, `ref` what it read from the link. */
  | { lookup: string; ref: string }
  | { own: { url: string; headers?: Record<string, string>; key: string } }
  /** A lookup by name, asked of the art sources (lib/capabilities/art.ts). */
  | ArtQuery;

export type ArtSize = "sm" | "lg";

/** What a source's art lookup gets to fetch with: the one safe fetch, and the host allowlist. */
export interface ArtKit {
  safeFetch: typeof safeFetch;
  artUrlAllowed: typeof artUrlAllowed;
  ArtFetchError: typeof ArtFetchError;
}

/**
 * A source's own public art for its links, no account needed (sources/<id>/art.ts, listed in sources/art.ts): a
 * Spotify album's cover, a Letterboxd poster, a Steam header, a YouTube thumbnail. Every host it fetches from is in
 * ART_HOSTS, LOOKUP_HOSTS or PAGE_HOSTS below.
 */
export interface ArtLookup {
  /** The kinds it gives art for: day entries' ("listened") and Ask's cited sources' ("track"). */
  kinds: readonly string[];
  /** What it looks up from a link of its own, or null for any other link. */
  fromLink(url: string): string | null;
  /** The ref's identity, kept in art_sources: never change one, or every cover is fetched again. Null when it isn't valid. */
  key(ref: string): string | null;
  /** The image's bytes; null when there's none (remembered for a fortnight). Throws to try again later. */
  fetch(ref: string, kit: ArtKit): Promise<Buffer | null>;
}

// ---------- Limits ----------

/** Longest edge of each kept size, in pixels. */
export const ART_SIZES: Record<ArtSize, number> = { sm: 240, lg: 800 };
/** Largest source image fetched. */
export const MAX_SOURCE_BYTES = 6 * 1024 * 1024;
/** Per request, each redirect included. */
export const FETCH_TIMEOUT_MS = 6_000;
/** A source with no art is asked again after this long. */
export const MISS_RETRY_MS = 14 * 86_400_000;
/** How long attachArt() spends fetching new art, by default. */
export const DEFAULT_BUDGET_MS = 2_500;
const PARALLEL = 4;
const MAX_REDIRECTS = 3;

// ---------- The allowlist ----------

/** Image hosts Athena fetches art from, besides the art sources' own (artImageHosts). Anything else is refused. */
export const ART_HOSTS: readonly string[] = [
  "a.ltrbxd.com", // Letterboxd posters
  "i.scdn.co", // Spotify album art
  "mosaic.scdn.co",
  "lastfm.freetls.fastly.net", // Last.fm album art
  "shared.akamai.steamstatic.com", // Steam headers
  "shared.fastly.steamstatic.com",
  "cdn.akamai.steamstatic.com",
  "cdn.cloudflare.steamstatic.com",
  "i.ytimg.com", // YouTube video thumbnails (Watch & read's videos only)
];
/** Hosts matched by suffix. */
const ART_HOST_SUFFIXES: readonly string[] = [".spotifycdn.com"];
/** Spotify's oEmbed, for a Spotify link's cover. A lookup by name asks only its own source's hosts (lookupKit). JSON only, never shown. */
export const LOOKUP_HOSTS: readonly string[] = ["open.spotify.com"];
/** The one page read for its art: a Letterboxd film page names its poster in its structured data. */
export const PAGE_HOSTS: readonly string[] = ["letterboxd.com"];

/** True when Athena may fetch art from this address (https, an allowed host, no credentials in it). */
export function artUrlAllowed(raw: string | URL, ownHost?: string): boolean {
  let url: URL;
  try {
    url = typeof raw === "string" ? new URL(raw) : raw;
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443" && !(ownHost && url.host === ownHost))) return false;
  const host = url.hostname.toLowerCase();
  if (ownHost) return url.host.toLowerCase() === ownHost.toLowerCase();
  return ART_HOSTS.includes(host) || ART_HOST_SUFFIXES.some((s) => host.endsWith(s) && host.length > s.length) || hostListed(host, artImageHosts());
}

// ---------- Fetching ----------

export class ArtFetchError extends Error {
  constructor(
    readonly reason: "not_allowed" | "internal" | "timeout" | "too_big" | "not_image" | "http" | "failed",
    message?: string,
  ) {
    super(message ?? reason);
  }
}

/** Replaceable in tests: the network and the DNS check. */
export const artDeps = {
  fetch: (input: string | URL, init?: RequestInit) => publicFetch(input, init),
  assertPublic: (url: URL) => assertPublicHost(url),
  now: () => Date.now(),
  timeoutMs: FETCH_TIMEOUT_MS,
};

/** What the bytes are, from their first few bytes. Only the four web image types are kept. */
export function sniffImage(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "image/gif" | null {
  const at = (i: number, ...v: number[]) => v.every((x, j) => b[i + j] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/**
 * GET an allowed address with redirects followed by hand (each hop checked
 * against the allowlist and the DNS check), a timeout and a byte cap.
 * `accept: "json"` is for lookups; everything else must be an image. `hosts`
 * narrows what's allowed to exactly those hosts (one source's own).
 */
export async function safeFetch(
  raw: string,
  opts: { headers?: Record<string, string>; ownHost?: string; accept?: "image" | "json" | "html"; maxBytes?: number; hosts?: readonly string[] } = {},
): Promise<Buffer> {
  const maxBytes = opts.maxBytes ?? MAX_SOURCE_BYTES;
  const allowed = (u: URL) =>
    opts.hosts
      ? u.protocol === "https:" && !u.username && !u.password && (!u.port || u.port === "443") && hostListed(u.hostname, opts.hosts)
      : opts.accept === "json"
      ? u.protocol === "https:" && LOOKUP_HOSTS.includes(u.hostname) && !u.username
      : opts.accept === "html"
        ? u.protocol === "https:" && PAGE_HOSTS.includes(u.hostname) && !u.username
        : artUrlAllowed(u, opts.ownHost);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ArtFetchError("not_allowed");
  }
  // One deadline for the whole fetch, redirects included (a timer of our own: AbortSignal.timeout doesn't hold the process open).
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(Object.assign(new Error("timed out"), { name: "TimeoutError" })), artDeps.timeoutMs);
  try {
    return await fetchHops(url, opts, maxBytes, allowed, ctl.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHops(
  start: URL,
  opts: { headers?: Record<string, string>; ownHost?: string; accept?: "image" | "json" | "html" },
  maxBytes: number,
  allowed: (u: URL) => boolean,
  deadline: AbortSignal,
): Promise<Buffer> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allowed(url)) throw new ArtFetchError("not_allowed", url.hostname);
    try {
      await artDeps.assertPublic(url);
    } catch {
      throw new ArtFetchError("internal", url.hostname);
    }
    let res: Response;
    try {
      res = await artDeps.fetch(url, {
        redirect: "manual",
        signal: deadline,
        // The owner's server's own header (Plex's or Jellyfin's token) only ever goes to that server.
        headers: { Accept: opts.accept === "json" ? "application/json" : opts.accept === "html" ? "text/html" : "image/webp,image/*;q=0.9", "User-Agent": "Athena-personal-notes/1.0", ...(opts.ownHost && url.host === opts.ownHost ? opts.headers : opts.accept === "json" ? opts.headers : {}) },
      });
    } catch (error) {
      throw new ArtFetchError((error as Error)?.name === "TimeoutError" || deadline.aborted ? "timeout" : "failed");
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!next) throw new ArtFetchError("http", String(res.status));
      url = new URL(next, url);
      continue;
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      throw new ArtFetchError("http", String(res.status));
    }
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > maxBytes) {
      await res.body.cancel().catch(() => undefined);
      throw new ArtFetchError("too_big");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new ArtFetchError("too_big");
        }
        chunks.push(Buffer.from(value));
      }
    } catch (error) {
      if (error instanceof ArtFetchError) throw error;
      throw new ArtFetchError(deadline.aborted ? "timeout" : "failed");
    }
    const bytes = Buffer.concat(chunks);
    if ((opts.accept ?? "image") === "image" && !sniffImage(bytes)) throw new ArtFetchError("not_image");
    return bytes;
  }
  throw new ArtFetchError("http", "too many redirects");
}

// ---------- Resizing ----------

export interface PreparedArt {
  sm: Buffer;
  lg: Buffer;
  /** The large size's pixels. */
  w: number;
  h: number;
  tone: string;
}

const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** Images above this many pixels are refused from their header, before any decode. */
export const MAX_DECODE_PIXELS = 25_000_000;
/** A JPEG is decoded at a reduced size, so a large one costs little: a full-size phone photo is kept. */
export const MAX_JPEG_PIXELS = 60_000_000;

export interface DecodedImage {
  w: number;
  h: number;
  /** A fresh pipeline over the decoded pixels: derive every other size and the tone from this, never from the source bytes. */
  from(): Sharp;
}

/**
 * Decode untrusted image bytes exactly once, to sRGB pixels at most `edge` on
 * the long side (EXIF orientation applied, metadata dropped). The header is
 * read first and anything over the limit (25 megapixels; 60 for a JPEG) is
 * refused there, so a small crafted file can't make several full-size
 * decodes run side by side.
 */
export async function decodeImage(bytes: Uint8Array, edge: number): Promise<DecodedImage> {
  // The limit goes by what the bytes are, not by what a header claims to be.
  const limit = sniffImage(bytes) === "image/jpeg" ? MAX_JPEG_PIXELS : MAX_DECODE_PIXELS;
  const opts = { limitInputPixels: limit, animated: false, failOn: "error" as const };
  const meta = await sharp(bytes, opts).metadata();
  if (!meta.width || !meta.height || meta.width * meta.height > limit || (limit === MAX_JPEG_PIXELS && meta.format !== "jpeg")) throw new Error("image too large");
  const { data, info } = await sharp(bytes, opts)
    .rotate()
    .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .raw({ depth: "uchar" })
    .toBuffer({ resolveWithObject: true });
  const raw = { width: info.width, height: info.height, channels: info.channels };
  return { w: info.width, h: info.height, from: () => sharp(data, { raw }) };
}

/** Two WebP sizes and the overall colour. EXIF orientation is applied; metadata is dropped. */
export async function prepareArt(bytes: Buffer): Promise<PreparedArt> {
  const d = await decodeImage(bytes, ART_SIZES.lg);
  // The tone is the image's average colour. sharp's "dominant" picks the most common coarse bin, which on real
  // covers is usually the black or white background (The Wager came out #081818, Hades #080808); the average
  // reads as the cover (teal, warm brown) while it loads.
  const [lg, sm, mean] = await Promise.all([
    d.from().webp({ quality: 80, effort: 4 }).toBuffer(),
    d.from().resize({ width: ART_SIZES.sm, height: ART_SIZES.sm, fit: "inside", withoutEnlargement: true }).webp({ quality: 76, effort: 4 }).toBuffer(),
    d.from().removeAlpha().resize(1, 1, { fit: "fill", kernel: "cubic" }).raw().toBuffer(),
  ]);
  return { lg, sm, w: d.w, h: d.h, tone: `#${hex(mean[0])}${hex(mean[1])}${hex(mean[2])}` };
}

// ---------- Storing ----------

const STORE = "athena-art";
let storeFor: () => ReturnType<typeof getStore> = () => getStore({ name: STORE, consistency: "strong" });
/** Replace the blob store (tests). */
export function useArtStore(make: () => ReturnType<typeof getStore>): void {
  storeFor = make;
}

const ART_ID = /^[A-Za-z0-9_-]{22}$/;
export const isArtId = (raw: unknown): raw is string => typeof raw === "string" && ART_ID.test(raw);

/**
 * A source's identity before any lookup: what dedupes it. Titles are folded so "The Wager" and "the wager " match. A
 * lookup by name has one per art source that finds its kind (artTries); this is the first's.
 */
export function sourceKey(hint: ArtHint): string | null {
  if ("url" in hint) {
    try {
      const u = new URL(hint.url);
      u.hash = "";
      return `url:${u.toString()}`;
    } catch {
      return null;
    }
  }
  if ("lookup" in hint) return SOURCE_ART[hint.lookup]?.key(hint.ref) ?? null;
  if ("own" in hint) return hint.own.key ? `own:${hint.own.key}` : null;
  return artTries(hint)[0]?.key ?? null;
}

const sourceHash = (key: string) => blindIndex("other", `art-src\u0000${key}`);
const sourceHashes = (key: string) => blindIndexes("other", `art-src\u0000${key}`);

/** Keep these bytes as art (or find them already kept), and remember the source. */
export async function storeArt(key: string, bytes: Buffer): Promise<ArtRef> {
  const id = blindIndex("other", `art-img\u0000${createHash("sha256").update(bytes).digest("hex")}`);
  const src = sourceHash(key);
  if (!id || !src) throw new Error("no data key");
  const [have] = await qRaw<{ w: number; h: number; tone: string | null }>(`SELECT w, h, tone FROM art WHERE id = $1`, [id]);
  let ref: ArtRef;
  if (have) {
    ref = { id, w: have.w, h: have.h, ...(have.tone ? { tone: have.tone } : {}) };
  } else {
    const p = await prepareArt(bytes);
    const store = storeFor();
    const lg = sealBytes(p.lg);
    const sm = sealBytes(p.sm);
    await store.set(`${id}/lg`, new Uint8Array(lg.sealed).buffer as ArrayBuffer);
    await store.set(`${id}/sm`, new Uint8Array(sm.sealed).buffer as ArrayBuffer);
    await qRaw(`INSERT INTO art (id, w, h, tone, bytes, kid) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`, [id, p.w, p.h, p.tone, p.lg.length + p.sm.length, lg.kid]);
    ref = { id, w: p.w, h: p.h, tone: p.tone };
  }
  await linkSource(src, id);
  return ref;
}

async function linkSource(src: string, artId: string | null): Promise<void> {
  await qRaw(
    `INSERT INTO art_sources (source_hash, art_id, checked_at) VALUES ($1, $2, now())
     ON CONFLICT (source_hash) DO UPDATE SET art_id = EXCLUDED.art_id, checked_at = now()`,
    [src, artId],
  );
}

/** One kept size, opened. Null when there's no such art (or it can't be opened here). */
export async function readArt(id: string, size: ArtSize): Promise<Buffer | null> {
  if (!isArtId(id)) return null;
  const sealed = await storeFor().get(`${id}/${size}`, { type: "arrayBuffer" });
  if (!sealed) return null;
  try {
    return openBytes(new Uint8Array(sealed));
  } catch {
    return null;
  }
}

/**
 * After a key rotation: re-seal art still under an old key, within `budgetMs`
 * (lib/encryption.ts calls this). In id order with a cursor, so art that
 * won't open is counted and passed, never in the way of the rest. Ids stay as they are: entries point at them.
 */
export async function resealArt(budgetMs = 4_000): Promise<{ resealed: number; failed: number }> {
  const kid = currentKeyId();
  const report = { resealed: 0, failed: 0 };
  if (!kid) return report;
  const until = Date.now() + budgetMs;
  const store = storeFor();
  let after = "";
  for (;;) {
    const rows = await qRaw<{ id: string }>(`SELECT id FROM art WHERE kid <> $1 AND id > $2 ORDER BY id LIMIT 50`, [kid, after]);
    if (!rows.length) return report;
    for (const { id } of rows) {
      if (Date.now() > until) return report;
      try {
        // Both sizes are opened before either is written; bytes that are gone have nothing left to re-seal.
        const next: Array<[string, Buffer]> = [];
        for (const key of [`${id}/lg`, `${id}/sm`]) {
          const sealed = await store.get(key, { type: "arrayBuffer" });
          if (sealed) next.push([key, sealBytes(openBytes(new Uint8Array(sealed))).sealed]);
        }
        for (const [key, sealed] of next) await store.set(key, new Uint8Array(sealed).buffer as ArrayBuffer);
        await qRaw(`UPDATE art SET kid = $2 WHERE id = $1`, [id, kid]);
        report.resealed++;
      } catch {
        report.failed++;
      }
    }
    after = rows[rows.length - 1].id;
  }
}

/** How many images Athena keeps (Settings). */
export async function artCount(): Promise<number> {
  try {
    const [row] = await qRaw<{ n: string | number }>(`SELECT count(*) AS n FROM art`);
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}

// ---------- Lookups by name (lib/capabilities/art.ts, metadata.ts, genres.ts) ----------

type LookupCapability = "art" | "metadata" | "genres";

/** A source with a lookup capability: its manifest's entry and, once loaded, its implementation. */
export interface Lookup<K extends LookupCapability> {
  id: string;
  order: number;
  meta: CapabilityMeta[K];
  implementation: CapabilityImplementations[K];
}

/** The sources that declare a capability, lowest order first. Read from the registry each time, so a source added in a test counts. */
function declaring<K extends LookupCapability>(cap: K) {
  return SOURCE_MANIFESTS.filter((m) => m.capabilities[cap]).sort((a, b) => a.order - b.order);
}

/** Every art source's image hosts. */
export const artImageHosts = (): string[] => declaring("art").flatMap((m) => (m.capabilities.art as ArtMeta).images);

let servers: Promise<readonly SourceServer[]> | null = null;
/** Every source's server half, loaded on first use: the registry imports all of them. */
const sourceServers = () => (servers ??= import("../sources/server").then((m) => m.SOURCE_SERVERS));

/** The sources with this capability and their implementations, lowest order first. */
export async function lookups<K extends LookupCapability>(cap: K): Promise<Array<Lookup<K>>> {
  const all = await sourceServers();
  return declaring(cap).flatMap((m) => {
    const implementation = all.find((s) => s.id === m.id)?.capabilities?.[cap] as CapabilityImplementations[K] | undefined;
    return implementation ? [{ id: m.id, order: m.order, meta: m.capabilities[cap] as CapabilityMeta[K], implementation }] : [];
  });
}

/** What a source's lookup fetches with: JSON from its own hosts, minus its image hosts. */
export function lookupKit(sourceId: string): LookupKit {
  const m = SOURCE_MANIFESTS.find((x) => x.id === sourceId);
  const images = (m?.capabilities.art as ArtMeta | undefined)?.images ?? [];
  const hosts = (m?.hosts ?? []).filter((h) => !images.includes(h));
  return {
    async json<T>(url: string | URL, o: { headers?: Record<string, string>; maxBytes?: number } = {}): Promise<T> {
      return JSON.parse((await safeFetch(String(url), { accept: "json", hosts, headers: o.headers, maxBytes: o.maxBytes ?? 512 * 1024 })).toString("utf8")) as T;
    },
    fail: (status) => new ArtFetchError("http", String(status)),
  };
}

/** One way to try a hint: its key in art_sources and, for a lookup by name, the art source asked. */
export interface ArtTry {
  hint: ArtHint;
  key: string;
  via?: string;
}

/** The ways to try a hint, best first: one for an address or a link's own art; for a lookup, one per art source that finds its kind. */
export function artTries(hint: ArtHint): ArtTry[] {
  const kind = artQueryKind(hint);
  if (!kind) {
    const key = sourceKey(hint);
    return key ? [{ hint, key }] : [];
  }
  const base = artQueryKey(hint as ArtQuery);
  if (!base) return [];
  return declaring("art").flatMap((m) => {
    const meta = m.capabilities.art as ArtMeta;
    return meta.kinds.includes(kind) ? [{ hint, key: `${meta.keyPrefix ?? `${m.id}:`}${base}`, via: m.id }] : [];
  });
}

/** One try's image. Null: this source has no art (remembered); throws: try again later. */
export async function fetchTry(x: ArtTry, art: ReadonlyMap<string, Lookup<"art">>): Promise<Buffer | null> {
  const hint = x.hint;
  try {
    if (x.via) {
      const l = art.get(x.via);
      if (!l) return null;
      const url = await l.implementation.image(hint as ArtQuery, lookupKit(x.via));
      return url ? await safeFetch(url, { hosts: l.meta.images }) : null;
    }
    if ("url" in hint) return await safeFetch(hint.url, hint.hosts ? { hosts: hint.hosts } : {});
    if ("lookup" in hint) {
      const l = SOURCE_ART[hint.lookup];
      return l ? await l.fetch(hint.ref, ART_KIT) : null;
    }
    if ("own" in hint) {
      const u = new URL(hint.own.url);
      return await safeFetch(hint.own.url, { ownHost: u.host, headers: hint.own.headers });
    }
    return null;
  } catch (error) {
    // A 404, a refused host or something that isn't an image: this source has none. A timeout or a 5xx: later.
    if (error instanceof ArtFetchError && (error.reason === "timeout" || error.reason === "failed" || (error.reason === "http" && /^(5\d\d|429)$/.test(error.message)))) throw error;
    return null;
  }
}

/** The art sources these tries ask that can be asked now, by id. One whose `ready` says no (no key yet) is left out. */
async function readyArt(tries: ArtTry[]): Promise<Map<string, Lookup<"art">>> {
  const asked = new Set(tries.flatMap((x) => (x.via ? [x.via] : [])));
  if (!asked.size) return new Map();
  const isReady = async (l: Lookup<"art">) => {
    try {
      return l.implementation.ready ? await l.implementation.ready() : true;
    } catch {
      return false;
    }
  };
  const ready = await Promise.all((await lookups("art")).filter((l) => asked.has(l.id)).map(async (l) => ((await isReady(l)) ? l : null)));
  return new Map(ready.flatMap((l) => (l ? [[l.id, l] as const] : [])));
}

// ---------- The hook ----------

export interface ArtOptions {
  /** How long to spend fetching new art (default 2.5 s). */
  budgetMs?: number;
  /** Keep the Function alive for fetches still going when the budget ends (Netlify's context.waitUntil). */
  waitUntil?: (p: Promise<unknown>) => void;
}

interface Known {
  art: ArtRef | null;
  checked: number;
}

/**
 * Put art on entries. Art already kept comes from one query; new art is
 * fetched for up to `budgetMs` (4 at a time, each source once even when
 * many entries share it), and anything left is fetched on a later call.
 * Lookups from a source that isn't ready (no key yet) are skipped. Without
 * the data key nothing is fetched (art is only kept sealed). Never throws:
 * an entry without art comes back as it was.
 */
export async function attachArt<E extends { id: string; art?: ArtRef }>(items: Array<{ entry: E; hints: ArtHint[] }>, opts: ArtOptions = {}): Promise<E[]> {
  const out = items.map((i) => i.entry);
  if (!items.length || !dataKeyConfigured()) return out;
  try {
    const keyed = items.map((i) => i.hints.flatMap(artTries));
    const allKeys = [...new Set(keyed.flat().map((x) => x.key))];
    const byHash = new Map<string, string>();
    for (const k of allKeys) for (const hsh of sourceHashes(k)) byHash.set(hsh, k);
    const rows = byHash.size
      ? await qRaw<{ source_hash: string; art_id: string | null; checked_at: Date | string; w: number | null; h: number | null; tone: string | null }>(
          `SELECT s.source_hash, s.art_id, s.checked_at, a.w, a.h, a.tone FROM art_sources s LEFT JOIN art a ON a.id = s.art_id WHERE s.source_hash = ANY($1::text[])`,
          [[...byHash.keys()]],
        )
      : [];
    const known = new Map<string, Known>();
    for (const r of rows) {
      const k = byHash.get(r.source_hash)!;
      const art = r.art_id && r.w && r.h ? { id: r.art_id, w: r.w, h: r.h, ...(r.tone ? { tone: r.tone } : {}) } : null;
      const prev = known.get(k);
      if (!prev || (art && !prev.art)) known.set(k, { art, checked: new Date(r.checked_at).getTime() });
    }

    const now = artDeps.now();
    const deadline = now + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
    const art = await readyArt(keyed.flat());
    const usable = (x: ArtTry) => !x.via || art.has(x.via);

    // First pass: art already kept. What's left needs a fetch, in hint order.
    const pending: Array<{ index: number; rest: ArtTry[] }> = [];
    keyed.forEach((ks, index) => {
      const list = ks.filter(usable);
      for (let j = 0; j < list.length; j++) {
        const k = known.get(list[j].key);
        if (k?.art) {
          out[index] = { ...out[index], art: k.art };
          return;
        }
        if (!k || now - k.checked > MISS_RETRY_MS) {
          pending.push({ index, rest: list.slice(j) });
          return;
        }
      }
    });
    if (!pending.length) return out;

    // Second pass: fetch, each source once.
    const inflight = new Map<string, Promise<ArtRef | null | undefined>>();
    const fetchOnce = (x: ArtTry): Promise<ArtRef | null | undefined> => {
      let p = inflight.get(x.key);
      if (!p) {
        p = (async () => {
          const k = known.get(x.key);
          if (k && (k.art || now - k.checked <= MISS_RETRY_MS)) return k.art;
          try {
            const bytes = await fetchTry(x, art);
            if (!bytes) {
              const src = sourceHash(x.key);
              if (src) await linkSource(src, null);
              return null;
            }
            return await storeArt(x.key, bytes);
          } catch {
            return undefined; // try again next time
          }
        })();
        inflight.set(x.key, p);
      }
      return p;
    };
    let next = 0;
    const worker = async () => {
      while (next < pending.length && artDeps.now() < deadline) {
        const job = pending[next++];
        for (const x of job.rest) {
          if (artDeps.now() >= deadline) return;
          const art = await withDeadline(fetchOnce(x), deadline);
          if (art) {
            out[job.index] = { ...out[job.index], art };
            break;
          }
          if (art === undefined) break; // unsettled: don't fall back to a worse source yet
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, pending.length) }, worker));
    // Fetches still going when the budget ran out finish after the reply (Netlify's context.waitUntil), so a slow cover is ready next time.
    if (opts.waitUntil && inflight.size) opts.waitUntil(Promise.allSettled([...inflight.values()]));
  } catch (error) {
    console.error("Athena art: attachArt failed", (error as Error)?.message);
  }
  return out;
}

/** The promise's value, or undefined once the deadline passes (the work carries on and is kept). */
function withDeadline<T>(p: Promise<T>, deadline: number): Promise<T | undefined> {
  const left = deadline - artDeps.now();
  if (left <= 0) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), left);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(undefined);
      },
    );
  });
}

/** Whether new art can be kept on this deploy (the data key seals it). */
export const artStorable = () => dataKeyConfigured() && !!currentKeyId();

// ---------- Day entries (lib/day-types.ts, owned by days data) ----------

/** The parts of a DayEntry art needs (structural, so lib/art.ts doesn't depend on the Days branch). */
export interface DayEntryLike {
  id: string;
  kind: string;
  source: string;
  title: string;
  subtitle?: string;
  url?: string;
  /** The cover address the source sent with it (EntryInput.image), fetched from the hosts its manifest lists for covers. */
  image?: string;
  art?: ArtRef;
}

/** What an adapter knew that the entry doesn't carry. All optional. */
export interface ArtExtras {
  /** An image address the source returned (Letterboxd's poster, Spotify's or Last.fm's album art). */
  image?: string;
  isbn?: string;
  /** A Plex or Jellyfin thumbnail through the owner's server. */
  own?: { url: string; headers?: Record<string, string>; key: string };
  /** Release year, for a better match by title. */
  year?: number;
  /** When the source knows: a film or a show. */
  type?: "film" | "show";
}

/** Kinds that have artwork. Posts, saves, chess, workouts and the rest never get any: they could be people's photos. */
export const ART_KINDS: readonly string[] = ["watched", "listened", "read", "highlight", "played"];
/** Sources whose "watched" isn't a film or a show, so no poster is looked up by title. */
const NOT_FILMS = new Set([...VIDEO_SOURCES, "youtube_music"]);

const ART_KIT: ArtKit = { safeFetch: (...a) => safeFetch(...a), artUrlAllowed, ArtFetchError };

/** A link's art from its own source (sources/<id>/art.ts), for a thing of this kind: a Spotify track's album, a Letterboxd film's poster. */
export function linkHints(url: string | null | undefined, kind: string): ArtHint[] {
  if (!url) return [];
  return Object.entries(SOURCE_ART).flatMap(([lookup, l]) => {
    if (!l.kinds.includes(kind)) return [];
    const ref = l.fromLink(url);
    return ref ? [{ lookup, ref }] : [];
  });
}

/** The hosts a source's covers are on (PlaysMeta.covers in lib/capabilities/plays.ts), by the source an entry names. */
export function coverHosts(source: string): readonly string[] {
  const m = SOURCE_MANIFESTS.find((x) => storageKeyOf(x.id) === source);
  return (m?.capabilities.plays as PlaysMeta | undefined)?.covers ?? [];
}

/** An entry's own cover as a hint, when it's https on one of its source's cover hosts; null otherwise. */
export function coverHint(e: Pick<DayEntryLike, "source" | "image">): ArtHint | null {
  if (!e.image) return null;
  const hosts = coverHosts(e.source);
  let url: URL;
  try {
    url = new URL(e.image);
  } catch {
    return null;
  }
  if (!hosts.length || url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || !hostListed(url.hostname.toLowerCase(), hosts)) return null;
  return { url: url.toString(), hosts };
}

/** The hints for one day entry, best first. */
export function dayEntryHints(e: DayEntryLike, extra: ArtExtras = {}): ArtHint[] {
  if (!ART_KINDS.includes(e.kind)) return [];
  const hints: ArtHint[] = [];
  if (extra.own?.url && extra.own.key) hints.push({ own: extra.own });
  // The cover the source sent with the entry: Xbox's title image, RetroAchievements' box art, Steam's header.
  const cover = coverHint(e);
  if (cover) hints.push(cover);
  if (extra.image && artUrlAllowed(extra.image)) hints.push({ url: extra.image });
  // From the entry's own link, no key needed: Spotify's oEmbed, a Letterboxd film page, a Steam header.
  hints.push(...linkHints(e.url, e.kind));
  if (e.kind === "read" || e.kind === "highlight") {
    if (extra.isbn) hints.push({ isbn: extra.isbn });
    if (e.title.trim()) hints.push({ book: { title: e.title, ...(e.subtitle ? { author: e.subtitle } : {}) } });
  }
  // Music without a cover from its source: the album by name (a track's album for Apple Music's tracks).
  const album = e.kind === "listened" ? albumHint(e) : null;
  if (album) hints.push(album);
  if (e.kind === "watched" && !NOT_FILMS.has(e.source) && e.title.trim()) {
    const show = extra.type ? extra.type === "show" : /\bS\d+\s*·?\s*E\d+\b|\bepisode\b|\bseason\b/i.test(e.subtitle ?? "");
    hints.push(show ? { show: { title: e.title, ...(extra.year ? { year: extra.year } : {}) } } : { film: { title: e.title, ...(extra.year ? { year: extra.year } : {}) } });
  }
  return hints;
}

/**
 * A listened entry's album by name: title is the album (a track for Apple
 * Music), subtitle the artist. An entry titled with the artist (tracks
 * from many albums) asks for the artist's best-known album. Podcasts and
 * audiobooks never.
 */
export function albumHint(e: { source: string; title: string; subtitle?: string }): ArtHint | null {
  if (NOT_MUSIC.includes(e.source)) return null;
  const artist = e.subtitle?.trim();
  if (!artist || !musicKey(artist)) return null;
  const title = e.title.trim();
  if (!title || musicKey(title) === musicKey(artist)) return { album: { artist } };
  return { album: { artist, title, ...((TRACK_SOURCES as readonly string[]).includes(e.source) ? { track: true } : {}) } };
}

/**
 * The one call the days data session makes: art onto a day's entries.
 * Entries that already have art keep it. Extras are keyed by entry id.
 */
export async function attachDayArt<E extends DayEntryLike>(entries: E[], extras: Map<string, ArtExtras> | Record<string, ArtExtras> = {}, opts: ArtOptions = {}): Promise<E[]> {
  const get = (id: string) => (extras instanceof Map ? extras.get(id) : extras[id]);
  const todo = entries.map((entry, i) => ({ i, entry, hints: entry.art ? [] : dayEntryHints(entry, get(entry.id)) })).filter((x) => x.hints.length);
  if (!todo.length) return entries;
  const done = await attachArt(todo, opts);
  const out = [...entries];
  todo.forEach((x, k) => (out[x.i] = done[k]));
  return out;
}

/**
 * What's already known about these sources, by source key, without
 * fetching anything (one query): the art kept, or null for a source asked
 * within the last fortnight that had none. A source never asked isn't in
 * the map. What Music reads on every load, so covers found in the
 * background show without each entry being written again.
 */
export async function cachedArt(hints: ArtHint[]): Promise<Map<string, ArtRef | null>> {
  const out = new Map<string, ArtRef | null>();
  if (!hints.length || !dataKeyConfigured()) return out;
  const byHash = new Map<string, string>();
  for (const h of hints) {
    const k = sourceKey(h);
    if (k) for (const hsh of sourceHashes(k)) byHash.set(hsh, k);
  }
  if (!byHash.size) return out;
  try {
    const rows = await qRaw<{ source_hash: string; art_id: string | null; checked_at: Date | string; w: number | null; h: number | null; tone: string | null }>(
      `SELECT s.source_hash, s.art_id, s.checked_at, a.w, a.h, a.tone FROM art_sources s LEFT JOIN art a ON a.id = s.art_id WHERE s.source_hash = ANY($1::text[])`,
      [[...byHash.keys()]],
    );
    const now = artDeps.now();
    for (const r of rows) {
      const k = byHash.get(r.source_hash)!;
      if (r.art_id && r.w && r.h) out.set(k, { id: r.art_id, w: r.w, h: r.h, ...(r.tone ? { tone: r.tone } : {}) });
      else if (!out.get(k) && now - new Date(r.checked_at).getTime() <= MISS_RETRY_MS) out.set(k, null);
    }
  } catch {
    // No art yet is no reason to fail the page.
  }
  return out;
}

// ---------- Watch & read (lib/memory.ts reading items) ----------

/** Watch & read's kinds, as day-entry kinds: only the ones with artwork. */
const READING_AS_ENTRY: Record<string, { kind: string; type?: "film" | "show" }> = {
  book: { kind: "read" },
  paper: { kind: "read" },
  film: { kind: "watched", type: "film" },
  tv: { kind: "watched", type: "show" },
  game: { kind: "played" },
  // An album, a song or a podcast with a Spotify link: its cover from Spotify's oEmbed.
  music: { kind: "listened" },
  podcast: { kind: "listened" },
};

/**
 * Art onto Watch & read items (GET /api/reading). An item whose link is a
 * YouTube video gets the video's thumbnail, whatever its kind; the rest go by
 * kind, as day entries do. Items with no source of art come back as they were.
 */
export async function readingArt<R extends { id: string; title: string; kind: string; author: string; url: string; source?: string | null; art?: ArtRef }>(items: R[], opts: ArtOptions = {}): Promise<R[]> {
  const todo = items
    .map((entry, i) => {
      const hints: ArtHint[] = [];
      const video = linkHints(entry.url, "video");
      hints.push(...video);
      const m = READING_AS_ENTRY[entry.kind];
      if (m && !video.length) hints.push(...dayEntryHints({ id: entry.id, kind: m.kind, source: entry.source ?? "manual", title: entry.title, subtitle: entry.author || undefined, url: entry.url || undefined }, m.type ? { type: m.type } : {}));
      return { i, entry, hints: entry.art ? [] : hints };
    })
    .filter((x) => x.hints.length);
  if (!todo.length) return items;
  const done = await attachArt(todo, opts);
  const out = [...items];
  todo.forEach((x, k) => (out[x.i] = done[k]));
  return out;
}

// ---------- The art finder (lib/days.ts on claude/days-data writes and lists through these) ----------

/**
 * What the finder needs from the Days store. lib/days.ts on claude/days-data
 * has both: `entriesWithoutArt(limit)` and `setEntryArt(id, art)`. Passed in,
 * so this file doesn't import the Days branch:
 *
 *   import { entriesWithoutArt, setEntryArt } from "./days";
 *   await fillDayArt({ entriesWithoutArt, setEntryArt }, { budgetMs: 8000, waitUntil });
 */
export interface DayArtStore {
  entriesWithoutArt(limit: number): Promise<Array<DayEntryLike & { date?: string }>>;
  setEntryArt(entryId: string, art: ArtRef | null): Promise<void>;
}

export interface FillResult {
  /** Entries without art that were looked at. */
  looked: number;
  /** Of those, the ones art could come from (the rest: posts, saves, no link or title to go on). */
  eligible: number;
  /** Art found and written this time. */
  found: number;
}

/**
 * Work through entries without art, newest days first: find art for those
 * that can have it and write it back. Sources already checked cost one query,
 * not a request, so running it often is cheap. Never throws.
 */
export async function fillDayArt(store: DayArtStore, opts: ArtOptions & { limit?: number } = {}): Promise<FillResult> {
  try {
    const rows = await store.entriesWithoutArt(opts.limit ?? 400);
    const eligible = rows.filter((r) => dayEntryHints(r).length);
    if (!eligible.length) return { looked: rows.length, eligible: 0, found: 0 };
    const done = await attachDayArt(eligible, {}, opts);
    let found = 0;
    for (const e of done) {
      if (!e.art) continue;
      await store.setEntryArt(e.id, e.art);
      found++;
    }
    return { looked: rows.length, eligible: eligible.length, found };
  } catch (error) {
    console.error("Athena art: fillDayArt failed", (error as Error)?.message);
    return { looked: 0, eligible: 0, found: 0 };
  }
}
