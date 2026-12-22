// KT50 (#2053): what players are told when the DM takes a step back. `history.undo` gives `shown`: the step's line; `UNDO_PLAIN` where players were sent events of the step and its line cannot be
// quoted to them; null where they were sent nothing of it. The client words it (logview.js `undoWords`).
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { createHistory, describeStep, mark, UNDO_PLAIN } from "../src/history.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

// The client's words are read as the browser reads them: beside a copy of the rules as ./shared.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "undo-told-"));
cpSync(join(here, "../src"), join(tmp, "shared"), { recursive: true });
cpSync(join(here, "../../client"), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { lastLineEvent, lastLineOwns, undoWords } = await import(pathToFileURL(join(tmp, "logview.js")));

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const tiles = () => Object.fromEntries(H.range({ q: 0, r: 0 }, 16).map((h) => [H.col(h), { t: "stone" }]));

function table({ save = 40, ask = false } = {}) {
  const s = newGame(8);
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles() }];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "found", fall: 30, dc: { save } }] }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 1 } }, DM));
  if (ask) {
    const e = s.entities.wizard;
    Object.assign(e, { slots: { 1: 4 }, slotsMax: { 1: 4 }, reactionUsed: false, spells: [...(e.spells ?? []), "feather-fall"] });
    ok(apply(s, { type: "reactions", actor: "wizard", set: { "feather-fall": "ask" } }, DM));
  }
  const h = createHistory();
  const send = (action, ctx) => { const before = mark(s), res = ok(apply(s, action, ctx)); h.record(before, s, describeStep(action, res.events, before, s)); return res; };
  return { s, h, send };
}
const walk = { type: "move", actor: "fighter", to: { q: 1, r: 0 } };

test("an undone fall is quoted with its distance, and an undo that came back through history.json says the same", () => {
  const { s, h, send } = table();
  send(walk, PAT);
  const other = createHistory();
  assert.ok(other.restore(JSON.parse(JSON.stringify(h.dump()))));
  const line = `${s.entities.fighter.name} moved and fell 30 ft`;
  assert.equal(other.undo(structuredClone(s)).shown, line);
  assert.equal(h.undo(s).shown, line);
  assert.equal(h.redo(s).shown, line);
});

test("an action undone past a reaction question tells players the line of the step that finished it", () => {
  const { s, h, send } = table({ ask: true });
  send(walk, PAT);
  assert.ok(s.pending);
  send({ type: "react", prompt: s.pending.n, take: null }, DM);
  const out = h.undo(s);
  assert.ok(!s.pending);
  assert.match(out.shown, /moved and fell 30 ft, after a reaction$/);
});

// The question is the only event of a step that asked, and it goes to the player asked alone: the one line the server has for every player is not sent for it (the others were sent nothing).
test("undone while the question waits, no line is sent to the players as one", () => {
  const { s, h, send } = table({ ask: true });
  send(walk, PAT);
  assert.equal(h.undo(s).shown, null);
});

test("a step players were sent nothing of tells them nothing; one they were sent events of, but whose line names what they do not know, is told in plain words", () => {
  const { s, h, send } = table();
  send({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 }, hidden: true }, DM);
  const foe = Object.values(s.entities).find((e) => e.side !== "party").id;
  send({ type: "move", actor: foe, to: { q: 9, r: 0 } }, DM);
  assert.equal(h.undo(s).shown, null, "a hidden creature's move");
  assert.equal(h.undo(s).shown, null, "a hidden creature's coming");
  // What players are sent events of, under a label that may not name what it names: the line is a step that names a hidden creature, or the DM's own.
  send({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 }, hidden: true }, DM);
  const d = describeStep({ type: "setHp", actor: Object.values(s.entities).find((e) => e.side !== "party").id }, [{ type: "time", minutes: 1 }], mark(s), s);
  assert.deepEqual([d.shown, d.heard], [null, true]);
  h.record(mark(s), s, d);
  assert.equal(h.undo(s).shown, UNDO_PLAIN);
});

test("the client's words: the DM's as before, a player's say the DM took it back, and it is the phone's newest last line", () => {
  assert.equal(undoWords({ type: "undone", label: "Jed moved" }, true), "Taken back: Jed moved.");
  assert.equal(undoWords({ type: "undone", label: "Jed moved" }, false), "The DM took back: Jed moved.");
  assert.equal(undoWords({ type: "undone", label: UNDO_PLAIN }, false), "The DM took back the last step.");
  assert.equal(undoWords({ type: "redone", label: "Jed moved" }, true), "Done again: Jed moved.");
  const ev = lastLineEvent({ type: "undone", label: "x" }, false);
  assert.equal(ev.type, "std");
  assert.equal(lastLineOwns({ type: "undone" }, () => false)(ev.id), true);
  assert.equal(lastLineEvent({ type: "undone" }, true).type, "undone");
});
