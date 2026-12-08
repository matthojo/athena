/**
 * Numbered setup steps with Open and Copy buttons: registering Athena with
 * Google, Microsoft and the other services that make you bring your own
 * sign-in client, and finding a key for token services.
 *
 * The steps are data: a source's `app.clientGuide` or `app.keyGuide`
 * (lib/sources/types.ts), else the preset's `setup`. Services with neither
 * fall back to the preset's own help text, so a new service works without
 * touching this file.
 *
 * Built only with h() and text nodes.
 */

import "../styles/app-sign-in.css";
import { h } from "../lib/dom";
import { icons } from "./icons";
import { ownClientName, type ConnectorPreset } from "#lib/connector-presets";
import type { AppSignInMeta, SetupGuideMeta } from "#lib/sources/types";
import { lastsWords, REMIND_DAYS } from "#lib/sources/app-sign-in";
import { sourceOf } from "./account-panels";
import { showToast } from "./toast";
import { startAppSignIn } from "../db/api";
import { errorText } from "../lib/connectors-ui";

export interface SetupStep {
  /** What to do, short: "Turn on the Gmail API". */
  title: string;
  /** One more line, when the page you land on needs a pointer. */
  sub?: string;
  /** A page to open in a new tab. */
  open?: string;
  /** Text to copy (the redirect address). */
  copy?: string;
  /** Fields that belong to this step (the client ID right where you copy it). */
  fields?: HTMLElement;
  /** A page on the server typed in the form's address field (Mastodon's): Open appears once the address names a server. */
  openOn?: string;
  /** Its own Open, in place of `open` (App sign-in's fresh link). */
  action?: HTMLElement;
}

export interface SetupGuide {
  steps: SetupStep[];
  /** A warning you'll meet on the way ("Google then says it hasn't checked this app…"). */
  heads_up?: string;
  /** Roughly how long it takes, for the lede. */
  minutes?: number;
}

/** The fields a step names, or the key; `start` is the Open for a step with `start: true`. */
type Fields = { id: () => HTMLElement; secret: () => HTMLElement; both: () => HTMLElement; key: () => HTMLElement; start?: () => HTMLElement };

/** A source's guide as steps: its fields where a step names them, else in a last "Paste it here". */
function fromGuide(g: SetupGuideMeta, fields: Fields, redirect?: string): SetupGuide {
  const steps: SetupStep[] = g.steps.map((x) => ({
    title: x.title,
    sub: x.sub,
    open: x.open,
    openOn: x.openOn,
    action: x.start ? fields.start?.() : undefined,
    copy: x.copy === "redirect" ? redirect : x.copy === "host" && redirect ? new URL(redirect).host : undefined,
    fields: x.fields ? fields[x.fields]() : undefined,
  }));
  if (!g.steps.some((x) => x.fields)) steps.push({ title: "Paste it here", fields: fields.key() });
  return { minutes: g.minutes, heads_up: g.heads_up, steps };
}

/**
 * Steps for making your own sign-in client. `fields` is the client ID and
 * secret, placed in the step where you copy them.
 */
export function clientGuide(preset: ConnectorPreset, redirect: string, fields: { id: () => HTMLElement; secret: () => HTMLElement; both: () => HTMLElement }): SetupGuide {
  const guide = sourceOf(preset.id)?.app?.clientGuide;
  if (guide) return fromGuide(guide, { ...fields, key: fields.both }, redirect);
  if (preset.setup) return fromPreset(preset, fields.both(), redirect);
  // No steps written yet: the preset's own help, the address, then the fields.
  return {
    steps: [
      { title: `Make a sign-in app at ${ownClientName(preset)}`, sub: preset.help, copy: redirect },
      { title: "Paste its client ID and secret", fields: fields.both() },
    ],
  };
}

/** Where to find a key, for services you connect with one. `field` goes in the last step. */
export function keyGuide(preset: ConnectorPreset, field: HTMLElement): SetupGuide {
  const guide = sourceOf(preset.id)?.app?.keyGuide;
  if (guide) {
    const f = () => field;
    return fromGuide(guide, { id: f, secret: f, both: f, key: f });
  }
  if (preset.setup) return fromPreset(preset, field);
  return { steps: [{ title: "Find your key", sub: preset.help }, { title: "Paste it here", fields: field }] };
}

/** A preset's own steps (`setup`, lib/connector-presets.ts), with the fields in the last one. */
function fromPreset(preset: ConnectorPreset, fields: HTMLElement, redirect?: string): SetupGuide {
  const s = preset.setup!;
  return {
    minutes: s.minutes,
    heads_up: s.heads_up,
    steps: [...s.steps.map((x) => ({ title: x.title, sub: x.sub, open: x.open, copy: x.copyRedirect ? redirect : undefined })), { title: s.paste.title, sub: s.paste.sub, fields }],
  };
}

/** A source that signs in with a code from its website (lib/sources/app-sign-in.ts), or null. */
export function appSignInOf(presetId: string): AppSignInMeta | null {
  return sourceOf(presetId)?.appSignIn ?? null;
}

/**
 * How to get the code, with the paste box in its step (or a last "Paste it here"). Null for any other source. A step
 * with `start: true` gets `start`'s Open (freshSignIn).
 */
export function appSignInGuide(preset: ConnectorPreset, field: HTMLElement, start?: HTMLElement): SetupGuide | null {
  const a = appSignInOf(preset.id);
  if (!a) return null;
  const f = () => field;
  return fromGuide({ steps: a.steps }, { id: f, secret: f, both: f, key: f, start: start ? () => start : undefined });
}

/** The App sign-in has a step that opens a link Athena's server makes fresh. */
export const startsFresh = (a: AppSignInMeta | null): boolean => !!a?.steps.some((s) => s.start);

/** Links made this long before they run out are made again before opening, so the paste still has time. */
const STALE_MS = 5 * 60_000;

/**
 * Open for a sign-in link Athena's server makes fresh (lib/sources/app-sign-in.ts `start`). The link is made as the
 * steps appear, so Open is a real link a phone opens straight away; one about to run out is made again when tapped.
 * `ticket()` goes back with the paste (`sign_in_ticket`): it holds the link's one-time proof, sealed by the server.
 */
export function freshSignIn(provider: string, what: string): { el: HTMLAnchorElement; ticket: () => string | undefined } {
  const a = openLink("about:blank", what) as HTMLAnchorElement;
  // Tappable straight away: until the link is made, a tap waits for it.
  a.setAttribute("aria-busy", "true");
  let current: { url: string; ticket: string; ends: number } | null = null;
  let making: Promise<{ url: string }> | null = null;
  const make = () =>
    (making ??= startAppSignIn(provider)
      .then((r) => {
        current = { url: r.url, ticket: r.ticket, ends: Date.parse(r.expires_at) };
        a.href = r.url;
        a.removeAttribute("aria-busy");
        return current;
      })
      .finally(() => {
        making = null;
      }));
  void make().catch(() => undefined);
  a.addEventListener("click", (e) => {
    if (current && Date.now() < current.ends - STALE_MS) return;
    // Not made yet, or about to run out: open the tab now (a tap allows it), then point it at a new link.
    e.preventDefault();
    const tab = window.open("about:blank", "_blank");
    make().then(
      (r) => {
        if (!tab) return void window.open(r.url, "_blank", "noopener");
        tab.opener = null;
        tab.location.href = r.url;
      },
      (err) => {
        tab?.close();
        showToast(errorText(err, "Couldn't open the sign-in page. Try again."), { icon: "close", timeoutMs: 6000 });
      }
    );
  });
  return { el: a, ticket: () => current?.ticket };
}

/**
 * Show beside a code box that's hidden like a password, to check a paste before it's sent. Put it right after the
 * input, in the same .prop__control. Shown, the code is in a fixed-width face (0 and O, l and 1 look different), and
 * when it's longer than the box, the whole of it wraps underneath, so a phone can check every character.
 */
export function showToggle(input: HTMLInputElement, what: string): { el: HTMLButtonElement; hide: () => void } {
  if (!input.id) input.id = `code-${Math.random().toString(36).slice(2, 8)}`;
  input.classList.add("code-input");
  // Its name follows its words ("Show code", "Hide code"), so what's said and what's seen agree.
  const b = h("button", { class: "code-show", type: "button", "aria-controls": input.id, "aria-label": `Show ${what}` }, "Show") as HTMLButtonElement;
  // The input itself is read out once shown: the wrapped copy is for eyes only.
  const peek = h("span", { class: "code-peek", "aria-hidden": "true", hidden: true });
  const fit = () => {
    peek.textContent = input.value;
    peek.hidden = input.type === "password" || !input.value || input.scrollWidth <= input.clientWidth;
  };
  const set = (shown: boolean) => {
    input.type = shown ? "text" : "password";
    b.textContent = shown ? "Hide" : "Show";
    b.setAttribute("aria-label", `${shown ? "Hide" : "Show"} ${what}`);
    b.classList.toggle("is-shown", shown);
    if (!peek.isConnected) b.after(peek);
    fit();
  };
  b.addEventListener("click", () => set(input.type === "password"));
  input.addEventListener("input", fit);
  return { el: b, hide: () => set(false) };
}

/** The "App sign-in" badge. */
export const appSignInBadge = (): HTMLElement => h("span", { class: "badge app-sign-in__badge" }, icons.key(), "App sign-in");

/** "Lasts about 2 months. Athena reminds you a week before it ends, and on the day." Null when the service doesn't say. */
export function lastsLine(a: AppSignInMeta): string | null {
  return a.lastsDays ? `Lasts about ${lastsWords(a.lastsDays)}. ${REMINDS}` : null;
}

/** When Athena reminds you (lib/proactive/sign-in.ts): a week before the sign-in ends, and on the day. */
export const REMINDS = `Athena reminds you ${REMIND_DAYS === 7 ? "a week" : `${REMIND_DAYS} days`} before it ends, and on the day.`;

/**
 * What App sign-in means, where the owner meets it (connecting, and the account's page): the badge, the source's one
 * sentence on what they take on, and how long a sign-in lasts. `until` replaces the last line with the account's own.
 */
export function appSignInNote(a: AppSignInMeta, until?: HTMLElement | null): HTMLElement {
  const lasts = until === undefined ? lastsLine(a) : null;
  return h(
    "div",
    { class: "app-sign-in" },
    appSignInBadge(),
    h("p", { class: "app-sign-in__owner" }, a.owner),
    until ?? (lasts ? h("p", { class: "app-sign-in__lasts" }, icons.clock(), h("span", {}, lasts)) : null)
  );
}

/** How a service's keys start, so a wrong paste is caught before it's sent. */
export function keyShape(presetId: string): { test: RegExp; hint: string } | null {
  return sourceOf(presetId)?.app?.keyShape ?? null;
}

/** A button that copies text and says so for a moment. */
export function copyButton(text: string, label = "Copy"): HTMLButtonElement {
  const b = h("button", { class: "btn btn--soft btn--sm steps__btn", type: "button", "aria-label": `${label}: ${text}` }, icons.copy(), label) as HTMLButtonElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    clearTimeout(timer);
    b.replaceChildren(icons.check(), "Copied");
    b.classList.add("steps__btn--done");
    timer = setTimeout(() => {
      b.replaceChildren(icons.copy(), label);
      b.classList.remove("steps__btn--done");
    }, 1800);
  });
  return b;
}

function openLink(url: string, what: string): HTMLElement {
  return h("a", { class: "btn btn--soft btn--sm steps__btn", href: url, target: "_blank", rel: "noopener noreferrer", "aria-label": `Open ${what} in a new tab` }, "Open", icons.external());
}

/** Open for a page on the owner's own server: hidden until the form's address names one (serverPage). */
function openOnServer(path: string, what: string): HTMLElement {
  const a = openLink("about:blank", what);
  a.hidden = true;
  a.dataset.openOn = path;
  return a;
}

/** The server an address names (https://mastodon.social/@you, @you@mastodon.social, mastodon.social), or null. */
export function serverOrigin(raw: string): string | null {
  const s = raw.trim();
  const host = /^@?[A-Za-z0-9_]+@([A-Za-z0-9.-]+)$/.exec(s)?.[1] ?? (() => {
    try {
      const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
      return /^https?:$/.test(u.protocol) && !u.port && !u.username ? (/^\/@[A-Za-z0-9_]+@([A-Za-z0-9.-]+)/.exec(u.pathname)?.[1] ?? u.hostname) : null;
    } catch {
      return null;
    }
  })();
  return host && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host) && !/\.(local|internal|localhost)$/i.test(host) ? `https://${host.toLowerCase()}` : null;
}

/** Point each server-page Open in `block` at the server the address names, or hide it. */
export function serverPages(block: HTMLElement, address: string): void {
  const origin = serverOrigin(address);
  for (const a of block.querySelectorAll<HTMLAnchorElement>("a[data-open-on]")) {
    a.hidden = !origin;
    if (origin) a.href = `${origin}${a.dataset.openOn}`;
  }
}

/** The numbered list. */
export function stepsList(guide: SetupGuide): HTMLElement {
  return h(
    "ol",
    { class: "steps" },
    ...guide.steps.map((s) =>
      h(
        "li",
        { class: "steps__item" },
        h(
          "div",
          { class: "steps__row" },
          h("div", { class: "steps__text" }, h("p", { class: "steps__title" }, s.title), s.sub ? h("p", { class: "steps__sub" }, s.sub) : null),
          s.action ?? (s.open ? openLink(s.open, s.title) : null),
          s.openOn ? openOnServer(s.openOn, s.title) : null
        ),
        s.copy ? h("div", { class: "steps__copy" }, h("code", { class: "steps__code" }, s.copy), copyButton(s.copy)) : null,
        s.fields ?? null
      )
    )
  );
}

/** The steps with their heads-up note underneath. */
export function setupBlock(guide: SetupGuide): HTMLElement {
  return h(
    "div",
    { class: "steps-block" },
    stepsList(guide),
    guide.heads_up ? h("p", { class: "steps__note" }, icons.shield(), h("span", {}, guide.heads_up)) : null
  );
}
