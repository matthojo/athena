// RetroAchievements' art for its game links (lib/art.ts ArtLookup): the cover whose number the link carries after
// #art= (./adapter.ts raGameLink), fetched from its public image host with no key.
import type { ArtLookup } from "#lib/art";
import { RA_MEDIA_HOST } from "./manifest";

/** An image on RetroAchievements' media host, by its number. */
export const raImage = (n: string) => `https://${RA_MEDIA_HOST}/Images/${n}.png`;

const number = (ref: string) => (/^\d{1,9}$/.test(ref) ? ref : null);

const art: ArtLookup = {
  kinds: ["played", "game"],
  fromLink: (url) => /^https:\/\/retroachievements\.org\/game\/\d+\/?#art=(\d{1,9})$/.exec(url)?.[1] ?? null,
  key: (ref) => (number(ref) ? `retroachievements:${number(ref)}` : null),
  async fetch(ref, { safeFetch }) {
    const n = number(ref);
    return n ? await safeFetch(raImage(n), { hosts: [RA_MEDIA_HOST] }) : null;
  },
};
export default art;
