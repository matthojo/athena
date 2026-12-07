// RetroAchievements' hourly check: `<day>:<game id>`, minutes from the game's total the day before
// (netlify/lib/connectors/activity-recent.ts), as Steam's (sources/steam/recent.ts).
import { zonedToday } from "#lib/dates";
import { activity, allRows, clean, hash, isoOf, num, stream, str, type Dated, type Row } from "#netlify/lib/connectors/activity-recent";

/** Each game's total the last time it was seen, and the total before that day: [day, minutes, minutes the day before]. */
type GameMemory = Record<string, [string, number, number | null]>;

/** How far back the first check looks for totals to count from. */
const SEED_DAYS = 14;

const gameOf = (link: string | undefined) => (link ? /retroachievements\.org\/game\/(\d+)/.exec(link)?.[1] : undefined);
const keyOf = (game: string) => hash(`retroachievements\u0000${game}`);

const total = (min: number) => {
  const h = Math.round(min / 6) / 10;
  return min < 60 ? `${min} ${min === 1 ? "minute" : "minutes"} in total` : `${h} ${h === 1 ? "hour" : "hours"} in total`;
};

/**
 * Games last played since then: one played entry per game and day, its
 * console as the subtitle, its total as the note, and minutes from the total
 * at the end of the day before. With no earlier total, no minutes.
 */
export function raRows(rows: Row[], memory: GameMemory): { entries: Dated[]; memory: GameMemory } {
  const next: GameMemory = { ...memory };
  const entries: Dated[] = [];
  for (const g of rows) {
    const date = str(g.last_played_date);
    const title = str(g.game);
    const link = str(g.link);
    const game = gameOf(link);
    if (!date || !title || !game) continue;
    const mins = num(g.minutes_total);
    let minutes: number | undefined;
    if (mins !== undefined) {
      const k = keyOf(game);
      const was = next[k];
      const before = !was ? null : was[0] < date ? was[1] : was[2];
      next[k] = [date, mins, before];
      minutes = before !== null && mins > before ? mins - before : undefined;
    }
    entries.push({
      date,
      entry: clean({ kind: "played", source: "retroachievements", external_id: `${date}:${game}`, title, subtitle: str(g.console), note: mins !== undefined ? total(mins) : undefined, url: link, minutes }),
    });
  }
  return { entries, memory: next };
}

export const raRecent = activity({
  source: "retroachievements",
  tools: ["played_games"],
  withhold: ["recently_played"],
  streams: (account) => [
    stream("played", ["played_games"], async (since, ctx) => {
      let memory = (ctx.state.games as GameMemory | undefined) ?? undefined;
      if (!memory) {
        // First check: totals for games played in the fortnight before, so the next day one is played has a figure to count from.
        const firstDay = zonedToday(new Date(since), ctx.tz);
        const seed = await allRows(account, "played_games", { after: isoOf(since - SEED_DAYS * 86_400_000), before: isoOf(since), limit: 50 });
        memory = {};
        for (const g of seed.rows) {
          const game = gameOf(str(g.link));
          const mins = num(g.minutes_total);
          const day = str(g.last_played_date);
          if (game && mins !== undefined && day && day < firstDay) memory[keyOf(game)] = [day, mins, null];
        }
      }
      const { rows } = await allRows(account, "played_games", { after: isoOf(since), limit: 50 });
      const m = raRows(rows, memory);
      ctx.state.games = m.memory;
      return { entries: m.entries, read: rows.length };
    }),
  ],
});
