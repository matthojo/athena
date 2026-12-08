/**
 * A games platform's mark, beside its name on the Games page: the drawn mark of the source behind the entries
 * (sources/<id>/mark.ts, through sources/marks.ts), found from the entry's source by its manifest. No provider is
 * named here, and nothing is fetched. Decorative: the name beside it says the same.
 *
 * A mark drawn in ink follows the text colour; one in its brand's own colour is marked so the dark theme can lift
 * it (styles/games.css). App only: the server never carries the marks.
 */
import { svg } from "../lib/dom";
import { manifestOf } from "#lib/capabilities/plays-registry";
import { SOURCE_MARKS } from "#sources/marks";

/** The mark for an entry source, sized to the text around it; null when the source has none. */
export function platformMark(source: string | undefined): HTMLElement | null {
  const id = source ? manifestOf(source)?.id : undefined;
  const mark = id ? SOURCE_MARKS[id] : undefined;
  if (!mark) return null;
  const el = document.createElement("span");
  el.className = `platform-mark${mark.includes("currentColor") ? "" : " platform-mark--brand"}`;
  el.setAttribute("aria-hidden", "true");
  el.append(svg(mark));
  return el;
}
