/**
 * Sample mode's answer to "How much have I played this month?": the sample
 * Games page's own figures (db/sample-games.ts), cited as the Games page for
 * the period (games:<period>, which opens #/games on it) and the longest day
 * as that Day. A question naming one game ("How much have I played Lumen
 * Drift?") is answered from that game and cites it (games:game:<title>,
 * which opens its sheet on the Games page). The real answer comes from the server's games tool
 * (lib/ask-tools.ts), which reads the same figures as the page.
 */
import type { AnswerReply, AnswerSource } from "#lib/answer-text";
import { changeWord } from "#lib/house-trends";
import { addDays, duration, gameRefId, historyNote, sinceWords } from "#lib/games";
import { monthWord } from "#lib/music";
import { dateFormat } from "#lib/region";
import { sampleGame, sampleGameTitles, sampleGames } from "../db/sample-games";

export const isGamesQuestion = (q: string): boolean => /\b(games?|gaming)\b|\bhow (?:much|long|often) (?:have|did|do) i (?:been )?play/i.test(q);

export const GAMES_STEPS: Array<[string, string]> = [["Checking your games", "Checked your games"]];

/** The period a question names: this week, this year or an earlier year ("in 2025"), else this month. */
function periodOf(q: string, years: string[]): string {
  const year = /\b(?:in )?((?:19|20)\d{2})\b/.exec(q)?.[1];
  if (year && years.includes(year)) return year;
  if (/\bthis week\b/i.test(q)) return "week";
  if (/\bthis year\b/i.test(q)) return "year";
  if (/\b(all time|ever)\b/i.test(q)) return "all";
  return "month";
}

const LABEL: Record<string, string> = { week: "This week", month: "This month", year: "This year", all: "All time" };
const SPAN: Record<string, string> = { week: "this week", month: "this month", year: "this year", all: "in all" };
const DAY = () => dateFormat({ weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** One game named in the question, as the sample has it. */
const gameIn = (q: string): string | null => sampleGameTitles().find((t) => q.toLowerCase().includes(t.toLowerCase())) ?? null;

async function oneGameAnswer(title: string): Promise<AnswerReply | null> {
  const [d, g] = await Promise.all([sampleGame(title), sampleGames("month")]);
  if (!d) return null;
  // The game by its own name, with its cover, as the server's answer has it (lib/answer-art.ts).
  const page: AnswerSource = { n: 1, kind: "games", id: gameRefId(d.title), url: null, title: d.title, date: d.last, account: null, ...(d.art ? { art: d.art } : {}) };
  // "Since" only when its platform's history starts after the rest: before then, Athena can't know.
  const since = d.since ? ` ${sinceWords(d.since)}` : "";
  const daysWord = `${d.days} ${d.days === 1 ? "day" : "days"}`;
  const timed = d.timed && d.minutes > 0;
  const parts = [timed ? `You've played ${d.title} for ${duration(d.minutes)} on ${daysWord}${since} [1].` : `You've played ${d.title} on ${daysWord}${since} [1]. Its platform doesn't record time, so it counts by days.`];
  // Its biggest stretch, by time (by days when there's no time).
  const size = (p: (typeof d.points)[number]) => (timed ? p.minutes : p.days);
  const most = d.points.reduce<(typeof d.points)[number] | null>((b, p) => (size(p) > (b ? size(b) : 0) ? p : b), null);
  if (most && d.points.length > 1 && d.unit === "month") parts.push(`You played it most in ${monthWord(most.from)} ${most.from.slice(0, 4)}, ${timed ? `for ${duration(most.minutes)}` : `on ${most.days} ${most.days === 1 ? "day" : "days"}`}.`);
  const sources = [page];
  if (d.best) {
    const when = DAY().format(Date.parse(`${d.best.date}T12:00:00Z`));
    const said = d.best.date === g.today ? "today" : d.best.date === addDays(g.today, -1) ? "yesterday" : `${when}${d.best.date.slice(0, 4) === g.today.slice(0, 4) ? "" : ` ${d.best.date.slice(0, 4)}`}`;
    parts.push(`Your longest day with it was ${said}, at ${duration(d.best.minutes)} [2].`);
    sources.push({ n: 2, kind: "day", id: d.best.date, url: null, title: when, date: d.best.date, account: null });
  }
  return { text: parts.join(" "), sources, related: [], searched: "Searched your games", skipped: [], found: true, flagged: false };
}

export async function sampleGamesAnswer(question: string): Promise<AnswerReply> {
  const named = gameIn(question);
  const one = named ? await oneGameAnswer(named) : null;
  if (one) return one;
  const years = (await sampleGames("month")).periods.map((p) => p.id).filter((id) => /^\d{4}$/.test(id));
  const period = periodOf(question, years);
  const g = await sampleGames(period);
  const label = LABEL[period] ?? period;
  const span = SPAN[period] ?? `in ${period}`;
  const page: AnswerSource = { n: 1, kind: "games", id: g.period.id, url: null, title: `Games · ${label}`, date: g.today, account: null };
  if (!g.days) return { text: `You haven't played anything ${span} yet [1].`, sources: [page], related: [], searched: "Searched your games", skipped: [], found: true, flagged: false };

  const top = g.top_games[0];
  const daysWord = `${g.days} ${g.days === 1 ? "day" : "days"}`;
  const parts = [`You've played for ${duration(g.minutes)} ${span}, on ${daysWord} [1].`];
  if (top && g.games > 1) parts.push(`You played ${top.title} most, for ${duration(top.minutes)}.`);
  const prev = g.previous;
  if (prev?.history_from && prev.minutes) {
    // The history starts partway through the span before: its time as it is, never a change.
    const by = period === "month" ? `By this day in ${prev.label}, you'd played` : period === "week" ? "By this point last week, you'd played" : period === "year" ? "By this point last year, you'd played" : `In ${prev.label}, you played`;
    parts.push(`${by} ${duration(prev.minutes)}. ${historyNote(prev.history_from)}.`);
  } else if (prev?.change !== null && prev?.change !== undefined && prev.minutes) {
    // Against the same days before: at this point last month, last week or last year.
    const then = period === "month" ? `at this point in ${prev.label}` : period === "week" ? "at this point last week" : period === "year" ? "at this point last year" : prev.label;
    const word = changeWord(prev.change);
    parts.push(word === "About the same" ? `That's about the same as ${then}.` : `That's ${word.toLowerCase()} than ${then}.`);
  }
  // The longest day, cited as that Day.
  const best = g.timeline.unit === "day" ? g.timeline.points.reduce<(typeof g.timeline.points)[number] | null>((b, p) => (!p.ahead && p.minutes > (b?.minutes ?? 0) ? p : b), null) : null;
  const sources = [page];
  if (best) {
    const when = DAY().format(Date.parse(`${best.from}T12:00:00Z`));
    const said = best.from === g.today ? "today" : best.from === addDays(g.today, -1) ? "yesterday" : when;
    parts.push(`Your longest day was ${said}, at ${duration(best.minutes)} [2].`);
    sources.push({ n: 2, kind: "day", id: best.from, url: null, title: when, date: best.from, account: null });
  }
  return { text: parts.join(" "), sources, related: [], searched: "Searched your games", skipped: [], found: true, flagged: false };
}
