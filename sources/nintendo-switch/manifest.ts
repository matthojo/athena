// Nintendo Switch: minutes per game per day, from Nintendo Switch Parental Controls, read with App sign-in
// (lib/sources/app-sign-in.ts, ./adapter.ts). Switch and Switch 2 both count.
import { defineSource } from "#lib/sources/types";

/** The Parental Controls app's own sign-in client, as its app uses it. */
export const NINTENDO_CLIENT_ID = "54789befb391a838";
/** Where Nintendo's page sends the sign-in: a link only the app opens, so the owner copies it instead. */
export const NINTENDO_REDIRECT = `npf${NINTENDO_CLIENT_ID}://auth`;
/** Read scopes only: no settings changes, no pairing. */
export const NINTENDO_SCOPES = ["openid", "user", "moonUser:administration", "moonOwnedDevice:administration", "moonParentalControlSetting", "moonDailySummary", "moonMonthlySummary"];
/** Where Nintendo keeps each game's cover (./adapter.ts coverOf). */
export const NINTENDO_COVER_HOSTS = ["atum-img-lp1.cdn.nintendo.net"];

/**
 * Nintendo's sign-in page, for people to open: it ends on "Select this person", whose link the owner copies. Athena's
 * server makes a new one for each sign-in (./adapter.ts nintendoSignIn.start), with a one-time proof it keeps sealed
 * until the link comes back.
 */
export const nintendoSignInLink = (challenge: string, state: string) =>
  `https://accounts.nintendo.com/connect/1.0.0/authorize?${new URLSearchParams({
    state,
    redirect_uri: NINTENDO_REDIRECT,
    client_id: NINTENDO_CLIENT_ID,
    scope: NINTENDO_SCOPES.join(" "),
    response_type: "session_token_code",
    session_token_code_challenge: challenge,
    session_token_code_challenge_method: "S256",
    theme: "login_form",
  })}`;

/** What the account's page says when no console is linked: the fix is in Nintendo's app, then Check again. */
export const NO_CONSOLE = "Nintendo only keeps play time for a console linked to Parental Controls. Link yours in the Nintendo Switch Parental Controls app, then check again.";

export default defineSource({
  id: "nintendo-switch",
  label: "Nintendo Switch",
  tagline: "What you played, and for how long",
  icon: "game",
  category: "entertainment",
  order: 573,
  regions: "*",
  hosts: ["accounts.nintendo.com", "app.lp1.znma.srv.nintendo.net", ...NINTENDO_COVER_HOSTS],
  lifeLog: {
    step: {
      order: 103,
      text: "Games (Nintendo Switch): played_games with date lists each game played that day with its minutes, summed across consoles and the players the owner counts. One played entry per game: subtitle = \"<console> · <total> in total\", the game's minutes over every day Athena has for it; minutes = the day's minutes; never put the time in the note. game_minutes_day is the day's minutes.",
    },
    rule: "Games (Nintendo Switch)",
  },
  url: "https://app.lp1.znma.srv.nintendo.net",
  auth: "token",
  connections: [{ id: "app", auth: "token", via: "direct", provides: ["plays"] }],
  capabilities: { plays: { kinds: ["played"], metrics: ["game_minutes_day"], covers: NINTENDO_COVER_HOSTS } },
  // Which of Nintendo's players count (app/src/components/account-players.ts): all of them until the owner says.
  panels: ["players"],
  scope: "",
  readTools: ["recently_played", "played_games"],
  recipes: ["life-log", "plays-watches", "custom"],
  ask: { tools: ["recently_played", "played_games"], kind: "game", item: () => "game" },
  activity: "the games you played",
  help: "Athena reads how long each game was played each day, from Nintendo Switch Parental Controls. Set up Parental Controls and link your console first: without it, Nintendo keeps no daily play time. Athena never changes your settings, and never reads friends or messages. Nintendo can change how this works without notice.",
  // The link "Select this person" holds: checked as it's pasted (./adapter.ts sessionCodeOf says more on the server).
  app: { keyShape: { test: /^\s*npf54789befb391a838:\/\/auth#\S*session_token_code=/i, hint: "Copy the link on “Select this person”. It starts with npf." } },
  appSignIn: {
    elsewhere: [NO_CONSOLE],
    owner: "Nintendo can change how this works without notice. If it does, reading stops until Athena is updated.",
    paste: "Link",
    steps: [
      {
        title: "Link your console to Parental Controls",
        sub: "Nintendo only keeps daily play time for a console linked in its Parental Controls app. Already done? Skip this.",
        open: "https://www.nintendo.com/switch/parental-controls/",
      },
      { title: "Sign in to your Nintendo Account", sub: "Use the account you set up Parental Controls with.", start: true },
      {
        title: "Copy the link on “Select this person”",
        sub: "Don't tap it. Press and hold it on a phone, or right-click it on a computer, then choose Copy Link.",
      },
      { title: "Paste the link here", fields: "key" },
    ],
  },
});
