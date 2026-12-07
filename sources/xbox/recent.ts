// Xbox's hourly check: `<day>:<title id>`, minutes from the game's total the day before, the way Steam's works
// (sources/steam/recent.ts, netlify/lib/connectors/activity-recent.ts).
import { zonedToday } from "#lib/dates";
import { activity, allRows, clean, hash, isoOf, num, stream, str, type Dated, type Row } from "#netlify/lib/connectors/activity-recent";

/** Each game's total the last time it was seen, and the total before that day: [day, minutes, minutes the day before]. */
type GameMemory = Record<string, [string, number, number | null]>;

const keyOf = (titleId: string) => hash(`xbox\u0000${titleId}`);

/** "1 hour in total", "12.5 hours in total". */
export function totalNote(minutes: number): string {
  const h = Math.round(minutes / 6) / 10;
  return h < 1 ? `${minutes} ${minutes === 1 ? "minute" : "minutes"} in total` : `${h} ${h === 1 ? "hour" : "hours"} in total`;
}

/**
 * Games last played since then: one played entry per game and day, its
 * total as the note, and minutes from the total at the end of the day
 * before. With no earlier total, or a game that keeps none, no minutes (and
 * no game_minutes_day).
 */
export function xboxRows(rows: Row[], memory: GameMemory): { entries: Dated[]; memory: GameMemory } {
  const next: GameMemory = { ...memory };
  const entries: Dated[] = [];
  for (const g of rows) {
    const date = str(g.last_played_date);
    const title = str(g.game);
    const id = str(g.title_id);
    if (!date || !title || !id) continue;
    const total = num(g.minutes_total);
    let minutes: number | undefined;
    if (total !== undefined) {
      const k = keyOf(id);
      const was = next[k];
      const before = !was ? null : was[0] < date ? was[1] : was[2];
      next[k] = [date, total, before];
      minutes = before !== null && total > before ? total - before : undefined;
    }
    entries.push({ date, entry: clean({ kind: "played", source: "xbox", external_id: `${date}:${id}`, title, note: total !== undefined ? totalNote(total) : undefined, url: str(g.link), minutes }) });
  }
  return { entries, memory: next };
}

export const xboxRecent = activity({
  source: "xbox",
  tools: ["played_games"],
  withhold: ["recently_played"],
  streams: (account) => [
    stream("played", ["played_games"], async (since, ctx) => {
      let memory = (ctx.state.games as GameMemory | undefined) ?? undefined;
      const firstDay = zonedToday(new Date(since), ctx.tz);
      if (!memory) {
        // First check: every game's total now, so the next day played has a figure to count from. Games played since then have none.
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
      const m = xboxRows(rows, memory);
      ctx.state.games = m.memory;
      return { entries: m.entries, read: rows.length };
    }),
  ],
});
