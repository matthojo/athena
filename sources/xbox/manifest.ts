// Xbox: what the owner played and for how long, read with their own Microsoft app (./adapter.ts, ./auth.ts).
import { defineSource } from "#lib/sources/types";
import { MICROSOFT_CLIENT_GUIDE } from "../_shared/microsoft/setup";
import { CLIENT_ID_HINT } from "../_shared/microsoft/preset";

export default defineSource({
  id: "xbox",
  label: "Xbox",
  tagline: "What you played, and for how long",
  icon: "game",
  category: "entertainment",
  order: 571,
  regions: "*",
  hosts: [
    "login.microsoftonline.com",
    "user.auth.xboxlive.com",
    "xsts.auth.xboxlive.com",
    "titlehub.xboxlive.com",
    "userstats.xboxlive.com",
    "displaycatalog.mp.microsoft.com",
    "store-images.s-microsoft.com",
  ],
  lifeLog: {
    step: {
      order: 105,
      text: 'Games (Xbox): played_games with date lists games last played that day, with minutes_total and hours_total. One played entry per game: note = its total, "<hours_total> hours in total" (under an hour, "<minutes_total> minutes in total"). Minutes for the day are today\'s minutes_total minus the total in that game\'s entry on the day before (athena_day_read gives it; its note is in hours, so times 60); with no earlier figure, or no minutes_total, leave minutes and game_minutes_day out.',
    },
    rule: "Games (Xbox)",
    noteHosts: /(^|\.)xbox\.com$/,
  },
  url: "https://titlehub.xboxlive.com",
  auth: "oauth",
  connections: [{ id: "oauth", auth: "oauth", via: "direct", provides: ["plays"] }],
  capabilities: { plays: { kinds: ["played"], whole: true, metrics: ["game_minutes_day"] } },
  scope: "XboxLive.signin offline_access",
  needsOwnClient: true,
  ownClientLabel: "Microsoft",
  clientIdHint: CLIENT_ID_HINT,
  readTools: ["recently_played", "played_games"],
  recipes: ["life-log", "plays-watches", "custom"],
  ask: { tools: ["recently_played", "played_games"], kind: "game", item: () => "game" },
  activity: "the games you played",
  help: "Sign in with the Microsoft account your gamertag is on. Athena reads which games you played and for how long, on console, PC and cloud, and never your achievements, friends or messages. One Microsoft app covers Outlook and Xbox. Microsoft offers no official way to read play time, so Athena reads what the Xbox app reads. If Microsoft changes that, this could stop working.",
  app: {
    clientGuide: { ...MICROSOFT_CLIENT_GUIDE, heads_up: "Xbox only works with a personal Microsoft account, not a work or school one." },
  },
});
