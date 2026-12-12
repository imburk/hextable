// #1685: Compulsion. Every creature of the caster's choice, the Bonus Action direction, the walk on each target's next turn by the safest route, and the repeated save after it.
// Built to docs/specs/rules-expansion.md, "Build notes: #1685". Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const def = SPELLS.compulsion.def;
const lint = (d) => lintEntry("spells", d, { strict: false });
const SPOTS = { wizard: [-6, 3], fighter: [-6, 0], rogue: [-6, -3], cleric: [0, 0] };
const FAIL = -20, PASS = 40;                         // a Wisdom score that always fails the save, and one that always passes it
function field(grid = "hex") {
  const s = newGame(5, { grid });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries(SPOTS)) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.cleric.spells.push("compulsion"); s.entities.wizard.spells.push("moonbeam");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const spawn = (s, q, r, wis = FAIL, monster = "goblin-warrior") => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.wis = wis; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
const turnOf = (s, id, events = []) => { for (let i = 0; i < 40 && current(s) !== id; i++) events.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events); assert.equal(current(s), id); return events; };
const at = (e) => ({ q: e.pos.q, r: e.pos.r });
const told = (events) => events.filter((e) => e.type === "manual" && e.name === "Compulsion" && e.partial).map((e) => e.text).join(" | ");
const EAST = { q: 5, r: 0 };
const compel = (s, ids, slot = 4) => ok(apply(s, { type: "cast", actor: "cleric", spell: "compulsion", targets: ids, slot }, DM)).events;
const fxOf = (s) => s.effects.find((x) => x.spell === "compulsion");
const direct = (s, hex = EAST, actor = "cleric") => ok(apply(s, { type: "again", actor, effect: fxOf(s).id, hex }, DM)).events;
const held = (s, id) => fxOf(s)?.parts.some((p) => p.target === id && !p.ended && p.cond === "charmed");
// Three goblins within 30 feet of the cleric, the first two failing their saves and the third passing; the cleric to act.
function scene({ grid = "hex", wis = [FAIL, FAIL, PASS], spots = [[2, 0], [2, 2], [3, -3]], edit } = {}) {
  const s = field(grid), gs = wis.map((w, i) => spawn(s, spots[i][0], spots[i][1], w));
  edit?.(s, gs);
  fight(s); turnOf(s, "cleric");
  return { s, gs };
}

test("the entry: auto, every chosen creature up to twenty, the order and the save after the move are data, and the linter and reader agree", () => {
  assert.equal(def.tier, "auto");
  assert.deepEqual(def.target, { creature: { count: 20, see: true } });
  assert.deepEqual(def.again, { time: "bonus", direct: true });
  assert.deepEqual(def.effects[0].onFail[0].ends, { on: "save", save: "wis", at: "moved" });
  assert.deepEqual(lint(def), []);
  const read = JSON.stringify(readEntry("spell", def, {}));
  assert.match(read, /name a horizontal direction/);
  assert.match(read, /after it has moved the way the caster directed/);
});

test("the linter holds the order and the ending to what they are", () => {
  assert.match(lint({ ...def, again: { time: "action", direct: true } }).join(), /`again.direct` is true, a Bonus Action/);
  assert.match(lint({ ...def, again: { time: "bonus", direct: true, move: 10 } }).join(), /stands alone/);
  assert.match(lint({ ...def, again: undefined }).join(), /`ends.at: "moved"`/);
  assert.match(lint({ ...def, concentration: false, duration: "1 minute" }).join(), /Concentration/);
  assert.match(lint({ ...def, effects: [{ save: "wis", onFail: [{ condition: "charmed" }] }] }).join(), /`again.direct` is for a Concentration spell/);
  assert.match(lint({ ...def, effects: [{ save: "wis", onFail: [{ condition: "charmed", ends: { on: "save", save: "wis", at: "moved", orDamaged: true } }] }] }).join(), /`ends.at: "moved"`/);
  assert.match(lint({ ...def, again: { time: "bonus", direct: 1 } }).join(), /`again.direct` is true/);
});

test("three foes, two fail: both are charmed and the one that saved is not", () => {
  const { s, gs } = scene();
  const ev = compel(s, gs.map((g) => g.id));
  assert.deepEqual(gs.map((g) => !!g.cond.charmed), [true, true, false]);
  assert.equal(ev.filter((e) => e.type === "save").length, 3, "every chosen creature saves");
  assert.equal(s.encounter.budget.action, 0);
});

test("the Bonus Action order: each charmed foe walks the full way that way on its turn, and then saves; a success frees that one alone", () => {
  for (const grid of ["hex", "square"]) {
    const { s, gs } = scene({ grid, wis: [FAIL, FAIL, PASS] });
    compel(s, gs.map((g) => g.id));
    const before = s.encounter.budget.bonus;
    const ev = direct(s);
    assert.equal(s.encounter.budget.bonus, before - 1, `${grid}: a Bonus Action`);
    assert.ok(!ev.some((e) => e.type === "moved"), "naming the way moves nobody");
    // The first charmed foe: 30 feet of Speed, six steps due east, and a save after.
    const [a, b] = gs, start = at(a);
    const turn = turnOf(s, a.id);
    assert.deepEqual(at(a), { q: start.q + 6, r: start.r }, `${grid}: six steps east`);
    assert.equal(s.encounter.budget.move, 0, "all of its movement");
    const mv = turn.filter((e) => e.type === "moved" && e.id === a.id);
    assert.equal(mv.length, 1);
    const save = turn.filter((e) => e.type === "save" && e.id === a.id);
    assert.equal(save.length, 1, "one save, after the walk");
    assert.ok(turn.findIndex((e) => e.type === "moved" && e.id === a.id) < turn.findIndex((e) => e.type === "save" && e.id === a.id));
    assert.match(told(turn), /walked 6 steps \(30 ft\) the way/);
    // Wisdom -20 fails again: still held. Make the second pass its save: it is freed, the first is not.
    assert.ok(held(s, a.id), "a failed save keeps it");
    b.abil.wis = PASS;
    const startB = at(b);
    turnOf(s, b.id);
    assert.deepEqual(at(b), { q: startB.q + 6, r: startB.r }, `${grid}: it walks too`);
    assert.ok(!held(s, b.id) && !b.cond.charmed, "a success ends the spell on it");
    assert.ok(held(s, a.id) && a.cond.charmed, "and on it alone");
    assert.ok(s.effects.includes(fxOf(s)), "the spell goes on for the one still held");
  }
});

test("no order, no forced move and no save; an order is taken once, on the next turn only", () => {
  const { s, gs } = scene({ wis: [FAIL, FAIL, FAIL] });
  compel(s, gs.map((g) => g.id));
  const first = gs[0], startA = at(first);
  let ev = turnOf(s, first.id);
  assert.deepEqual(at(first), startA, "no direction named: it is not moved");
  assert.ok(!ev.some((e) => e.type === "moved" && e.id === first.id) && !ev.some((e) => e.type === "save" && e.id === first.id));
  // Name a direction on the caster's next turn: the first goblin walks once, and the order is spent for it.
  turnOf(s, "cleric");
  direct(s);
  turnOf(s, first.id);
  const afterOne = at(first);
  assert.equal(afterOne.q, startA.q + 6);
  turnOf(s, "cleric");
  ev = turnOf(s, first.id);
  assert.deepEqual(at(first), afterOne, "the order was for its next turn only");
  assert.ok(!ev.some((e) => e.type === "save" && e.id === first.id));
});

test("a new direction replaces one not yet taken", () => {
  const { s, gs } = scene({ wis: [FAIL, FAIL, FAIL], spots: [[2, 0], [2, 2], [3, -3]] });
  compel(s, gs.map((g) => g.id));
  s.encounter.budget.bonus = 2;                                 // two orders before it is anyone's turn: the later one stands
  direct(s, EAST);
  direct(s, { q: -5, r: 0 }, "cleric");
  const g = gs[0], start = at(g);
  turnOf(s, g.id);
  assert.ok(g.pos.q < start.q, "it went west, the later direction");
});

test("the safest route: it goes round a harmful area that lies on the straight way, and through it only when nothing else gains", () => {
  const { s, gs } = scene({ wis: [FAIL, PASS, PASS], spots: [[1, 0], [-3, 6], [-3, -6]] });
  // A Moonbeam of the party's wizard on the hex at (3, 0) lies across the way east.
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: 3, r: 0 }, slot: 2 }, DM));
  const zone = s.effects.find((x) => x.spell === "moonbeam");
  assert.ok(zone?.zone?.hexes?.includes("3,0"), "the area is on the way");
  turnOf(s, "cleric"); compel(s, [gs[0].id]); direct(s);
  const g = gs[0], start = at(g);
  const ev = turnOf(s, g.id);
  const path = ev.filter((e) => e.type === "moved" && e.id === g.id).flatMap((e) => e.path);
  assert.ok(path.length > 0 && g.pos.q > start.q, "it still went east");
  assert.ok(!path.some((h) => zone.zone.hexes.includes(`${h.q},${h.r}`)), `no step in the area: ${JSON.stringify(path)}`);
  assert.ok(g.pos.q - start.q < 6, "going round costs it some of the way");
  assert.ok(!ev.some((e) => e.type === "save" && e.id === g.id && e.against === "Moonbeam"), "and the area did not touch it");
});

test("where every way east crosses the harmful area it goes through, as far as it can", () => {
  const { s, gs } = scene({ wis: [FAIL, PASS, PASS], spots: [[1, 0], [-3, 6], [-3, -6]],
    edit: (s2) => { for (const k of Object.keys(s2.map.levels[0].tiles)) { const [q, r] = k.split(",").map(Number); if (q >= 3 && Math.abs(r) >= 2 + (q - 3) * 0) delete s2.map.levels[0].tiles[k]; } } });
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: 3, r: 0 }, slot: 2 }, DM));
  turnOf(s, "cleric"); compel(s, [gs[0].id]); direct(s);
  const g = gs[0], start = at(g);
  turnOf(s, g.id);
  assert.ok(g.pos.q > start.q, "it moved east all the same");
});

test("Concentration ends it for every charmed creature, with no order left to walk", () => {
  const { s, gs } = scene({ wis: [FAIL, FAIL, FAIL] });
  compel(s, gs.map((g) => g.id));
  direct(s);
  ok(apply(s, { type: "endEffect", actor: "cleric", effect: fxOf(s).id }, DM));
  assert.ok(gs.every((g) => !g.cond.charmed), "none is charmed");
  const start = at(gs[0]);
  turnOf(s, gs[0].id);
  assert.deepEqual(at(gs[0]), start, "and none is walked");
});

test("a creature immune to Charmed is not affected, and the others are", () => {
  const { s, gs } = scene({ wis: [FAIL, FAIL, FAIL], spots: [[2, 0], [2, 2], [3, -3]], edit: (s2, g) => { g[0].conditionImmune = ["charmed"]; g[0].immune = ["charmed"]; } });
  const ev = compel(s, gs.map((g) => g.id));
  assert.ok(!gs[0].cond.charmed, "the immune one is not charmed");
  assert.ok(gs[1].cond.charmed && gs[2].cond.charmed);
  assert.ok(!held(s, gs[0].id));
  direct(s);
  const start = at(gs[0]);
  turnOf(s, gs[0].id);
  assert.deepEqual(at(gs[0]), start, "it is not walked");
  assert.ok(ev.length > 0);
});

test("a creature the engine cannot walk (Speed 0) is left to the DM, who is told, and it makes no save", () => {
  const { s, gs } = scene({ wis: [FAIL, PASS, PASS], edit: (s2, g) => { g[0].speed = { walk: 0 }; } });
  compel(s, [gs[0].id]);
  direct(s);
  const start = at(gs[0]);
  const ev = turnOf(s, gs[0].id);
  assert.deepEqual(at(gs[0]), start);
  assert.match(told(ev), /The engine could not walk it/);
  assert.ok(!ev.some((e) => e.type === "save" && e.id === gs[0].id));
});

test("a creature with nowhere to go that way does not move and makes no save", () => {
  const { s, gs } = scene({ wis: [FAIL, PASS, PASS], spots: [[1, 0], [-3, 6], [-3, -6]],
    edit: (s2) => { for (const k of Object.keys(s2.map.levels[0].tiles)) { const [q, r] = k.split(",").map(Number); if (q + r / 2 > 1) delete s2.map.levels[0].tiles[k]; } } });
  compel(s, [gs[0].id]);
  direct(s);
  const start = at(gs[0]);
  const ev = turnOf(s, gs[0].id);
  assert.deepEqual(at(gs[0]), start);
  assert.match(told(ev), /could not move the way/);
  assert.ok(!ev.some((e) => e.type === "save" && e.id === gs[0].id));
});

test("a charmed party creature is walked the same way; the order is refused with no Bonus Action left, or for the caster's own space", () => {
  const { s, gs } = scene({ wis: [PASS, PASS, PASS] });
  Object.assign(s.entities.rogue, { abil: { ...s.entities.rogue.abil, wis: FAIL } });
  s.entities.rogue.pos = { q: -3, r: 0, z: 0 };
  compel(s, ["rogue"]);
  assert.ok(s.entities.rogue.cond.charmed);
  const bad = apply(s, { type: "again", actor: "cleric", effect: fxOf(s).id, hex: { q: 0, r: 0 } }, DM);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /not the caster's own space/);
  const noHex = apply(s, { type: "again", actor: "cleric", effect: fxOf(s).id }, DM);
  assert.equal(noHex.ok, false);
  direct(s);
  const again = apply(s, { type: "again", actor: "cleric", effect: fxOf(s).id, hex: EAST }, DM);
  assert.equal(again.ok, false, "one Bonus Action a turn");
  const start = at(s.entities.rogue);
  turnOf(s, "rogue");
  assert.ok(s.entities.rogue.pos.q >= start.q + 4, "the rogue is walked east as far as it can, past the ally and round the foes in the way");
});

test("only the caster of the spell gives the order", () => {
  const { s, gs } = scene({ wis: [FAIL, PASS, PASS] });
  compel(s, [gs[0].id]);
  const r = apply(s, { type: "again", actor: "wizard", effect: fxOf(s).id, hex: EAST }, DM);
  assert.equal(r.ok, false);
});

test("a rejected order leaves the state byte-identical: a bad hex, the caster's own space, another actor, no Bonus Action left, and no fight", () => {
  const { s, gs } = scene({ wis: [FAIL, PASS, PASS] });
  compel(s, [gs[0].id]);
  const id = fxOf(s).id, refused = (a, re) => {
    const before = JSON.stringify(s), r = apply(s, a, DM);
    assert.equal(r.ok, false, JSON.stringify(a));
    if (re) assert.match(r.error, re);
    assert.equal(JSON.stringify(s), before, `${r.error}: nothing changed`);
  };
  refused({ type: "again", actor: "cleric", effect: id }, /Pick a direction/);
  refused({ type: "again", actor: "cleric", effect: id, hex: { q: 1.5, r: 0 } }, /Pick a direction/);
  refused({ type: "again", actor: "cleric", effect: id, hex: { q: 0, r: 0 } }, /not the caster's own space/);
  refused({ type: "again", actor: "cleric", effect: id, hex: EAST, target: gs[0].id }, /leave out/);
  refused({ type: "again", actor: "wizard", effect: id, hex: EAST });
  direct(s);
  refused({ type: "again", actor: "cleric", effect: id, hex: EAST }, /Bonus Action/);
  assert.ok(s.effects.find((x) => x.id === id).order, "the one order stands");
});

test("outside a fight the order is refused, and none waits for a later fight's first turn", () => {
  const s = field(), g = spawn(s, 2, 0);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); turnOf(s, "cleric");
  compel(s, [g.id]);
  ok(apply(s, { type: "endEncounter", result: "ended" }, DM));
  assert.equal(s.encounter, null);
  const before = JSON.stringify(s), r = apply(s, { type: "again", actor: "cleric", effect: fxOf(s).id, hex: EAST }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /for the turns of a fight/);
  assert.equal(JSON.stringify(s), before);
  assert.equal(fxOf(s).order, undefined);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  const start = at(g), ev = turnOf(s, g.id);
  assert.deepEqual(at(g), start, "no order, so no walk");
  assert.ok(!ev.some((e) => e.type === "save" && e.id === g.id));
});

test("an order named in one fight and not taken before it ended is not walked in the next fight", () => {
  const s = field(), g = spawn(s, 2, 0);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); turnOf(s, "cleric");
  compel(s, [g.id]);
  direct(s);
  assert.equal(fxOf(s).order.fight, s.encounter.id);
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  const start = at(g), ev = turnOf(s, g.id);
  assert.deepEqual(at(g), start, "no walk");
  assert.ok(!ev.some((e) => e.type === "moved" && e.id === g.id) && !ev.some((e) => e.type === "save" && e.id === g.id), "and no save");
  assert.equal(fxOf(s).order, undefined, "the stale order is dropped");
  assert.ok(held(s, g.id));
});
