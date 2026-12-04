// The party-spells pass (issue #159): the spells the owner's party prepares, raised as far as the vocabulary allows.
// Shining Smite moved from manual to assist (and, #1289, to auto: a hit spell); the rest of the working set was read against the SRD and left where it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

// Shining Smite is cast right after a melee hit (#1289): the attack names it ahead. The wizard strikes with a dagger the goblin cannot dodge.
const smite = (s, g, slot) => { s.entities[g.id].ac = 1; return ok(apply(s, { type: "attack", actor: "wizard", target: g.id, attack: "dagger", onHit: [{ spell: "shining-smite", ...(slot ? { slot } : {}) }] }, DM)); };

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 4: 2 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 2 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("shining-smite");
  return s;
}
const spawn = (s, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

test("Shining Smite: auto, with the damage, the Advantage, the Bright Light and the loss of Invisible run by the engine and the hit trigger checked by it", () => {
  const d = SPELLS["shining-smite"].def;
  assert.deepEqual([d.tier, d.checked, d.level, d.time, d.concentration, d.duration], ["auto", true, 2, "bonus", true, "1 minute"]);
  assert.deepEqual([d.range, d.hit], ["self", { with: "melee" }]);
  assert.deepEqual(d.higher, { slot: { damage: "1d6" } });
});

test("Shining Smite: 2d6 radiant to the target, a level 2 slot spent, and attack rolls against it have Advantage", () => {
  const s = field(), g = spawn(s, 1, 0);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); turnOf(s, "wizard");
  const w = s.entities.wizard, hp0 = g.hp;
  const r = smite(s, g);
  const dmg = r.events.find((e) => e.type === "damage" && e.target === g.id && e.from === "Shining Smite");
  assert.ok(dmg, "damage event");
  assert.equal(dmg.dtype, "radiant");
  assert.equal(dmg.dice.length, 2, "2d6");
  assert.equal(w.slots[2], 2, "one level 2 slot spent");
  // #1074: the Bright Light (5 feet) and "can't benefit from the Invisible condition" are the engine's now (deny-invisible.test.js plays them); the hit that comes first is the engine's too (#1289).
  assert.deepEqual([g.light?.bright, g.light?.dim], [5, 0], "the target sheds Bright Light");
  assert.ok(s.effects.some((fx) => fx.parts.some((p) => p.target === g.id && p.modifier?.on === "invisible" && p.modifier.op === "deny")), "and gets no benefit from Invisible");
  assert.ok(!r.events.some((e) => e.type === "manual" && /trigger/.test(e.text)), "the hit that must come first is the engine's now: the DM holds nothing");
  const m = modifiers(s, g, "attack.received", { attacker: w });
  assert.ok(m.advantage, "attacks against the target have Advantage");
});

test("Shining Smite: a level 3 slot adds 1d6, so 3d6", () => {
  const s = field(), g = spawn(s, 1, 0);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); turnOf(s, "wizard");
  const r = smite(s, g, 3);
  assert.equal(s.entities.wizard.slots[3], 2);
  assert.equal(r.events.filter((e) => e.type === "damage" && e.from === "Shining Smite").reduce((n, e) => n + e.dice.length, 0), 3, "3d6");
});
