// Steam: what the owner played and for how long, read with their own API key (./adapter.ts).
import { defineSource } from "#lib/sources/types";

/** Hosts a profile address may be on. */
export const STEAM_HOSTS = ["steamcommunity.com", "www.steamcommunity.com"];

export default defineSource({
  id: "steam",
  label: "Steam",
  tagline: "What you played, and for how long",
  icon: "game",
  category: "entertainment",
  order: 570,
  regions: "*",
  hosts: ["api.steampowered.com", "shared.akamai.steamstatic.com"],
  lifeLog: { step: { order: 100, text: "Games (Steam): played_games with date lists games last played that day, with hours_total. One played entry per game: subtitle = \"<hours_total> hours in total\" (under an hour, \"<minutes> minutes in total\"), image = its image, and leave note out. Minutes for the day are today's hours_total minus the figure in the previous day's entry for that game, times 60 (athena_day_read gives it, in the subtitle; older entries have it in the note); with no earlier figure, leave minutes and game_minutes_day out. private: true means the profile is hidden, not idle: say so once in the run summary and write no metric." }, rule: "Games (Steam)", noteHosts: /(^|\.)steam(community|powered)\.com$/ },
  url: "",
  urlHint: "https://steamcommunity.com/id/yourname",
  auth: "token",
  connections: [{ id: "key", auth: "token", via: "direct", provides: ["plays"] }],
  capabilities: { plays: { kinds: ["played"], whole: true, metrics: ["game_minutes_day"], covers: ["shared.akamai.steamstatic.com"] } },
  scope: "",
  readTools: ["recently_played", "played_games"],
  recipes: ["life-log", "plays-watches", "custom"],
  ask: { tools: ["recently_played", "played_games"], kind: "game", item: () => "game" },
  activity: "the games you played",
  help: "Put your profile address in URL. For Token, get a key at steamcommunity.com/dev/apikey (any domain name works). Steam shows nothing for a private profile, even to your own key, so set Game details to Public in your Steam privacy settings.",
  app: { keyGuide: { steps: [{ title: "Get a Steam Web API key", sub: "Any domain name works.", open: "https://steamcommunity.com/dev/apikey" }] } },
});
