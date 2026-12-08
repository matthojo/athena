// Run: npx tsx --test lib/games.test.ts
// Games' aggregation (lib/games.ts): time from minutes, games with no minutes counted by days, the periods and the
// span before, platforms from the source's name, the timeline and its takeaway, one game's sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGames, duration, gameDetail, gameOfRefId, gameRefId, historyNote, periodId, platformName, previousSpan, resolvePeriod, sinceWords, spokenDuration, startsFresh, type GameRow } from "./games";

const TODAY = "2026-12-09"; // a Wednesday
const row = (date: string, title: string | null, minutes: number | null, source = "steam", art: GameRow["art"] = null): GameRow => ({ date, source, title, minutes, art });
const names: Record<string, string> = { steam: "Steam", console: "Console", handheld: "Handheld" };
const nameOf = (s: string) => names[s] ?? s;

test("durations: minutes, hours and minutes, just hours past 100", () => {
  assert.equal(duration(0), "0m");
  assert.equal(duration(45), "45m");
  assert.equal(duration(60), "1h");
  assert.equal(duration(200), "3h 20m");
  assert.equal(duration(99 * 60 + 59), "99h 59m");
  assert.equal(duration(142 * 60 + 10), "142h");
  assert.equal(spokenDuration(200), "3 hours 20 minutes");
  assert.equal(spokenDuration(60), "1 hour");
  assert.equal(spokenDuration(1), "1 minute");
});

test("periods: this week from Monday, this month, this year, an earlier year, all time; anything else is this month", () => {
  assert.deepEqual(resolvePeriod("week", TODAY), { id: "week", kind: "week", label: "This week", from: "2026-12-07", to: TODAY });
  assert.deepEqual(resolvePeriod("month", TODAY), { id: "month", kind: "month", label: "December 2026", from: "2026-12-01", to: TODAY });
  assert.deepEqual(resolvePeriod("year", TODAY), { id: "year", kind: "year", label: "2026", from: "2026-01-01", to: TODAY });
  assert.equal(resolvePeriod("all", TODAY).from, null);
  assert.deepEqual(resolvePeriod("2025", TODAY), { id: "2025", kind: "past", label: "2025", from: "2025-01-01", to: "2025-12-31" });
  for (const odd of ["2026", "2027", "1989", "quarter", "", null, undefined]) assert.equal(resolvePeriod(odd, TODAY).id, "month", String(odd));
});

test("an earlier year: the switch lists years with play, the whole year by month, against the year before", () => {
  const rows = [row("2024-06-01", "Harbour Lights", 60), row("2025-03-02", "Harbour Lights", 90), row("2025-03-09", "Moss Garden", 30), row("2025-11-20", "Moss Garden", 45), row("2026-12-08", "Moss Garden", 20)];
  const g = buildGames(rows, "2025", TODAY, { nameOf });
  assert.deepEqual(g.periods.map((p) => p.id), ["week", "month", "year", "2025", "2024", "all"]);
  assert.equal(g.period.kind, "past");
  assert.equal(g.minutes, 165);
  assert.equal(g.days, 3);
  assert.equal(g.span_days, 365);
  // The history starts in June 2024: the part year is still compared, and says where the history starts.
  assert.deepEqual(g.previous, { label: "2024", minutes: 60, days: 1, change: null, history_from: "2024-06-01" }, "the history starts partway through 2024: its time as it is, never a change");
  assert.equal(historyNote(g.previous!.history_from!), "Your games history starts in June 2024");
  const longer = buildGames([row("2023-11-01", "Harbour Lights", 5), ...rows], "2025", TODAY, { nameOf });
  assert.deepEqual(longer.previous, { label: "2024", minutes: 60, days: 1, change: 1.75 }, "a whole year before: no note");
  assert.equal(g.timeline.unit, "month");
  assert.equal(g.timeline.points.length, 12);
  assert.ok(g.timeline.points.every((p) => !p.ahead), "a finished year has nothing still to come");
  assert.equal(g.timeline.takeaway, "March was your biggest month, at 2h.");
  assert.equal(g.new_count, 1, "Moss Garden was new in 2025; Harbour Lights wasn't");
  assert.deepEqual(previousSpan(g.period), { from: "2024-01-01", to: "2024-12-31", label: "2024" });
  // Nothing before this year: no earlier years to pick.
  assert.deepEqual(buildGames([row("2026-12-08", "Moss Garden", 20)], "month", TODAY).periods.map((p) => p.id), ["week", "month", "year", "all"]);
});

test("the span before: last week to the same weekday, last month to the same day, this point last year", () => {
  assert.deepEqual(previousSpan(resolvePeriod("week", TODAY)), { from: "2026-11-30", to: "2026-12-02", label: "last week" });
  assert.deepEqual(previousSpan(resolvePeriod("month", TODAY)), { from: "2026-11-01", to: "2026-11-09", label: "November" });
  assert.deepEqual(previousSpan(resolvePeriod("month", "2026-03-31")), { from: "2026-02-01", to: "2026-02-28", label: "February" });
  assert.deepEqual(previousSpan(resolvePeriod("year", TODAY)), { from: "2025-01-01", to: "2025-12-09", label: "this point last year" });
  assert.equal(previousSpan(resolvePeriod("all", TODAY)), null);
});

test("games ranked by time, names matched without case, platforms from the source, the chip against before", () => {
  const art = { id: "a".repeat(22), w: 460, h: 215, tone: "#123" };
  const rows = [
    row("2026-12-07", "Lumen Drift", 90, "steam", art),
    row("2026-12-08", "lumen drift ", 30, "console"),
    row("2026-12-08", "Tidebreaker", 100, "console"),
    row("2026-12-09", "Paper Kingdoms", null, "handheld"), // no minutes: played, not zero
    row("2026-12-09", "Paper Kingdoms", null, "handheld"),
    row("2026-11-30", "Lumen Drift", 50), // last week, before Wednesday: in the span before
    row("2026-12-04", "Lumen Drift", 500), // last week, after Wednesday: not
    row("2026-12-10", "Tomorrow", 60), // after today: ignored
    row("2026-12-08", null, 40), // no title: ignored
  ];
  const g = buildGames(rows, "week", TODAY, { nameOf });
  assert.equal(g.minutes, 220);
  assert.equal(g.timed, true);
  assert.equal(g.days, 3);
  assert.equal(g.span_days, 3);
  assert.equal(g.games, 3);
  assert.equal(g.untimed_games, 1);
  assert.deepEqual(
    g.top_games.map((x) => [x.title, x.minutes, x.timed, x.days, x.platforms]),
    [
      ["Lumen Drift", 120, true, 2, ["Steam", "Console"]],
      ["Tidebreaker", 100, true, 1, ["Console"]],
      ["Paper Kingdoms", 0, false, 1, ["Handheld"]],
    ]
  );
  assert.deepEqual(g.top_games[0].art, art);
  assert.equal(g.top_games[0].first, "2026-11-30", "first played over everything held");
  assert.deepEqual(g.previous, { label: "last week", minutes: 50, days: 1, change: 3.4 });
  assert.deepEqual(
    g.platforms.map((p) => [p.name, p.minutes, p.days, p.games]),
    [
      ["Console", 130, 1, 2],
      ["Steam", 90, 1, 1],
      ["Handheld", 0, 1, 1],
    ]
  );
  // A day you played: the two days with time, not the day with none.
  assert.equal(g.per_day, 110);
  assert.equal(g.per_week, null);
  assert.equal(g.new_count, 2, "Tidebreaker and Paper Kingdoms are new this week; Lumen Drift isn't");
  assert.deepEqual(
    g.recent.map((d) => [d.date, d.minutes, d.timed, d.games, d.count]),
    [
      ["2026-12-09", 0, false, ["Paper Kingdoms"], 1],
      ["2026-12-08", 130, true, ["Tidebreaker", "lumen drift"], 2],
      ["2026-12-07", 90, true, ["Lumen Drift"], 1],
    ]
  );
});

test("the week's timeline: seven days, the ones to come empty; the takeaway names the longest day", () => {
  const g = buildGames([row("2026-12-07", "A", 30), row("2026-12-08", "A", 95), row("2026-12-09", "B", null)], "week", TODAY, { nameOf });
  assert.equal(g.timeline.unit, "day");
  assert.equal(g.timeline.points.length, 7);
  assert.deepEqual(
    g.timeline.points.map((p) => [p.minutes, p.days, !!p.ahead]),
    [[30, 1, false], [95, 1, false], [0, 1, false], [0, 0, true], [0, 0, true], [0, 0, true], [0, 0, true]]
  );
  assert.equal(g.timeline.takeaway, "Your longest day was yesterday, at 1h 35m.");
  // Further back, the weekday; in a month, the weekday and date.
  assert.equal(buildGames([row("2026-12-07", "A", 95), row("2026-12-09", "B", 30)], "week", TODAY, { nameOf }).timeline.takeaway, "Your longest day was Monday, at 1h 35m.");
  assert.equal(buildGames([row("2026-12-02", "A", 95), row("2026-12-09", "B", 30)], "month", TODAY, { nameOf }).timeline.takeaway, "Your longest day was Wednesday 2 Dec, at 1h 35m.");
  assert.equal(buildGames([row("2026-12-09", "B", 30)], "week", TODAY, { nameOf }).timeline.takeaway, "You only played today.");
});

test("a year runs January to December by month; all time past three years goes by year", () => {
  const rows = [row("2026-02-03", "A", 60), row("2026-02-10", "A", 120), row("2026-07-01", "B", 30)];
  const y = buildGames(rows, "year", TODAY, { nameOf });
  assert.equal(y.timeline.unit, "month");
  assert.equal(y.timeline.points.length, 12);
  assert.equal(y.timeline.points.filter((p) => p.ahead).length, 0, "December has begun");
  assert.equal(y.timeline.takeaway, "February was your biggest month, at 3h.");
  assert.ok(y.per_week !== null && y.per_week > 0);
  const all = buildGames([row("2021-05-01", "Old", 60), ...rows], "all", TODAY, { nameOf });
  assert.equal(all.timeline.unit, "year");
  assert.deepEqual(all.timeline.points.map((p) => p.from), ["2021-01-01", "2022-01-01", "2023-01-01", "2024-01-01", "2025-01-01", "2026-01-01"]);
  assert.equal(all.previous, undefined);
  assert.equal(all.new_count, 0);
});

test("nothing timed: counted by days, never as zero time", () => {
  const g = buildGames([row("2026-12-07", "A", null, "handheld"), row("2026-12-08", "B", null, "handheld")], "week", TODAY, { nameOf });
  assert.equal(g.timed, false);
  assert.equal(g.minutes, 0);
  assert.equal(g.days, 2);
  assert.equal(g.per_day, 0);
  assert.equal(g.previous, undefined, "the history starts this week: no span before to compare against");
  assert.equal(g.since, undefined, "and it starts on the week's first day, so the week isn't \"since\"");
  assert.equal(g.timeline.takeaway, "You played on 2 days.");
});

test("empty: no games at all, and a quiet period", () => {
  const none = buildGames([], "week", TODAY);
  assert.equal(none.has_games, false);
  assert.equal(none.days, 0);
  assert.equal(none.timeline.takeaway, "");
  const quiet = buildGames([row("2026-10-01", "A", 60)], "week", TODAY);
  assert.equal(quiet.has_games, true);
  assert.equal(quiet.days, 0);
  assert.deepEqual(quiet.top_games, []);
});

test("platform names: the source's own name, else its key in words", () => {
  assert.equal(platformName("steam"), "Steam");
  assert.equal(platformName("some_new_place"), "Some new place");
});

test("one game: its time over time, platforms, first and last day, the longest day", () => {
  const rows = [row("2026-10-03", "Lumen Drift", 60), row("2026-11-20", "lumen drift", 150, "console"), row("2026-12-08", "Lumen Drift", 30), row("2026-12-08", "Other", 500)];
  const d = gameDetail(rows, "LUMEN DRIFT", TODAY, nameOf)!;
  assert.equal(d.title, "Lumen Drift");
  assert.equal(d.minutes, 240);
  assert.equal(d.days, 3);
  assert.equal(d.first, "2026-10-03");
  assert.equal(d.last, "2026-12-08");
  assert.equal(d.unit, "month");
  assert.deepEqual(d.points.map((p) => [p.from, p.minutes]), [["2026-10-01", 60], ["2026-11-01", 150], ["2026-12-01", 30]]);
  assert.deepEqual(d.best, { date: "2026-11-20", minutes: 150 });
  assert.deepEqual(d.platforms.map((p) => p.name), ["Console", "Steam"]);
  // Inside one month, by day.
  assert.equal(gameDetail([row("2026-12-01", "Short", 20), row("2026-12-05", "Short", 40)], "Short", TODAY)!.unit, "day");
  assert.equal(gameDetail(rows, "Never", TODAY), null);
});

test("one game as Ask cites it: its title as one plain token, read back as it was", () => {
  for (const t of ["Lumen Drift", "Ember & Ash", "Pokémon: Pearl", "Kettle Quest (2026)", "100% Orange"]) {
    const id = gameRefId(t);
    assert.match(`games:${id}`, /^games:game:[\w.!~*'()%-]+$/, t);
    assert.equal(gameOfRefId(id), t);
    assert.equal(gameOfRefId(id.toLowerCase()), t.toLowerCase(), "a lower-cased ref (as history keeps it) still reads");
  }
  assert.equal(gameOfRefId("month"), null);
  assert.equal(gameOfRefId("game:"), null);
  assert.equal(gameOfRefId("game:%E0%A4%A"), null, "a broken escape isn't a game");
});

test("since: only where part of what's on show has no data, from a platform whose history starts when it was connected", () => {
  // Steam since March, a handheld connected in November (it only holds play from then), a console that loads its history.
  const fresh = (s: string) => s !== "console";
  const rows = [row("2026-03-10", "Harbour Lights", 60), row("2026-08-01", "Harbour Lights", 30), row("2026-11-02", "Moss Garden", null, "handheld"), row("2026-12-02", "Moss Garden", null, "handheld"), row("2026-09-15", "Night Ferry", 45, "console"), row("2026-12-08", "Harbour Lights", 20)];
  const all = buildGames(rows, "all", TODAY, { nameOf, fresh });
  assert.equal(all.since, undefined, "all time starts where the history does");
  const by = (t: string) => all.top_games.find((g) => g.title === t)!;
  assert.equal(by("Moss Garden").since, "2026-11-02", "the handheld's games count from when it was connected");
  assert.equal(by("Harbour Lights").since, undefined, "Steam holds everything since the history starts");
  assert.equal(by("Night Ferry").since, undefined, "a later first day on a platform that loads its history is just a later start");
  assert.deepEqual(all.platforms.map((p) => [p.name, p.since ?? null]), [["Steam", null], ["Console", null], ["Handheld", "2026-11-02"]]);
  assert.equal(sinceWords(by("Moss Garden").since!), "since November 2026");

  const year = buildGames(rows, "year", TODAY, { nameOf, fresh });
  assert.equal(year.since, "2026-03-10", "this year, the history starts in March");
  assert.equal(year.span_days, 275, "its days count from there");
  assert.ok(year.top_games.every((g) => g.title === "Moss Garden" || !g.since), "a game on a platform that starts with the history isn't \"since\": the page already says it");
  assert.equal(year.top_games.find((g) => g.title === "Moss Garden")?.since, "2026-11-02");
  const month = buildGames(rows, "month", TODAY, { nameOf, fresh });
  assert.equal(month.since, undefined, "December is all covered");
  assert.ok(month.top_games.every((g) => !g.since) && month.platforms.every((p) => !p.since));
  assert.equal(month.previous?.history_from, undefined);

  // A game's sheet covers everything held: "since" when its platform starts after the rest.
  const sheet = gameDetail(rows, "moss garden", TODAY, nameOf, fresh)!;
  assert.equal(sheet.since, "2026-11-02");
  assert.equal(sheet.platforms[0].since, "2026-11-02");
  assert.equal(gameDetail(rows, "Harbour Lights", TODAY, nameOf, fresh)!.since, undefined);
});

test("the comparison: none when the history starts after the span before", () => {
  const g = buildGames([row("2026-12-02", "Harbour Lights", 60), row("2026-12-08", "Harbour Lights", 30)], "month", TODAY, { nameOf });
  assert.equal(g.previous, undefined, "nothing held in November");
  assert.equal(g.since, "2026-12-02", "and December is since the 2nd");
});

test("a source's history starts when it was connected unless it loads its history or imports a file", () => {
  assert.equal(startsFresh("steam"), true, "Steam writes what it sees from then on");
  assert.equal(startsFresh("lastfm"), false, "Last.fm loads its history");
  assert.equal(startsFresh("not_a_source"), false, "an unknown source says nothing");
});

test("each platform on the page names an entry source behind it, so the app can draw its mark", () => {
  const rows = [row("2026-12-08", "Harbour Lights", 60), row("2026-12-08", "Moss Garden", null, "handheld"), row("2026-01-02", "Night Ferry", 30, "console")];
  assert.deepEqual(buildGames(rows, "month", TODAY, { nameOf }).platform_sources, { Steam: "steam", Handheld: "handheld" }, "only the period's platforms");
  assert.deepEqual(gameDetail(rows, "Moss Garden", TODAY, nameOf)!.platform_sources, { Handheld: "handheld" });
});

test("periodId keeps only the fixed periods and years", () => {
  for (const id of ["week", "month", "year", "all", "2024"]) assert.equal(periodId(id), id);
  for (const id of ["", "game:abc", "evt_123", "20245", "Month", null, undefined]) assert.equal(periodId(id), null);
});
