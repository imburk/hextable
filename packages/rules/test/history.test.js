import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { ACTION_TYPES, apply, current, moveOptions } from "../src/engine.js";
import * as H from "../src/hex.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const bytes = (s) => JSON.stringify(s);

// Take an action and record it, as the server and the solo transport do.
function act(s, h, action, ctx = DM) {
  const before = mark(s);
  const res = apply(s, action, ctx);
  assert.ok(res.ok, `${action.type}: ${res.error}`);
  h.record(before, s, describeStep(action, res.events, before, s));
  return res;
}
const freeHex = (s, id) => H.parse([...moveOptions(s, s.entities[id])].find(([, v]) => v.canStop)[0]);
// The fighter beside the first goblin, with no fight starting on its own.
function besideGoblin(s, h) {
  act(s, h, { type: "setting", key: "autoEngage", value: false });
  const g = s.entities.m1.pos;
  const spot = H.neighbors(g).find((n) => apply(structuredClone(s), { type: "place", actor: "fighter", to: n }, DM).ok);
  act(s, h, { type: "place", actor: "fighter", to: spot });
}

test("undo then redo gives back byte-identical states, dice seed, clock and timeline included", () => {
  const s = newGame(5), h = createHistory();
  const start = bytes(s);
  act(s, h, { type: "move", actor: "fighter", to: freeHex(s, "fighter") });
  act(s, h, { type: "advanceTime", minutes: 10 });
  act(s, h, { type: "chronicle", title: "The party sets out" });
  besideGoblin(s, h);
  act(s, h, { type: "attack", actor: "fighter", target: "m1", attack: "longsword" });
  const end = bytes(s);
  assert.notEqual(end, start);

  const n = h.list().length;
  for (let i = 0; i < n; i++) assert.ok(h.undo(s));
  assert.equal(bytes(s), start);
  assert.equal(h.undo(s), null);
  assert.deepEqual(h.list(), []);
  for (let i = 0; i < n; i++) assert.ok(h.redo(s));
  assert.equal(bytes(s), end);
  assert.equal(h.redo(s), null);
});

test("the dice seed comes back: the same action taken again rolls the same, and redo is identical", () => {
  const s = newGame(9), h = createHistory();
  besideGoblin(s, h);
  const swing = { type: "attack", actor: "fighter", target: "m1", attack: "longsword" };
  const first = act(s, h, swing).events, after = bytes(s);
  const rng = s.rng;

  const { label } = h.undo(s);
  assert.equal(label, `${s.entities.fighter.name} attacked ${s.entities.m1.name}`);
  assert.notEqual(s.rng, rng);
  h.redo(s);
  assert.equal(bytes(s), after, "redo does not re-roll");

  h.undo(s);
  const again = act(s, h, swing).events;
  assert.deepEqual(again, first);
  assert.equal(bytes(s), after);
});

test("a whole fight played by the AI can be undone back to the start and redone to the end", () => {
  const s = newGame(3), h = createHistory({ limit: 10000, maxBytes: Infinity });
  const start = bytes(s);
  act(s, h, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 });
  for (let i = 0; i < 400 && s.encounter; i++) {
    const id = current(s), action = aiStep(s, id) ?? { type: "endTurn", actor: id };
    const before = mark(s);
    let res = apply(s, action, DM), done = action;
    if (!res.ok) { done = { type: "endTurn", actor: id }; res = apply(s, done, DM); }
    h.record(before, s, describeStep(done, res.events, before, s));
  }
  const end = bytes(s), n = h.list().length;
  assert.ok(n > 10);
  while (h.undo(s));
  assert.equal(bytes(s), start);
  assert.equal(h.listRedo().length, n);
  while (h.redo(s));
  assert.equal(bytes(s), end);
});

test("the oldest step is dropped past the limit, and a new action clears what could be redone", () => {
  const s = newGame(5), h = createHistory({ limit: 3 });
  for (const m of [10, 20, 30, 40, 50]) act(s, h, { type: "advanceTime", minutes: m });
  assert.deepEqual(h.list(), ["50 minutes passed", "40 minutes passed", "30 minutes passed"]);
  const clock = s.clock;
  while (h.undo(s));
  assert.equal(s.clock, clock - 120, "only the last three came back");
  assert.equal(h.listRedo().length, 3);
  h.redo(s);
  act(s, h, { type: "rest" });
  assert.deepEqual(h.listRedo(), []);
  assert.deepEqual(h.list(), ["The long rest", "30 minutes passed"]);
});

test("a byte budget also drops the oldest steps", () => {
  const s = newGame(5), h = createHistory({ maxBytes: 2000 });
  for (let i = 0; i < 20; i++) act(s, h, { type: "chronicle", title: `Entry ${i} ${"x".repeat(60)}` });
  assert.ok(h.bytes <= 2000);
  assert.ok(h.list().length < 20 && h.list().length > 0);
  assert.match(h.list()[0], /Entry 19/);
});

test("undo takes back the timeline entries the action added, and nothing else", () => {
  const s = newGame(5), h = createHistory();
  const n = s.timeline.length;
  act(s, h, { type: "advanceTime", minutes: 60 });
  assert.equal(s.timeline.length, n + 1);
  // A seat changes hands in between: not undoable, and not taken back by undoing something else.
  apply(s, { type: "claim", entity: "rogue", user: "u1", userName: "Pat" }, DM);
  h.undo(s);
  assert.equal(s.timeline.length, n + 1);
  assert.equal(s.timeline.at(-1).type, "claimed");
  assert.equal(s.entities.rogue.owner, "u1");
  h.redo(s);
  assert.deepEqual(s.timeline.slice(-2).map((e) => e.type), ["time", "claimed"]);
});

test("steps are named in plain words; players are told only of steps they could see", () => {
  const s = newGame(5), h = createHistory();
  const names = () => h.list()[0];
  act(s, h, { type: "move", actor: "fighter", to: freeHex(s, "fighter") });
  assert.equal(names(), `${s.entities.fighter.name} moved`);
  act(s, h, { type: "mapEdit", ops: [{ op: "tile", level: "ground", at: { q: 0, r: 0 }, tile: { t: "stone" } }] });
  assert.equal(names(), "The map was edited");

  const step = (action) => { const before = mark(s), res = apply(s, action, DM); assert.ok(res.ok, res.error); return describeStep(action, res.events, before, s); };
  const spot = H.range({ q: 0, r: 0 }, 3).find((x) => apply(structuredClone(s), { type: "spawn", monster: "wolf", at: x }, DM).ok);
  const hidden = step({ type: "spawn", monster: "wolf", at: spot, hidden: true, name: "Greyjaw" });
  assert.deepEqual(hidden, { label: "Greyjaw was added", shown: null });
  const seen = step({ type: "advanceTime", minutes: 10 });
  assert.deepEqual(seen, { label: "10 minutes passed", shown: "10 minutes passed" });
});

test("every action the engine handles has a label of its own", () => {
  assert.ok(ACTION_TYPES.length > 40 && ACTION_TYPES.includes("follow") && ACTION_TYPES.includes("showHandout"), "the handler table is enumerated");
  const s = newGame(5);
  for (const type of ACTION_TYPES) {
    const action = { type, actor: "fighter", target: "rogue", entity: "cleric", leader: "rogue", action: "x", minutes: 5, title: "t", handout: "h1", item: "torch" };
    const { label } = describeStep(action, [], mark(s), s);
    assert.ok(label && !/\(an action\)/.test(label), `${type} falls through to the generic label: "${label}"`);
  }
  assert.match(describeStep({ type: "nonsense" }, [], mark(s), s).label, /\(an action\)/, "an unknown type still gets the generic one");
});

test("following, marching, handouts, notes and monster actions read in plain words", () => {
  const s = newGame(5);
  const label = (action, ctx = DM) => { const before = mark(s), res = apply(s, action, ctx); assert.ok(res.ok, res.error); return describeStep(action, res.events, before, s); };
  const { name: pip } = s.entities.rogue, { name: brenna } = s.entities.fighter;
  assert.equal(label({ type: "follow", actor: "rogue", leader: "fighter" }).label, `${pip} started following ${brenna}`);
  assert.equal(label({ type: "follow", actor: "rogue", leader: null }).label, `${pip} stopped following`);
  assert.equal(label({ type: "partyFollow", leader: "fighter" }).label, `The party fell in behind ${brenna}`);
  assert.equal(label({ type: "marchingOrder", order: ["rogue", "fighter"] }).label, "The marching order was set");
  assert.equal(label({ type: "handout", handout: { title: "The rune wall", text: "Speak" } }).label, "A handout was made");
  assert.equal(label({ type: "handout", handout: { id: "h1", text: "Speak, friend" } }).label, "A handout was changed");
  assert.equal(label({ type: "showHandout", handout: "h1", to: "all" }).label, "A handout was shown");
  assert.equal(label({ type: "hideHandout", handout: "h1" }).label, "A handout was taken back");
  assert.equal(label({ type: "note", to: "pat", text: "Psst" }).label, "A note was sent");
  assert.equal(label({ type: "removeHandout", handout: "h1" }).label, "A handout was removed");
  const wolf = Object.values(s.entities).find((e) => e.tpl === "wolf");
  const near = H.neighbors(s.entities.fighter.pos).find((n) => apply(structuredClone(s), { type: "place", actor: wolf.id, to: n }, DM).ok);
  assert.ok(apply(s, { type: "place", actor: wolf.id, to: near }, DM).ok);
  assert.equal(label({ type: "act", actor: wolf.id, action: "bite", target: "fighter" }).label.replace(wolf.name, "Wolf"), "Wolf used Bite");
});

// ---------- pins and rewind (docs/specs/table-ui.md, Decision 1, E2) ----------
function tracked(s, h, action) {
  const before = mark(s);
  const res = apply(s, action, DM);
  assert.ok(res.ok, `${action.type}: ${res.error}`);
  h.record(before, s, describeStep(action, res.events, before, s));
  h.track(action, res.events, before, s);
  return res;
}

test("pins: a fight pins the state before it, a rest the state after it, a new map drops both", () => {
  const s = newGame(9), h = createHistory();
  assert.deepEqual(h.pins(), { fight: false, rest: false });
  tracked(s, h, { type: "rest" });
  const rested = JSON.stringify({ ...s, timeline: null });
  assert.deepEqual(h.pins(), { fight: false, rest: true });
  const beforeFight = JSON.stringify({ ...s, timeline: null });
  tracked(s, h, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 });
  assert.deepEqual(h.pins(), { fight: true, rest: true });
  assert.equal(h.dump().v, 2);
  assert.equal(JSON.stringify(h.dump().pins.fight.tree), beforeFight);
  assert.equal(JSON.stringify(h.dump().pins.rest.tree), rested);
  tracked(s, h, { type: "endEncounter" });
  tracked(s, h, { type: "shortRest" });
  assert.deepEqual(h.pins(), { fight: false, rest: true }, "a rest drops the fight pin");
  tracked(s, h, { type: "loadMap", map: s.map });
  assert.deepEqual(h.pins(), { fight: false, rest: false });
});

test("pins count in the byte budget and are never trimmed to make room; steps are", () => {
  const s = newGame(9), size = JSON.stringify({ ...s, timeline: null }).length;
  const h = createHistory({ maxBytes: size + 2000 });
  tracked(s, h, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 });
  for (let i = 0; i < 20 && s.encounter; i++) tracked(s, h, { type: "endTurn", actor: current(s) });
  assert.ok(h.bytes >= size);
  assert.equal(h.pins().fight, true);
  assert.ok(h.list().length < 21, "steps went first");
});

test("rewind: one undoable step; the dice and the id counter go on; undo and redo are exact", () => {
  const s = newGame(9), h = createHistory();
  const before = JSON.stringify({ ...s, timeline: null, rng: null, seq: null, fightSeq: null });
  tracked(s, h, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 });
  for (let i = 0; i < 12 && s.encounter; i++) tracked(s, h, aiStep(s, current(s)) ?? { type: "endTurn", actor: current(s) });
  const lost = JSON.stringify(s), rng = s.rng, seq = s.seq, fights = s.fightSeq;
  const r = h.rewind(s, "fight");
  assert.equal(r.label, "The table went back to the start of the fight");
  assert.equal(JSON.stringify({ ...s, timeline: null, rng: null, seq: null, fightSeq: null }), before);
  assert.deepEqual([s.rng, s.seq, s.fightSeq], [rng, seq, fights]);      // the fight counter goes on too (#630)
  const after = JSON.stringify(s);
  assert.equal(h.list()[0], r.label);
  h.undo(s);
  assert.equal(JSON.stringify(s), lost);
  h.redo(s);
  assert.equal(JSON.stringify(s), after);
  assert.equal(h.rewind(s, "rest"), null, "no rest pin");
});

test("a history dump keeps its pins; one from before pins (v 1) loads with none; a damaged pin is refused", () => {
  const s = newGame(9), h = createHistory();
  tracked(s, h, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 });
  const d = JSON.parse(JSON.stringify(h.dump()));
  const back = createHistory();
  assert.equal(back.restore(d), true);
  assert.deepEqual(back.pins(), { fight: true, rest: false });
  assert.equal(back.restore({ v: 1, undos: d.undos, redos: d.redos }), true);
  assert.deepEqual(back.pins(), { fight: false, rest: false });
  assert.equal(back.list().length, 1);
  assert.equal(back.restore({ ...d, pins: { fight: { tree: { entities: {} }, tl: 0 } } }), false);
  assert.deepEqual(back.pins(), { fight: false, rest: false });
});

// DEBT T340 (#1606): the to-do tray is put back by card (op `k`); a step with it survives a dump, and a damaged one is refused.
test("a step that changed the to-do tray survives a dump and restore; a damaged tray op is refused", () => {
  const s = newGame(5), h = createHistory();
  const before = mark(s);
  s.todo = { n: 1, cards: [{ n: 1, up: 1, t: 0, kind: "manual", actor: null, name: "A", text: "a", ids: [] }] };
  h.record(before, s, "made a card");
  const d = JSON.parse(JSON.stringify(h.dump()));
  assert.ok(d.undos[0].ops.some((o) => o.k && o.p.join() === "todo"));
  const back = createHistory();
  assert.equal(back.restore(d), true);
  const r = JSON.parse(JSON.stringify(s)), had = bytes(newGame(5));
  back.undo(r);
  assert.equal(bytes(r), had);
  for (const bad of [{ p: ["todo", "cards"], k: { from: [], to: null } }, { p: ["todo"], k: { from: ["1"], to: null } }, { p: ["todo"], k: { from: [], to: 3 } }, { p: ["todo"], k: null }]) {
    const x = JSON.parse(JSON.stringify(d));
    x.undos[0].ops.push(bad);
    assert.equal(createHistory().restore(x), false, JSON.stringify(bad));
  }
});

// #1614 (DEBT T354): shaking a creature awake (`use` with `shake`) is named in the history, not "used something"; a plain `use` keeps its old words.
test("a shake reads 'shook <name> awake', for the table too when it knows both", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "fighter", to: { q: -1, r: 0 } }, DM);
  Object.assign(s.entities.wizard, { hp: 900, maxHp: 900, ac: 0, saveBonus: { con: -100 } });
  const m = s.entities[apply(s, { type: "spawn", monster: "pseudodragon", at: { q: 1, r: 0 } }, DM).events[0].id];
  Object.assign(m, { hp: 900, maxHp: 900 });
  assert.ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM).ok);
  for (let i = 0; i < 40 && current(s) !== m.id; i++) apply(s, { type: "endTurn", actor: current(s) }, DM);
  assert.ok(apply(s, { type: "act", actor: m.id, action: "sting", target: "wizard" }, DM).ok);
  for (let i = 0; i < 40 && current(s) !== "fighter"; i++) apply(s, { type: "endTurn", actor: current(s) }, DM);
  const action = { type: "use", actor: "fighter", shake: "wizard" }, before = mark(s), res = apply(s, action, DM);
  assert.ok(res.ok, res.error);
  const step = describeStep(action, res.events, before, s);
  assert.equal(step.label, `${s.entities.fighter.name} shook ${s.entities.wizard.name} awake`);
  assert.equal(step.shown, step.label, "players are told: both are in the party and seen");
  assert.doesNotMatch(step.label, /used something/);
  assert.equal(describeStep({ type: "use", actor: "fighter", object: "x", verb: "open" }, [], mark(s), s).label, `${s.entities.fighter.name} used something`);
});
