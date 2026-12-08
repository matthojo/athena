/**
 * "Open Sources at this group": #/settings/sources?add=travel (Leave by's
 * "Add a journey planner"). "Open this account": #/settings/sources?account=<id>
 * (an App sign-in reminder, lib/proactive/sign-in.ts). main.ts keeps them here
 * before it tidies the address, and Sources opens the Add an account directory
 * at the group, or the account's own page, once. Sources already open hears
 * it straight away (onSourcesAsk), so a reminder tapped while it's showing
 * opens the account there and then.
 */
let pending: string | null = null;
let account: string | null = null;
const listeners = new Set<() => void>();

/** From the address, before it's tidied. True when it asked for something. */
export function noteSourcesAsk(hash: string): boolean {
  const q = new URLSearchParams(hash.split("?")[1] ?? "");
  const group = q.get("add");
  if (group) pending = group;
  const id = q.get("account");
  if (id) account = id;
  if (!group && !id) return false;
  for (const fn of listeners) fn();
  return true;
}

/** Sources, while it's showing: told when a link asks it for something. */
export function onSourcesAsk(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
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
