// Made-up play for the Games database tests (lib/games-data.db.test.ts, lib/ask-games.db.test.ts), written through
// Days (lib/days.ts) as a games source would: two timed sources, one with no times, and rows Games must leave out
// (hidden, folded, after today, music). Empties Days' played and listened entries first.

/** Made-up play: two timed sources, one with no times, and rows the page must leave out. */
export async function seedPlay(): Promise<void> {
  const { qRaw } = await import("./db");
  const { extKeys, writeEntries } = await import("./days");
  await qRaw(`DELETE FROM day_entries WHERE kind IN ('played', 'listened')`);
  const played = (date: string, source: string, id: string, title: string, minutes?: number) => ({ date, entry: { kind: "played" as const, source, external_id: id, title, ...(minutes ? { minutes } : {}) } });
  await writeEntries([
    played("2026-12-01", "steam", "g1", "moss garden", 90),
    played("2026-12-03", "steam", "g2", "Moss Garden", 30),
    played("2026-12-02", "steam", "g3", "Harbour Lights", 45),
    played("2026-12-05", "switch", "g4", "Pocket Racer"),
    played("2026-12-06", "steam", "g5", "Hidden Game", 500),
    played("2026-12-07", "steam", "g6", "Folded Game", 400),
    played("2026-11-03", "steam", "g7", "Harbour Lights", 60),
    played("2025-03-02", "steam", "g8", "Harbour Lights", 120),
    played("2026-12-10", "steam", "g9", "Tomorrow's Game", 10),
    { date: "2026-12-04", entry: { kind: "listened", source: "lastfm", external_id: "s1", title: "A Song" } },
  ]);
  // external_id is sealed: rows are found by their blind index.
  const set = (id: string, what: string) => qRaw(`UPDATE day_entries SET ${what} WHERE source = 'steam' AND ext_key = ANY($1::text[])`, [extKeys("steam", id)]);
  await set("g5", "archived_at = now()");
  // Folded into another entry for the same thing (any entry does here).
  await set("g6", `folded_into = (SELECT id FROM day_entries WHERE kind = 'listened' LIMIT 1)`);
  await set("g1", `art = '{"id":"art-moss","w":460,"h":215}'::jsonb`);
  await set("g7", `art = '{"id":"art-harbour","w":460,"h":215}'::jsonb`);
}
