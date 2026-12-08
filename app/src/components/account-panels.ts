/**
 * Which panels an account's page shows (connector-detail.ts), read from its source's manifest (sources/<id>/):
 * what the account's connection provides, and any panels the manifest names for itself. A new source gets the
 * right panels from its manifest; nothing here names a service.
 *
 * Each panel's own code stays where it is. This file only decides which ones appear, and in which order.
 */

import { SOURCE_MANIFESTS } from "#sources/index";
import { connectionFor, type CapabilityId, type SourceConnection, type SourceManifest } from "#lib/sources/types";
import type { Connector } from "../types";

/** One source's own panels, named in its manifest's `panels` (YouTube's Takeout import, Spotify's playlists). */
export const SOURCE_PANELS = ["watch-history", "reading-history", "viewing-history", "timeline", "playlists", "players"] as const;
export type SourcePanel = (typeof SOURCE_PANELS)[number];

export type PanelId =
  | "calendars"
  | "mail-rules"
  | "history"
  | SourcePanel
  | "drafts"
  | "invites"
  | "moving"
  | "documents-write"
  | "vehicles";

/** Where a panel sits: with what Athena reads (above the permission list), or with what it may change (below it). */
export type PanelPlace = "reads" | "writes";

/** What a panel's rule can see about an account. */
export interface AccountSource {
  manifest: SourceManifest | undefined;
  connection: SourceConnection | undefined;
  /** What the account's connection provides. */
  provides: ReadonlySet<CapabilityId>;
  /** Athena calls the service's own API (not an MCP server). */
  direct: boolean;
  /** The account has a problem: most panels wait until it's fixed. */
  problem: boolean;
  auth: Connector["auth_type"];
}

interface PanelRule {
  id: PanelId;
  place: PanelPlace;
  shows: (a: AccountSource) => boolean;
}

const named = (a: AccountSource, p: SourcePanel) => !!a.manifest?.panels?.includes(p);

/** In page order. */
const PANELS: readonly PanelRule[] = [
  // Which calendars Athena reads (calendar-picker.ts): only when it reads them itself.
  { id: "calendars", place: "reads", shows: (a) => a.provides.has("calendar") && a.direct && !a.problem },
  // Which emails Athena reads (mail-rules.ts), on every route.
  { id: "mail-rules", place: "reads", shows: (a) => a.provides.has("mail") && !a.problem },
  // History loaded when it was connected (history-load.ts).
  { id: "history", place: "reads", shows: (a) => !!a.manifest?.loadsHistory && !a.problem },
  { id: "watch-history", place: "reads", shows: (a) => named(a, "watch-history") },
  { id: "reading-history", place: "reads", shows: (a) => named(a, "reading-history") },
  { id: "viewing-history", place: "reads", shows: (a) => named(a, "viewing-history") },
  { id: "timeline", place: "reads", shows: (a) => named(a, "timeline") },
  { id: "playlists", place: "reads", shows: (a) => named(a, "playlists") && !a.problem },
  // Whose play counts on a console (account-players.ts): Nintendo names the players only once the account works.
  { id: "players", place: "reads", shows: (a) => named(a, "players") && !a.problem },
  // Writes. A key-based account (no sign-in to repeat) shows them only once it's working.
  { id: "drafts", place: "writes", shows: (a) => a.provides.has("mail.drafts") },
  { id: "invites", place: "writes", shows: (a) => a.provides.has("calendar.rsvp") && a.direct && (a.auth === "oauth" || !a.problem) },
  { id: "moving", place: "writes", shows: (a) => a.provides.has("calendar.write") && a.direct && (a.auth === "oauth" || !a.problem) },
  // "Let Athena create pages" (or docs): Off, Ask me first or Allow, under a page the owner picks where the source needs one (documents-write.ts).
  { id: "documents-write", place: "writes", shows: (a) => a.provides.has("documents") && !a.problem },
  // The cars Athena looks up (car-vehicles.ts).
  { id: "vehicles", place: "writes", shows: (a) => a.provides.has("vehicle") && !a.problem },
];

export function sourceOf(provider: string): SourceManifest | undefined {
  return SOURCE_MANIFESTS.find((m) => m.id === provider);
}

/** What the panel rules see for one account. */
export function accountSource(c: Pick<Connector, "provider" | "auth_type" | "oauth">, problem: boolean): AccountSource {
  const manifest = sourceOf(c.provider);
  const connection = manifest ? connectionFor(manifest, c) : undefined;
  return {
    manifest,
    connection,
    provides: new Set(connection?.provides ?? []),
    direct: connection?.via === "direct",
    problem,
    auth: c.auth_type,
  };
}

/** The panels one account's page shows in a place, in order. */
export function accountPanels(a: AccountSource, place: PanelPlace): PanelId[] {
  return PANELS.filter((p) => p.place === place && p.shows(a)).map((p) => p.id);
}

/** Every connection is a file: nothing to sign in to, read or check, so the page is the import. */
export function importOnly(a: AccountSource): boolean {
  return !!a.manifest && a.manifest.connections.every((c) => c.via === "import");
}
