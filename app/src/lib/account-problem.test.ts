// Run: npx tsx --test app/src/lib/account-problem.test.ts
// An account's page shows a source's own words when the owner has to act, with the usual fix. Example Arcade is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownProblem } from "./account-problem";
import type { Connector } from "../types";

const said = "This account has no Example Arcade profile yet. Make one on example.com, then sign in again.";
const acct = (over: Partial<Connector> = {}) =>
  ({ name: "Example Arcade", status: "needs_auth", status_detail: said, detail_for_owner: true, auth_type: "token", oauth: {}, ...over }) as Connector;
const o = { where: "Example Arcade", waiting: "", appSignIn: false };

test("App sign-in: the source's words, and the paste box to sign in again", () => {
  assert.deepEqual(ownProblem(acct(), { ...o, appSignIn: true }), { kind: "again", title: "Athena can't read Example Arcade", line: said, button: null, own: true });
});

test("each way of signing in keeps its usual fix", () => {
  assert.equal(ownProblem(acct(), o)?.kind, "key");
  assert.deepEqual(ownProblem(acct({ auth_type: "none" }), o), { kind: "fix", title: "Athena can't read Example Arcade", line: said, button: "Check again", own: true });
  assert.deepEqual(ownProblem(acct({ auth_type: "oauth" }), o)?.button, "Sign in to Example Arcade");
  assert.equal(ownProblem(acct({ auth_type: "oauth", oauth: { grant: "client_credentials" } as Connector["oauth"] }), o)?.kind, "settings");
});

test("what's waiting on it follows the source's words", () => {
  assert.equal(ownProblem(acct(), { ...o, waiting: " Games is waiting on it." })?.line, `${said} Games is waiting on it.`);
});

test("Athena's own wording stays when the source said nothing for the owner", () => {
  assert.equal(ownProblem(acct({ detail_for_owner: false }), o), null);
  assert.equal(ownProblem(acct({ status_detail: "  " }), o), null);
  assert.equal(ownProblem(acct({ status: "error" }), o), null);
  assert.equal(ownProblem(acct({ status: "connected" }), o), null);
});

test("App sign-in: a sentence the source fixes elsewhere (no console linked) gets Check again, not the sign-in steps", () => {
  const elsewhere = "Example Arcade only keeps play time for a linked console. Link yours in its app, then check again.";
  const sign = { owner: "", paste: "Link", steps: [], elsewhere: [elsewhere] };
  assert.deepEqual(ownProblem(acct({ status_detail: elsewhere }), { ...o, appSignIn: sign }), { kind: "fix", title: "Athena can't read Example Arcade", line: elsewhere, button: "Check again", own: true });
  // Anything else it says still asks for a new sign-in.
  assert.equal(ownProblem(acct(), { ...o, appSignIn: sign })?.kind, "again");
});
