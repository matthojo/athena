/**
 * The rows behind Games (lib/games.ts) on the server, for GET /api/life/games.
 * Read-only, from day_entries of kind played (not archived, not folded), from
 * any source.
 *
 * A game's title is sealed per row with a random IV, so SQL can't group by
 * it: SQL filters and caps the rows, titles are grouped once opened. Art is
 * read only for the period (rows before it only need the title, for "first
 * played"); the art finder (lib/art.ts) fills it on the rows themselves.
 */
import { q } from "./db";
import { isEncryptedPlaceholder } from "./encrypted";
import { buildGames, gameDetail, resolvePeriod, type GameDetail, type GameRow, type GamesData } from "./games";
import type { DayArt } from "./day-types";

/** Years of daily play is a few thousand rows; past this the oldest drop off (and the page says so). */
export const MAX_GAME_ROWS = 100_000;

const open = (s: string | null) => (s && !isEncryptedPlaceholder(s) ? s : null);

/** Every played row, newest first; art only from `artFrom` on (null: all of them). */
async function gameRows(artFrom: string | null): Promise<{ rows: GameRow[]; capped: boolean }> {
  const withArt = artFrom === null ? "TRUE" : "date >= $1::date";
  const raw = await q<{ date: string; source: string; title: string | null; minutes: number | null; art: DayArt | null }>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, source, title, minutes,
            CASE WHEN ${withArt} THEN art END AS art
       FROM day_entries
      WHERE kind = 'played' AND archived_at IS NULL AND folded_into IS NULL
      ORDER BY date DESC
      LIMIT ${MAX_GAME_ROWS + 1}`,
    artFrom === null ? [] : [artFrom],
  );
  const capped = raw.length > MAX_GAME_ROWS;
  const rows = (capped ? raw.slice(0, MAX_GAME_ROWS) : raw).map((r) => ({
    date: r.date,
    source: r.source,
    title: open(r.title),
    minutes: r.minutes === null || r.minutes === undefined ? null : Number(r.minutes),
    art: r.art && typeof r.art === "object" && typeof r.art.id === "string" ? r.art : null,
  }));
  return { rows, capped };
}

/** The page for one period ("week", "month", "year", "all" or an earlier year, "2025"). */
export async function gamesData(periodId: string | null, today: string): Promise<GamesData> {
  const p = resolvePeriod(periodId, today);
  const { rows, capped } = await gameRows(p.from);
  return buildGames(rows, p.id, today, { capped });
}

/** One game over everything held, for the game sheet. */
export async function gameData(title: string, today: string): Promise<GameDetail | null> {
  const { rows } = await gameRows(null);
  return gameDetail(rows, title, today);
}
