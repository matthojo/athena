// Run: npx tsx --test sources/xbox/art.test.ts
// Xbox's art for its store links, with the catalogue answer made up in the shape the Microsoft Store gives.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArtFetchError, artUrlAllowed, type ArtKit } from "#lib/art";
import art, { pickImage } from "./art";

const IMAGES = [
  { ImagePurpose: "BoxArt", Uri: "//store-images.s-microsoft.com/image/apps.made-up-box", Width: 1080, Height: 1080 },
  { ImagePurpose: "SuperHeroArt", Uri: "//store-images.s-microsoft.com/image/apps.made-up-hero", Width: 3840, Height: 2160 },
  { ImagePurpose: "Screenshot", Uri: "//store-images.s-microsoft.com/image/apps.made-up-shot", Width: 1920, Height: 1080 },
];
const catalog = (images: Array<{ ImagePurpose?: string; Uri?: string; Width?: number; Height?: number }>) => ({ Products: [{ ProductId: "9XMPL0000002", LocalizedProperties: [{ ProductTitle: "Hollow Peaks", Images: images }] }] });

test("art: a store link's product ID, any locale, and nothing else", () => {
  assert.equal(art.fromLink("https://www.xbox.com/games/store/hollow-peaks/9XMPL0000002"), "9XMPL0000002");
  assert.equal(art.fromLink("https://www.xbox.com/en-GB/games/store/hollow-peaks/9xmpl0000002?rtc=1"), "9XMPL0000002");
  for (const other of ["https://www.xbox.com/games/store/x/123", "https://store.steampowered.com/app/620", "https://www.xbox.com.example.com/games/store/x/9XMPL0000002"]) assert.equal(art.fromLink(other), null, other);
  assert.equal(art.key("9XMPL0000002"), "xbox:9XMPL0000002");
  assert.equal(art.key("../etc"), null);
});

test("art: wide art first, then the box; only from the store's image host", () => {
  assert.equal(pickImage(catalog(IMAGES)), "https://store-images.s-microsoft.com/image/apps.made-up-hero?w=800");
  assert.equal(pickImage(catalog([IMAGES[0]])), "https://store-images.s-microsoft.com/image/apps.made-up-box?w=800");
  assert.equal(pickImage(catalog([{ ImagePurpose: "SuperHeroArt", Uri: "https://images.example.com/x.png" }])), null);
  assert.equal(pickImage({}), null);
});

test("art: the catalogue, then the image, each from its own host only", async () => {
  const asked: Array<[string, unknown]> = [];
  const kit: ArtKit = {
    artUrlAllowed,
    ArtFetchError,
    safeFetch: (async (url: string, opts: { hosts?: string[]; accept?: string }) => {
      asked.push([url, opts.hosts]);
      return opts.accept === "json" ? Buffer.from(JSON.stringify(catalog(IMAGES))) : Buffer.from([0xff, 0xd8, 0xff]);
    }) as ArtKit["safeFetch"],
  };
  assert.ok(await art.fetch("9XMPL0000002", kit));
  assert.deepEqual(asked, [
    ["https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=9XMPL0000002&market=GB&languages=en-GB", ["displaycatalog.mp.microsoft.com"]],
    ["https://store-images.s-microsoft.com/image/apps.made-up-hero?w=800", ["store-images.s-microsoft.com"]],
  ]);
});
