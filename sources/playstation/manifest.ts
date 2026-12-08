// PlayStation: which games the owner played on PS4 and PS5, and for how long, read with App sign-in
// (lib/sources/app-sign-in.ts) through the routes the PlayStation App uses (./adapter.ts). Never trophies, friends or
// messages.
import { defineSource } from "#lib/sources/types";

export default defineSource({
  id: "playstation",
  label: "PlayStation",
  tagline: "What you played, and for how long",
  icon: "game",
  category: "entertainment",
  order: 572,
  regions: "*",
  hosts: ["ca.account.sony.com", "m.np.playstation.com", "image.api.playstation.com"],
  url: "https://ca.account.sony.com",
  auth: "token",
  connections: [{ id: "app", auth: "token", via: "direct", provides: ["plays"] }],
  capabilities: { plays: { kinds: ["played"], whole: true, metrics: ["game_minutes_day"] } },
  scope: "",
  readTools: ["recently_played", "played_games"],
  recipes: ["life-log", "plays-watches", "custom"],
  lifeLog: {
    step: {
      order: 101,
      text: 'Games (PlayStation): played_games with date lists the PS4 and PS5 games played that day, with platform and hours_total. One played entry per game: subtitle = "<platform> · <hours_total> hours in total", and no note. Minutes for the day are today\'s hours_total minus the figure in the previous day\'s entry for that game (athena_day_read gives it); a game first played that day counts all of it. With no earlier figure, leave minutes and game_minutes_day out.',
    },
    rule: "Games (PlayStation)",
    noteHosts: /(^|\.)playstation\.com$/,
  },
  ask: { tools: ["recently_played", "played_games"], kind: "game", item: () => "game" },
  activity: "the games you played",
  help: "Sign in at playstation.com, open Sony's code page in the same browser, and paste the code it shows. Athena reads which PS4 and PS5 games you played and for how long, never trophies, friends or messages. Sony can change or stop this without notice.",
  appSignIn: {
    lastsDays: 60,
    owner: "PlayStation has no way for other apps to read your play time, so Athena signs in the way the PlayStation App does. Sony can change or stop this without notice.",
    paste: "Code",
    steps: [
      { title: "Sign in at playstation.com", sub: "With the account you play on, in your phone or computer's browser.", open: "https://www.playstation.com/" },
      { title: "Open Sony's code page", sub: "In the same browser. It shows a short line with “npsso” and a long code.", open: "https://ca.account.sony.com/api/v1/ssocookie" },
      { title: "Copy the code and paste it here", sub: "The 64 letters and numbers in quotes. Copying the whole line works too. Treat it like a password.", fields: "key" },
    ],
  },
});
