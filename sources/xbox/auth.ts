/**
 * Signing in to Xbox with the owner's own Microsoft app: Microsoft's consumer
 * sign-in (personal accounts only, which is all Xbox takes), then the two
 * tokens the Xbox app trades it for: an Xbox Live user token, and an XSTS
 * token for xboxlive.com that carries the gamertag's user hash and Xbox user ID.
 *
 * The Microsoft tokens are kept sealed with the account and renewed with the
 * refresh token, as the Outlook sources do. The Xbox tokens last hours, so
 * they're made again each time the account is opened and never stored.
 *
 * Every request here is a POST to a sign-in endpoint. Tokens and bodies are
 * never logged.
 */
import type { Connector, ConnectorSecrets } from "#lib/connectors";
import type { StoredTokens } from "#netlify/lib/connectors/tool-kit";
import { LifeApiError, OAuthSession, lifeRetryWaits, type TokenEndpoint } from "#netlify/lib/connectors/lifelog-b-http";
import { bodyUpTo } from "#netlify/lib/body-limit";

/** Personal Microsoft accounts only: XboxLive.signin isn't offered to work or school accounts. */
export const XBOX_AUTHORIZE_URL = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize";
export const XBOX_TOKEN_URL = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
export const XBOX_USER_TOKEN_URL = "https://user.auth.xboxlive.com/user/authenticate";
export const XBOX_XSTS_URL = "https://xsts.auth.xboxlive.com/xsts/authorize";
/** Who each Xbox token is for: names, not addresses Athena calls. */
const USER_TOKEN_NS = "http://auth.xboxlive.com";
const XSTS_NS = "http://xboxlive.com";

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_BYTES = 1024 * 1024;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const parse = (bytes: Buffer | null): unknown => {
  if (!bytes?.length) return null;
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
};

/**
 * One JSON request to an Xbox or Microsoft host, with retries for 429, 5xx
 * and dropped connections. `refused` turns any other failure into an
 * owner-facing error.
 */
export async function xboxRequest<T>(
  url: string,
  init: { method: "GET" | "POST"; headers?: Record<string, string>; body?: string; hosts: string[] },
  refused: (status: number, body: unknown) => LifeApiError,
): Promise<T> {
  if (!init.hosts.includes(new URL(url).hostname)) throw new Error(`Athena only talks to ${init.hosts.join(", ")}`);
  for (let attempt = 0; ; ) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: init.method,
        headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
        body: init.body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      if (attempt < lifeRetryWaits.ms.length) {
        await sleep(lifeRetryWaits.ms[attempt++]);
        continue;
      }
      throw new LifeApiError("xbox", 503, "Couldn't reach Xbox. Try again in a few minutes.");
    }
    const body = parse(await bodyUpTo(res, MAX_BYTES).catch(() => null));
    if (res.ok) return (body ?? {}) as T;
    const error = refused(res.status, body);
    if (error.retryable && attempt < lifeRetryWaits.ms.length) {
      await sleep(lifeRetryWaits.ms[attempt++]);
      continue;
    }
    throw error;
  }
}

// ---------- Microsoft's sign-in ----------

const FIX_APP = "In the Entra admin centre, open your Athena app, then Authentication, and make sure it accepts personal Microsoft accounts. Then sign in again.";

/** What the owner should do when Microsoft's sign-in refuses, by Entra's AADSTS code. */
function signInRefused(status: number, body: unknown): LifeApiError {
  const b = (body && typeof body === "object" ? body : {}) as { error?: unknown; error_description?: unknown; error_codes?: unknown };
  const code = typeof b.error === "string" ? b.error : `http_${status}`;
  const description = typeof b.error_description === "string" ? b.error_description : "";
  const codes = Array.isArray(b.error_codes) ? b.error_codes : [];
  const aadsts = typeof codes[0] === "number" ? codes[0] : Number(/AADSTS(\d+)/.exec(description)?.[1]) || 0;
  if (status === 429 || status >= 500) return new LifeApiError("xbox", status >= 500 ? status : 429, "Microsoft is having trouble right now. Try again in a few minutes.");
  if (aadsts === 7000222) return new LifeApiError("xbox", 401, "Your Microsoft app's secret has expired. Make a new one in the Entra admin centre, paste it under Edit, then sign in again.", true);
  if (aadsts === 700016) return new LifeApiError("xbox", 401, "Microsoft can't find an app with that client ID. Check it under Edit, then sign in again.", true);
  if ([50194, 700054, 70000, 70011, 9002331].includes(aadsts)) return new LifeApiError("xbox", 401, `Your Microsoft app doesn't take personal accounts, which Xbox needs. ${FIX_APP}`, true);
  if (code === "invalid_client" || code === "unauthorized_client" || aadsts === 7000215) return new LifeApiError("xbox", 401, "Microsoft refused Athena's app. Check the client ID and secret under Edit, then sign in again.", true);
  return new LifeApiError("xbox", 401, "Sign in again", true);
}

/** Microsoft's token endpoint, form-encoded, with the client in the body (as Entra prefers). */
async function microsoftTokens(client: { client_id: string; client_secret?: string }, params: Record<string, string>): Promise<StoredTokens> {
  for (let attempt = 0; ; ) {
    let res: Response;
    try {
      res = await fetch(XBOX_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({ ...params, client_id: client.client_id, ...(client.client_secret ? { client_secret: client.client_secret } : {}), scope: XBOX_SCOPE }).toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      if (attempt < lifeRetryWaits.ms.length) {
        await sleep(lifeRetryWaits.ms[attempt++]);
        continue;
      }
      throw new LifeApiError("xbox", 503, "Couldn't reach Microsoft to renew the sign-in");
    }
    const body = parse(await bodyUpTo(res, MAX_BYTES).catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && typeof body?.access_token === "string") {
      return {
        access_token: body.access_token,
        refresh_token: typeof body.refresh_token === "string" ? body.refresh_token : undefined,
        expires_in: typeof body.expires_in === "number" ? body.expires_in : Number(body.expires_in) || undefined,
        scope: typeof body.scope === "string" ? body.scope : undefined,
        token_type: typeof body.token_type === "string" ? body.token_type : undefined,
      };
    }
    const error = signInRefused(res.status, body);
    if (error.retryable && attempt < lifeRetryWaits.ms.length) {
      await sleep(lifeRetryWaits.ms[attempt++]);
      continue;
    }
    throw error;
  }
}

/** Read-only by what it asks for: sign in to Xbox, and keep signed in. */
export const XBOX_SCOPE = "XboxLive.signin offline_access";

const ENDPOINT: TokenEndpoint = { service: "xbox", url: XBOX_TOKEN_URL, label: "Microsoft", request: microsoftTokens };

/** Microsoft's consent page for the owner's app. select_account so the owner picks the account their gamertag is on. */
export function xboxAuthorizationUrl(input: { clientId: string; redirectUri: string; scope: string; state: string; challenge: string }): string {
  const url = new URL(XBOX_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    response_mode: "query",
    scope: XBOX_SCOPE,
    state: input.state,
    code_challenge: input.challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return url.toString();
}

/**
 * The callback's code, swapped for Microsoft's tokens, then checked with Xbox
 * straight away: an account with no Xbox profile fails here, while the owner
 * is still looking, rather than at the first hourly check.
 */
export async function exchangeXboxCode(input: { code: string; redirectUri: string; verifier: string; client: { client_id: string; client_secret?: string } }): Promise<StoredTokens> {
  const tokens = await microsoftTokens(input.client, {
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
  });
  if (!tokens.refresh_token) throw new LifeApiError("xbox", 401, "Microsoft gave Athena no way to stay signed in. Sign in again.", true);
  await xboxTokens(tokens.access_token!);
  return { ...tokens, obtained_at: Date.now() };
}

// ---------- Xbox's tokens ----------

/** What the Xbox requests are signed with: `XBL3.0 x=<user hash>;<XSTS token>`, and whose they are. */
export interface XboxIdentity {
  authorization: string;
  xuid: string;
  gamertag?: string;
}

/** XSTS's refusals (XErr), in words the owner can act on. */
const XERR: Record<number, string> = {
  2148916227: "Xbox has suspended this account, so Athena can't read it.",
  2148916229: "Family settings on this account stop it signing in to other apps. A parent can allow it at account.microsoft.com/family.",
  2148916233: "This Microsoft account has no Xbox profile. Sign in at xbox.com once to make one, or sign in here with the account your gamertag is on.",
  2148916234: "Xbox needs you to accept its terms first. Sign in at xbox.com, accept them, then sign in here again.",
  2148916235: "Xbox isn't available in this account's country, so Athena can't read it.",
  2148916236: "Xbox needs this account's age checked first. Sign in at xbox.com to finish it, then sign in here again.",
  2148916237: "Xbox needs this account's age checked first. Sign in at xbox.com to finish it, then sign in here again.",
  2148916238: "This is a child's account. An adult in the family needs to allow it at account.microsoft.com/family first.",
};

function xboxAuthRefused(status: number, body: unknown): LifeApiError {
  const xerr = Number((body as { XErr?: unknown } | null)?.XErr);
  if (XERR[xerr]) return new LifeApiError("xbox", 403, XERR[xerr], true);
  if (status === 429) return new LifeApiError("xbox", 429, "Xbox is limiting how often Athena can ask right now. Try again in a few minutes.");
  if (status >= 500) return new LifeApiError("xbox", status, "Xbox is having trouble right now. Try again in a few minutes.");
  if (status === 400 || status === 401) return new LifeApiError("xbox", 401, "Xbox didn't accept the sign-in. Sign in again.", true);
  return new LifeApiError("xbox", status, `Xbox refused the sign-in (${status})`);
}

interface XboxTokenReply {
  Token?: string;
  DisplayClaims?: { xui?: Array<{ uhs?: string; xid?: string; gtg?: string }> };
}

const AUTH_HOSTS = ["user.auth.xboxlive.com", "xsts.auth.xboxlive.com"];

/** A Microsoft access token, traded for an Xbox user token and then an XSTS token for Xbox's own services. */
export async function xboxTokens(accessToken: string): Promise<XboxIdentity> {
  const user = await xboxRequest<XboxTokenReply>(
    XBOX_USER_TOKEN_URL,
    {
      method: "POST",
      hosts: AUTH_HOSTS,
      headers: { "x-xbl-contract-version": "1" },
      body: JSON.stringify({ RelyingParty: USER_TOKEN_NS, TokenType: "JWT", Properties: { AuthMethod: "RPS", SiteName: "user.auth.xboxlive.com", RpsTicket: `d=${accessToken}` } }),
    },
    xboxAuthRefused,
  );
  if (!user.Token) throw new LifeApiError("xbox", 401, "Xbox didn't accept the sign-in. Sign in again.", true);
  const xsts = await xboxRequest<XboxTokenReply>(
    XBOX_XSTS_URL,
    {
      method: "POST",
      hosts: AUTH_HOSTS,
      headers: { "x-xbl-contract-version": "1" },
      body: JSON.stringify({ RelyingParty: XSTS_NS, TokenType: "JWT", Properties: { SandboxId: "RETAIL", UserTokens: [user.Token] } }),
    },
    xboxAuthRefused,
  );
  const claim = xsts.DisplayClaims?.xui?.[0];
  if (!xsts.Token || !claim?.uhs || !claim.xid) throw new LifeApiError("xbox", 403, XERR[2148916233], true);
  return { authorization: `XBL3.0 x=${claim.uhs};${xsts.Token}`, xuid: claim.xid, gamertag: claim.gtg };
}

/** One signed-in account: Microsoft's token renewed when needed, and the Xbox tokens made from it, once per open. */
export class XboxSession {
  private readonly microsoft: OAuthSession;
  private identity: Promise<XboxIdentity> | null = null;

  constructor(connector: Pick<Connector, "id">, secrets: ConnectorSecrets) {
    this.microsoft = new OAuthSession(ENDPOINT, connector, secrets);
  }

  /** The Xbox identity, made once and shared by every request waiting on it. `fresh` renews Microsoft's token first. */
  xbox(fresh = false): Promise<XboxIdentity> {
    if (fresh || !this.identity) {
      const made = (fresh ? this.microsoft.renew() : this.microsoft.accessToken()).then(xboxTokens);
      made.catch(() => {
        if (this.identity === made) this.identity = null;
      });
      this.identity = made;
    }
    return this.identity;
  }
}
