// #2242: a creature remade from its sheet (a level, an item) holds `ownerName: undefined`. A step that put such a field back was written as
// `v: undefined`, which JSON drops, and the whole saved history was then refused. Everything here goes through JSON, as a saved file does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const bytes = (s) => JSON.stringify(s);
const json = (x) => JSON.parse(JSON.stringify(x));
// Take an action, record it and let the pins follow, as the server does.
function act(s, h, action) {
  const before = mark(s);
  const res = apply(s, action, DM);
  assert.ok(res.ok, `${action.type}: ${res.error}`);
  h.record(before, s, describeStep(action, res.events, before, s));
  h.track(action, res.events, before, s);
}
// The history as it is after being written to its file and read back.
function reread(h) {
  const back = createHistory();
  assert.equal(back.restore(json(h.dump())), true, "the file is read back");
  assert.deepEqual([back.list(), back.listRedo(), back.pins()], [h.list(), h.listRedo(), h.pins()]);
  return back;
}
const ring = { type: "give", actor: "fighter", item: "ring-of-protection" };
const levelUp = (s) => ({ type: "levelUp", actor: "fighter", sheet: { ...structuredClone(s.entities.fighter.sheet), level: s.entities.fighter.sheet.level + 1 } });

for (const [name, remake] of [["the giving of an item", () => ring], ["a level-up", levelUp]]) {
  test(`${name}, undone, survives the file: redo and undo again give back the same bytes`, () => {
    const s = newGame(5);
    let h = createHistory();
    act(s, h, { type: "chronicle", title: "One" });
    const before = bytes(s);
    act(s, h, remake(s));
    const after = bytes(s);
    h.undo(s);
    assert.equal(bytes(s), before);
    // The table is read in again: the game from its own file, the history from the one beside it.
    let t = json(s);
    h = reread(h);
    assert.ok(h.redo(t));
    assert.equal(bytes(t), after);
    t = json(t);
    h = reread(h);
    assert.ok(h.undo(t));
    assert.equal(bytes(t), before);
    assert.ok(h.undo(t), "the step before it is still there");
  });
}

test("a rewind to a pin, written while a remade creature was in the game, survives the file and is undone", () => {
  for (const kind of ["fight", "rest"]) {
    const s = newGame(9);
    let h = createHistory();
    act(s, h, kind === "fight" ? { type: "startEncounter", center: s.entities.m1.pos, radius: 30 } : { type: "rest" });
    act(s, h, ring);
    const before = bytes(s);
    assert.ok(h.rewind(s, kind), kind);
    const rewound = bytes(s);
    let t = json(s);
    h = reread(h);
    assert.ok(h.undo(t));
    assert.equal(bytes(t), before, kind);
    t = json(t);
    h = reread(h);
    assert.ok(h.redo(t));
    assert.equal(bytes(t), rewound, kind);
    // And a pin taken with the remade creature in it is gone back to after a read.
    h = reread(h);
    assert.ok(h.rewind(t, kind), kind);
    reread(h);
  }
});

// A file written before the fix: the step holds `{ p }` alone where `v: undefined` was dropped.
function oldFile() {
  const s = newGame(5), h = createHistory();
  const before = bytes(s);
  act(s, h, ring);
  const after = bytes(s);
  h.undo(s);
  const file = json(h.dump());
  const gone = file.redos[0].ops.filter((o) => o.d === 1 && o.p.at(-1) === "ownerName");
  assert.equal(gone.length, 1, "the step says the field was not there");
  delete gone[0].d;
  return { file, op: file.redos[0].ops.indexOf(gone[0]), state: json(s), before, after };
}

test("an old file with the dropped key is read as the field not being there", () => {
  const { file, state, before, after } = oldFile();
  const h = createHistory();
  assert.equal(h.restore(file), true);
  assert.ok(h.redo(state));
  assert.equal(bytes(state), after);
  assert.ok(h.undo(state));
  assert.equal(bytes(state), before);
  reread(h);      // and it is written whole from now on
});

test("nothing else is mended: a damaged step is still refused, and the history with it", () => {
  const { file, op } = oldFile();
  const path = file.redos[0].ops[op].p;
  for (const bad of [{ p: [] }, { p: ["entities", 0] }, { p: "entities" }, { p: ["__proto__", "x"] }, { p: path, x: 1 }, { p: ["todo"], had: [] }, { p: ["offers"], u: "pat" }, { p: ["entities"], k: null }, { v: 1 }, {}, null]) {
    const x = structuredClone(file);
    x.redos[0].ops[op] = bad;
    assert.equal(createHistory().restore(x), false, JSON.stringify(bad));
  }
});
