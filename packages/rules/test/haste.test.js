// Haste (SRD 5.2.1), built in parts (issue #1062): Speed doubled, the wave of lethargy when it ends, the extra action.
// "Until the spell ends, the target's Speed is doubled, it gains a +2 bonus to Armor Class, it has Advantage on Dexterity saving throws, and it gains an
// additional action on each of its turns. That action can be used to take only the Attack (one attack only), Dash, Disengage, Hide, or Utilize action.
// When the spell ends, the target is Incapacitated and has a Speed of 0 until the end of its next turn, as a wave of lethargy washes over it."
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, makeEntity, current, vanish } from "../src/engine.js";
import { speedOf } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 10, dex: 16, con: 12, int: 16, wis: 14, cha: 10 };
const wizard = { name: "Vex", class: "wizard", level: 5, abilities: A, skills: ["arcana", "history"], spells: ["haste"] };
const fighter = { name: "Ur", class: "fighter", level: 5, abilities: { ...A, str: 16 }, skills: ["athletics", "survival"], weapons: ["longsword"] };

// A wizard and a fighter side by side on open grass; with `fight`, a goblin far off and a fight begun.
function table({ fight = false, seed = 7 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  [["wiz", wizard], ["ur", fighter]].forEach(([id, sheet], i) => {
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { q: i, r: 0, z: 0 } });
    e.sheet = structuredClone(sheet);
    s.entities[id] = e;
  });
  if (fight) {
    const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 7, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[foe], { hp: 500, maxHp: 500, ac: 1 });
    s.foe = foe;
    ok(apply(s, { type: "startEncounter", center: { q: 3, r: 0 }, radius: 8 }, DM));
  }
  return s;
}
const haste = (s, target = "ur", actor = "wiz") => ok(apply(s, { type: "cast", actor, spell: "haste", target }, DM));
const hasteFx = (s) => s.effects.find((x) => x.spell === "haste" && x.conc);
const status = (s, id = "ur") => ({ inc: !!s.entities[id].cond.incapacitated, speed: speedOf(s, s.entities[id]) });
const toTurn = (s, id) => { for (let i = 0; i < 12 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const endOf = (s, id) => ok(apply(s, { type: "endTurn", actor: id }, DM));

test("Haste doubles every Speed the target has, for as long as the spell lasts", () => {
  const s = table();
  const before = speedOf(s, s.entities.ur);
  assert.ok(before > 0);
  haste(s);
  assert.equal(speedOf(s, s.entities.ur), before * 2);
  assert.equal(speedOf(s, s.entities.wiz), speedOf(table(), table().entities.wiz), "the caster's own Speed is not doubled");
});

test("a doubled Speed is the whole Speed doubled, after anything added to it, and a Speed of 0 stays 0", () => {
  const s = table();
  haste(s);
  const ur = s.entities.ur, base = speedOf(s, ur);
  ur.speeds = { fly: 40 };
  assert.equal(speedOf(s, ur, "fly"), 80);
  ur.speed = 0;
  assert.equal(speedOf(s, ur), 0);
  void base;
});

test("when Haste ends out of a fight, the target is Incapacitated with Speed 0 for a round of the clock", () => {
  const s = table();
  const before = speedOf(s, s.entities.ur);
  haste(s);
  const fx = hasteFx(s);
  assert.equal(fx.after.length, 1, "the effect remembers whom it marked");
  ok(apply(s, { type: "endEffect", actor: "wiz", effect: fx.id }, DM));
  assert.deepEqual(status(s), { inc: true, speed: 0 });
  ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  assert.deepEqual(status(s), { inc: false, speed: before });
  assert.equal(s.effects.length, 0, "nothing of it is left");
});

test("its time running out, by the clock, ends it the same way", () => {
  const s = table();
  haste(s);
  ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  assert.deepEqual(status(s), { inc: true, speed: 0 });
  ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  assert.deepEqual(status(s), { inc: false, speed: 30 });
});

test("losing Concentration ends it the same way (a second Concentration spell)", () => {
  const s = table();
  haste(s);
  haste(s, "wiz");
  assert.deepEqual(status(s), { inc: true, speed: 0 });
  assert.equal(s.effects.filter((x) => x.spell === "haste" && x.conc).length, 1, "only the new Haste is left");
  assert.deepEqual(status(s, "wiz"), { inc: false, speed: 60 });
});

test("a target that died has no lethargy to suffer", () => {
  const s = table();
  haste(s);
  s.entities.ur.dead = true;
  ok(apply(s, { type: "endEffect", actor: "wiz", effect: hasteFx(s).id }, DM));
  assert.equal(s.entities.ur.cond.incapacitated, undefined);
  assert.equal(s.effects.length, 0);
});

test("in a fight the lethargy lasts to the end of the target's next turn, and the target loses its action and its movement", () => {
  const s = table({ fight: true });
  toTurn(s, "wiz");
  haste(s);
  ok(apply(s, { type: "endEffect", actor: "wiz", effect: hasteFx(s).id }, DM));
  assert.deepEqual(status(s), { inc: true, speed: 0 });
  toTurn(s, "ur");
  assert.equal(s.encounter.budget.action, 0, "no action on the turn it is under the wave");
  assert.equal(s.encounter.budget.move, 0);
  endOf(s, "ur");
  assert.deepEqual(status(s), { inc: false, speed: 30 }, "it ends with that turn");
});

test("it ending on the target's own turn (cast on itself, its own time up) is that turn's lethargy, not the next round's", () => {
  const s = table({ fight: true });
  toTurn(s, "wiz");
  haste(s, "wiz");
  const turn = s.effects.find((x) => x.spell === "haste").until.round;
  while (s.encounter.round < turn) toTurn(s, current(s) === "wiz" ? "ur" : "wiz"), endOf(s, current(s));
  for (let i = 0; i < 12 && !s.entities.wiz.cond.incapacitated; i++) endOf(s, current(s));
  assert.equal(current(s), "wiz", "its turn has begun");
  assert.deepEqual(status(s, "wiz"), { inc: true, speed: 0 });
  assert.equal(s.encounter.budget.action, 0);
  endOf(s, "wiz");
  assert.deepEqual(status(s, "wiz"), { inc: false, speed: 30 }, "it ends with the turn that began as the spell ran out");
});

test("a fight ending takes the lethargy off, as it does anything that waits for a turn", () => {
  const s = table({ fight: true });
  toTurn(s, "wiz");
  haste(s);
  ok(apply(s, { type: "endEffect", actor: "wiz", effect: hasteFx(s).id }, DM));
  s.entities[s.foe].dead = true;
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.equal(s.encounter, null);
  assert.equal(s.entities.ur.cond.incapacitated, undefined);
});

test("nothing of the lethargy to come is sent to a player: only the effect's parts are", () => {
  const s = table();
  haste(s);
  assert.ok(hasteFx(s).after, "the DM's state has it");
  const seen = JSON.stringify(view(s, { role: "player", userId: "p" }).effects ?? []);
  assert.ok(seen.includes("Haste"), "the effect itself is sent");
  assert.equal(seen.includes("afterEnd") || seen.includes('"after"') || seen.includes("incapacitated"), false);
});

const nothingOn = (s, id) => assert.deepEqual(s.effects.filter((x) => x.parts.some((p) => p.target === id)), [], "no effect is left on a creature that is gone");

test("a creature the DM removes gets no lethargy, and none is left on it", () => {
  const s = table();
  haste(s);
  ok(apply(s, { type: "remove", actor: "ur" }, DM));
  assert.equal(s.entities.ur, undefined);
  nothingOn(s, "ur");
  // #1346: removing a target takes only its part; the spell goes on for the caster's other targets and is not marked for the one gone. It was written
  // when `remove` ended the whole effect; what it pins is that no lethargy lands on, or waits for, the removed creature, so the effect is ended after.
  assert.equal(s.effects.length, 1, "the spell goes on");
  assert.deepEqual(hasteFx(s).after ?? [], [], "no lethargy is marked for the creature that is gone");
  ok(apply(s, { type: "endEffect", actor: "wiz", effect: hasteFx(s).id }, DM));
  assert.equal(s.entities.ur, undefined);
  assert.equal(s.effects.length, 0, "ending it leaves no lethargy on anyone");
});

test("a creature that vanishes (a companion's bond ends) gets no lethargy either", () => {
  const s = table();
  haste(s);
  const ev = [];
  vanish(s, s.entities.ur, "ended", ev);
  assert.equal(s.entities.ur, undefined);
  nothingOn(s, "ur");
});

// A hasted goblin close to the wizard, out of any fight.
function hastedFoe() {
  const s = table();
  const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  haste(s, foe);
  assert.ok(hasteFx(s).after, "the foe is marked");
  return { s, foe };
}

test("a creature left behind when the DM loads another map gets no lethargy, and none is left on it", () => {
  const { s, foe } = hastedFoe();
  ok(apply(s, { type: "loadMap", map: structuredClone(s.map) }, DM));
  assert.equal(s.entities[foe], undefined);
  nothingOn(s, foe);
  assert.equal(s.effects.length, 0);
});

test("a creature left behind with the map thrown away on a journey to a place of the world gets none either", () => {
  const { s, foe } = hastedFoe();
  s.world = { id: "w", version: 1, hash: null, root: "continent", routes: [], tables: [], nodes: {
    continent: { id: "continent", kind: "nav", scale: "world", name: "The continent", pins: [{ id: "p-cave", at: [200, 200], name: "The cave", to: "cave" }] },
    cave: { id: "cave", kind: "map", scale: "tactical", parent: "continent", name: "The cave" },
  } };
  s.place = null; s.parked = {}; s.journey = null;
  const r = ok(apply(s, { type: "loadMap", node: "cave", map: structuredClone(s.map) }, DM));
  assert.equal(s.place, "cave");
  assert.equal(r.events.some((e) => e.type === "effectStart" && e.targets?.includes(foe)), false, "no effect is started on a creature that is being thrown away (the new place's effects replace the old, so none would be left to find)");
  assert.equal(s.entities[foe], undefined);
  nothingOn(s, foe);
  assert.equal(s.effects.length, 0);
});
