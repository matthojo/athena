/**
 * App sign-in reminders (lib/sources/app-sign-in.ts): a week before an account's sign-in runs out, one nudge to sign
 * in again, under the source's own "Sign-in reminders" switch (`source:<key>:sign_in`, registry.ts). One per sign-in:
 * the key is the account and the day it ends, so signing in again (a new end) is a new reminder next time.
 *
 * A sign-in the service has already refused isn't spoken for here: the account says "Sign in again" on Sources.
 */
import { addDays, zonedToInstant } from "../dates";
import { lastsWords, signInStanding, inDays } from "../sources/app-sign-in";
import { storageKeyOf } from "../sources/types";
import { manifestOf } from "./registry";
import { accountUrl } from "./urls";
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

export function signInSoon(input: Pick<ProactiveInput, "today" | "tz" | "signIns">): Nudge[] {
  const out: Nudge[] = [];
  for (const s of input.signIns ?? []) {
    const standing = signInStanding(s.ends, input.today, input.tz);
    if (standing.state !== "ending") continue;
    const m = manifestOf(storageKeyOf(s.provider));
    const label = m?.label ?? s.name;
    const on = dayMonth(standing.day);
    const lasts = m?.appSignIn?.lastsDays;
    out.push({
      rule: signInRule(s.provider),
      key: `signin:${s.connector_id}:${standing.day}`,
      title: `Your ${s.name} sign-in ends ${inDays(standing.days)}`,
      body: `Sign in again by ${on} so Athena keeps reading it.`,
      why: [
        lasts ? `${label} ends its sign-in about every ${lastsWords(lasts)}. Yours ends on ${on}.` : `${label} ends your sign-in on ${on}.`,
        "Signing in again keeps the account and everything it's read.",
      ],
      context: `${s.name}'s sign-in ends on ${on}.`,
      prompt: `How do I sign in to ${label} again?`,
      about: [],
      actions: [],
      url: accountUrl(s.connector_id),
      url_label: "Sign in again",
      expires_at: zonedToInstant(addDays(standing.day, 1), "00:00", input.tz).toISOString(),
    });
  }
  return out;
}
