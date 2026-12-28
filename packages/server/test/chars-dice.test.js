// Character histories and outside dice together (#2234 with #2233 and #2238): an action that stops for dice is finished by an answer, by the DM's word on it, or by the clock, and
// each of those is a step the record follows and the DM's undo, redo and rewind take back. A real table server; the time is the test's own.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { createCharRecords, createHeads } from "../src/chars.js";
import { loadIdentity } from "../src/identity.js";
import { createTables } from "../src/tables.js";
import { fakeTime } from "./fake-time.js";

const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const DAY = Date.parse("2026-12-27T15:30:00Z");

// A DM and Pat, whose fighter has a level-up on record and rolls its own attacks and damage; one goblin beside it that the next hit kills, ending the fight, whose XP is published at once.
function world({ check = "none", strike = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hextable-chd-"));
  made.push(dir);
  const time = fakeTime(), records = createCharRecords({ identity: loadIdentity({ dir }), heads: createHeads({ dir }), now: () => DAY, log: () => {} });
  const tables = createTables({ seed: () => 5, records, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer });
  const client = () => {
    const raw = [], session = tables.connect({ send: (m) => raw.push(JSON.parse(JSON.stringify(m))) });
    return { raw, say: (m) => session.receive(m), last: (t) => raw.findLast((m) => m.t === t) };
  };
  const dm = client(), pat = client();
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  pat.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
  const t = tables.get(code), s = () => t.state;
  const send = (by, msg) => { const n = by.raw.length; by.say(msg); assert.equal(by.raw.slice(n).find((m) => m.t === "error")?.error, undefined, msg.action?.type ?? msg.t); };
  const act = (by, action) => send(by, { t: "act", action });
  const w = {
    t, time, records, dm, pat, state: s, act,
    get pending() { return t.state.pending; },
    undo: () => send(dm, { t: "undo" }), redo: () => send(dm, { t: "redo" }), rewind: (to) => send(dm, { t: "rewind", to }),
    roll: (face) => act(pat, { type: "roll", prompt: t.state.pending.n, faces: t.state.pending.ask.parts.flatMap((p) => Array(p.n).fill(Math.min(face, p.sides))), from: "typed" }),
    // What the record says stands, by kind.
    live: () => { const x = records.standing(t, "fighter"); return [...x.signed, ...x.waiting].map((e) => e.kind).filter((k) => k !== "revoked"); },
    xp: () => t.state.entities.fighter.xp ?? 0,
  };
  const sheet = structuredClone(s().entities.fighter.sheet);
  sheet.level++;
  act(dm, { type: "levelUp", actor: "fighter", sheet });
  w.base = w.xp();
  for (const id of Object.keys(s().entities)) if (s().entities[id].side !== "party") delete s().entities[id];
  for (const k of Object.keys(s().map.levels[0].tiles)) s().map.levels[0].tiles[k] = { t: "grass" };
  s().map.walls = []; s().map.objects = [];
  s().map = structuredClone(s().map);
  for (const [key, value] of [["autoEngage", false], ["conclusion", "auto"], ["outsideDice", "players"], ["outsideCheck", check]]) act(dm, { type: "setting", key, value });
  act(pat, { type: "claim", entity: "fighter" });
  act(dm, { type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  act(pat, { type: "diceFrom", actor: "fighter", kinds: ["attack", "damage"] });
  act(dm, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Last" });
  const goblin = Object.values(s().entities).find((e) => e.name === "Last");
  w.attack = () => { act(pat, { type: "attack", actor: "fighter", attack: "longsword", target: goblin.id }); assert.equal(w.pending?.ask?.rollKind, "attack"); };
  // Strike first (the table rule): no fight is called, and the attack itself starts it.
  if (strike) { act(dm, { type: "setting", key: "strikeFirst", value: "all" }); return w; }
  Object.assign(goblin, { hp: 1, ac: -40 });
  act(dm, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  for (let i = 0; i < 30 && current(s()) !== "fighter"; i++) act(dm, { type: "endTurn", actor: current(s()) });
  assert.equal(current(s()), "fighter");
  return w;
}
const BEFORE = ["joined", "levelUp"], DONE = ["joined", "levelUp", "xp"];
// The record says what stands, its file reads as this server's own and consistent, and the sheet's XP agrees with it.
async function agrees(w, expected, what) {
  assert.deepEqual(w.live(), expected, what);
  assert.equal(w.xp() > w.base, expected.includes("xp"), `${what}: the XP on the sheet`);
  const fields = w.records.fileFields(w.t, "fighter");
  assert.ok(fields, `${what}: a file can be made`);
  const r = await w.records.judge({ ...fields, sheet: structuredClone(w.state().entities.fighter.sheet), born: { level: w.t.chars.fighter.start.level, how: "typed", by: "self" }, edits: [] });
  assert.deepEqual([r.verdict, r.consistent, r.problems], ["signed-here", true, []], what);
}

// The three ways an action that stopped for dice is finished. Each takes the table from the attack to the foe dead: the d20, then the damage.
const WAYS = {
  "typed faces (roll)": { options: {}, finish: (w) => { w.roll(15); w.roll(6); } },
  "the DM's word on them (diceOk)": { options: { check: "dm" }, finish: (w) => { for (const face of [15, 6]) { w.roll(face); w.act(w.dm, { type: "diceOk", prompt: w.pending.n, take: "accept" }); } } },
  "the clock (a lapse)": { options: {}, finish: (w) => { w.time.pass(60_000); assert.equal(w.pending?.ask?.rollKind, "damage", "the attack's die lapsed and the hit asks"); w.time.pass(60_000); } },
};

for (const [name, way] of Object.entries(WAYS)) {
  test(`an action finished by ${name} is recorded, and undo, redo and rewind take the record with them`, async () => {
    const w = world(way.options);
    await agrees(w, BEFORE, "before the attack");
    w.attack();
    way.finish(w);
    assert.equal(w.pending, undefined);
    assert.equal(w.state().encounter, null, "the last foe is dead and the fight over");
    await agrees(w, DONE, "the fight's XP is on the record");

    // Back, step by step, to before the attack; the level-up from before the dice stays on the record all the way.
    let back = 0;
    w.undo(); back++;
    assert.ok(w.pending, "the undo of the last step gives the question back");
    await agrees(w, BEFORE, "after one undo");
    w.redo();
    await agrees(w, DONE, "after its redo");
    w.undo();
    while (w.pending) { w.undo(); back++; await agrees(w, BEFORE, `after ${back} undos`); }
    for (let i = 0; i < back; i++) w.redo();
    assert.equal(w.pending, undefined);
    await agrees(w, DONE, "redone to the end");

    // The start of the fight, and back again.
    w.rewind("fight");
    await agrees(w, BEFORE, "rewound to the start of the fight");
    w.undo();
    await agrees(w, DONE, "the rewind undone");
  });
}

// Decision 7: a question waiting at the moment of a rewind is withdrawn, and the pinned state has none. An attack that starts its own fight pins the game while its question is still waiting.
test("the start of a fight that a typed die began has no waiting question, and the record is as before it", async () => {
  const w = world({ strike: true });
  w.attack();
  while (w.pending) w.roll(6);
  assert.ok(w.state().encounter, "the attack landed and started the fight");
  w.rewind("fight");
  assert.equal(w.state().encounter, null);
  assert.equal(w.pending, undefined, "the question is withdrawn");
  await agrees(w, BEFORE, "rewound");
  w.attack();   // and the fight fought again asks again
});
