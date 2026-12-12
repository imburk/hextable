// `inZone` (#1086): a modifier that holds only while its creature is inside the Emanation of the spell that gave it, which moves with the caster.
// Pass without Trace (+10 to Stealth) and Aura of Life (Resistance to Necrotic, and 1 Hit Point to a downed ally that starts its turn there).
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { playerView } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const put = (s, id, q, r = 0) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  put(s, "wizard", 0); put(s, "fighter", 3); put(s, "rogue", 3, 3); put(s, "cleric", -3, 0);
  Object.assign(s.entities.wizard, { slots: { 2: 3, 4: 2 }, slotsMax: { 2: 3, 4: 2 } });
  s.entities.wizard.spells.push("pass-without-trace", "aura-of-life");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 40;
  return s;
}
const stealth = (s, e) => modifiers(s, e, "check", { ability: "dex", skill: "stealth" }).add;
const necrotic = (s, e) => modifiers(s, e, "damage.taken", { target: e, spellId: "x" }).resist;
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

test("Pass without Trace: in the aura the bonus applies; walk out and it does not; the caster walks away and it stops; back in and it applies again", () => {
  const s = field(), f = s.entities.fighter, w = s.entities.wizard;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "pass-without-trace", targets: [f.id] }, DM));
  assert.deepEqual([stealth(s, w), stealth(s, f)], [10, 10], "inside (3 hexes, 15 feet)");
  put(s, "fighter", 6);
  assert.equal(stealth(s, f), 10, "30 feet: the edge is inside");
  put(s, "fighter", 7);
  assert.equal(stealth(s, f), 0, "35 feet: out");
  assert.equal(stealth(s, w), 10, "the caster is always in its own aura");
  put(s, "fighter", 3);
  assert.equal(stealth(s, f), 10, "walks back in");
  put(s, "wizard", -10);
  assert.equal(stealth(s, f), 0, "the caster moves away from the ally: it stops");
  put(s, "wizard", 0);
  assert.equal(stealth(s, f), 10, "the caster returns: it applies again");
  assert.equal(modifiers(s, f, "check", { ability: "dex", skill: "acrobatics" }).add, 0, "only Stealth");
});

test("Pass without Trace: a creature not chosen gets nothing, in the aura or out of it; the caster's death ends the aura with the spell", () => {
  const s = field(), r = s.entities.rogue, f = s.entities.fighter;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "pass-without-trace", targets: [f.id] }, DM));
  assert.equal(stealth(s, r), 0, "the rogue stands within 30 feet but was not chosen");
  s.entities.wizard.dead = true;
  assert.equal(stealth(s, f), 0, "no caster, no aura");
});

test("Aura of Life: the Resistance holds inside the aura only", () => {
  const s = field(), f = s.entities.fighter, w = s.entities.wizard;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "aura-of-life" }, DM));      // the cast names nobody (#1682): the aura is the caster's Emanation
  assert.deepEqual([necrotic(s, f), necrotic(s, w)], [["necrotic"], ["necrotic"]]);
  put(s, "fighter", 9);
  assert.deepEqual(necrotic(s, f), [], "out of the aura");
  ok(apply(s, { type: "harm", actor: "fighter", amount: 10, dtype: "necrotic" }, DM));
  assert.equal(f.hp, 30, "full necrotic damage outside");
  put(s, "fighter", 2);
  ok(apply(s, { type: "harm", actor: "fighter", amount: 10, dtype: "necrotic" }, DM));
  assert.equal(f.hp, 25, "half of it inside");
  assert.deepEqual(necrotic(s, s.entities.cleric), ["necrotic"], "an ally in the aura has it by where it stands, chosen or not (#1682)");
  assert.deepEqual(necrotic(s, s.entities.rogue), ["necrotic"]);
});

test("Aura of Life: a downed ally that starts its turn in the aura regains 1 Hit Point; one out of it, or one that is up, does not", () => {
  for (const [at, hp, want] of [[3, 0, 1], [9, 0, 0], [3, 20, 20]]) {
    const s = field(), f = s.entities.fighter;
    ok(apply(s, { type: "cast", actor: "wizard", spell: "aura-of-life", targets: [f.id] }, DM));
    put(s, "fighter", at); f.hp = hp; if (hp === 0) f.cond.unconscious = true;
    const g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 13, r: 0 } }, DM)).events[0].id]; g.hp = g.maxHp = 300;
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
    for (let i = 0; i < 60 && current(s) !== "fighter" && s.encounter; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    assert.ok(s.encounter, "the fight goes on");
    assert.equal(f.hp, want, `at ${at}, ${hp} Hit Points`);
  }
});

test("Pass without Trace: a banished caster's aura holds nobody", () => {
  const s = field(), f = s.entities.fighter;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "pass-without-trace", targets: [f.id] }, DM));
  assert.equal(stealth(s, f), 10);
  s.entities.wizard.melded = { banish: true };
  assert.equal(stealth(s, f), 0);
});

test("Aura of Life: an enemy of the caster in the aura is not healed, though it is at 0 Hit Points", () => {
  const s = field(), f = s.entities.fighter, g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 1 } }, DM)).events[0].id];
  ok(apply(s, { type: "cast", actor: "wizard", spell: "aura-of-life", targets: [f.id] }, DM));
  assert.deepEqual(necrotic(s, g), []);
  assert.equal(s.effects[0].parts.some((p) => p.target === g.id), false);
});

test("what players are sent: the part carries the size of the aura and nothing of where anyone stands", () => {
  const s = field(), f = s.entities.fighter;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "pass-without-trace", targets: [f.id] }, DM));
  const v = (id) => JSON.stringify(playerView(s, id).effects);
  const before = v("p1");
  put(s, "fighter", 7);
  assert.equal(v("p1"), before, "walking out of the aura changes nothing they are sent about the effect");
  assert.match(before, /"inZone":30/);
});

test("lint and reader: inZone is for a spell whose area is a lasting Emanation", () => {
  const def = SPELLS["pass-without-trace"].def;
  assert.deepEqual(lintEntry("spells", structuredClone(def), { strict: false }) ?? [], []);
  const bad = (edit, re) => { const e = structuredClone(def); edit(e); assert.match(lintEntry("spells", e, { strict: false }).join("\n"), re); };
  bad((e) => { e.target = { area: { shape: "sphere", size: 30, choose: 20 } }; }, /inZone/);
  bad((e) => { e.duration = "instant"; e.concentration = false; }, /inZone/);
  bad((e) => { e.effects[1].modifier.inZone = true; }, /caster is always in its own/);
  bad((e) => { e.effects[0].modifier.inZone = "yes"; }, /`inZone` is true/);
  bad((e) => { SPELLS["aura-of-life"]; Object.assign(e, structuredClone(SPELLS["aura-of-life"].def)); e.effects[2].atZero = "yes"; }, /`atZero` is true/);
  const text = JSON.stringify(readEntry("spell", def));
  assert.match(text, /inside the spell's Emanation/);
  assert.match(JSON.stringify(readEntry("spell", SPELLS["aura-of-life"].def)), /only if it has 0 Hit Points/);
});
