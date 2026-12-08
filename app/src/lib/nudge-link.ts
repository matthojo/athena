/**
 * A nudge's own link (lib/proactive/types.ts `url`): a sign-in reminder opens
 * its account's page instead of Ask. Only links inside Athena are followed.
 */
import type { Nudge } from "#lib/proactive/types";

/** The link as a hash inside Athena ("#/settings/sources?account=…"); null when it has none, or it points elsewhere. */
export function nudgeLink(n: Pick<Nudge, "url">): string | null {
  const m = /^\/?(#\/\S*)$/.exec(n.url ?? "");
  return m ? m[1] : null;
}

/** The words on a nudge's main button. */
export function openLabel(n: Pick<Nudge, "url" | "url_label" | "thread_id">): string {
  if (nudgeLink(n)) return n.url_label || "Open it";
  return n.thread_id ? "Open it" : "Ask about it";
}
