/**
 * What's wrong with an account, worded for you (components/connector-detail.ts accountProblem), and the part that
 * needs no page: when a source said in its own words what you have to do (an account with no profile yet, a parent's
 * say-so), the account's page shows that sentence as written, with the fix it would show anyway.
 */
import type { Connector } from "../types";

/** What's wrong with an account, worded for you, and the one thing that fixes it. */
export interface AccountProblem {
  kind: "finish" | "signin" | "permission" | "admin" | "secret" | "client" | "key" | "settings" | "down" | "fix" | "again";
  title: string;
  line: string;
  /** The fix button's words; null when the fix is inline (a key or secret field) or there's nothing to press. */
  button: string | null;
  /** The line is the source's own words: Sources' row says "Needs you", not what Athena would guess ("Sign-in ended"). */
  own?: true;
}

/**
 * The source's own words, when it gave some (`detail_for_owner`), with the usual fix for how the account signs in:
 * paste a new code (App sign-in) or key, Check again for a public profile, or sign in. Null otherwise. A sentence the
 * App sign-in source lists as fixed `elsewhere` (no console linked) gets Check again: signing in again wouldn't help.
 */
export function ownProblem(
  c: Pick<Connector, "name" | "status" | "status_detail" | "detail_for_owner" | "auth_type" | "oauth">,
  o: { where: string; waiting: string; appSignIn: boolean | { elsewhere?: readonly string[] } },
): AccountProblem | null {
  const said = c.status_detail?.trim();
  if (c.status !== "needs_auth" || !c.detail_for_owner || !said) return null;
  const title = `Athena can't read ${c.name}`;
  const line = `${said}${o.waiting}`;
  if (typeof o.appSignIn === "object" && o.appSignIn.elsewhere?.includes(said)) return { kind: "fix", title, line, button: "Check again", own: true };
  if (c.auth_type === "token") return { kind: o.appSignIn ? "again" : "key", title, line, button: null, own: true };
  if (c.auth_type === "none") return { kind: "fix", title, line, button: "Check again", own: true };
  if (c.oauth?.grant === "client_credentials") return { kind: "settings", title, line, button: "Sign-in settings", own: true };
  return { kind: "signin", title, line, button: `Sign in to ${o.where}`, own: true };
}
