// Nintendo Switch: minutes per game per day, from Nintendo Switch Parental Controls, read with App sign-in
// (lib/sources/app-sign-in.ts, ./adapter.ts). Switch and Switch 2 both count.
import { defineSource } from "#lib/sources/types";

/** The Parental Controls app's own sign-in client, as its app uses it. */
export const NINTENDO_CLIENT_ID = "54789befb391a838";
/** Where Nintendo's page sends the sign-in: a link only the app opens, so the owner copies it instead. */
export const NINTENDO_REDIRECT = `npf${NINTENDO_CLIENT_ID}://auth`;
/** Read scopes only: no settings changes, no pairing. */
export const NINTENDO_SCOPES = ["openid", "user", "moonUser:administration", "moonOwnedDevice:administration", "moonParentalControlSetting", "moonDailySummary", "moonMonthlySummary"];
/**
 * The proof that goes with the sign-in link. The link is fixed, so the proof is too: it's in this public code, and
 * stops nothing an intercepted link wouldn't already allow. The owner copies the link by hand; no app receives it.
 */
export const NINTENDO_VERIFIER = "PpNNaOIKZBQYBeBnivnRONFdDiwIqcuzmhCCFmCLbpExTlCBPe";
const CHALLENGE = "J8eSrpwIWCR_JyOoGCwc04NtW-7DHF729Gdczv87tcg";
const STATE = "wIlfvMXpBeMazmTeEZoabRCubtlQiOAcJKzWChHCgjyYIyHibI";

/** Nintendo's sign-in page, for people to open: it ends on "Select this person", whose link the owner copies. */
export const nintendoSignInPage = `https://accounts.nintendo.com/connect/1.0.0/authorize?${new URLSearchParams({
  state: STATE,
  redirect_uri: NINTENDO_REDIRECT,
  client_id: NINTENDO_CLIENT_ID,
  scope: NINTENDO_SCOPES.join(" "),
  response_type: "session_token_code",
  session_token_code_challenge: CHALLENGE,
  session_token_code_challenge_method: "S256",
  theme: "login_form",
})}`;

export default defineSource({
  id: "nintendo-switch",
  label: "Nintendo Switch",
  tagline: "What you played, and for how long",
  icon: "game",
  category: "entertainment",
  order: 573,
  regions: "*",
  hosts: ["accounts.nintendo.com", "app.lp1.znma.srv.nintendo.net"],
  lifeLog: {
    step: {
      order: 103,
      text: "Games (Nintendo Switch): played_games with date lists each game played that day with its minutes, summed across consoles. One played entry per game: subtitle = \"<console> · <minutes as 1h 5m>\", minutes = minutes; never put the time in the note. game_minutes_day is the day's minutes. no_console: true means no console is linked to Parental Controls, not that nothing was played: say so once in the run summary and write no metric.",
    },
    rule: "Games (Nintendo Switch)",
  },
  url: "https://app.lp1.znma.srv.nintendo.net",
  auth: "token",
  connections: [{ id: "app", auth: "token", via: "direct", provides: ["plays"] }],
  capabilities: { plays: { kinds: ["played"], metrics: ["game_minutes_day"] } },
  scope: "",
  readTools: ["recently_played", "played_games"],
  recipes: ["life-log", "plays-watches", "custom"],
  ask: { tools: ["recently_played", "played_games"], kind: "game", item: () => "game" },
  activity: "the games you played",
  help: "Athena reads how long each game was played each day, from Nintendo Switch Parental Controls. Set up Parental Controls and link your console first: without it, Nintendo keeps no daily play time. Athena never changes your settings, and never reads friends or messages. Nintendo can change how this works without notice.",
  appSignIn: {
    owner: "Nintendo can change how this works without notice. If it does, reading stops until Athena is updated.",
    paste: "Link",
    steps: [
      {
        title: "Link your console to Parental Controls",
        sub: "Nintendo only keeps daily play time for a console linked in its Parental Controls app. Already done? Skip this.",
        open: "https://www.nintendo.com/switch/parental-controls/",
      },
      { title: "Sign in to your Nintendo Account", sub: "Use the account you set up Parental Controls with.", open: nintendoSignInPage },
      {
        title: "Copy the link on “Select this person”",
        sub: "Don't tap it. Press and hold it on a phone, or right-click it on a computer, then choose Copy Link.",
      },
      { title: "Paste the link here", fields: "key" },
    ],
  },
});
