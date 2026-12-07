// RetroAchievements: which retro games the owner played and for how long, read with their username and free web
// API key (./adapter.ts). Time played only: never achievements.
import { defineSource } from "#lib/sources/types";

/** The API's host, and the public host of its game images (./art.ts). */
export const RA_API_HOST = "retroachievements.org";
export const RA_MEDIA_HOST = "media.retroachievements.org";
/** Hosts a profile address may be on. */
export const RA_HOSTS = ["retroachievements.org", "www.retroachievements.org"];

export default defineSource({
  id: "retroachievements",
  label: "RetroAchievements",
  tagline: "The retro games you played, and for how long",
  icon: "game",
  category: "entertainment",
  order: 574,
  regions: "*",
  hosts: [RA_API_HOST, RA_MEDIA_HOST],
  lifeLog: {
    step: {
      order: 101,
      text: "Games (RetroAchievements): played_games with date lists games last played that day, with console and minutes_total. One played entry per game: subtitle = the console, note = \"<hours_total> hours in total\". Minutes for the day are today's minutes_total minus the figure in the previous day's entry for that game (athena_day_read gives it); with no earlier figure, leave minutes and game_minutes_day out. Never mention achievements or points.",
    },
    rule: "Games (RetroAchievements)",
    noteHosts: /(^|\.)retroachievements\.org$/,
  },
  url: "",
  urlHint: "Your RetroAchievements username",
  address: { section: "Your RetroAchievements", label: "Username", missing: "Add your RetroAchievements username.", text: true },
  auth: "token",
  connections: [{ id: "key", auth: "token", via: "direct", provides: ["plays"] }],
  capabilities: { plays: { kinds: ["played"], whole: true, metrics: ["game_minutes_day"] } },
  scope: "",
  readTools: ["recently_played", "played_games"],
  recipes: ["life-log", "plays-watches", "custom"],
  ask: { tools: ["recently_played", "played_games"], kind: "game", item: () => "game" },
  activity: "the retro games you played",
  help: "Type the username you sign in to RetroAchievements with. For the key, open Settings on retroachievements.org and copy your web API key: it's free and only lets Athena read. Athena reads which games you played and for how long, never your achievements.",
  app: { keyGuide: { steps: [{ title: "Copy your web API key", sub: "Sign in, open Settings and find Keys. It's free.", open: "https://retroachievements.org/settings" }] } },
});
