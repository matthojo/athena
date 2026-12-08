/**
 * Every notification switch besides Athena's own rules (RULE_IDS), and what each starts as. Pure: the server's gate
 * and the app's Settings → Notifications read the same list.
 *
 * Three tiers:
 *  - core: Athena's own rules (types.ts RULE_IDS).
 *  - capability: `cap:<capability>:<name>`, declared here once for every source of that kind of data
 *    (a regular payment that went up, from any bank).
 *  - source: `source:<storageKey>` silences everything a source causes; `source:<storageKey>:dues` its Life admin
 *    dates; `source:<storageKey>:<id>` each notification its manifest declares (sources/<id>/manifest.ts).
 *
 * A switch the owner hasn't touched reads as its default here. Stored switches are kept whether or not the source is
 * still connected, so one turned off stays off when the source is added back.
 */
import { SOURCE_MANIFESTS } from "#sources/index";
import { CONNECTOR_PRESETS } from "../connector-presets";
import { storageKeyOf, type CapabilityId, type SourceManifest } from "../sources/types";
import { RULE_IDS, type CapRuleId, type CoreRuleId, type RuleId, type SourceRuleId } from "./types";

export interface CapNotification {
  id: CapRuleId;
  capability: CapabilityId;
  name: string;
  meta: string;
  default: boolean;
  /** Outside the daily cap: it's about the owner's accounts, not a suggestion. */
  uncapped?: boolean;
  /** "Fewer like this" can't pause it; only its switch can. */
  unmutable?: boolean;
}

/** Capability notifications, grouped by capability in Settings. */
export const CAP_NOTIFICATIONS: readonly CapNotification[] = [
  { id: "cap:transactions:price_rise", capability: "transactions", name: "Price rises", meta: "When a subscription or bill costs more than last time. The new price is on the Money page.", default: true },
  { id: "cap:transactions:missed", capability: "transactions", name: "Payments that didn't go out", meta: "When one you pay every week, month or year hasn't gone out a few days after it was due.", default: true },
  { id: "cap:mail:account_alert", capability: "mail", name: "Account alerts", meta: "When a sign-in or security email comes from one of your accounts. Sent even past the day's limit.", default: true, uncapped: true, unmutable: true },
];

/** The heading and icon of each capability's group. */
export const CAP_GROUPS: Partial<Record<CapabilityId, { name: string; icon: string }>> = {
  transactions: { name: "Payments", icon: "wallet" },
  mail: { name: "Mail", icon: "mail" },
};

/** Any `cap:` or `source:` key: kept as stored even when nothing declares it now. */
export const EXTRA_RULE = /^(cap|source):[a-z_]+(:[a-z_]+)?$/;

export const sourceRule = (key: string): SourceRuleId => `source:${key}`;
export const duesRule = (key: string): SourceRuleId => `source:${key}:dues`;

/** The source a rule belongs to, by storage key: `source:<key>:dues` → its key. Null for core and capability rules. */
export function sourceOfRule(id: string): string | null {
  const m = /^source:([a-z_]+)(?::[a-z_]+)?$/.exec(id);
  return m ? m[1] : null;
}

export const isCoreRule = (id: string): id is CoreRuleId => (RULE_IDS as readonly string[]).includes(id);

/** The manifest with this storage key, if the source has moved into sources/. */
export function manifestOf(key: string): SourceManifest | undefined {
  return SOURCE_MANIFESTS.find((m) => storageKeyOf(m.id) === key);
}

/** "MOT", "Car tax" → "MOT and car tax". A word in capitals stays as it is. */
function joined(labels: string[]): string {
  const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
  const xs = labels.map((l, i) => (i ? lower(l) : l));
  return xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

/** [30, 7, 0] → "30 days before, 7 days before and on the day". */
export function remindWords(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => b - a);
  const parts = sorted.map((d) => (d === 0 ? "on the day" : d === 1 ? "the day before" : `${d} days before`));
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export interface SourceSwitch {
  id: SourceRuleId;
  name: string;
  meta: string;
  default: boolean;
}

/** The switches under a source's own: its due dates, then each notification it declares. */
export function sourceSwitches(m: SourceManifest): SourceSwitch[] {
  const key = storageKeyOf(m.id);
  const out: SourceSwitch[] = [];
  const dues = Object.values(m.dues ?? {});
  if (dues.length) {
    const days = [...new Set(dues.flatMap((d) => d.remind))];
    out.push({ id: duesRule(key), name: `${joined(dues.map((d) => d.label))} dates`, meta: `A reminder ${remindWords(days)}. Quiet once it's renewed.`, default: true });
  }
  for (const n of m.notifications ?? []) out.push({ id: `source:${key}:${n.id}`, name: n.name, meta: n.meta, default: n.default ?? true });
  // App sign-in (lib/sources/app-sign-in.ts): a reminder before the sign-in runs out (sign-in.ts).
  if (m.appSignIn) out.push({ id: `source:${key}:sign_in`, name: "Sign-in reminders", meta: "A week before your sign-in ends, and on the day.", default: true });
  return out;
}

/** Every storage key a source switch may name: the sources in sources/ and the services not moved yet. */
function knownSourceKeys(): Set<string> {
  return new Set([...SOURCE_MANIFESTS.map((m) => m.id), ...CONNECTOR_PRESETS.map((p) => p.id)].filter((id) => id !== "custom").map(storageKeyOf));
}
let known: Set<string> | null = null;

/** A switch the owner may set: a core rule, a capability notification, a source's own switch, or one it declares. */
export function registeredRule(id: string): id is RuleId {
  if (isCoreRule(id)) return true;
  if (CAP_NOTIFICATIONS.some((c) => c.id === id)) return true;
  const key = sourceOfRule(id);
  if (!key) return false;
  if (id === sourceRule(key)) return (known ??= knownSourceKeys()).has(key);
  const m = manifestOf(key);
  return !!m && sourceSwitches(m).some((s) => s.id === id);
}

/** A switch the owner hasn't touched: core rules default in gate.ts; everything else here. */
export function defaultOn(id: string): boolean {
  const cap = CAP_NOTIFICATIONS.find((c) => c.id === id);
  if (cap) return cap.default;
  const key = sourceOfRule(id);
  if (key && id !== sourceRule(key)) {
    const m = manifestOf(key);
    const s = m && sourceSwitches(m).find((x) => x.id === id);
    if (s) return s.default;
  }
  return true;
}

export const uncapped = (id: RuleId): boolean => CAP_NOTIFICATIONS.some((c) => c.id === id && c.uncapped);
export const unmutable = (id: RuleId): boolean => CAP_NOTIFICATIONS.some((c) => c.id === id && c.unmutable);
