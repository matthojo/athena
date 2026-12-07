// Xbox's public art for its store links (lib/art.ts ArtLookup): the game's own artwork from the Microsoft Store
// catalogue, by product ID. Wide art first, like Steam's headers; the box art when a game has nothing wider.
import type { ArtLookup } from "#lib/art";

const CATALOG_HOSTS = ["displaycatalog.mp.microsoft.com"];
const IMAGE_HOSTS = ["store-images.s-microsoft.com"];
/** Best first: the store's wide art with the game's name on it, then without, then the box. */
const PURPOSES = ["TitledHeroArt", "SuperHeroArt", "BrandedKeyArt", "BoxArt", "Poster"];

const productId = (ref: string) => (/^[A-Z0-9]{12}$/.test(ref) ? ref : null);

/** The catalogue entry for one product: its images and what each is for. */
export const catalogUrl = (id: string) => `https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${id}&market=GB&languages=en-GB`;

interface Catalog {
  Products?: Array<{ LocalizedProperties?: Array<{ Images?: Array<{ ImagePurpose?: string; Uri?: string; Width?: number; Height?: number }> }> }>;
}

/** The best image in a catalogue answer, as an https address sized for Athena's largest copy. */
export function pickImage(body: Catalog): string | null {
  const images = body.Products?.[0]?.LocalizedProperties?.[0]?.Images ?? [];
  for (const purpose of PURPOSES) {
    const found = images.filter((i) => i.ImagePurpose === purpose && i.Uri).sort((a, b) => (b.Width ?? 0) - (a.Width ?? 0))[0];
    if (!found?.Uri) continue;
    const url = new URL(found.Uri.startsWith("//") ? `https:${found.Uri}` : found.Uri);
    if (url.protocol !== "https:" || !IMAGE_HOSTS.includes(url.hostname)) continue;
    url.searchParams.set("w", "800");
    return url.toString();
  }
  return null;
}

const art: ArtLookup = {
  kinds: ["played", "game"],
  fromLink: (url) => /^https:\/\/www\.xbox\.com\/(?:[a-z]{2}-[a-z]{2}\/)?games\/store\/[^/]+\/([A-Z0-9]{12})(?:[/?#]|$)/i.exec(url)?.[1]?.toUpperCase() ?? null,
  key: (ref) => (productId(ref) ? `xbox:${ref}` : null),
  async fetch(ref, { safeFetch }) {
    const id = productId(ref);
    if (!id) return null;
    const body = JSON.parse((await safeFetch(catalogUrl(id), { accept: "json", hosts: CATALOG_HOSTS, maxBytes: 2 * 1024 * 1024 })).toString("utf8")) as Catalog;
    const image = pickImage(body);
    return image ? await safeFetch(image, { hosts: IMAGE_HOSTS }) : null;
  },
};
export default art;
