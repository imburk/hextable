// The DM's notebook, "My notes" (#2333): one action, `notebook`, for the DM alone; nothing of it for players.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { NOTEBOOK_LIMITS } from "../src/handouts.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const note = (s, a, ctx = DM) => apply(s, { type: "notebook", ...a }, ctx);
const refused = (s, a, words, ctx = DM) => {
  const before = JSON.stringify(s), r = note(s, a, ctx);
  assert.equal(r.ok, false);
  assert.match(r.error, words);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
};

test("add, edit and delete; a game without notes has no field and takes the first one", () => {
  const s = newGame(5);
  assert.equal(s.notebook, undefined);
  assert.deepEqual(ok(note(s, { op: "add", title: "  Ambush  ", text: "Three goblins by the well." })).events, [], "no event: nothing for the record");
  ok(note(s, { op: "add", title: "Names" }));
  assert.deepEqual(s.notebook, [{ id: "n1", title: "Ambush", text: "Three goblins by the well." }, { id: "n2", title: "Names" }]);
  ok(note(s, { op: "edit", id: "n1", title: "The ambush" }));
  assert.deepEqual(s.notebook[0], { id: "n1", title: "The ambush", text: "Three goblins by the well." }, "an edit keeps what it does not say");
  ok(note(s, { op: "edit", id: "n1", text: "" }));
  assert.deepEqual(s.notebook[0], { id: "n1", title: "The ambush" });
  ok(note(s, { op: "delete", id: "n1" }));
  assert.deepEqual(s.notebook, [{ id: "n2", title: "Names" }]);
});

test("refused: a player, a bad op, no such note, no title, too long, too many", () => {
  const s = newGame(5);
  ok(note(s, { op: "add", title: "Mine" }));
  for (const a of [{ op: "add", title: "x" }, { op: "edit", id: "n1", title: "x" }, { op: "delete", id: "n1" }, { op: "delete", id: "n9" }]) refused(s, a, /Only the DM/, PAT);
  refused(s, { op: "burn", id: "n1" }, /add, edit or delete/);
  refused(s, { op: "edit", id: "n9", title: "x" }, /No such note/);
  refused(s, { op: "delete" }, /No such note/);
  refused(s, { op: "add", title: "   " }, /title/);
  refused(s, { op: "edit", id: "n1", title: "" }, /title/);
  refused(s, { op: "add", title: "t".repeat(NOTEBOOK_LIMITS.title + 1) }, /at most 80/);
  refused(s, { op: "add", title: "t", text: "x".repeat(NOTEBOOK_LIMITS.text + 1) }, /at most 2000/);
  s.notebook = Array.from({ length: NOTEBOOK_LIMITS.notes }, (_, i) => ({ id: `n${i + 1}`, title: "t" }));
  refused(s, { op: "add", title: "one more" }, /at most 100 notes/);
  ok(note(s, { op: "edit", id: "n3", title: "still editable" }));
});

test("a player is sent nothing of the notes, and an Undo of one tells them nothing", () => {
  const s = newGame(5), h = createHistory();
  const plain = JSON.stringify(view(s, PAT));
  const step = (a) => {
    const before = mark(s), action = { type: "notebook", ...a }, r = ok(apply(s, action, DM));
    assert.deepEqual(viewEvents(r.events, s, PAT), []);
    h.record(before, s, describeStep(action, r.events, before, s));
    assert.equal(JSON.stringify(view(s, PAT)), plain);
  };
  step({ op: "add", title: "CANARY", text: "CANARY words" });
  step({ op: "edit", id: "n1", title: "CANARY two" });
  step({ op: "delete", id: "n1" });
  assert.deepEqual(h.list(), ["A note of yours was deleted", "A note of yours was changed", "A note of yours was written"]);
  let back = h.undo(s);
  assert.equal(back.shown, null);
  assert.deepEqual(s.notebook, [{ id: "n1", title: "CANARY two", text: "CANARY words" }]);
  h.undo(s); h.undo(s);
  assert.equal(s.notebook, undefined, "undone to a game with no notes");
  back = h.redo(s);
  assert.equal(back.shown, null);
  assert.deepEqual(s.notebook, [{ id: "n1", title: "CANARY", text: "CANARY words" }]);
});

test("going back to the last rest keeps the notes as they are now", () => {
  const s = newGame(5), h = createHistory();
  const step = (action) => {
    const before = mark(s), r = ok(apply(s, action, DM));
    h.record(before, s, describeStep(action, r.events, before, s));
    h.track(action, r.events, before, s);
  };
  step({ type: "rest" });
  step({ type: "notebook", op: "add", title: "Written after the rest" });
  step({ type: "advanceTime", minutes: 30 });
  assert.ok(h.rewind(s, "rest"));
  assert.deepEqual(s.notebook, [{ id: "n1", title: "Written after the rest" }]);
});

test("written while a player's question waits: the question stands, the answer works, and the action run again neither loses nor doubles a note", () => {
  const s = newGame(5), h = createHistory();
  s.entities.fighter.owner = "pat";
  s.entities.fighter.inspired = true;
  const step = (action, ctx = DM) => {
    const before = mark(s), r = ok(apply(s, action, ctx));
    h.record(before, s, describeStep(action, r.events, before, s));
    return r;
  };
  step({ type: "notebook", op: "add", title: "Before" });
  step({ type: "save", who: "fighter", ability: "dex", dc: 40 });
  const asked = JSON.stringify(s.pending);
  assert.ok(s.pending, "Pat is asked about Heroic Inspiration");
  step({ type: "notebook", op: "add", title: "While" });
  step({ type: "notebook", op: "add", title: "Gone" });
  step({ type: "notebook", op: "edit", id: "n2", title: "While, changed" });
  step({ type: "notebook", op: "delete", id: "n3" });
  assert.equal(JSON.stringify(s.pending), asked, "the question still waits");
  const kept = [{ id: "n1", title: "Before" }, { id: "n2", title: "While, changed" }];
  const r = step({ type: "react", prompt: s.pending.n, take: null }, PAT);
  assert.equal(s.pending, undefined);
  assert.ok(r.events.some((e) => e.type === "save"), "the save was made");
  assert.deepEqual(s.notebook, kept);
  // One Undo of the answered action takes the whole action back; the notes written while it waited stay, also past the next action.
  h.undo(s);
  assert.equal(s.pending, undefined);
  assert.equal(s.entities.fighter.inspired, true);
  assert.deepEqual(s.notebook, kept);
  step({ type: "advanceTime", minutes: 5 });
  assert.deepEqual(h.listRedo(), []);
  assert.deepEqual(s.notebook, kept);
});

test("written while the window for legendary actions is open: the window stands and closes as before", () => {
  const s = newGame(5);
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "setting", key: "legendaryWindows", value: true }, DM));
  const f = s.entities.fighter.pos;
  ok(apply(s, { type: "spawn", monster: "adult-green-dragon", at: { q: f.q + 3, r: f.r } }, DM));
  ok(apply(s, { type: "startEncounter", center: f }, DM));
  for (let i = 0; i < 4 && !s.encounter.between; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const window = JSON.stringify(s.encounter.between);
  assert.ok(s.encounter.between);
  ok(note(s, { op: "add", title: "Between turns" }));
  ok(note(s, { op: "edit", id: "n1", text: "Breath next" }));
  assert.equal(JSON.stringify(s.encounter.between), window);
  ok(apply(s, { type: "legendary", actor: s.encounter.between.offered[0], skip: true }, DM));
  assert.equal(s.encounter.between, undefined);
  assert.deepEqual(s.notebook, [{ id: "n1", title: "Between turns", text: "Breath next" }]);
});

test("Undo and Redo across notes and an answered question: no note is doubled, lost or brought back", () => {
  const s = newGame(5), h = createHistory();
  s.entities.fighter.owner = "pat";
  s.entities.fighter.inspired = true;
  const step = (action, ctx = DM) => {
    const before = mark(s), r = ok(apply(s, action, ctx));
    h.record(before, s, describeStep(action, r.events, before, s));
  };
  const titles = () => (s.notebook ?? []).map((n) => n.title).join();
  step({ type: "save", who: "fighter", ability: "dex", dc: 40 });
  step({ type: "notebook", op: "add", title: "a" });          // the table's first note, written while the question waits
  step({ type: "notebook", op: "add", title: "b" });
  step({ type: "notebook", op: "delete", id: "n1" });
  step({ type: "react", prompt: s.pending.n, take: null }, PAT);
  h.undo(s);
  assert.equal(titles(), "b");
  assert.ok(h.redo(s) && s.pending, "the question is asked again");
  assert.ok(h.redo(s) && !s.pending, "and answered again");
  assert.equal(h.redo(s), null);
  assert.equal(titles(), "b");
  h.undo(s);
  assert.equal(titles(), "b");
  // The notes are the next things taken back, newest first, and each comes back once.
  const seen = [];
  while (h.undo(s)) seen.push(titles());
  assert.deepEqual(seen, ["a,b", "a", ""]);
  assert.equal(s.notebook, undefined);
  const again = [];
  while (h.redo(s)) again.push(titles());
  assert.deepEqual(again.slice(0, 3), ["a", "a,b", "b"]);
  assert.ok(again.slice(3).every((x) => x === "b"), again.join(" / "));
});

test("a note stays through an Undo that puts the order of the game's keys back", () => {
  const h = createHistory(), s = { a: 1, b: 2, timeline: [] };
  const step = (change) => { const before = mark(s); change(); h.record(before, s, "step"); };
  step(() => { delete s.a; s.a = 1; s.pending = { n: 1 }; });       // asks, and reorders
  step(() => { s.notebook = [{ id: "n1", title: "a" }]; });
  step(() => { delete s.pending; s.b = 3; });                        // the answer
  h.undo(s);
  assert.deepEqual(Object.keys(s), ["a", "b", "timeline", "notebook"]);
  assert.equal(s.b, 2);
});
