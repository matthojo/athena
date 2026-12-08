// PlayStation: which games the owner played on PS4 and PS5, and for how long, read with App sign-in
// (lib/sources/app-sign-in.ts) through the routes the PlayStation App uses (./adapter.ts). Never trophies, friends or
// messages.
import { defineSource } from "#lib/sources/types";

/** Where Sony keeps each game's cover (./adapter.ts coverOf). */
export const PLAYSTATION_COVER_HOSTS = ["image.api.playstation.com"];

export default defineSource({
  id: "playstation",
  label: "PlayStation",
  tagline: "What you played, and for how long",
  icon: "game",
  category: "entertainment",
  order: 572,
  regions: "*",
  hosts: ["ca.account.sony.com", "m.np.playstation.com", ...PLAYSTATION_COVER_HOSTS],
  url: "https://ca.account.sony.com",
  auth: "token",
  connections: [{ id: "app", auth: "token", via: "direct", provides: ["plays"] }],
  capabilities: { plays: { kinds: ["played"], whole: true, metrics: ["game_minutes_day"], covers: PLAYSTATION_COVER_HOSTS } },
  scope: "",
  readTools: ["recently_played", "played_games"],
  recipes: ["life-log", "plays-watches", "custom"],
  lifeLog: {
    step: {
      order: 102,
      text: 'Games (PlayStation): played_games with date lists the PS4 and PS5 games played that day, with platform and hours_total. One played entry per game: subtitle = "<platform> · <hours_total> hours in total", and no note. Minutes for the day are today\'s hours_total minus the figure in the previous day\'s entry for that game (athena_day_read gives it); a game first played that day counts all of it. With no earlier figure, leave minutes and game_minutes_day out.',
    },
    rule: "Games (PlayStation)",
    noteHosts: /(^|\.)playstation\.com$/,
  },
  ask: { tools: ["recently_played", "played_games"], kind: "game", item: () => "game" },
  activity: "the games you played",
  help: "Sign in at playstation.com, open Sony's code page in the same browser, and paste the code it shows. Athena reads which PS4 and PS5 games you played and for how long, never trophies, friends or messages. Sony can change or stop this without notice.",
  // Sony's code alone, or the whole line its page shows ({"npsso":"…"}): checked as it's pasted (./adapter.ts npssoOf).
  app: { keyShape: { test: /^\s*(\{?\s*"npsso"\s*:\s*")?[A-Za-z0-9]{32,128}("\s*\}?)?\s*$/, hint: "Copy the 64 letters and numbers after “npsso” on Sony's code page." } },
  appSignIn: {
    lastsDays: 60,
    owner: "Sony doesn't offer other apps a way to read your play time, so Athena signs in the way the PlayStation App does. Sony can change or stop this without notice.",
    paste: "Code",
    steps: [
      { title: "Sign in at playstation.com", sub: "Use the account you play on.", open: "https://www.playstation.com/" },
      { title: "Open Sony's code page", sub: "In the same browser. It shows “npsso” and a long code.", open: "https://ca.account.sony.com/api/v1/ssocookie" },
      { title: "Copy the code and paste it here", sub: "The 64 letters and numbers in quotes, or the whole line. Treat the code like a password.", fields: "key" },
    ],
  },
});
