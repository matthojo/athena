/**
 * App sign-in on the server (lib/sources/app-sign-in.ts has the contract): the pasted code swapped for tokens when
 * the account is added or signed in again, and the session a source's adapter opens the account with.
 *
 * AppSignInSession hands out an access token for each read, refreshing it first when it's about to run out (once,
 * however many reads wait), and saves what the refresh returned back into the account's sealed secrets, never over a
 * newer sign-in. When the service refuses (SignInAgain), the read fails with a LifeApiError the owner has to act on:
 * the account shows needs_auth, and its page says "Sign in again". Nothing is deleted.
 *
 * startSignIn makes a fresh sign-in link for a source whose link carries a one-time proof (AppSignIn.start). What the
 * source keeps is sealed into a ticket the app holds until the paste: the app can't read it, it opens only for that
 * source, and only for START_MINUTES.
 *
 * Tokens, tickets and the pasted text are never logged.
 */
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import { SOURCE_MANIFESTS } from "#sources/index";
import type { SourceManifest } from "#lib/sources/types";
import { AppSignInPasteError, SignInAgain, START_MINUTES, asAppSignIn, cleanPaste, needsRenewal, renewedSignIn, storedSignIn, type AppSignIn, type StoredAppSignIn } from "#lib/sources/app-sign-in";
import { AthenaInputError } from "#lib/db";
import { openJson, sealJson } from "#lib/secret-box";
import { LifeApiError, getJson, lifeTokenStore, type GetOptions, type LifeService } from "./lifelog-b-http";
import { directFor } from "./direct";

/** What createConnector wants for auth_type "token": the sign-in itself is in `tokens`. */
export const APP_SIGN_IN_TOKEN = "app-sign-in";

/** The manifest of a source that signs in this way, or undefined. */
export function appSignInSource(provider: string): (SourceManifest & { appSignIn: NonNullable<SourceManifest["appSignIn"]> }) | undefined {
  const m = SOURCE_MANIFESTS.find((x) => x.id === provider) as SourceManifest | undefined;
  return m?.appSignIn ? (m as SourceManifest & { appSignIn: NonNullable<SourceManifest["appSignIn"]> }) : undefined;
}

/** "Sign in to PlayStation again": what the account says when the service refused the sign-in. */
export const signInAgainText = (label: string) => `${label} ended Athena's sign-in. Sign in again to keep it up to date.`;

/** Tests: a made-up source and its contract, and the time. */
type FlowOptions = { now?: number; source?: SourceManifest; flow?: AppSignIn };

function flowOf(provider: string, opts: FlowOptions) {
  const m = opts.source?.appSignIn ? (opts.source as ReturnType<typeof appSignInSource>) : appSignInSource(provider);
  const flow = opts.flow ?? directFor({ provider, auth_type: "token", oauth: {} })?.appSignIn;
  if (!m || !flow) throw new AthenaInputError("This service doesn't sign in with a code");
  return { m, flow };
}

const ticketContext = (provider: string) => `app-sign-in-start\n${provider}`;
/** No ticket, another source's, or one that ran out: the sign-in starts again from Athena. */
const START_AGAIN = (m: { appSignIn: { paste: string } }) => `That sign-in has run out. Open the sign-in page from here again, then paste the new ${m.appSignIn.paste.toLowerCase()}.`;

/** A fresh sign-in link, and the ticket that goes back with the paste. For a source whose contract has `start`. */
export function startSignIn(provider: string, opts: FlowOptions = {}): { url: string; ticket: string; expires_at: string } {
  const { flow } = flowOf(provider, opts);
  if (!flow.start) throw new AthenaInputError("This service's sign-in page opens from its steps");
  const now = opts.now ?? Date.now();
  const begun = flow.start();
  const exp = now + START_MINUTES * 60_000;
  return { url: begun.url, ticket: sealJson({ keep: begun.keep, exp }, ticketContext(provider)), expires_at: new Date(exp).toISOString() };
}

/** What start() kept, from the ticket the app sent back: null when there's none, it's not this source's, or it ran out. */
function keptOf(provider: string, ticket: unknown, now: number): Record<string, string> | null {
  if (typeof ticket !== "string" || !ticket || ticket.length > 4000) return null;
  try {
    const t = openJson<{ keep?: Record<string, string>; exp?: number }>(ticket, ticketContext(provider));
    return t?.keep && typeof t.exp === "number" && now <= t.exp ? t.keep : null;
  } catch {
    return null;
  }
}

/**
 * The pasted text, swapped for the secrets to seal: called when the account is added and when the owner signs in
 * again, with the ticket from startSignIn for a source that has one. A wrong paste, or a service that refuses it, comes
 * back as an AthenaInputError in the owner's words.
 */
export async function signInWithPaste(provider: string, pasted: unknown, opts: FlowOptions & { ticket?: unknown } = {}): Promise<Pick<ConnectorSecrets, "token" | "tokens">> {
  const now = opts.now ?? Date.now();
  const { m, flow } = flowOf(provider, opts);
  const text = typeof pasted === "string" ? cleanPaste(pasted) : null;
  if (!text) throw new AthenaInputError(`Paste the ${m.appSignIn.paste.toLowerCase()} from ${m.label}`);
  const kept = flow.start ? keptOf(provider, opts.ticket, now) : undefined;
  if (kept === null) throw new AthenaInputError(START_AGAIN(m));
  try {
    const tokens = storedSignIn(await flow.exchange(text, kept), now, m.appSignIn.lastsDays);
    return { token: APP_SIGN_IN_TOKEN, tokens: { ...tokens } };
  } catch (error) {
    if (error instanceof AppSignInPasteError) throw new AthenaInputError(error.message);
    if (error instanceof SignInAgain) throw new AthenaInputError(error.message || `${m.label} didn't accept that ${m.appSignIn.paste.toLowerCase()}. Get a new one and paste it straight away.`);
    if (error instanceof LifeApiError) throw new AthenaInputError(error.message);
    throw error;
  }
}

/** One account's App sign-in, open for reads. */
export class AppSignInSession {
  private renewing: Promise<string> | null = null;

  constructor(
    private readonly service: LifeService,
    private readonly label: string,
    private readonly flow: AppSignIn,
    private readonly connector: Pick<Connector, "id">,
    private readonly secrets: ConnectorSecrets,
  ) {}

  private get stored(): StoredAppSignIn | null {
    return asAppSignIn(this.secrets.tokens);
  }

  /** The sign-in, for what the source keeps beside the tokens (`extra`). */
  get tokens(): StoredAppSignIn {
    const t = this.stored;
    if (!t) throw this.again("");
    return t;
  }

  /** The service ended the sign-in: in its own words when it gave some, else Athena's stock line. */
  private again(message: string): LifeApiError {
    return new LifeApiError(this.service, 401, message || signInAgainText(this.label), true, !message);
  }

  /** An access token for a read: refreshed first when it's about to run out. */
  async accessToken(now = Date.now()): Promise<string> {
    const t = this.tokens;
    return needsRenewal(t, now) ? this.renew() : t.access_token;
  }

  /** Refresh now, once however many reads ask. */
  renew(): Promise<string> {
    this.renewing ??= this.doRenew().finally(() => {
      this.renewing = null;
    });
    return this.renewing;
  }

  private async doRenew(): Promise<string> {
    const was = this.tokens;
    let next: StoredAppSignIn;
    try {
      next = renewedSignIn(was, await this.flow.refresh(was));
    } catch (error) {
      if (error instanceof SignInAgain) throw this.again(error.message);
      throw error;
    }
    this.secrets.tokens = { ...next };
    // Never over a newer sign-in: only replace the one this refresh started from.
    await lifeTokenStore.save(this.connector.id, (s) => {
      if (asAppSignIn(s.tokens)?.signed_in_at !== was.signed_in_at) return;
      s.tokens = { ...next };
    });
    return next.access_token;
  }

  /** GET JSON with the access token as a bearer; a 401 refreshes once and tries again. */
  async get<T>(url: string, opts: GetOptions): Promise<T> {
    const call = (token: string) => getJson<T>(url, { ...opts, headers: { ...opts.headers, Authorization: `Bearer ${token}` } });
    try {
      return await call(await this.accessToken());
    } catch (error) {
      if (!(error instanceof LifeApiError) || error.status !== 401) throw error;
      // Refused with a fresh token too: the sign-in itself is over.
      const token = await this.renew();
      try {
        return await call(token);
      } catch (again) {
        if (again instanceof LifeApiError && again.status === 401) throw this.again("");
        throw again;
      }
    }
  }
}
