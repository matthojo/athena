// Nintendo Switch's hourly check: `<day>:<application id>`, the day's minutes as Nintendo counts them
// (netlify/lib/connectors/activity-recent.ts). A console reports late, so the last 3 days are read again each check.
import { addDays, zonedToday } from "#lib/dates";
import { minutesWords } from "#lib/patterns";
import { activity, allRows, clean, num, stream, str, HEALTH_DAYS, type Dated, type Row } from "#netlify/lib/connectors/activity-recent";
import manifest from "./manifest";

/** One played entry per game and day: the console and the day's time as its subtitle; the note stays the owner's. */
export function switchRows(rows: Row[]): Dated[] {
  const out: Dated[] = [];
  for (const g of rows) {
    const date = str(g.date);
    const title = str(g.game);
    const id = str(g.application_id);
    const minutes = num(g.minutes);
    if (!date || !title || !id || !minutes) continue;
    const console = str(g.console) ?? "Switch";
    out.push({ date, entry: clean({ kind: "played", source: "nintendo_switch", external_id: `${date}:${id}`, title, subtitle: `${console} · ${minutesWords(minutes)}`, minutes }) });
  }
  return out;
}

export const switchRecent = activity({
  source: manifest.id,
  tools: ["played_games"],
  withhold: ["recently_played"],
  streams: (account) => [
    stream("played", ["played_games"], async (since, ctx) => {
      const from = zonedToday(new Date(since), ctx.tz);
      const again = addDays(zonedToday(new Date(ctx.now), ctx.tz), -(HEALTH_DAYS - 1));
      const { rows, body } = await allRows(account, "played_games", { after: from < again ? from : again, limit: 200 });
      if (body.no_console === true) return { entries: [], private: true, note: str(body.note) };
      return { entries: switchRows(rows), read: rows.length };
    }),
  ],
});
