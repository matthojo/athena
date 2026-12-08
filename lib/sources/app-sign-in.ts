/**
 * App sign-in: how Athena reads a service that has no developer API for people's own accounts.
 *
 * The owner signs in on the service's own website, copies a code (or the link the page ends on) and pastes it into
 * Athena. Athena swaps that text for the tokens the service's own apps use, keeps them sealed with the account's
 * other secrets, refreshes them before a read, and knows when the sign-in itself runs out. A week before, and on the
 * day, it reminds the owner; when the service refuses the sign-in, the account says "Sign in again" and keeps its history.
 *
 * The owner takes something on: the service can change how this works without notice. The manifest says so in one
 * sentence (`appSignIn.owner`), shown on the account's page and when connecting.
 *
 * What a source gives:
 *  - its manifest's `appSignIn` (lib/sources/types.ts AppSignInMeta): how long a sign-in usually lasts, the sentence,
 *    and the steps to get the code. The account is stored with auth_type "token"; no migration.
 *  - its adapter's `appSignIn` (netlify/lib/connectors/direct.ts DirectAdapter), implementing AppSignIn below:
 *      start()           optional: a sign-in link made fresh each time, and what the server keeps until the paste
 *                        comes back (a one-time proof). The step with `start: true` opens it. Athena's server seals
 *                        what's kept into a ticket the app holds and sends back with the paste; the app can't read it.
 *      exchange(pasted, kept)  the pasted text, swapped for tokens, with what start() kept. A paste that isn't right throws AppSignInPasteError
 *                        with a sentence for the owner ("That's the page's address, not the code").
 *      refresh(tokens)   new tokens from the stored ones, before a read. When the service won't renew them it throws
 *                        SignInAgain: the account shows "Sign in again", and nothing is deleted.
 *    Its adapter opens the account with AppSignInSession (netlify/lib/connectors/app-sign-in.ts), which refreshes
 *    once however many reads wait, saves the refreshed tokens back sealed, and never over a newer sign-in.
 *
 * Pure: types, errors and dates. Nothing here does I/O, so the app and the server read the same rules.
 */
import { daysBetween } from "../dates";

/** What the source's exchange and refresh return: what its own apps would hold after signing in. */
export interface AppSignInTokens {
  access_token: string;
  /** When the access token stops working (epoch ms). Without it, it's used until the service refuses it. */
  access_ends_at?: number;
  /** What renews the access token. Without it, the sign-in ends when the access token does. */
  refresh_token?: string;
  /**
   * When the sign-in itself runs out (epoch ms), if the service says. Without it, the manifest's `lastsDays` from the
   * moment the owner signed in, else unknown (no reminder).
   */
  sign_in_ends_at?: number;
  /** Anything else the source keeps with the sign-in (an account id the service gave): strings only, sealed. */
  extra?: Record<string, string>;
}

/** The tokens as stored in the account's sealed `tokens`. */
export interface StoredAppSignIn extends AppSignInTokens {
  app_sign_in: true;
  /** When the owner pasted the code (epoch ms). A renewal keeps it; a new sign-in replaces it. */
  signed_in_at: number;
}

/** A sign-in started on Athena's server: the page to open, and what the server keeps until the paste comes back. */
export interface AppSignInStart {
  url: string;
  keep: Record<string, string>;
}

/** How long a started sign-in waits for the paste, in minutes. */
export const START_MINUTES = 30;

/** The contract a source's adapter implements (`DirectAdapter.appSignIn`). */
export interface AppSignIn {
  /** A fresh sign-in link, for a service whose link carries a one-time proof. Without it, the steps' own links are used. */
  start?(): AppSignInStart;
  /** The pasted text, swapped for tokens, with what start() kept. Throws AppSignInPasteError for a paste that isn't right. */
  exchange(pasted: string, kept?: Record<string, string>): Promise<AppSignInTokens>;
  /** New tokens from the stored ones. Throws SignInAgain when the service won't renew them. */
  refresh(tokens: AppSignInTokens): Promise<AppSignInTokens>;
}

/** The pasted text isn't what the service wants. `message` is for the owner, a sentence, and says what to paste. */
export class AppSignInPasteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppSignInPasteError";
  }
}

/** The service refused the sign-in: the owner signs in again. `message`, when given, is for the owner. */
export class SignInAgain extends Error {
  constructor(message = "") {
    super(message);
    this.name = "SignInAgain";
  }
}

/**
 * The account is flagged with one of its source's `elsewhere` sentences (no console linked): the sign-in still works,
 * so the hourly check keeps trying it and clears the flag once a read succeeds.
 */
export function waitsElsewhere(
  c: { status: string; status_detail?: string | null; detail_for_owner?: boolean },
  elsewhere: readonly string[] | undefined,
): boolean {
  return c.status === "needs_auth" && !!c.detail_for_owner && !!elsewhere?.includes((c.status_detail ?? "").trim());
}

/** Days before the sign-in runs out that Athena reminds the owner. */
export const REMIND_DAYS = 7;

/** The reminders: a week before, and on the day (Life admin's 7-and-0 pattern, lib/proactive/due.ts). */
export const REMIND_ON = [REMIND_DAYS, 0];

/** Pasted text longer than this isn't a code or a link: refused before it reaches the source. */
export const MAX_PASTE = 4000;

/** The text as pasted: trimmed, with quotes a copy picked up around it removed. Null when empty or far too long. */
export function cleanPaste(raw: string): string | null {
  const s = raw.trim().replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "").trim();
  return s && s.length <= MAX_PASTE ? s : null;
}

/** What a sign-in is stored as: the tokens, when the owner signed in, and when it runs out if anyone can say. */
export function storedSignIn(t: AppSignInTokens, signedInAt: number, lastsDays?: number): StoredAppSignIn {
  const ends = t.sign_in_ends_at ?? (lastsDays ? signedInAt + lastsDays * 86_400_000 : undefined);
  return { ...cleanTokens(t), ...(ends ? { sign_in_ends_at: ends } : {}), app_sign_in: true, signed_in_at: signedInAt };
}

/**
 * A renewal on top of what was stored: a field the service didn't send back is kept (the refresh token, when the
 * sign-in ends), and the moment of signing in never moves.
 */
export function renewedSignIn(was: StoredAppSignIn, fresh: AppSignInTokens): StoredAppSignIn {
  const t = cleanTokens(fresh);
  return {
    ...t,
    refresh_token: t.refresh_token ?? was.refresh_token,
    sign_in_ends_at: t.sign_in_ends_at ?? was.sign_in_ends_at,
    extra: t.extra ?? was.extra,
    app_sign_in: true,
    signed_in_at: was.signed_in_at,
  };
}

/** Only the fields the contract names, of the right types: a source can't store more than it says. */
function cleanTokens(t: AppSignInTokens): AppSignInTokens {
  if (typeof t?.access_token !== "string" || !t.access_token) throw new SignInAgain();
  const ms = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
  const extra = t.extra && typeof t.extra === "object" ? Object.fromEntries(Object.entries(t.extra).filter(([, v]) => typeof v === "string")) : undefined;
  return {
    access_token: t.access_token,
    ...(ms(t.access_ends_at) ? { access_ends_at: ms(t.access_ends_at) } : {}),
    ...(typeof t.refresh_token === "string" && t.refresh_token ? { refresh_token: t.refresh_token } : {}),
    ...(ms(t.sign_in_ends_at) ? { sign_in_ends_at: ms(t.sign_in_ends_at) } : {}),
    ...(extra && Object.keys(extra).length ? { extra } : {}),
  };
}

/** Sealed tokens that are an App sign-in's, or null (an OAuth account's, or nothing). */
export function asAppSignIn(tokens: unknown): StoredAppSignIn | null {
  const t = tokens as Partial<StoredAppSignIn> | null | undefined;
  return t && t.app_sign_in === true && typeof t.access_token === "string" && typeof t.signed_in_at === "number" ? (t as StoredAppSignIn) : null;
}

/** Renew before a read: the access token has under a minute left. One with no end is used until it's refused. */
export function needsRenewal(t: Pick<AppSignInTokens, "access_ends_at">, now = Date.now()): boolean {
  return !!t.access_ends_at && now > t.access_ends_at - 60_000;
}

/** The day the sign-in runs out, in the owner's time zone ("2027-02-05"), from its end in epoch ms. */
export function endDay(endsAt: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(endsAt));
}

/** Where a sign-in stands today: fine, ending within the reminder window (days left, 0 = today), or run out. */
export type SignInStanding = { state: "fine" } | { state: "ending"; days: number; day: string } | { state: "ended"; day: string };

export function signInStanding(endsAt: string | number | null | undefined, today: string, tz: string): SignInStanding {
  const ms = typeof endsAt === "string" ? Date.parse(endsAt) : endsAt;
  if (!ms || !Number.isFinite(ms)) return { state: "fine" };
  const day = endDay(ms, tz);
  const days = daysBetween(today, day);
  if (days < 0) return { state: "ended", day };
  return days <= REMIND_DAYS ? { state: "ending", days, day } : { state: "fine" };
}

/** "2 months", "3 weeks", "10 days", "a year": how long a sign-in usually lasts, for the owner. */
export function lastsWords(days: number): string {
  if (days >= 360) return days < 540 ? "a year" : `${Math.round(days / 365)} years`;
  if (days >= 56) return `${Math.round(days / 30)} months`;
  if (days >= 14) return `${Math.round(days / 7)} weeks`;
  return days === 1 ? "a day" : `${days} days`;
}

/** "today", "tomorrow", "in 5 days". */
export function inDays(days: number): string {
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}
