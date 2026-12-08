/**
 * "Open Sources at this group": #/settings/sources?add=travel (Leave by's
 * "Add a journey planner"). "Open this account": #/settings/sources?account=<id>
 * (a sign-in reminder). main.ts keeps what's asked here before it tidies the
 * address, and Sources opens it once.
 */
let pending: string | null = null;
let pendingAccount: string | null = null;

/** From the address, before it's tidied. */
export function noteSourcesAsk(hash: string): void {
  const params = new URLSearchParams(hash.split("?")[1] ?? "");
  const group = params.get("add");
  if (group) pending = group;
  const account = params.get("account");
  if (account) pendingAccount = account;
}

/** The group asked for, once. */
export function takeSourcesAsk(): string | null {
  const g = pending;
  pending = null;
  return g;
}

/** The account asked for, once. */
export function takeSourcesAccount(): string | null {
  const a = pendingAccount;
  pendingAccount = null;
  return a;
}
