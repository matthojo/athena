/**
 * Sources: one folder per service or file format (sources/<id>/), each with a manifest that says what it is, how
 * Athena reaches it and what kinds of data it gives. Pure data and types, shared by the server, the app and the docs
 * generators: nothing here does I/O.
 *
 * A manifest is a ConnectorPreset (lib/connector-presets.ts) plus what the preset didn't say:
 *  - connections: each way to reach the source, a sign-in and a route. A route is "direct" (Athena calls the
 *    service's own API through an adapter), "mcp" (the service's MCP server), "import" (a file) or "email".
 *  - capabilities: the kinds of data or action it provides, by id (CAPABILITY_IDS). A capability whose contract
 *    hasn't been written yet (lib/capabilities/) is only a tag: it says what the source gives, and nothing checks
 *    an implementation.
 *  - order: its place in the "Add an account" directory.
 *  - regions, hosts: where it's useful and which hosts it calls.
 *  - dues, notifications: what it can tell the owner (lib/proactive/).
 *  - receipts, embeds, savedKinds: the receipt emails it sends, the players its links have, and what its links are
 *    when saved. sources/general/ lists the receipt senders and link kinds with no folder of their own, one per line,
 *    read the same way.
 *  - settings: what the owner sets on its page in Settings (a key, a voice). Athena draws the form; values are
 *    stored per source and secrets sealed (netlify/lib/source-settings.ts).
 *  - directions: for a maps app, the links that open a spot in it and give directions to it (lib/embeds.ts).
 *  - airports: airports and airlines live flight times know (lib/capabilities/airports.ts). sources/general/ lists them.
 *  - appSignIn: a service with no developer API, read by signing in as its own apps do (lib/sources/app-sign-in.ts).
 *
 * sources/index.ts lists every manifest; `npm run sources:index` writes it.
 */
import type { ConnectorAuthType, ConnectorCategory, ConnectorPreset } from "../connector-presets";
import type { ExternalKind } from "../answer-text";
import type { PlaysMeta } from "../capabilities/plays";
import type { LibraryMeta } from "../capabilities/library";
import type { HabitsMeta } from "../capabilities/habits";
import type { ImporterMeta } from "../capabilities/importer";
import type { ChatDraftsMeta, ChatMeta } from "../capabilities/chat";
import type { ParcelsCapability } from "../capabilities/parcels";
import type { ArtMeta } from "../capabilities/art";
import type { MetadataMeta } from "../capabilities/metadata";
import type { GenresMeta } from "../capabilities/genres";
import type { ReceiptParser } from "../receipts-kit";
import type { Embed, EmbedKind, MapPlatform } from "../embeds";
import type { Detected, SavedFacts, SavedThing } from "../saved-kinds";
import type { VoiceListenMeta, VoiceSpeakMeta } from "../capabilities/voice";
import type { MapTilesMeta } from "../capabilities/maps";
import type { GeocodeMeta } from "../capabilities/geocode";
import type { FxMeta } from "../capabilities/fx";
import type { WebSearchMeta } from "../capabilities/search";
import type { AiMeta } from "../capabilities/ai";

/** Every kind of data or action a source can provide. */
export const CAPABILITY_IDS = [
  "mail",
  "mail.drafts",
  "calendar",
  "calendar.rsvp",
  "calendar.write",
  "contacts",
  "chat",
  "chat.drafts",
  "work",
  "documents",
  // Notes brought from another app's export (lib/notes-import.ts).
  "notes",
  "tasks",
  "plays",
  "library",
  "health",
  "habits",
  "mood",
  "places",
  "trips",
  "purchases",
  "transit.route",
  "transit.lines",
  "transit.departures",
  "flights",
  "vehicle",
  "transactions",
  "energy",
  "appliances",
  "weather",
  "parcels",
  "art",
  "metadata",
  "genres",
  // Services (lib/source-settings.ts SERVICES): the owner picks which source does each one, in Settings → Services.
  "voice.speak",
  "voice.listen",
  "map.tiles",
  "geocode",
  "fx",
  "search.web",
  // AI models (lib/capabilities/ai.ts): a maker's own models, or a gateway to other makers'. Read on AI models.
  "ai",
] as const;
export type CapabilityId = (typeof CAPABILITY_IDS)[number];

/**
 * How a connection reaches its source. "public": no account to add; Athena uses it as it is, with nothing to sign in
 * to (Open-Meteo's forecasts, a parcel carrier's tracking links). "settings": no account either; Athena calls it with
 * what the owner set on its page in Settings (ElevenLabs' key).
 */
export type SourceRoute = "direct" | "mcp" | "import" | "email" | "public" | "settings";

export interface SourceConnection {
  /** Stable within the source: "oauth", "key", "mcp", "file". */
  id: string;
  auth: ConnectorAuthType;
  via: SourceRoute;
  /**
   * Gmail and Google Calendar only: the connection used when an account's `oauth.google_route` is this value
   * (lib/connector-presets.ts googleDirect). Every other connection is chosen by `auth` alone.
   */
  oauthRoute?: "mcp";
  /** What this connection provides. An MCP connection usually provides nothing typed: Ask and collections read its tools. */
  provides: CapabilityId[];
}

/** A date the source keeps in Life admin (an MOT, a tax renewal), and how Due soon words it. */
export interface DueKind {
  /** What Athena calls it: "MOT", "Car tax". */
  label: string;
  /** Days before the date to speak: [30, 7, 0]. */
  remind: number[];
  /** Ask's first reply when the nudge opens it. "{label}" is the asset's own label ("Ford Focus"). */
  prompt?: string;
}

/** A notification the source declares: one switch in Settings → Notifications, under the source. */
export interface SourceNotification {
  /** Stable within the source, [a-z_]: "cheap_tonight". The rule id is `source:<storageKey>:<id>`. */
  id: string;
  name: string;
  /** One line under the switch: when it speaks. */
  meta: string;
  /** On until the owner turns it off. Defaults to true. */
  default?: boolean;
}

/** What each capability's manifest entry may say. A capability not listed here takes any object (a tag). */
export interface CapabilityMeta {
  plays: PlaysMeta;
  library: LibraryMeta;
  habits: HabitsMeta;
  chat: ChatMeta;
  "chat.drafts": ChatDraftsMeta;
  parcels: ParcelsCapability;
  "voice.speak": VoiceSpeakMeta;
  "voice.listen": VoiceListenMeta;
  "map.tiles": MapTilesMeta;
  geocode: GeocodeMeta;
  fx: FxMeta;
  "search.web": WebSearchMeta;
  art: ArtMeta;
  metadata: MetadataMeta;
  genres: GenresMeta;
  ai: AiMeta;
}
type MetaOf<K extends CapabilityId> = K extends keyof CapabilityMeta ? CapabilityMeta[K] : Record<string, unknown>;

/** How Ask reads the source's account: the tools that help answer a question, best first, and what its items are. */
export interface AskMeta {
  tools: string[];
  /** The account's usual item, for a link Ask can't name. */
  kind?: ExternalKind;
  /**
   * What one item in a tool's JSON answer is, from its fields and link; null when it's something else (a playlist,
   * a channel). A source with this is a Life log source: each link in its answers is named for itself.
   */
  item?: (o: Record<string, unknown>, link: string) => ExternalKind | null;
  /** Items marked nsfw reach Claude and the app by their community only (Reddit). */
  hidesNsfw?: boolean;
}

/** The pre-check's glance at a Life log account (netlify/lib/connectors/precheck.ts): one item since the last run, per tool. */
export interface GlanceMeta {
  tools: string[];
  /** Dated by day, not time: asked from the start of the day. */
  byDay?: boolean;
  /** No dates: new is what this look is the first to see (`just_noticed`), on the shelves the Life log reads. */
  justNoticed?: boolean;
  /** More arguments for each call. */
  args?: Record<string, unknown>;
  /** Copied elsewhere before the glance: nothing left for Claude. */
  copied?: boolean;
}

/** The Life log's view of a source. */
export interface LifeLogMeta {
  /** The heading of its rule in the recipe's step 3 ("Trakt", "Plex, Jellyfin"): dropped once Your activity writes the source whole. */
  rule?: string;
  /**
   * Its rule in the recipe's step 3 (netlify/lib/connectors/recipes.ts), the whole line after "- ", starting with its
   * heading. `order` places it among the others. Sources that share a heading share one line: one of them carries it.
   */
  step?: { order: number; text: string };
  /** The hosts of its links, for reading an old day note's lines as its entries. */
  noteHosts?: RegExp;
  /** Its "other" entries are journeys: Patterns counts them as the commute (lib/patterns-data.ts). */
  commute?: true;
}

/**
 * One numbered setup step (app/src/components/setup-steps.ts). `copy` is Athena's redirect address, or its host alone;
 * `fields` places the client ID, the secret, both, or the key in this step. A guide with no `fields` step gets a last
 * "Paste it here".
 */
export interface GuideStep {
  title: string;
  sub?: string;
  open?: string;
  /** A path on the server typed in the form's address field (Mastodon's). */
  openOn?: string;
  copy?: "redirect" | "host";
  fields?: "id" | "secret" | "both" | "key";
  /** App sign-in with a `start` (lib/sources/app-sign-in.ts): Open goes to a sign-in link Athena's server makes fresh. */
  start?: true;
}
/**
 * App sign-in (lib/sources/app-sign-in.ts): the owner pastes a code from the service's website, and Athena keeps the
 * sign-in it's swapped for. The account is stored as auth_type "token".
 */
export interface AppSignInMeta {
  /** How long a sign-in usually lasts, in days, when the service ends it. Athena reminds the owner a week before, and on the day. */
  lastsDays?: number;
  /** One sentence on what the owner takes on: the service can change this without notice. */
  owner: string;
  /** How to get the code. The paste box goes in the step with `fields: "key"`, else in a last "Paste it here". */
  steps: GuideStep[];
  /** What the paste box is called: "Code", "Link". */
  paste: string;
  /**
   * The source's own sentences for something the owner fixes outside Athena, not the sign-in ("link a console"): the
   * account's page shows one with Check again, not the steps to sign in again.
   */
  elsewhere?: readonly string[];
}

export interface SetupGuideMeta {
  steps: GuideStep[];
  heads_up?: string;
  minutes?: number;
}

/** What the app shows for a source beyond the preset's fields. */
export interface SourceAppMeta {
  /** Steps for making its own sign-in client. */
  clientGuide?: SetupGuideMeta;
  /** Where to find its key. */
  keyGuide?: SetupGuideMeta;
  /** How its keys look, so a wrong paste is caught before it's sent. */
  keyShape?: { test: RegExp; hint: string };
  /** No mark Athena can draw faithfully: it shows its category icon (app/src/components/brand-logo.ts). */
  noMark?: true;
  /** Directory groups it also shows under, besides its category ("food", "habits"). */
  alsoIn?: string[];
  /** A source with no account that's set up on a page of Athena's own: its card in Add an account opens `href` and says `line`. */
  setup?: { href: string; line: string };
  /** Apps with no API of their own that write to it: searching for one finds its card, which says so. */
  via?: string[];
  /** Terms the owner accepts by connecting, said at the foot of the add form. */
  terms?: string;
  /** What it can set a Team trigger off with; `order` is its place in setup's list. */
  trigger?: { label: string; kind: string; when: string; order: number };
}

/** What a receipt is: a ride, a takeaway, or an order from a shop. */
export type ReceiptKind = "ride" | "takeaway" | "order";

/** One kind of receipt email a source sends. */
export interface ReceiptSender {
  /** The domain its receipts come from, subdomains included: "example.com". Several when it sends from more than one. */
  from: string | string[];
  kind: ReceiptKind;
  /** How the owner sees it: "Example Rides". Days show it on the entry. */
  name: string;
}

/** The receipt emails a source sends, and (sources/<id>/receipts.ts) its own reading of them. */
export interface ReceiptsMeta {
  senders: ReceiptSender[];
  /** Without one, each sender's receipts get the generic reading (lib/receipts-kit.ts readReceipt). */
  parse?: ReceiptParser;
}

/** The id a sender's receipts are stored under, from its name: "Uber Eats" → "ubereats". */
export const receiptService = (s: Pick<ReceiptSender, "name">): string => s.name.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * A player for a provider's links in a note (lib/embeds.ts). One line takes `from` and `to`: the address as host and
 * path with {name} parts ("video.example.com/v/{id}", subdomains of the host included) and the player's address
 * with the same parts. A provider whose addresses need more takes `read` instead.
 */
export interface EmbedRule {
  /** Stable: "example-video". Stored with the link. */
  provider: string;
  name: string;
  /** What it plays, for the button on its still: Play (video), Listen (audio), Open map, Open file (canvas). */
  kind: EmbedKind;
  /** Anyone's published site (Framer): "Open site", and its frame can't open new tabs. */
  site?: true;
  /** The colour of the letter standing in for its icon. */
  mark: string;
  /** Every host its player loads from, for the CSP's frame-src (netlify.toml, npm run sources:index). Empty for a map. */
  frames: string[];
  from?: string;
  to?: string;
  /** Width over height; 16/9 unless `height` is given. */
  aspect?: number;
  /** CSS pixels, for a player that's a fixed-height row. */
  height?: number;
  /** The iframe's allow list. Defaults by kind. */
  allow?: string;
  read?: (u: URL, host: string) => Omit<Embed, "provider"> | null;
}

/** A spot to open in a maps app: coordinates, a place's name or address, or both. Checked before a rule sees it. */
export interface MapSpot {
  at?: { lat: number; lng: number };
  query?: string;
}

/**
 * A maps app the owner can pick for "Open map" and "Directions" (Settings → Services → Maps and artwork; lib/embeds.ts mapAppUrl
 * and directionsUrl). One line: its id, its name, the link that shows a spot in it and the link to directions there.
 */
export interface DirectionsRule {
  /** Stable: kept on the device as the owner's pick ("apple"). */
  app: string;
  /** "Apple Maps". */
  name: string;
  /** The devices it's the choice on before the owner picks. One line per platform at most. */
  defaultOn?: MapPlatform[];
  /** The spot in the app, for this kind of device. */
  open(spot: MapSpot, platform: MapPlatform): string;
  /** Directions to the spot from where the owner is. */
  directions(spot: MapSpot, platform: MapPlatform): string;
}

/**
 * What a saved link is from its address alone (lib/saved-kinds.ts). One line: the host (after www., m. or mobile.;
 * a RegExp for several), the path, and the type. `fact` reads the path's first group as an IMDb id or an ISBN; when
 * the group is there and isn't one, the line doesn't match. `read` is for an address that needs more.
 */
export interface SavedKindRule {
  host: string | RegExp;
  path?: RegExp;
  type?: SavedThing;
  fact?: "imdb" | "isbn";
  facts?: SavedFacts;
  read?: (url: URL) => Detected | null;
}

/**
 * One thing the owner sets on a source's page in Settings. Athena draws it with its own controls; the source's server
 * half reads it through readSourceSettings (netlify/lib/source-settings.ts). A secret is sealed on the server and
 * never sent back to the app, which only learns whether it's set.
 */
export type SourceSetting =
  | (SettingBase & { kind: "secret"; placeholder?: string; /** How a good one looks, so a wrong paste is caught before it's sent. */ shape?: { test: RegExp; hint: string } })
  | (SettingBase & {
      kind: "select";
      default?: string;
      /** Fixed choices, or "server": the source's server half lists them from the saved settings (a voice list). */
      options: ReadonlyArray<{ value: string; label: string }> | "server";
    })
  | (SettingBase & { kind: "toggle"; default?: boolean })
  | (SettingBase & { kind: "text"; default?: string; placeholder?: string; /** Longest it may be. Defaults to 200. */ max?: number })
  | (SettingBase & { kind: "number"; default?: number; min?: number; max?: number; step?: number; unit?: string });

interface SettingBase {
  /** Stable within the source, [a-z_]: "api_key". */
  id: string;
  label: string;
  /** One line under the control. */
  help?: string;
  /** Needed before the source can be used. Secrets are, unless they say otherwise. */
  required?: boolean;
}

export interface SourceManifest extends ConnectorPreset {
  /** Its place in the "Add an account" directory: lower comes first. */
  order: number;
  connections: SourceConnection[];
  /** What it provides, by capability. `{}` for a capability with nothing more to say. */
  capabilities: { [K in CapabilityId]?: MetaOf<K> };
  /**
   * false: no account to add. A file format (Loop, Apple Music) isn't in the "Add an account" directory as a service;
   * its importer's card is. A public source (Open-Meteo, a parcel carrier) isn't in the directory at all.
   */
  account?: false;
  /** Its file import (lib/capabilities/importer.ts; the parser is sources/<id>/importer.ts). */
  importer?: ImporterMeta;
  /** How Ask reads it. */
  ask?: AskMeta;
  /** The pre-check's glance, for a Life log account. */
  glance?: GlanceMeta;
  /** The name Days shows on its entries, when it isn't the label ("TfL" for "TfL live"). */
  entryName?: string;
  /** What Your activity reads from it, as the offer says: "the games you played". */
  activity?: string;
  /** How the Life log recipe and the old Life log day notes name it (netlify/lib/connectors/recipes.ts, lib/days-convert.ts). */
  lifeLog?: LifeLogMeta;
  /** The environment variable an older deploy set its key in, read when no key is pasted (netlify/lib/travel-key.ts). */
  keyEnv?: string;
  /** Read only by Athena's own sync and sealed: its tools never reach Claude, in a run or in Ask (netlify/lib/connectors/runner.ts). */
  sealed?: true;
  /** Country codes it's useful in ("GB"), or "*" for anywhere. */
  regions: "*" | string[];
  /** Every host Athena calls for it. Empty for an MCP-only source (its server's host is the account's URL). */
  hosts: string[];
  /** Read history on connect (netlify/lib/connectors/backfill.ts); the adapter has a `backfill`. */
  loadsHistory?: boolean;
  /**
   * The pre-check's "what's new" listing for an account that isn't mail, calendar or the Life log
   * (netlify/lib/connectors/precheck.ts): the tool, the argument that takes the last good run's time, and the rest.
   */
  newSince?: { tool: string; param: string; args?: Record<string, unknown> };
  /** The id a collection files an item under, from the item's link (an email thread, an event, a meeting). */
  itemId?: (url: URL) => string | null;
  /** Links a tool's result points at without writing them out (Granola's meeting ids). */
  resultLinks?: (text: string) => string[];
  /**
   * Link previews through a connected account (netlify/lib/rich-links/connector-previews.ts): the links it reads, the
   * read tool that takes the link as `id`, and the preview from its answer.
   */
  linkPreview?: { tool: string; matches(url: URL): boolean; read(answer: string): { title: string; summary: string | null; site_name: string; author: null } | null };
  /**
   * Panels on the account's page that only this source has (app/src/components/account-panels.ts SOURCE_PANELS):
   * "playlists", "watch-history". Panels for a capability come from `connections` and need no flag.
   */
  panels?: string[];
  /** What the app shows for it beyond the preset's fields. */
  app?: SourceAppMeta;
  /** Dates it keeps in Life admin, by kind ("inspection", "tax"). */
  dues?: Record<string, DueKind>;
  notifications?: SourceNotification[];
  /** The receipt emails it sends. */
  receipts?: ReceiptsMeta;
  /** Players for its links in a note. */
  embeds?: EmbedRule[];
  /** What its links are when saved. */
  savedKinds?: SavedKindRule[];
  /** What the owner sets on its page in Settings. A source can also draw its own page (sources/<id>/panel.ts). */
  settings?: readonly SourceSetting[];
  /** A maps app's links to a spot, for "Open map" and "Directions". */
  directions?: DirectionsRule[];
  /**
   * Hosts whose links usually point at the owner's own documents, chats or calls: sharing to the team flags them
   * (lib/team-share.ts findPersonal). Subdomains count.
   */
  privateHosts?: string[];
  /** Hosts of its call links: a link with one of these in it is a meeting's join link (lib/call-links.ts). */
  calls?: string[];
  /** Airports and airlines for live flight times (lib/capabilities/airports.ts). */
  airports?: AirportsMeta;
  /** Read by signing in as the service's own apps do, with a code the owner pastes (lib/sources/app-sign-in.ts). */
  appSignIn?: AppSignInMeta;
}

/** Rows of "IATA ICAO lat lon|name|city|other names", one airport a line, and airlines' IATA → ICAO designators. */
export interface AirportsMeta {
  table: string;
  airlines: Readonly<Record<string, string>>;
}

/**
 * Declare a source. `const` keeps the literal types of the object, so later checks (defineServer) can read which
 * capabilities its connections provide.
 */
export function defineSource<const M extends SourceManifest>(m: M): M {
  return m;
}

/** A file format with no account: the preset fields an account would need, filled in. */
export function defineFileSource<const M extends Omit<SourceManifest, "url" | "auth" | "scope" | "readTools" | "recipes" | "account" | "hosts" | "regions"> & Partial<Pick<SourceManifest, "regions">>>(
  m: M,
): M & Pick<SourceManifest, "url" | "auth" | "scope" | "readTools" | "recipes" | "hosts" | "regions"> & { account: false } {
  return { url: "", auth: "none", scope: "", readTools: [], recipes: ["life-log"], hosts: [], regions: "*", ...m, account: false };
}

/** The category a source's file import sits in, in the directory: its importer's, else the source's. */
export const importHome = (m: Pick<SourceManifest, "category" | "importer">): ConnectorCategory => m.importer?.card?.home ?? m.category;

/** An account Athena never signs in to: everything it gives comes from files (Netflix). */
export const fileAccount = (m: Pick<SourceManifest, "account" | "connections"> | undefined): boolean => !!m && m.account !== false && m.connections.every((c) => c.via === "import");

/**
 * The id storage uses for a source: its provider id with hyphens as underscores (a-b → a_b).
 * sensitive_blobs takes ^[a-z_]{2,30}$ and day_entries ^[a-z][a-z0-9_]{1,29}$; a valid key fits both.
 */
export function storageKeyOf(id: string): string {
  return id.replace(/-/g, "_");
}
export const STORAGE_KEY = /^[a-z_]{2,30}$/;

/**
 * The connection an account uses: by its sign-in, and for Google by its route. A file connection is chosen only when
 * the source has no other way in for that sign-in (Netflix). Undefined when none matches.
 */
export function connectionFor(
  m: Pick<SourceManifest, "connections">,
  account: { auth_type: string; oauth?: { google_route?: string } | null },
): SourceConnection | undefined {
  const route = account.oauth?.google_route;
  const pick = (cs: SourceConnection[]) =>
    cs.find((c) => c.auth === account.auth_type && c.oauthRoute !== undefined && c.oauthRoute === route) ??
    cs.find((c) => c.auth === account.auth_type && c.oauthRoute === undefined);
  return pick(m.connections.filter((c) => c.via !== "import")) ?? pick(m.connections);
}

/** A link's query parameter, in its search or after the # (Outlook's item links put it there). */
export const linkParam = (url: URL, name: string): string | null => url.searchParams.get(name) ?? new URLSearchParams(url.hash.replace(/^#[^?]*\?/, "")).get(name);
