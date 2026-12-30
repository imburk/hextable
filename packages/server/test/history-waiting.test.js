// Issue #2026 (Isaac's rehearsal, 20 Dec) over the wire: the DM's Undo with a reaction question waiting goes back past every question the action asked, to before the move that raised it.
// The rules are in packages/rules/test/history-waiting.test.js; this is the table server's part: everyone is sent the table without the question (the asked player's `prompt`, the others'
// `{ waiting: true }`, the DM's `pending`), and what a player is told of the undo is what they could have seen of the move, as for any undo (the label is the step's `shown`).
// No hidden thing is added by this: Undo reads only the DM's own history, and the views are built as after any undo (`resend`).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { createTables } from "../src/tables.js";

function client(tables) {
  const raw = [];
  const session = tables.connect({ send: (m) => raw.push(JSON.parse(JSON.stringify(m))) });
  return { raw, session, say: (m) => session.receive(m), last: (t) => raw.findLast((m) => m.t === t) };
}
const tiles = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));
const stateOf = (c) => c.raw.findLast((m) => m.t === "update" && m.state)?.state;

// The fighter is Pat's, the wizard Sam's and the rogue Lee's; the pit is in front of the fighter, a pit whose save the fighter fails under this seed.
function table(seed) {
  const tables = createTables({ seed: () => seed, save: () => {} });
  const dm = client(tables), pat = client(tables), sam = client(tables), lee = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code, who = {};
  for (const [name, c] of [["Pat", pat], ["Sam", sam], ["Lee", lee]]) {
    c.say({ t: "join", code, name });
    who[name] = c.last("welcome").userId;
    dm.say({ t: "approve", userId: who[name], ok: true });
  }
  const t = tables.get(code), s = t.state;
  const act = (c, action) => { const n = c.raw.length; c.say({ t: "act", action }); return c.raw.slice(n).find((m) => m.t === "error")?.error; };
  const must = (c, action) => assert.equal(act(c, action), undefined);
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles(16) }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles(16) }];
  must(dm, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "found", fall: 30 }] }) });
  must(dm, { type: "setting", key: "autoEngage", value: false });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const [id, to] of [["fighter", { q: -2, r: 0 }], ["wizard", { q: -3, r: 0 }], ["rogue", { q: -3, r: 1 }]]) must(dm, { type: "place", actor: id, to });
  for (const [id, name, c] of [["fighter", "Pat", pat], ["wizard", "Sam", sam], ["rogue", "Lee", lee]]) must(c, { type: "claim", entity: id, user: who[name], userName: name });
  for (const id of ["wizard", "rogue"]) {
    Object.assign(s.entities[id], { slots: { 1: 4 }, slotsMax: { 1: 4 } });
    s.entities[id].spells = [...(s.entities[id].spells ?? []), "feather-fall"];
    must(dm, { type: "reactions", actor: id, set: { "feather-fall": "ask" } });
  }
  t.seq = (t.seq ?? 0) + 1;
  for (const c of [dm, pat, sam, lee]) c.say({ t: "sync" });
  const byUser = { [who.Pat]: pat, [who.Sam]: sam, [who.Lee]: lee };
  return { s, dm, pat, sam, lee, act, must, who, byUser };
}

// The first seed under which the fighter falls into the pit and both casters are asked, one after the other.
function asked() {
  for (let seed = 1; seed < 40; seed++) {
    const w = table(seed), before = JSON.stringify({ ...w.s, timeline: null });
    w.must(w.pat, { type: "move", actor: "fighter", to: { q: 1, r: 0 } });
    if (!w.s.pending) continue;
    const first = w.s.pending.ask.reactor, owner = w.s.entities[first].owner;
    w.must(w.byUser[owner], { type: "react", prompt: w.s.pending.n, take: null });
    if (!w.s.pending) continue;
    return { ...w, before, first };
  }
  throw new Error("no seed makes the fighter fall into the pit");
}

test("the DM's Undo with the second question waiting goes back past both, and no player is left a question", () => {
  const w = asked(), { s, dm, pat, sam, lee } = w;
  assert.notEqual(s.pending.ask.reactor, w.first, "a second question");
  const asking = s.entities[s.pending.ask.reactor].owner, asker = w.byUser[asking], others = [pat, sam, lee].filter((c) => c !== asker);
  for (const c of [dm, pat, sam, lee]) c.say({ t: "sync" });
  assert.ok(stateOf(asker).prompt && !stateOf(asker).prompt.waiting, "the asked player is sent the question");
  for (const c of others) assert.deepEqual(stateOf(c).prompt, { waiting: true, who: "wizard" }, "the others are told only that the table waits");
  assert.ok(stateOf(dm).pending);

  const n = dm.raw.length;
  dm.say({ t: "undo" });
  assert.equal(dm.raw.slice(n).find((m) => m.t === "error"), undefined);
  assert.equal(s.pending, undefined, "no question is left waiting");
  assert.equal(JSON.stringify({ ...s, timeline: null }), w.before, "the table is as it was before the move");
  for (const c of [dm, pat, sam, lee]) {
    const st = stateOf(c);
    assert.equal(st.pending, undefined);
    assert.ok(st.prompt === null || st.prompt === undefined, "nobody is sent a question any more");
  }
  const told = dm.raw.slice(n).filter((m) => m.t === "update").flatMap((m) => m.events ?? []).filter((e) => e.type === "undone");
  assert.equal(told.length, 1, "one undo: told once");
  assert.match(told[0].label, /moved/);
  assert.ok(!dm.last("undoable").undo.some((l) => /waiting for/.test(l)), "no step that asked is left in the DM's list");
  // The move can be made again, and the table asks again.
  w.must(pat, { type: "move", actor: "fighter", to: { q: 1, r: 0 } });
  assert.ok(s.pending, "asked again, as a new move");
});

test("an Undo with no question waiting, after the action was answered, goes back past the whole action in one press, and no player is left a question (the dress rehearsal's loop)", () => {
  const w = asked(), { s, dm, pat, sam, lee } = w;
  const owner = s.entities[s.pending.ask.reactor].owner;
  w.must(w.byUser[owner], { type: "react", prompt: s.pending.n, take: null });
  assert.equal(s.pending, undefined, "the action is done");
  const n = dm.raw.length;
  dm.say({ t: "undo" });
  assert.equal(dm.raw.slice(n).find((m) => m.t === "error"), undefined);
  assert.equal(s.pending, undefined, "the DM is not left on the question");
  assert.equal(JSON.stringify({ ...s, timeline: null }), w.before, "the table is as it was before the move");
  for (const c of [dm, pat, sam, lee]) {
    const st = stateOf(c);
    assert.equal(st.pending, undefined);
    assert.ok(st.prompt === null || st.prompt === undefined, "nobody is sent a question any more");
  }
  const told = dm.raw.slice(n).filter((m) => m.t === "update").flatMap((m) => m.events ?? []).filter((e) => e.type === "undone");
  assert.equal(told.length, 1, "one undo: told once");
  assert.match(told[0].label, /moved/);
  // The DM who wants to change only the answer goes Redo (a step at a time): the first question, then the second, waiting again.
  dm.say({ t: "redo" });
  assert.ok(s.pending, "the first question is waiting again");
  dm.say({ t: "redo" });
  assert.ok(s.pending, "and the second");
  assert.notEqual(s.pending.ask.reactor, w.first);
});
