/**
 * The `plays` capability: what the owner watched, listened to, read, played, posted and saved, as Day entries.
 *
 * The contract is EntryInput (lib/days.ts), the shape every writer already uses, read through two streams on the
 * server (lib/capabilities/plays.server.ts): RecentSync, the hourly check (netlify/lib/connectors/media-sync.ts), and
 * HistoryBackfill, the history load on connect (netlify/lib/connectors/backfill.ts). A file import gives the same
 * entries through its importer (lib/capabilities/importer.ts).
 *
 * What a source says about its plays sits in its manifest (PlaysMeta), so no driver names a provider:
 *  - kinds: the entry kinds it writes. An entry of any other kind is refused by the contract kit.
 *  - whole: the hourly check writes everything the Life log would for it, so the evening run writes only the line.
 *  - music: its rank among music sources. In one Life log, music is read from the best-ranked account only.
 *  - yieldsTo: music sources whose entries win on a day: an import leaves out what they already have.
 *  - metrics: the Life log's daily counts its entries make (activity-metrics.ts).
 *  - writes: other `day_entries.source` values it writes, with their names ("youtube_music": "YouTube Music").
 *  - covers: the hosts of the covers it sends (below).
 *
 * Covers: when the service sends a cover with each item (Xbox's title image, RetroAchievements' box art), put its
 * https address in the entry's `image` and list its hosts in `covers`. The entry keeps the address, and the art finder
 * (lib/art.ts) fetches it from those hosts only, keeps a copy and shows that in Days, without a lookup or a key.
 * An address on any other host is ignored. Steam, Xbox and RetroAchievements do this; a new games source should too.
 * Write the cover the service gave, never one built from a guess, and leave `image` out when there's none.
 *
 * Ids are opaque: `external_id` is the source's own, stable across reads, and nothing outside the source parses it.
 * Music folded by album and day uses albumDayId (lib/day-imports.ts), so two writers of the same day agree.
 *
 * Pure: types and checks, no I/O.
 */
import type { DayEntryKind } from "../day-types";
import { DAY_ENTRY_KINDS } from "../day-types";
import type { EntryInput } from "../day-types";

/** The Life log's daily counts worked out from Days (netlify/lib/connectors/activity-metrics.ts). */
export const PLAY_METRICS = [
  "books_finished_day",
  "highlights_made_day",
  "game_minutes_day",
  "chess_games_day",
  "posts_made_day",
  "episodes_watched_day",
  "films_watched_day",
  "videos_saved_day",
  "tracks_played_day",
] as const;
export type PlayMetric = (typeof PLAY_METRICS)[number];

export interface PlaysMeta {
  /** The entry kinds it writes. */
  kinds?: DayEntryKind[];
  /** The hourly check writes everything the Life log would: the evening run writes only the day's line. */
  whole?: boolean;
  /** Its rank among music sources, 1 first. In one Life log, music comes from the best-ranked account (Last.fm 1). */
  music?: number;
  /** Music sources whose entries win on a day: an import of this source leaves out a song or album they have. */
  yieldsTo?: string[];
  /** The daily counts its entries make. */
  metrics?: PlayMetric[];
  /** Other `day_entries.source` values it writes, with the name Days shows for each. */
  writes?: Record<string, string>;
  /** Its listened entries are podcast episodes, not music: Music leaves them out and Patterns counts their minutes apart. */
  podcasts?: true;
  /** The hosts of the covers it sends in each entry's `image` ("media.example.com"; ".example.com" takes any subdomain). */
  covers?: string[];
}

/** A play to write: the owner's local day and the entry. */
export interface DatedEntry {
  date: string;
  entry: EntryInput;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE = /^[a-z][a-z0-9_]{1,29}$/;

/**
 * What's wrong with one play, in words for a test or a log; empty when it fits. `sources` is every
 * `day_entries.source` the source may write (its storage key and `writes`), `kinds` the manifest's kinds, `covers` its cover hosts.
 */
export function playProblems(p: DatedEntry, allowed: { sources: readonly string[]; kinds?: readonly DayEntryKind[]; covers?: readonly string[] }): string[] {
  const out: string[] = [];
  const e = p.entry;
  if (!DAY.test(p.date) || Number.isNaN(Date.parse(`${p.date}T12:00:00Z`))) out.push(`date ${p.date} isn't a day`);
  if (!(DAY_ENTRY_KINDS as readonly string[]).includes(e.kind)) out.push(`kind ${e.kind} isn't a Day entry kind`);
  else if (allowed.kinds && !allowed.kinds.includes(e.kind)) out.push(`kind ${e.kind} isn't one the manifest lists (${allowed.kinds.join(", ")})`);
  if (!SOURCE.test(e.source)) out.push(`source ${e.source} isn't a storage key`);
  else if (!allowed.sources.includes(e.source)) out.push(`source ${e.source} isn't the source's own (${allowed.sources.join(", ")})`);
  if (typeof e.external_id !== "string" || !e.external_id.trim() || e.external_id.length > 300) out.push("external_id is empty or longer than 300");
  if (typeof e.title !== "string" || !e.title.trim()) out.push("title is empty");
  for (const k of ["count", "minutes", "rating"] as const) {
    const v = e[k];
    if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) out.push(`${k} isn't a number of 0 or more`);
  }
  if (e.url !== undefined && !/^https?:\/\//.test(e.url)) out.push("url isn't a web link");
  if (e.image !== undefined) {
    let host = "";
    try {
      const u = new URL(e.image);
      if (u.protocol === "https:") host = u.hostname;
    } catch {
      // not an address
    }
    if (!host) out.push("image isn't an https address");
    else if (!allowed.covers?.some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h))) out.push(`image isn't on a host the manifest lists in covers (${(allowed.covers ?? []).join(", ") || "none"})`);
  }
  if (e.at !== undefined && Number.isNaN(Date.parse(e.at))) out.push("at isn't a time");
  if (e.hours !== undefined && (!Array.isArray(e.hours) || e.hours.length !== 24)) out.push("hours isn't 24 counts");
  return out;
}

/** The `day_entries.source` values a source writes: its storage key, then `writes`. */
export const playSources = (storageKey: string, meta: Pick<PlaysMeta, "writes"> | undefined): string[] => [storageKey, ...Object.keys(meta?.writes ?? {})];

/**
 * A game's running total as its played entry's subtitle, after its platform when the source names one:
 * "Mega Drive · 12.5 hours in total", "1 hour in total", "45 minutes in total". The note is left for the owner's words.
 * Every games source writes it this way, so Days reads the same for each.
 */
export function playedSubtitle(minutesTotal: number | undefined, platform?: string): string | undefined {
  const where = platform?.trim() || undefined;
  if (minutesTotal === undefined || !Number.isFinite(minutesTotal) || minutesTotal < 0) return where;
  const min = Math.round(minutesTotal);
  const h = Math.round(min / 6) / 10;
  const total = min < 60 ? `${min} ${min === 1 ? "minute" : "minutes"} in total` : `${h} ${h === 1 ? "hour" : "hours"} in total`;
  return where ? `${where} · ${total}` : total;
}
