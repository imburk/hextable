// DEBT T400 (spell part): the sweep of the SRD spells whose text says the creature a spell is aimed at is one "you can see". Each carries `target.creature.see: true`
// (DEBT T396, engine/world.js `creatures`); Compulsion and Mass Suggestion had it from #1691. Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

// Read against reference/srd52/srd52-flow.txt: the text puts "you can see" on the creature (or each of the creatures) the spell is aimed at.
const SWEPT = [
  "animal-friendship", "animal-messenger", "animal-shapes", "bane", "banishment", "befuddlement", "blight", "blindness-deafness", "charm-monster", "charm-person",
  "command", "compulsion", "disintegrate", "dissonant-whispers", "dominate-beast", "dominate-monster", "dominate-person", "enlarge-reduce", "enthrall", "eyebite", "finger-of-death",
  "flesh-to-stone", "geas", "harm", "haste", "heal", "healing-word", "hex", "hideous-laughter", "hold-monster", "hold-person",
  "hunters-mark", "imprisonment", "irresistible-dance", "levitate", "magic-missile", "mass-heal", "mass-healing-word", "mass-suggestion", "maze", "mind-spike",
  "modify-memory", "phantasmal-force", "phantasmal-killer", "polymorph", "power-word-heal", "power-word-kill", "power-word-stun", "sacred-flame", "suggestion", "telekinesis",
  "true-polymorph",
];
// Left out, with the reason (DEBT T403): the phrase is not on the spell's creature target in a way `see` can say.
const LEFT = {
  "chain-lightning": "only the first target is 'a target you can see'; the three it leaps to need only be within 30 feet of it, and `see` judges every target",
  "vicious-mockery": "'a creature you can see or hear': `see` cannot say 'or hear'",
  "feather-fall": "the sight is in the reaction's trigger, not in who it is aimed at",
  "hellish-rebuke": "the sight is in the reaction's trigger",
  "counterspell": "the sight is in the reaction's trigger",
  "heat-metal": "'you can see' is on the object, not on a creature",
};

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (d) => lintEntry("spells", d, { strict: false });
const slots = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9 };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -3, r: 0 } }, DM));
  for (const id of ["cleric", "wizard"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots }, hp: 300, maxHp: 300, senses: {} });
  s.entities.cleric.spells.push("hold-person", "healing-word");
  return s;
}
const spawn = (s, q, r, name) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, name }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.wis = -20; return e; };
const snap = (s) => JSON.stringify(s);

test("every swept spell carries `see: true` on its creature target, lints, and nothing else outside the sweep does", () => {
  for (const id of SWEPT) {
    assert.ok(SPELLS[id], id);
    assert.equal(SPELLS[id].def.target.creature.see, true, id);
    assert.deepEqual(lint(SPELLS[id].def), [], id);
  }
  assert.deepEqual(Object.keys(SPELLS).filter((id) => SPELLS[id].def.target?.creature?.see !== undefined).sort(), [...SWEPT].sort());
  for (const id of Object.keys(LEFT)) assert.equal(SPELLS[id].def.target.creature.see, undefined, `${id}: ${LEFT[id]}`);
});

test("Hold Person (a save spell): an Invisible creature the caster cannot see is refused with the state byte-identical; a visible one is taken", () => {
  const s = field(), seen = spawn(s, 2, 0, "Seen"), ghost = spawn(s, 3, 1, "Ghost");
  ghost.cond.invisible = true;
  const before = snap(s), r = apply(s, { type: "cast", actor: "cleric", spell: "hold-person", target: ghost.id, slot: 2 }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /can't see Ghost/);
  assert.equal(snap(s), before);
  ok(apply(s, { type: "cast", actor: "cleric", spell: "hold-person", target: seen.id, slot: 2 }, DM));
});

test("Healing Word (a healing spell): an Invisible ally the caster cannot see is refused with the state byte-identical; a visible one is healed", () => {
  const s = field();
  s.entities.wizard.hp = 5;
  s.entities.wizard.cond.invisible = true;
  s.entities.wizard.pos = { q: -3, r: 0 };
  const before = snap(s), r = apply(s, { type: "cast", actor: "cleric", spell: "healing-word", target: "wizard", slot: 1 }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /can't see/);
  assert.equal(snap(s), before);
  delete s.entities.wizard.cond.invisible;
  ok(apply(s, { type: "cast", actor: "cleric", spell: "healing-word", target: "wizard", slot: 1 }, DM));
  assert.ok(s.entities.wizard.hp > 5);
});
