/**
 * Accounts Athena reaches without MCP: it calls the service's own REST API
 * through a narrow, read-only adapter, and offers the same kind of tools an
 * MCP server would. mcp-client.ts asks `directFor(connector)` first; when an
 * adapter takes the account, sign-in, opening, listing tools, calling them
 * and reporting failures all go through that adapter, and MCP isn't used.
 *
 * Registered: Google (Gmail, Google Calendar: sources/_shared/google/adapter.ts) and Microsoft
 * (Outlook mail and calendar: sources/_shared/microsoft/adapter.ts), and for the Life log
 * Trakt, YouTube, Letterboxd and Goodreads. A new API-only service
 * adds one adapter here, implementing DirectAdapter below.
 */
import type { HistoryBackfill } from "./backfill";
import type { RecentSync } from "./media-sync";
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import type { StoredTokens } from "./tool-kit";
import type { CalendarChoice } from "./calendar-choice";
import type { MailAccount } from "./mail-guard";
import type { AppSignIn } from "#lib/sources/app-sign-in";
import { SOURCE_SERVERS } from "#sources/server";

/** A tool as the account offers it: what Claude reads and what the owner sees. */
export interface DirectToolInfo {
  name: string;
  /** For Claude: what it does and how to call it. */
  description: string;
  /** For the owner, on the account's page: a few plain words. */
  summary: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  annotations: { readOnlyHint: boolean };
}

/** An account, open and signed in. */
export interface DirectAccount {
  tools: DirectToolInfo[];
  /** Run one tool. A request that went wrong comes back as `isError`; a problem with the account (accountProblem) is thrown. */
  call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
  /** Calendar accounts: every calendar, how busy, and whether Athena reads it (calendar-choice.ts). */
  calendars?(): Promise<CalendarChoice[]>;
  /** Gmail and Outlook mail: labels for the owner's rules, the rules' preview, and what they kept out (mail-guard.ts). */
  mail?: MailAccount;
  /**
   * Consoles (Nintendo Switch): the account's players, for the owner to choose whose play counts on the account's
   * page. Names go to that page only, never to a tool's answer. The ones switched off are kept in the account's `scope`.
   */
  players?(): Promise<Array<{ id: string; name: string }>>;
}

/** One meter (or the like) to pick: which group it fills and with what. */
export interface AddressChoice {
  group: string;
  values: Record<string, string>;
  label: string;
}

/**
 * Revoking a sign-in at the provider when its account is removed (revoke.ts). `family` groups adapters that share
 * one OAuth client (Google's): revoking ends every sign-in the client has for that person. `revoke` returns null
 * when there's nothing to revoke with.
 */
export interface SignInRevoker {
  family: string;
  revoke(tokens: Record<string, unknown>, client: { client_id: string; client_secret?: string } | undefined, signal: AbortSignal): Promise<Response> | null;
}

export interface DirectAdapter {
  /** "google", "microsoft": for logs and tests. */
  id: string;
  /** Its provider's revoke endpoint, when it has one. */
  revoker?: SignInRevoker;
  /** Does this adapter reach the account? */
  handles(connector: Pick<Connector, "provider" | "auth_type" | "oauth">): boolean;
  /** The tools the account offers, without opening it. */
  tools(connector: Pick<Connector, "provider" | "scope">): DirectToolInfo[];
  /** What the account page shows about where it connects. */
  serverInfo(connector: Pick<Connector, "provider">): Connector["server_info"];
  /** Open a signed-in account: one cheap read that proves the sign-in works. Throws on failure (see `failure`). */
  open(connector: Connector, secrets: ConnectorSecrets): Promise<DirectAccount>;
  /**
   * The provider's consent page for the owner's own OAuth client, with PKCE.
   * Only for adapters whose accounts sign in with OAuth; an adapter for API
   * keys (auth_type "token") or open feeds ("none") leaves this and
   * exchangeCode out, and Athena never starts a browser sign-in for it.
   */
  /** Signs in with PKCE alone: the account needs a client ID and no client secret, and none is sent. */
  noClientSecret?: boolean;
  authorizationUrl?(input: { clientId: string; redirectUri: string; scope: string; state: string; challenge: string }): string;
  /**
   * For OAuth 1.0 (TripIt), instead of authorizationUrl: get a request token
   * first, and return the consent page and what to keep until the callback
   * (sealed as the account's codeVerifier). The callback's oauth_token then
   * reaches exchangeCode as `code`.
   */
  beginSignIn?(input: { client: { client_id: string; client_secret?: string }; redirectUri: string; state: string }): Promise<{ url: string; verifier: string }>;
  /**
   * App sign-in (lib/sources/app-sign-in.ts): for a service with no developer API, the code the owner pastes swapped
   * for tokens, and those tokens refreshed. The account is auth_type "token"; open it with AppSignInSession.
   */
  appSignIn?: AppSignIn;
  /** The callback's code, swapped for tokens (stored sealed by the caller). */
  exchangeCode?(input: { code: string; redirectUri: string; verifier: string; scope: string; client: { client_id: string; client_secret?: string } }): Promise<StoredTokens>;
  /**
   * For an account added by its address (a profile or feed): the address
   * Athena keeps, or an AthenaInputError saying what to paste instead. Called
   * when the account is added, so a wrong address never gets saved.
   */
  checkAddress?(url: string): string;
  /**
   * Fill a fields address in from the service itself (Octopus: the meters on
   * an account number), read-only, with the key given or the account's own.
   */
  findAddress?(query: string, secrets: ConnectorSecrets): Promise<AddressChoice[]>;
  /**
   * Whether a changed address still reads the same history, so what was read is kept (Octopus: the account number
   * alone, for costs, moves no meter). Without it, any change reads the history again.
   */
  sameHistory?(oldUrl: string, newUrl: string): boolean;
  /** An account with history: read all of it on connect, page by page, without a model (backfill.ts). */
  backfill?: HistoryBackfill;
  /** New plays and watches, read every hour without a model (media-sync.ts). */
  recent?: RecentSync;
  /** A failure the owner has to fix (sign in again, allow a permission…), rather than one request going wrong. */
  accountProblem(error: unknown): boolean;
  /** What a failure means for the account, in the existing statuses; null when it isn't this adapter's. */
  failure(error: unknown): { status: "needs_auth" | "error"; detail: string } | null;
}

/** Every adapter, as sources/ names them (sources/server.ts). One adapter may serve several sources. */
export const DIRECT_ADAPTERS: DirectAdapter[] = [...new Set(SOURCE_SERVERS.flatMap((s) => (s.adapter ? [s.adapter] : [])))];

/** The adapter that reaches this account directly, or undefined when it goes through MCP. */
export function directFor(connector: Pick<Connector, "provider" | "auth_type" | "oauth">): DirectAdapter | undefined {
  return DIRECT_ADAPTERS.find((a) => a.handles(connector));
}

/** The first adapter that recognises a failure, and what it means for the account. */
export function directFailure(error: unknown): { status: "needs_auth" | "error"; detail: string } | null {
  for (const a of DIRECT_ADAPTERS) {
    const f = a.failure(error);
    if (f) return f;
  }
  return null;
}

/** Is this a failure the owner has to fix, by any adapter's reckoning? */
export function directAccountProblem(error: unknown): boolean {
  return DIRECT_ADAPTERS.some((a) => a.accountProblem(error));
}
