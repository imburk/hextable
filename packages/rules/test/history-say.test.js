// #1759: a chat line (`say`) is not a step of the game. DM Undo takes back the last real step and leaves the chat.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, moveOptions } from "../src/engine.js";
import * as H from "../src/hex.js";
import { createHistory, describeStep, mark, undoable } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const freeHex = (s, id) => H.parse([...moveOptions(s, s.entities[id])].find(([, v]) => v.canStop)[0]);
// As the server and the solo transport do: record only what is undoable.
function act(s, h, action, ctx = DM) {
  const before = undoable(action) ? mark(s) : null;
  const res = apply(s, action, ctx);
  if (res.ok && before) h.record(before, s, describeStep(action, res.events, before, s));
  return res;
}
const chat = (s) => s.timeline.filter((e) => e.type === "say").map((e) => e.text);

test("say is not undoable; the other talk and steps still are", () => {
  assert.equal(undoable({ type: "say", as: null, text: "hi" }), false);
  assert.equal(undoable({ type: "move", actor: "fighter" }), true);
  assert.equal(undoable({ type: "chronicle", title: "x" }), true);
});

test("undo after a chat line takes back the last game step and leaves the chat", () => {
  const s = newGame(5), h = createHistory();
  const start = JSON.stringify(s.entities);
  assert.ok(act(s, h, { type: "move", actor: "fighter", to: freeHex(s, "fighter") }).ok);
  assert.ok(act(s, h, { type: "say", as: null, text: "brb, kettle" }).ok);
  assert.ok(act(s, h, { type: "say", as: null, text: "back" }).ok);
  assert.equal(h.list().length, 1, "the chat is no step");

  const r = h.undo(s);
  assert.ok(r, "there is a step to take back");
  assert.doesNotMatch(r.label, /out of character|spoke/);
  assert.equal(JSON.stringify(s.entities), start, "the move is taken back");
  assert.deepEqual(chat(s), ["brb, kettle", "back"], "the chat stays");
  assert.equal(h.undo(s), null, "nothing more to take back");

  h.redo(s);
  assert.notEqual(JSON.stringify(s.entities), start, "the move is made again");
  assert.deepEqual(chat(s), ["brb, kettle", "back"], "and the chat is not doubled or lost");
});

test("a chat line between two steps: undo takes the later step first, then the earlier, chat stays", () => {
  const s = newGame(7), h = createHistory();
  const types = JSON.stringify(s.timeline.map((e) => e.type));
  act(s, h, { type: "advanceTime", minutes: 10 });
  act(s, h, { type: "say", as: null, text: "one" });
  act(s, h, { type: "chronicle", title: "Second" });
  act(s, h, { type: "say", as: null, text: "two" });
  assert.equal(h.list().length, 2);
  const clock = JSON.stringify(s.clock);
  h.undo(s);
  assert.equal(JSON.stringify(s.clock), clock, "the later step was taken back first");
  h.undo(s);
  assert.notEqual(JSON.stringify(s.clock), clock);
  assert.deepEqual(chat(s), ["one", "two"]);
  assert.equal(JSON.stringify(s.timeline.filter((e) => e.type !== "say").map((e) => e.type)), types, "both steps' own entries are gone");
});

test("a rejected say changes nothing and is no step", () => {
  const s = newGame(5), h = createHistory();
  act(s, h, { type: "advanceTime", minutes: 5 });
  const whole = JSON.stringify(s);
  const res = act(s, h, { type: "say", as: null, text: "   " });
  assert.equal(res.ok, false);
  assert.equal(JSON.stringify(s), whole);
  assert.equal(h.list().length, 1);
});

test("a history saved before, with a chat step in it, still loads and undoes", () => {
  const s = newGame(5), h = createHistory();
  // How an older server recorded a line: as a step.
  const before = mark(s);
  const res = apply(s, { type: "say", as: null, text: "old line" }, DM);
  assert.ok(res.ok);
  h.record(before, s, describeStep({ type: "say", as: null, text: "old line" }, res.events, before, s));
  assert.deepEqual(h.list(), ["Something was said out of character"]);
  const dump = JSON.parse(JSON.stringify(h.dump()));
  const back = createHistory();
  assert.equal(back.restore(dump), true);
  assert.deepEqual(back.list(), ["Something was said out of character"]);
  assert.ok(back.undo(s), "an old chat step undoes as it did");
  assert.deepEqual(chat(s), []);
  assert.ok(back.redo(s));
  assert.deepEqual(chat(s), ["old line"]);
});
