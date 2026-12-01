// #1131: a burst around the spell's target (`around` on a save step): Ice Knife. The attack, hit or miss, then the target and each creature within 5 feet of it save.
// Docs: docs/specs/rules-expansion.md, "Build notes: #1131". Every cast goes through apply(); the dice are the game's seeded ones.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { begin, run, scaleSteps } from "../src/effects.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const def = SPELLS["ice-knife"].def;
const lint = (d) => lintEntry("spells", d, { strict: false });

// A wizard at (-6,0) with Ice Knife and every slot, goblins at the given hexes (named by letter), a fight begun with the wizard up.
function scene(seed, goblins, { ac = 1, wizardAt = [-6, 0] } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -16; q <= 40; q++) for (let r = -12; r <= 12; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", ...wizardAt], ["fighter", -8, 0], ["rogue", -8, 2], ["cleric", 0, 8]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const all = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9, 7: 9, 8: 9, 9: 9 };
  Object.assign(s.entities.wizard, { slots: { ...all }, slotsMax: { ...all }, hp: 80, maxHp: 80 });
  s.entities.wizard.spells.push("ice-knife");
  const by = {};
  for (const [name, q, r] of goblins) {
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, name }, DM));
    const e = Object.values(s.entities).find((x) => x.name === name);
    e.hp = e.maxHp = 900; e.ac = ac; e.abil.dex = 1;          // a Dexterity of 1 (-5): most saves fail; a hit or a miss is the AC
    by[name] = e;
  }
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return { s, by };
}
const knife = (sc, target, slot = 1) => ok(apply(sc.s, { type: "cast", actor: "wizard", spell: "ice-knife", target: sc.by[target].id, slot }, DM)).events;
const saved = (ev, id) => ev.filter((x) => x.type === "save" && x.id === id);
const cold = (ev) => ev.filter((x) => x.type === "damage" && x.dtype === "cold");
const piercing = (ev) => ev.filter((x) => x.type === "damage" && x.dtype === "piercing");
// The first seed whose cast satisfies `want` (a save is a die roll: a seed where the creatures that should fail do).
function find(goblins, opts, run, want) {
  for (let seed = 1; seed <= 60; seed++) { const sc = scene(seed, goblins, opts), ev = run(sc); if (want(ev, sc)) return { ev, sc, seed }; }
  assert.fail("no seed of 60 gave the case");
}

test("the entry reads: auto, the burst is data, the dice grow in the burst", () => {
  assert.equal(def.tier, "auto");
  assert.deepEqual(lint(def), []);
  assert.deepEqual(def.effects[1], { save: "dex", around: 5, onFail: [{ damage: "2d6", type: "cold" }] });
  const said = JSON.stringify(readEntry("spell", def, {}));
  assert.match(said, /within 5 feet of it/);
  assert.match(said, /the other 1 stays as written/, "the attack's 1d10 is left as written when the slot grows");
  const grown = scaleSteps(def, 0, 3).steps;
  assert.equal(grown[0].onHit[0].damage, "1d10");
  assert.equal(grown[1].onFail[0].damage, "4d6");
});

test("a hit: the target takes the piercing damage, then the burst; a miss: the burst alone", () => {
  const hit = find([["A", 3, 0]], { ac: 1 }, (sc) => knife(sc, "A"), (ev) => ev.some((x) => x.type === "attack" && x.hit) && cold(ev).length === 1);
  assert.equal(piercing(hit.ev).length, 1);
  assert.equal(saved(hit.ev, hit.sc.by.A.id).length, 1);
  assert.ok(hit.ev.findIndex((x) => x.type === "attack") < hit.ev.findIndex((x) => x.type === "save"), "the attack comes first");
  const miss = find([["A", 3, 0]], { ac: 99 }, (sc) => knife(sc, "A"), (ev) => ev.some((x) => x.type === "attack" && !x.hit && !x.crit) && cold(ev).length === 1);
  assert.equal(piercing(miss.ev).length, 0, "a miss does no piercing damage");
  assert.equal(cold(miss.ev)[0].target, miss.sc.by.A.id, "the burst goes off all the same");
});

test("a creature within 5 feet is caught, one 10 feet away is not; the damage is rolled once for all", () => {
  const goblins = [["A", 3, 0], ["B", 4, 0], ["C", 5, 0], ["D", 3, 1]];       // B and D beside A; C 10 feet from A
  const { ev, sc } = find(goblins, { ac: 99 }, (sc2) => knife(sc2, "A"), (e, sc2) => [sc2.by.A, sc2.by.B, sc2.by.D].every((g) => cold(e).some((x) => x.target === g.id)));
  for (const n of ["A", "B", "D"]) assert.equal(saved(ev, sc.by[n].id).length, 1, `${n} saves`);
  assert.equal(saved(ev, sc.by.C.id).length, 0, "C, 10 feet from the target, does not");
  assert.equal(cold(ev).filter((x) => x.target === sc.by.C.id).length, 0);
  const amounts = new Set(cold(ev).map((x) => x.amount)), dice = new Set(cold(ev).map((x) => JSON.stringify(x.dice)));
  assert.equal(amounts.size, 1, "one roll for everyone caught");
  assert.equal(dice.size, 1);
  assert.equal(cold(ev)[0].dice.length, 2, "2d6 at the spell's own level");
});

test("the caster beside the target is caught too", () => {
  const { ev, sc } = find([["A", -5, 0]], { ac: 99, wizardAt: [-6, 0] }, (sc2) => knife(sc2, "A"), (e, sc2) => cold(e).some((x) => x.target === "wizard") && cold(e).some((x) => x.target === sc2.by.A.id));
  assert.equal(saved(ev, "wizard").length, 1);
  assert.ok(sc.s.entities.wizard.hp < 80);
});

test("a higher slot adds 1d6 for each level above the first, to the burst only", () => {
  for (const [slot, dice] of [[1, 2], [2, 3], [3, 4], [5, 6], [9, 10]]) {
    const { ev } = find([["A", 3, 0]], { ac: 1 }, (sc) => knife(sc, "A", slot), (e) => cold(e).length === 1 && piercing(e).length === 1);
    assert.equal(cold(ev)[0].dice.length, dice, `slot ${slot}: ${dice}d6 cold`);
    assert.equal(piercing(ev)[0].dice.length, 1, `slot ${slot}: the attack stays 1d10`);
  }
});

test("a creature that succeeds takes nothing", () => {
  const { ev, sc } = find([["A", 3, 0], ["B", 4, 0]], { ac: 99 }, (sc2) => { for (const g of Object.values(sc2.by)) g.abil.dex = 30; return knife(sc2, "A"); }, (e) => e.filter((x) => x.type === "save" && x.success).length === 2);
  assert.equal(cold(ev).length, 0);
  assert.equal(saved(ev, sc.by.B.id)[0].success, true);
});

test("the linter takes the key where it belongs and rejects it where it does not", () => {
  const withStep = (step) => ({ ...def, effects: [def.effects[0], step] });
  const bad = (d, re) => { const p = lint(d); assert.ok(p.some((x) => re.test(x)), `${re}: ${p.join(" | ")}`); };
  const burst = (extra) => ({ save: "dex", around: 5, onFail: [{ damage: "2d6", type: "cold" }], ...extra });
  assert.deepEqual(lint(withStep(burst({ around: 10 }))), [], "10 feet is a burst too");
  bad(withStep(burst({ around: 7 })), /multiple of 5/);
  bad(withStep(burst({ around: "5" })), /multiple of 5/);
  bad(withStep(burst({ around: 0 })), /multiple of 5/);
  bad(withStep(burst({ around: 35 })), /multiple of 5/);
  bad(withStep({ save: "dex", around: 5, onSuccess: [{ damage: "2d6", type: "cold" }] }), /needs `onFail`/);
  bad({ ...def, effects: [{ attack: "ranged", kind: "spell", onHit: [{ damage: "1d10", type: "piercing" }, burst()] }] }, /top-level/);
  bad({ ...def, effects: [def.effects[0], burst(), burst()] }, /only one/);
  bad({ ...def, target: { creature: { count: 2 } } }, /one creature/);
  bad({ ...def, target: { creature: { count: 1 } }, higher: { slot: { damage: "1d6", targets: 1 } } }, /one creature/);
  bad({ ...def, target: { area: { shape: "sphere", size: 20 } }, range: 60 }, /one creature/);
});

test("a target the attack killed is not caught; a neighbour still is", () => {
  const { ev, sc } = find([["A", 3, 0], ["B", 4, 0]], { ac: 1 }, (sc2) => { sc2.by.A.hp = 1; return knife(sc2, "A"); }, (e, sc2) => sc2.s.entities[sc2.by.A.id].dead && cold(e).some((x) => x.target === sc2.by.B.id));
  assert.equal(saved(ev, sc.by.A.id).length, 0, "the dead target makes no save");
  assert.equal(saved(ev, sc.by.B.id).length, 1);
  assert.equal(cold(ev).filter((x) => x.target === sc.by.A.id).length, 0);
});

test("a dead creature beside the target is not caught", () => {
  const { ev, sc } = find([["A", 3, 0], ["B", 4, 0], ["D", 3, 1]], { ac: 99 }, (sc2) => { Object.assign(sc2.by.D, { hp: 0, dead: true }); return knife(sc2, "A"); }, (e, sc2) => cold(e).some((x) => x.target === sc2.by.B.id));
  assert.equal(saved(ev, sc.by.D.id).length, 0);
  assert.equal(saved(ev, sc.by.B.id).length, 1);
});

test("a target with no place on the map: the burst is handed to the DM, nobody is guessed at", () => {
  const sc = scene(3, [["A", 3, 0], ["B", 4, 0]]), a = sc.by.A;
  delete a.pos;
  const ev = [], kit = {};
  begin(sc.s, { steps: [def.effects[1]], actor: "wizard", targets: [a.id], src: { name: "Ice Knife", dc: 13, spell: "ice-knife" } });
  run(sc.s, ev, kit);
  assert.equal(ev.filter((x) => x.type === "manual").length, 1);
  assert.match(ev.find((x) => x.type === "manual").text, /burst around .*The DM applies it/);
  assert.equal(ev.filter((x) => x.type === "save" || x.type === "damage").length, 0);
});
