// Run: npx tsx --test lib/sources/app-sign-in.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { asAppSignIn, cleanPaste, lastsWords, needsRenewal, renewedSignIn, signInStanding, storedSignIn } from "./app-sign-in";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 7, 9);

test("a paste is trimmed of space and the quotes a copy picks up; empty or huge is nothing", () => {
  assert.equal(cleanPaste('  “abc123”\n'), "abc123");
  assert.equal(cleanPaste("'abc'"), "abc");
  assert.equal(cleanPaste("   "), null);
  assert.equal(cleanPaste("x".repeat(4001)), null);
});

test("stored: only the contract's fields, the end from the service or the manifest", () => {
  const t = storedSignIn({ access_token: "a", refresh_token: "r", extra: { id: "1", bad: 2 as never }, junk: "x" } as never, T0, 60);
  assert.deepEqual(t, { access_token: "a", refresh_token: "r", extra: { id: "1" }, sign_in_ends_at: T0 + 60 * DAY, app_sign_in: true, signed_in_at: T0 });
  assert.equal(storedSignIn({ access_token: "a" }, T0).sign_in_ends_at, undefined);
  assert.equal(storedSignIn({ access_token: "a", sign_in_ends_at: T0 + DAY }, T0, 60).sign_in_ends_at, T0 + DAY);
  assert.throws(() => storedSignIn({ access_token: "" }, T0));
});

test("a renewal keeps what the service didn't send back, and when the owner signed in", () => {
  const was = storedSignIn({ access_token: "a1", refresh_token: "r1", extra: { id: "1" } }, T0, 60);
  const next = renewedSignIn(was, { access_token: "a2", access_ends_at: T0 + 3600_000 });
  assert.equal(next.access_token, "a2");
  assert.equal(next.refresh_token, "r1");
  assert.equal(next.sign_in_ends_at, T0 + 60 * DAY);
  assert.equal(next.signed_in_at, T0);
  assert.deepEqual(next.extra, { id: "1" });
  // A service that rotates its refresh token, or moves the end, is believed.
  const moved = renewedSignIn(was, { access_token: "a3", refresh_token: "r2", sign_in_ends_at: T0 + 90 * DAY });
  assert.equal(moved.refresh_token, "r2");
  assert.equal(moved.sign_in_ends_at, T0 + 90 * DAY);
});

test("only App sign-in tokens read as one: not an OAuth account's", () => {
  assert.equal(asAppSignIn({ access_token: "a", refresh_token: "r", obtained_at: T0 }), null);
  assert.equal(asAppSignIn(null), null);
  assert.ok(asAppSignIn(storedSignIn({ access_token: "a" }, T0)));
});

test("renew with under a minute left; a token with no end is used until it's refused", () => {
  assert.equal(needsRenewal({ access_ends_at: T0 + 120_000 }, T0), false);
  assert.equal(needsRenewal({ access_ends_at: T0 + 30_000 }, T0), true);
  assert.equal(needsRenewal({}, T0), false);
});

test("standing: fine, then ending in the last week (counted in the owner's days), then ended", () => {
  const tz = "Europe/London";
  assert.deepEqual(signInStanding(undefined, "2026-12-07", tz), { state: "fine" });
  assert.deepEqual(signInStanding(Date.UTC(2026, 11, 20, 12), "2026-12-07", tz), { state: "fine" });
  assert.deepEqual(signInStanding(Date.UTC(2026, 11, 14, 12), "2026-12-07", tz), { state: "ending", days: 7, day: "2026-12-14" });
  assert.deepEqual(signInStanding(new Date(Date.UTC(2026, 11, 7, 23)).toISOString(), "2026-12-07", tz), { state: "ending", days: 0, day: "2026-12-07" });
  assert.deepEqual(signInStanding(Date.UTC(2026, 11, 6, 12), "2026-12-07", tz), { state: "ended", day: "2026-12-06" });
  // Late evening in London is the next day in Tokyo.
  assert.equal((signInStanding(Date.UTC(2026, 11, 10, 20), "2026-12-07", "Asia/Tokyo") as { day: string }).day, "2026-12-11");
});

test("how long a sign-in lasts, in words", () => {
  assert.equal(lastsWords(60), "2 months");
  assert.equal(lastsWords(21), "3 weeks");
  assert.equal(lastsWords(10), "10 days");
  assert.equal(lastsWords(365), "a year");
  assert.equal(lastsWords(1), "a day");
});

test("an account flagged with a sentence its source fixes elsewhere is still checked; any other flag isn't", async () => {
  const { waitsElsewhere } = await import("./app-sign-in");
  const said = "Link a console in Example Arcade's app, then check again.";
  const c = { status: "needs_auth", status_detail: said, detail_for_owner: true };
  assert.equal(waitsElsewhere(c, [said]), true);
  assert.equal(waitsElsewhere({ ...c, detail_for_owner: false }, [said]), false);
  assert.equal(waitsElsewhere({ ...c, status_detail: "Example Arcade ended Athena's sign-in." }, [said]), false);
  assert.equal(waitsElsewhere({ ...c, status: "connected" }, [said]), false);
  assert.equal(waitsElsewhere(c, undefined), false);
});
