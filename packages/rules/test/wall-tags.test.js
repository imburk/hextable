// #1492 (DEBT T257): a strike at a wall (engine/hitspells.js `strikeWall`) is rolled against a stand-in that stands where the attacker does (engine/world.js `wallActor`), and a wall is no creature. A tag that
// asks where the target is, or which creatures stand beside it, is false there (modifiers.js `judge`): Pack Tactics ("against a creature if ... within 5 feet of the creature") gives a bite at a wall nothing with
// an ally beside the wolf, and Conjure Minor Elementals ("when you hit a creature in the Emanation") adds nothing to a hit on a wall. At a creature both are as before.
// wall-pack-hidden.test.js has the same bite with an ally the party does not know of.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { judge, modifiers } from "../src/modifiers.js";
import { wallActor } from "../src/engine/world.js";

const DM = { role: "dm", userId: "dm" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id, "the turn"); };

// Open grass with a Wall of Stone down x = 20 feet (its panels' Armor Class put down so that any roll but a 1 hits), the wizard at `wiz`, the rest of the party far to the west, and two wolves of the foes the
// party sees: Biter at 3,0 and Mate at `mate`.
function field({ wiz = { q: -6, r: -2 }, mate = { q: 2, r: 0 } } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -1, 1]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  s.entities.wizard.spells.push("wall-of-stone");
  must(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
  for (const w of s.map.walls) if (Number.isInteger(w.ac)) w.ac = -100;
  [["wizard", wiz.q, wiz.r], ["fighter", -6, 0], ["rogue", -6, 2], ["cleric", -6, 4]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  must(s, { type: "spawn", monster: "wolf", at: { q: 3, r: 0 }, name: "Biter" });
  must(s, { type: "spawn", monster: "wolf", at: mate, name: "Mate" });
  for (const n of ["Biter", "Mate"]) byName(s, n).side = "foe";
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  return s;
}

test("a wolf bites a wall panel with an ally the party sees beside it: one d20, no Pack Tactics (a wall is no creature)", () => {
  const s = field(), a = byName(s, "Biter");
  turnOf(s, a.id);
  const r = must(s, { type: "hitWall", actor: a.id, at: { x: 20, y: 1 }, attack: "bite" }), roll = r.events.find((e) => e.type === "attack");
  assert.ok(roll.wall, JSON.stringify(roll));
  assert.deepEqual([roll.mode, roll.rolls.length, roll.why], ["normal", 1, []]);
  assert.deepEqual(r.events.filter((e) => e.type === "manual" && /Pack Tactics/.test(e.text)), [], "no note of Pack Tactics for the DM");
});

test("a wolf bites a creature with an ally beside the creature: Pack Tactics, as before", () => {
  const s = field({ wiz: { q: 2, r: 1 }, mate: { q: 1, r: 1 } }), a = byName(s, "Biter");
  turnOf(s, a.id);
  const r = must(s, { type: "act", actor: a.id, action: "bite", target: "wizard" }), roll = r.events.find((e) => e.type === "attack");
  assert.equal(roll.target, "wizard");
  assert.deepEqual([roll.mode, roll.rolls.length, roll.why], ["adv", 2, ["Pack Tactics"]]);
});

test("the tags that ask for the target's place are false at a wall; the attacker's place and the target's nature are read as at a creature", () => {
  const s = field(), a = byName(s, "Biter"), stand = wallActor({ hp: 10, maxHp: 10, ac: 15 }, a.pos), sit = { attacker: a, target: stand, ranged: false };
  for (const tag of ["ally.adjacentToTarget", "within5", "beyond5", "target.within:15", "target.within:300"]) assert.equal(judge(tag, sit, s), false, tag);
  // The same tags at the wolf's ally, a creature where the stand-in stands: held as before.
  const mate = byName(s, "Mate"), at = { attacker: a, target: { ...mate, pos: { ...a.pos } }, ranged: false };
  for (const tag of ["within5", "target.within:15"]) assert.equal(judge(tag, at, s), true, `${tag} at a creature`);
  // `enemy.adjacent` asks for the attacker's own place (the fighter put beside the wolf); the Grappled condition's "any target other than the grappler" holds at a wall.
  must(s, { type: "place", actor: "fighter", to: { q: 3, r: 1 } });
  assert.equal(judge("enemy.adjacent", sit, s), true);
  assert.equal(judge("target.notGrappler", { ...sit, attacker: { ...a, cond: { grappled: { holds: [{ by: "fighter" }] } } } }, s), true);
});

test("Conjure Minor Elementals adds its 2d8 to a hit on a creature in the Emanation, not to a hit on a wall", () => {
  const s = field({ wiz: { q: 1, r: 0 } }), wiz = s.entities.wizard;
  Object.assign(wiz, { slots: { ...wiz.slots, 4: 1 }, slotsMax: { ...wiz.slotsMax, 4: 1 } });
  wiz.spells.push("conjure-minor-elementals");
  turnOf(s, "wizard");
  must(s, { type: "cast", actor: "wizard", spell: "conjure-minor-elementals", slot: 4 });
  const dealt = (t) => modifiers(s, s.entities.wizard, "damage.dealt", { attacker: s.entities.wizard, target: t, hit: true, weapon: true }, "attacker");
  const creature = dealt(byName(s, "Mate")), wall = dealt(wallActor({ hp: 10, maxHp: 10, ac: 15 }, s.entities.wizard.pos));
  assert.notDeepEqual(creature, wall, "the creature in the Emanation is dealt more");
  assert.ok(JSON.stringify(creature).includes("2d8"), JSON.stringify(creature));
  assert.ok(!JSON.stringify(wall).includes("2d8"), JSON.stringify(wall));
});
