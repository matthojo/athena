// Steam's hourly check: `<day>:<app id>`, minutes from the game's total the day before
// (netlify/lib/connectors/activity-recent.ts).
import { playedSubtitle } from "#lib/capabilities/plays";
import { zonedToday } from "#lib/dates";
import { activity, allRows, clean, hash, isoOf, num, stream, str, type Dated, type Row } from "#netlify/lib/connectors/activity-recent";

/** Each game's total the last time it was seen, and the total before that day: [day, hours, hours the day before]. */
type GameMemory = Record<string, [string, number, number | null]>;

const appOf = (link: string | undefined) => (link ? /\/app\/(\d+)/.exec(link)?.[1] : undefined);

/**
 * Games last played since then: one played entry per game and day, its
 * total as the subtitle ("12.5 hours in total"; entries from before kept it
 * in the note), its header as the cover, and minutes from the total at the
 * end of the day before. With no earlier total, no minutes (and no
 * game_minutes_day).
 */
export function steamRows(rows: Row[], memory: GameMemory): { entries: Dated[]; memory: GameMemory } {
  const next: GameMemory = { ...memory };
  const entries: Dated[] = [];
  for (const g of rows) {
    const date = str(g.last_played_date);
    const title = str(g.game);
    const app = appOf(str(g.link));
    const total = num(g.hours_total);
    if (!date || !title || !app || total === undefined) continue;
    const k = hash(`steam\u0000${app}`);
    const was = next[k];
    const before = !was ? null : was[0] < date ? was[1] : was[2];
    next[k] = [date, total, before];
    const minutes = before !== null && total >= before ? Math.round((total - before) * 60) : undefined;
    entries.push({ date, entry: clean({ kind: "played", source: "steam", external_id: `${date}:${app}`, title, subtitle: playedSubtitle(Math.round(total * 60)), url: str(g.link), image: str(g.image), minutes }) });
  }
  return { entries, memory: next };
}

export const steamRecent = activity({
  source: "steam",
  tools: ["played_games"],
  withhold: ["recently_played"],
  streams: (account) =>
    [
        stream("played", ["played_games"], async (since, ctx) => {
          let memory = (ctx.state.games as GameMemory | undefined) ?? undefined;
          const firstDay = zonedToday(new Date(since), ctx.tz);
          if (!memory) {
            // First check: every game's total now, so the next day played has a figure to count from. Games played since then have none.
            const all = await allRows(account, "played_games", { limit: 100 });
            if (all.body.private === true) return { entries: [], private: true, note: str(all.body.note) };
            memory = {};
            for (const g of all.rows) {
              const app = appOf(str(g.link));
              const total = num(g.hours_total);
              const day = str(g.last_played_date);
              if (app && total !== undefined && day && day < firstDay) memory[hash(`steam\u0000${app}`)] = [day, total, null];
            }
          }
          const { rows, body } = await allRows(account, "played_games", { after: isoOf(since), limit: 100 });
          if (body.private === true) return { entries: [], private: true, note: str(body.note) };
          const m = steamRows(rows, memory);
          ctx.state.games = m.memory;
          return { entries: m.entries, read: rows.length };
        }),
      ],
});
