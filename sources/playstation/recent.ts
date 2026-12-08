// PlayStation's hourly check: `<day>:<title id>`, the day's minutes from the game's running total the day before
// (netlify/lib/connectors/activity-recent.ts), as Steam's (sources/steam/recent.ts).
import { zonedToday } from "#lib/dates";
import { activity, allRows, clean, hash, isoOf, num, stream, str, type Dated, type Row } from "#netlify/lib/connectors/activity-recent";

/** Each game's total the last time it was seen, and the total before that day: [day, minutes, minutes the day before]. */
type GameMemory = Record<string, [string, number, number | null]>;

const keyOf = (titleId: string) => hash(`playstation\u0000${titleId}`);

/** "12.5 hours", "1 hour", "40 minutes": a running total, for the subtitle. */
export function totalWords(minutes: number): string {
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.round(minutes / 6) / 10;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

/**
 * Games last played since then: one played entry per game and day, the platform and total in the subtitle (the note
 * is left for the owner), and the day's minutes from the total at the end of the day before. A game first played that
 * day counts all of it; otherwise, with no earlier total, no minutes (and no game_minutes_day).
 */
export function playstationRows(rows: Row[], memory: GameMemory): { entries: Dated[]; memory: GameMemory } {
  const next: GameMemory = { ...memory };
  const entries: Dated[] = [];
  for (const g of rows) {
    const date = str(g.last_played_date);
    const title = str(g.game);
    const id = str(g.title_id);
    const total = num(g.minutes_total);
    if (!date || !title || !id || total === undefined) continue;
    const k = keyOf(id);
    const was = next[k];
    let before = !was ? null : was[0] < date ? was[1] : was[2];
    if (before === null && str(g.first_played_date) === date) before = 0;
    next[k] = [date, total, before];
    const minutes = before !== null && total >= before ? total - before : undefined;
    const subtitle = [str(g.platform), `${totalWords(total)} in total`].filter(Boolean).join(" · ");
    // The cover (g.cover) goes on the entry once played entries carry one.
    entries.push({ date, entry: clean({ kind: "played", source: "playstation", external_id: `${date}:${id}`, title, subtitle, at: str(g.last_played_at), url: str(g.link), minutes }) });
  }
  return { entries, memory: next };
}

export const playstationRecent = activity({
  source: "playstation",
  tools: ["played_games"],
  withhold: ["recently_played"],
  streams: (account) => [
    stream("played", ["played_games"], async (since, ctx) => {
      let memory = (ctx.state.games as GameMemory | undefined) ?? undefined;
      const firstDay = zonedToday(new Date(since), ctx.tz);
      if (!memory) {
        // First check: every game's total now, so the next day played has a figure to count from.
        const all = await allRows(account, "played_games", { limit: 100 });
        memory = {};
        for (const g of all.rows) {
          const id = str(g.title_id);
          const total = num(g.minutes_total);
          const day = str(g.last_played_date);
          if (id && total !== undefined && day && day < firstDay) memory[keyOf(id)] = [day, total, null];
        }
      }
      const { rows } = await allRows(account, "played_games", { after: isoOf(since), limit: 100 });
      const m = playstationRows(rows, memory);
      ctx.state.games = m.memory;
      return { entries: m.entries, read: rows.length };
    }),
  ],
});
