/**
 * App sign-in reminders (lib/sources/app-sign-in.ts): a week before an account's sign-in runs out, and on the day, a
 * nudge to sign in again, under the source's own "Sign-in reminders" switch (`source:<key>:sign_in`, registry.ts).
 *
 * It speaks in Life admin's windows (due.ts dueWindow) over REMIND_ON, [7, 0]: 7 to 1 days left is the week's
 * reminder, the day itself the last one. Each window is one key, `signin:<account>:<day>:<window>`, so each is said
 * once; signing in again (a new end) is a new pair next time. The reminder and its push open the account's own page
 * (#/settings/sources?account=<id>, app/src/lib/sources-ask.ts), where Sign in again is.
 *
 * A sign-in the service has already refused isn't spoken for here: the account says "Sign-in ended" on Sources.
 */
import { daysBetween, zonedToInstant } from "../dates";
import { endDay, lastsWords, inDays, REMIND_ON } from "../sources/app-sign-in";
import { storageKeyOf } from "../sources/types";
import { dueWindow, dueWindowEnds } from "./due";
import { manifestOf } from "./registry";
import type { Nudge, ProactiveInput } from "./types";
import { dayMonth } from "./words";

/** One account signed in with App sign-in whose end is known. */
export interface SignInInput {
  connector_id: string;
  /** The account's own name: "PlayStation". */
  name: string;
  provider: string;
  /** When the sign-in runs out (ISO). */
  ends: string;
}

export const SIGN_IN_SWITCH = "sign_in";
export const signInRule = (provider: string) => `source:${storageKeyOf(provider)}:${SIGN_IN_SWITCH}` as const;

/** Where a reminder opens: the account's own page in Sources. */
export const accountLink = (connectorId: string) => `/#/settings/sources?account=${encodeURIComponent(connectorId)}`;

export function signInSoon(input: Pick<ProactiveInput, "today" | "tz" | "signIns">): Nudge[] {
  const out: Nudge[] = [];
  for (const s of input.signIns ?? []) {
    const ms = Date.parse(s.ends);
    if (!Number.isFinite(ms)) continue;
    const day = endDay(ms, input.tz);
    const window = dueWindow(input.today, day, REMIND_ON);
    if (window === null) continue;
    const m = manifestOf(storageKeyOf(s.provider));
    const label = m?.label ?? s.name;
    const on = dayMonth(day);
    const lasts = m?.appSignIn?.lastsDays;
    const today = window === 0;
    out.push({
      rule: signInRule(s.provider),
      key: `signin:${s.connector_id}:${day}:${window}`,
      title: `Your ${s.name} sign-in ends ${today ? "today" : inDays(daysBetween(input.today, day))}`,
      body: today ? "Sign in again today so Athena keeps reading it." : `Sign in again by ${on} so Athena keeps reading it.`,
      why: [
        lasts ? `${label} ends its sign-in about every ${lastsWords(lasts)}. Yours ends on ${on}.` : `${label} ends your sign-in on ${on}.`,
        "Signing in again keeps the account and everything it's read.",
        today ? "This is the last reminder." : "You'll hear about it again on the day.",
      ],
      context: `${s.name}'s sign-in ends on ${on}.`,
      prompt: `How do I sign in to ${label} again?`,
      about: [],
      actions: [],
      url: accountLink(s.connector_id),
      url_label: "Sign in again",
      expires_at: zonedToInstant(dueWindowEnds(day, window, REMIND_ON), "00:00", input.tz).toISOString(),
    });
  }
  return out;
}

