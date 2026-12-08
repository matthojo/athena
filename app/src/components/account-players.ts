/**
 * Whose play counts, on a console account's page (Nintendo Switch): every player Nintendo names, each with a switch.
 * All start on, and so does a player Nintendo names later. Only the players switched on add minutes to Days and
 * Patterns. The ones switched off are kept in the account's `scope` (ids only); names come from the service each time
 * the page opens and stay on this Athena.
 *
 * Built only with h() and text nodes.
 */
import { h } from "../lib/dom";
import { showToast } from "./toast";
import { hueFor, initials } from "../lib/format";
import { getPlayers, updateConnector, type PlayerChoice } from "../db/api";
import { errorText } from "../lib/connectors-ui";
import type { Connector } from "../types";

type Account = Pick<Connector, "id" | "name">;

/** A row-shaped placeholder while the players load. */
const placeholder = () =>
  h(
    "div",
    { class: "row players__row players__row--loading", "aria-hidden": "true" },
    h("span", { class: "avatar avatar--row skeleton" }),
    h("span", { class: "row__body" }, h("span", { class: "skeleton players__bar" })),
    h("span", { class: "skeleton players__knob" })
  );

/** "Counting every player", "Counting 2 of 3 players". */
export function countsLine(on: number, all: number): string {
  return on === all ? "Counting every player" : `Counting ${on} of ${all} players`;
}

export function playersGroup(c: Account): HTMLElement {
  const list = h("div", { class: "card card--flush list players", "aria-busy": "true" }, h("span", { class: "visually-hidden" }, "Finding the players…"), placeholder(), placeholder());
  const note = h("p", { class: "form__hint" }, "Only the players switched on count towards your play time. New players start on.");
  const el = h("section", { class: "group players-group" }, h("h3", { class: "group__label" }, "Whose play counts"), list, note);

  async function save(rows: Array<{ sw: HTMLInputElement; p: PlayerChoice; paint: () => void }>, changed: HTMLInputElement) {
    const off = rows.filter((r) => !r.sw.checked).map((r) => r.p.id);
    rows.forEach((r) => (r.sw.disabled = true));
    try {
      await updateConnector(c.id, { players_off: off });
      showToast(countsLine(rows.length - off.length, rows.length), { icon: "check" });
    } catch (err) {
      changed.checked = !changed.checked;
      rows.find((r) => r.sw === changed)?.paint();
      showToast(errorText(err, "Couldn't change that"), { icon: "close", timeoutMs: 6000 });
    } finally {
      rows.forEach((r) => (r.sw.disabled = false));
    }
  }

  async function load() {
    list.setAttribute("aria-busy", "true");
    try {
      const { players } = await getPlayers(c.id);
      if (!players.length) {
        list.replaceChildren(
          h("div", { class: "row" }, h("span", { class: "row__body" }, h("span", { class: "row__title" }, "No players yet"), h("span", { class: "row__meta" }, "Players show here once they've played on a linked console.")))
        );
        return;
      }
      const rows = players.map((p) => {
        const sw = h("input", { type: "checkbox", role: "switch", class: "switch", "aria-label": `Count ${p.name}'s play` }) as HTMLInputElement;
        sw.checked = p.on;
        const meta = h("span", { class: "row__meta" });
        const paint = () => (meta.textContent = sw.checked ? "Counted" : "Not counted");
        paint();
        sw.addEventListener("change", paint);
        const row = h(
          "label",
          { class: "row players__row" },
          h("span", { class: "avatar avatar--row", style: `--h:${hueFor(p.name)}`, "aria-hidden": "true" }, initials(p.name) || "?"),
          h("span", { class: "row__body" }, h("span", { class: "row__title" }, p.name), meta),
          sw
        );
        return { sw, p, row, paint };
      });
      for (const r of rows)
        r.sw.addEventListener("change", () => {
          if (!rows.some((x) => x.sw.checked)) {
            r.sw.checked = true;
            r.paint();
            showToast("Keep at least one player on", { icon: "game" });
            return;
          }
          void save(rows, r.sw);
        });
      list.replaceChildren(...rows.map((r) => r.row));
    } catch (err) {
      const retry = h("button", { class: "btn btn--soft btn--sm", type: "button" }, "Try again");
      retry.addEventListener("click", () => void load());
      list.replaceChildren(
        h("div", { class: "row" }, h("span", { class: "row__body" }, h("span", { class: "row__title" }, "Couldn't load the players"), h("span", { class: "row__meta" }, errorText(err, `${c.name} didn't answer.`))), retry)
      );
    } finally {
      list.setAttribute("aria-busy", "false");
    }
  }
  void load();
  return el;
}
