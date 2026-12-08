// Real path for a repeating to-do: the real /api function on Postgres with every migration through 0111.
// Ticking one off adds the next once, with its details copied sealed and its steps unticked; reopening takes
// that one back while it's unchanged; dropping ends the series; bad repeats are refused. And Ask's tools.
// Run: ATHENA_TEST_DB_URL=postgres://… npx tsx --test netlify/lib/todo-repeat.db.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

const url = process.env.ATHENA_TEST_DB_URL;
if (url) {
  process.env.NETLIFY_DB_URL = url;
  process.env.CONNECTOR_ENCRYPTION_KEY ??= "11".repeat(32);
  process.env.ATHENA_DATA_KEY = "22".repeat(32);
  process.env.ANTHROPIC_API_KEY ??= "test";
  process.env.MCP_BEARER_TOKEN = "master-token-for-tests";
  (globalThis as { Netlify?: unknown }).Netlify = { env: { get: (k: string) => process.env[k] } };
}

test("Repeating to-dos: ticked off adds the next, reopening takes it back", { skip: !url && "set ATHENA_TEST_DB_URL" }, async () => {
  const api = (await import("../functions/api")).default;
  const { qRaw, upsertPerson, createNote, getOwnerTimeZone } = await import("#lib/db");
  const { addDays, zonedToday } = await import("#lib/dates");
  await qRaw(`DELETE FROM edges WHERE source_type = 'commitment' OR target_type = 'commitment'`);
  await qRaw(`DELETE FROM commitments`);

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await api(new Request(`https://athena.test/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer master-token-for-tests" }, body: body === undefined ? undefined : JSON.stringify(body) }), {} as never);
    return { status: res.status, body: (await res.json()) as any };
  };
  const series = async (id: string) => (await qRaw<{ id: string }>(`SELECT id FROM commitments WHERE repeat_of = $1`, [id])).map((r) => r.id);
  const today = zonedToday(new Date(), await getOwnerTimeZone());

  const person = await upsertPerson({ name: "Priya Shah" });
  const note = await createNote({ title: "Bin day", body: "", type: "note" });

  // ---- made with a repeat ----
  let r = await call("POST", "/commitments", {
    title: "Put the bins out",
    notes: `See [@Bin day](athena://note/${note.id})`,
    person_id: person.id,
    due_on: today,
    priority: 2,
    repeat: "weekly",
    steps: ["Recycling", { text: "Garden waste", done: true }],
    links: ["https://www.example.com/bins"],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const first = r.body;
  assert.equal(first.repeat, "weekly");
  assert.equal(first.repeat_of, null);

  // ---- ticked off: the next one, a week on, everything copied, steps unticked ----
  r = await call("PATCH", `/commitments/${first.id}`, { status: "done" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "done");
  const [nextId] = await series(first.id);
  assert.ok(nextId, "the next one was added");
  r = await call("GET", `/commitments/${nextId}`);
  const next = r.body;
  assert.equal(next.title, "Put the bins out");
  assert.equal(next.status, "open");
  assert.equal(next.due_on, addDays(today, 7));
  assert.equal(next.repeat, "weekly");
  assert.equal(next.person_id, person.id);
  assert.equal(next.priority, 2);
  assert.equal(next.notes, first.notes);
  assert.deepEqual(next.links.map((l: any) => l.url), ["https://www.example.com/bins"]);
  assert.deepEqual(next.steps.map((s: any) => [s.text, s.done]), [["Recycling", false], ["Garden waste", false]]);
  // Still sealed at rest, and its description's mention is its own edge.
  const [raw] = await qRaw<{ title: string; steps: unknown }>(`SELECT title, steps FROM commitments WHERE id = $1`, [nextId]);
  assert.doesNotMatch(raw.title, /bins/i);
  assert.doesNotMatch(JSON.stringify(raw.steps), /Recycling/);
  const [edge] = await qRaw<{ n: number }>(`SELECT count(*)::int AS n FROM edges WHERE source_type = 'commitment' AND source_id = $1 AND target_id = $2`, [nextId, note.id]);
  assert.equal(edge.n, 1);

  // ---- ticking it again adds no second one ----
  await call("PATCH", `/commitments/${first.id}`, { status: "done" });
  assert.equal((await series(first.id)).length, 1);

  // ---- reopened: the next one, untouched, is taken back with its edges ----
  r = await call("PATCH", `/commitments/${first.id}`, { status: "open" });
  assert.equal(r.body.status, "open");
  assert.deepEqual(await series(first.id), []);
  const [gone] = await qRaw<{ n: number }>(`SELECT count(*)::int AS n FROM edges WHERE source_type = 'commitment' AND source_id = $1`, [nextId]);
  assert.equal(gone.n, 0);

  // ---- ticked again, the next one changed, then reopened: the changed one stays ----
  await call("PATCH", `/commitments/${first.id}`, { status: "done" });
  const [again] = await series(first.id);
  await call("PATCH", `/commitments/${again}`, { title: "Put the bins out (and the glass)" });
  await call("PATCH", `/commitments/${first.id}`, { status: "open" });
  assert.deepEqual(await series(first.id), [again]);

  // ---- done early: counts from the due date, not today ----
  r = await call("POST", "/commitments", { title: "Water the plants", due_on: addDays(today, 3), repeat: "daily" });
  await call("PATCH", `/commitments/${r.body.id}`, { status: "done" });
  r = await call("GET", `/commitments/${(await series(r.body.id))[0]}`);
  assert.equal(r.body.due_on, addDays(today, 4));

  // ---- no due date: counts from today ----
  r = await call("POST", "/commitments", { title: "Back up the laptop", repeat: "weekly" });
  await call("PATCH", `/commitments/${r.body.id}`, { status: "done" });
  r = await call("GET", `/commitments/${(await series(r.body.id))[0]}`);
  assert.equal(r.body.due_on, addDays(today, 7));

  // ---- dropped ends the series; stopped repeating adds nothing ----
  r = await call("POST", "/commitments", { title: "Read the meter", due_on: today, repeat: "monthly" });
  const meter = r.body.id;
  await call("PATCH", `/commitments/${meter}`, { status: "dropped" });
  assert.deepEqual(await series(meter), []);
  r = await call("PATCH", `/commitments/${meter}`, { status: "open", repeat: null });
  assert.equal(r.body.repeat, "none");
  await call("PATCH", `/commitments/${meter}`, { status: "done" });
  assert.deepEqual(await series(meter), []);

  // ---- custom: every 2 weeks on Tue and Thu, carried to the next one ----
  r = await call("POST", "/commitments", { title: "Run club", due_on: today, repeat: "weekly", repeat_every: 2, repeat_days: ["thu", "tue"] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.repeat, r.body.repeat_every, r.body.repeat_days, r.body.repeat_last_day], ["weekly", 2, ["tue", "thu"], false]);
  const run = r.body;
  await call("PATCH", `/commitments/${run.id}`, { status: "done" });
  r = await call("GET", `/commitments/${(await series(run.id))[0]}`);
  assert.deepEqual([r.body.repeat_every, r.body.repeat_days], [2, ["tue", "thu"]]);
  const { nextDueOn, ruleOf } = await import("#lib/todo-repeat");
  assert.equal(r.body.due_on, nextDueOn({ due: today, rule: ruleOf(run), today }));

  // ---- the last day of the month; a new repeat starts plain; parts alone are refused ----
  r = await call("POST", "/commitments", { title: "Pay the rent", repeat: "monthly", repeat_last_day: true });
  const rent = r.body;
  assert.equal(rent.repeat_last_day, true);
  await call("PATCH", `/commitments/${rent.id}`, { status: "done" });
  r = await call("GET", `/commitments/${(await series(rent.id))[0]}`);
  assert.equal(r.body.due_on, nextDueOn({ due: null, rule: ruleOf(rent), today }));
  assert.equal(Number(r.body.due_on.slice(8, 10)), new Date(Date.UTC(Number(r.body.due_on.slice(0, 4)), Number(r.body.due_on.slice(5, 7)), 0)).getUTCDate());
  r = await call("PATCH", `/commitments/${run.id}`, { repeat: "monthly" });
  assert.deepEqual([r.body.repeat, r.body.repeat_every, r.body.repeat_days], ["monthly", 1, null]);
  assert.equal((await call("PATCH", `/commitments/${run.id}`, { repeat_every: 3 })).status, 400);
  assert.equal((await call("POST", "/commitments", { title: "Bad", repeat: "weekly", repeat_days: ["someday"] })).status, 400);
  assert.equal((await call("POST", "/commitments", { title: "Bad", repeat: "daily", repeat_every: 120 })).status, 400);

  // ---- a decision never repeats; a bad repeat is refused ----
  r = await call("POST", "/commitments", { title: "Go with the blue paint", kind: "decision", repeat: "weekly" });
  assert.equal(r.body.repeat, "none");
  r = await call("PATCH", `/commitments/${first.id}`, { repeat: "fortnightly" });
  assert.equal(r.status, 400);
});

test("Repeating to-dos from Ask's tools", { skip: !url && "set ATHENA_TEST_DB_URL" }, async () => {
  const { qRaw } = await import("#lib/db");
  const { runAssistantTool, applyUndo } = await import("#lib/assistant");
  const { getCommitment, nextInSeries } = await import("#lib/memory");
  await qRaw(`DELETE FROM edges WHERE source_type = 'commitment' OR target_type = 'commitment'`);
  await qRaw(`DELETE FROM commitments`);
  const now = new Date();
  const tz = "Europe/London";
  const ask = (name: string, input: unknown) => runAssistantTool(name, input, { now, tz });

  let r = await ask("add_todo", { title: "Pay the window cleaner", kind: "todo", repeat: "monthly" });
  const id = r.changes[0].id;
  assert.equal((await getCommitment(id))!.repeat, "monthly");
  assert.match(r.changes[0].detail, /Every month/);

  const found = JSON.parse((await ask("find_todos", { query: "window" })).result);
  assert.equal(found[0].repeat, "monthly");

  r = await ask("change_todo", { id, repeat: "weekly" });
  assert.equal((await getCommitment(id))!.repeat, "weekly");
  assert.match(r.changes[0].detail, /Every week/);

  // Every other week on Tuesdays, then the interval alone: the day stays.
  r = await ask("change_todo", { id, repeat_every: 2, repeat_days: ["tue"] });
  assert.match(r.changes[0].detail, /Every 2 weeks on Tue/);
  r = await ask("change_todo", { id, repeat_every: 3 });
  assert.match(r.changes[0].detail, /Every 3 weeks on Tue/);
  await applyUndo(r.changes[0].undo);
  assert.equal((await getCommitment(id))!.repeat_every, 2);
  const listed = JSON.parse((await ask("find_todos", { query: "window" })).result);
  assert.deepEqual([listed[0].repeat_every, listed[0].repeat_days], [2, ["tue"]]);
  r = await ask("add_todo", { title: "Check the smoke alarms", kind: "todo", repeat: "monthly", repeat_every: 6 });
  assert.match(r.changes[0].detail, /Every 6 months/);

  r = await ask("complete_todo", { id });
  assert.match(r.changes[0].detail, /Ticked off · next one due/);
  assert.ok(await nextInSeries(id));
  // Undo reopens it, and the next one goes again.
  await applyUndo(r.changes[0].undo);
  assert.equal((await getCommitment(id))!.status, "open");
  assert.equal(await nextInSeries(id), null);
});
