/**
 * Games for the app (GET /api/life/games, lib/games-data.ts on the server):
 * one period's page, or one game. Nothing is stored on the device; the last
 * answers are held in memory for a minute. Sample mode answers from
 * db/sample-games.ts with the same rules (lib/games.ts).
 */

import { isSampleMode, request } from "./api";
import type { GameDetail, GamesData } from "#lib/games";

export type { GameDetail, GamesData, GameStat, GamesDay, GamesPoint, PlatformStat } from "#lib/games";

const HOLD_MS = 60_000;
const held = new Map<string, { at: number; value: Promise<unknown> }>();

function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  const h = held.get(key);
  if (h && Date.now() - h.at < HOLD_MS) return h.value as Promise<T>;
  const value = load();
  held.set(key, { at: Date.now(), value });
  value.catch(() => held.delete(key));
  return value;
}

export function loadGames(period: string): Promise<GamesData> {
  return once(`p:${period}`, async () => (isSampleMode() ? (await import("./sample-games")).sampleGames(period) : request<GamesData>(`/life/games?period=${encodeURIComponent(period)}`)));
}

/** One game over everything held; null when Athena has no play of it. */
export function loadGame(title: string): Promise<GameDetail | null> {
  return once(`g:${title.toLowerCase()}`, async () => {
    if (isSampleMode()) return (await import("./sample-games")).sampleGame(title);
    try {
      return await request<GameDetail>(`/life/games?game=${encodeURIComponent(title)}`);
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  });
}
