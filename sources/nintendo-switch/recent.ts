// Nintendo Switch's hourly check: `<day>:<application id>`, the day's minutes as Nintendo counts them
// (netlify/lib/connectors/activity-recent.ts). A console reports late, so the last 3 days are read again each check.
import { playedSubtitle } from "#lib/capabilities/plays";
import { addDays, zonedToday } from "#lib/dates";
import { activity, allRows, clean, hash, num, stream, str, HEALTH_DAYS, type Dated, type Row } from "#netlify/lib/connectors/activity-recent";
import manifest from "./manifest";

/**
 * Each game's minutes on the days Athena has written for it, by a hash of its id: [minutes on days folded away,
 * { day: minutes }]. Nintendo keeps only recent days, so this is how a game's total outlives them.
 */
type GameDays = Record<string, [number, Record<string, number>]>;

/** Days kept one by one: older ones are past every re-read and fold into the first number. */
export const KEEP_DAYS = 14;

const keyOf = (applicationId: string) => hash(`nintendo-switch\u0000${applicationId}`);

/**
 * One played entry per game and day: the console and the game's total so far as its subtitle ("Switch · 9 hours in
 * total"), the cover Nintendo sent, and the day's minutes. The total is every day Athena has for the game up to that
 * day; a day read again replaces its own minutes, so reading twice changes nothing. The note stays the owner's.
 */
export function switchRows(rows: Row[], memory: GameDays = {}, today?: string): { entries: Dated[]; memory: GameDays } {
  const next: GameDays = Object.fromEntries(Object.entries(memory).map(([k, [folded, days]]) => [k, [folded, { ...days }]]));
  const seen: Array<{ date: string; title: string; id: string; minutes: number; console: string; cover?: string }> = [];
  for (const g of rows) {
    const date = str(g.date);
    const title = str(g.game);
    const id = str(g.application_id);
    const minutes = num(g.minutes);
    if (!date || !title || !id || !minutes) continue;
    const k = keyOf(id);
    (next[k] ??= [0, {}])[1][date] = minutes;
    seen.push({ date, title, id, minutes, console: str(g.console) ?? "Switch", cover: str(g.cover) });
  }
  const entries = seen.map((g): Dated => {
    const [folded, days] = next[keyOf(g.id)];
    const total = folded + Object.entries(days).reduce((sum, [d, m]) => (d <= g.date ? sum + m : sum), 0);
    return { date: g.date, entry: clean({ kind: "played", source: "nintendo_switch", external_id: `${g.date}:${g.id}`, title: g.title, subtitle: playedSubtitle(total, g.console), image: g.cover, minutes: g.minutes }) };
  });
  if (today) {
    const keepFrom = addDays(today, -(KEEP_DAYS - 1));
    for (const game of Object.values(next)) {
      for (const [d, m] of Object.entries(game[1])) {
        if (d >= keepFrom) continue;
        game[0] += m;
        delete game[1][d];
      }
    }
  }
  return { entries, memory: next };
}

export const switchRecent = activity({
  source: manifest.id,
  tools: ["played_games"],
  withhold: ["recently_played"],
  streams: (account) => [
    stream("played", ["played_games"], async (since, ctx) => {
      const today = zonedToday(new Date(ctx.now), ctx.tz);
      const from = zonedToday(new Date(since), ctx.tz);
      const again = addDays(today, -(HEALTH_DAYS - 1));
      const { rows } = await allRows(account, "played_games", { after: from < again ? from : again, limit: 200 });
      const m = switchRows(rows, ctx.state.games as GameDays | undefined, today);
      ctx.state.games = m.memory;
      return { entries: m.entries, read: rows.length };
    }),
  ],
});
