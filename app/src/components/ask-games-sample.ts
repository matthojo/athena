/**
 * Sample mode's answer to "How much have I played this month?": the sample
 * Games page's own figures (db/sample-games.ts), cited as the Games page for
 * the period (games:<period>, which opens #/games on it) and the longest day
 * as that Day. The real answer comes from the server's games tool
 * (lib/ask-tools.ts), which reads the same figures as the page.
 */
import type { AnswerReply, AnswerSource } from "#lib/answer-text";
import { changeWord } from "#lib/house-trends";
import { addDays, duration } from "#lib/games";
import { dateFormat } from "#lib/region";
import { sampleGames } from "../db/sample-games";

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

export async function sampleGamesAnswer(question: string): Promise<AnswerReply> {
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
  if (prev?.change !== null && prev?.change !== undefined && prev.minutes) {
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
