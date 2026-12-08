/**
 * "Open Sources at this group": #/settings/sources?add=travel (Leave by's
 * "Add a journey planner"). "Open this account": #/settings/sources?account=<id>
 * (an App sign-in reminder, lib/proactive/sign-in.ts). main.ts keeps them here
 * before it tidies the address, and Sources opens the Add an account directory
 * at the group, or the account's own page, once.
 */
let pending: string | null = null;
let account: string | null = null;

/** From the address, before it's tidied. */
export function noteSourcesAsk(hash: string): void {
  const q = new URLSearchParams(hash.split("?")[1] ?? "");
  const group = q.get("add");
  if (group) pending = group;
  const id = q.get("account");
  if (id) account = id;
}

/** The group asked for, once. */
export function takeSourcesAsk(): string | null {
  const g = pending;
  pending = null;
  return g;
}

/** The account asked for, once. */
export function takeAccountAsk(): string | null {
  const a = account;
  account = null;
  return a;
}
