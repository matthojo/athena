// A played entry keeps its own cover address (migration 0110), sealed, and the art backfill fetches it from the
// source's cover hosts: written by writeEntries, read back by entriesWithoutArt, art found by fillDayArt.
// Run: ATHENA_TEST_DB_URL=postgres://… npx tsx --test lib/day-entry-image.db.test.ts
// Skipped without ATHENA_TEST_DB_URL. Uses fixed test keys; empties the Days entries and art tables first.
import { test } from "node:test";
import assert from "node:assert/strict";

const url = process.env.ATHENA_TEST_DB_URL;
if (url) {
  process.env.NETLIFY_DB_URL = url;
  process.env.CONNECTOR_ENCRYPTION_KEY ??= "11".repeat(32);
  process.env.ATHENA_DATA_KEY ??= "22".repeat(32);
  process.env.ANTHROPIC_API_KEY ??= "test";
}
const skip = !url && "set ATHENA_TEST_DB_URL";

test("a played entry's cover: kept sealed with the entry, then fetched from its source's hosts", { skip }, async () => {
  const sharp = (await import("sharp")).default;
  const { qRaw } = await import("./db");
  const D = await import("./days");
  const A = await import("./art");
  await qRaw(`DELETE FROM day_entries`);
  await qRaw(`DELETE FROM art_sources`);
  await qRaw(`DELETE FROM art`);

  const cover = "https://media.retroachievements.org/Images/900101.png";
  const played = { kind: "played" as const, source: "retroachievements", external_id: "2026-11-12:900001", title: "A Made-Up Platformer", subtitle: "Mega Drive · 12.5 hours in total", url: "https://retroachievements.org/game/900001" };
  await D.writeEntries([
    { date: "2026-11-12", entry: { ...played, image: cover } },
    // Not https, and a post: neither keeps one.
    { date: "2026-11-12", entry: { kind: "played", source: "xbox", external_id: "2026-11-12:1", title: "Lumen Drift", image: "http://store-images.s-microsoft.com/x" } },
    { date: "2026-11-12", entry: { kind: "posted", source: "bluesky", external_id: "p1", title: "A post", image: cover } },
  ]);
  const raw = await qRaw<{ source: string; image: string | null }>(`SELECT source, image FROM day_entries ORDER BY source`);
  assert.deepEqual(raw.map((r) => [r.source, r.image === null]), [["bluesky", true], ["retroachievements", false], ["xbox", true]]);
  assert.ok(!raw.find((r) => r.source === "retroachievements")!.image!.includes("retroachievements"), "sealed at rest");

  // The same entry again without a cover keeps the one it has; a new cover replaces it.
  assert.equal((await D.writeEntries([{ date: "2026-11-12", entry: played }])).unchanged, 1);
  let [row] = (await D.entriesWithoutArt(10)).filter((e) => e.source === "retroachievements");
  assert.equal(row.image, cover);
  const newer = "https://media.retroachievements.org/Images/900102.png";
  assert.equal((await D.writeEntries([{ date: "2026-11-12", entry: { ...played, image: newer } }])).updated, 1);
  [row] = (await D.entriesWithoutArt(10)).filter((e) => e.source === "retroachievements");
  assert.equal(row.image, newer);

  // The backfill fetches that address, and only that one, and writes the art back.
  const blobs = new Map<string, ArrayBuffer>();
  A.useArtStore(() => ({ set: async (k: string, v: ArrayBuffer) => void blobs.set(k, v), get: async (k: string) => blobs.get(k) ?? null }) as never);
  const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: { r: 40, g: 90, b: 160 } } }).png().toBuffer();
  const fetched: string[] = [];
  A.artDeps.assertPublic = async () => undefined;
  A.artDeps.fetch = async (input) => {
    fetched.push(String(input));
    return String(input) === newer ? new Response(new Uint8Array(png)) : new Response("", { status: 404 });
  };
  const { daysStore } = await import("./day-art-backfill");
  const done = await A.fillDayArt(daysStore);
  assert.equal(done.found, 1);
  assert.deepEqual(fetched, [newer]);
  const [art] = await qRaw<{ art: { id: string; w: number; h: number } | null }>(`SELECT art FROM day_entries WHERE source = 'retroachievements'`);
  assert.ok(art.art?.id && art.art.w > 0 && art.art.h > 0, "art written back");

  await qRaw(`DELETE FROM day_entries`);
  await qRaw(`DELETE FROM art_sources`);
  await qRaw(`DELETE FROM art`);
});
