// #1148: Warding Bond. The warded creature has Resistance, +1 AC and +1 to saves, and each time it takes damage the caster takes the same amount (`mirror` on damage.taken).
// The spell ends when the caster is at 0 Hit Points, when the two are more than 60 feet apart, or when it is cast again on either of them. Docs: docs/specs/rules-expansion.md, "Build notes: #1148".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { modifiers } from "../src/modifiers.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { damage } from "../src/engine/resolve.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const def = SPELLS["warding-bond"].def;
const lint = (d) => lintEntry("spells", d, { strict: false });

// The cleric at (0,0) has cast Warding Bond on the fighter at (2,0). Nobody else is in the game; no fight.
function scene({ warded = [2, 0], cleric = {} } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["fighter", "cleric", "rogue", "wizard"].includes(id)) delete s.entities[id];
  for (let q = -30; q <= 30; q++) for (let r = -12; r <= 12; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["cleric", 0, 0], ["fighter", 1, 0], ["rogue", 0, 1], ["wizard", -1, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.cleric, { hp: 100, maxHp: 100, slots: { 2: 4 }, slotsMax: { 2: 4 }, ...cleric });
  s.entities.cleric.spells.push("warding-bond");
  Object.assign(s.entities.fighter, { hp: 100, maxHp: 100, resist: [], immune: [], vuln: [] });
  const cast = ok(apply(s, { type: "cast", actor: "cleric", spell: "warding-bond", targets: ["fighter"], slot: 2 }, DM));      // touch: the fighter is next to the cleric
  ok(apply(s, { type: "place", actor: "fighter", to: { q: warded[0], r: warded[1] } }, DM));
  return { s, cast };
}
const bondOf = (s) => s.effects.find((x) => x.spell === "warding-bond");
const harm = (s, actor, amount, dtype = "fire") => ok(apply(s, { type: "harm", actor, amount, dtype }, DM)).events;
const dmg = (ev, id) => ev.filter((x) => x.type === "damage" && x.target === id);

test("the entry reads: assist (the rings and the willing are the DM's), the sharing is data", () => {
  assert.equal(def.tier, "assist");
  assert.deepEqual(lint(def), []);
  assert.deepEqual(def.effects[0].modifier, { on: "damage.taken", op: "mirror", within: 60 });
  assert.match(JSON.stringify(readEntry("spell", def, {})), /the spell's caster takes the same amount/);
  assert.equal(def.effects.filter((x) => "manual" in x).length, 1);
});

test("the linter holds a mirror to what it is", () => {
  const mk = (m) => ({ ...def, effects: [{ modifier: { ...def.effects[0].modifier, ...m } }] });
  assert.deepEqual(lint(mk({})), []);
  assert.match(lint(mk({ on: "damage.dealt" })).join(), /on damage\.taken/);
  assert.match(lint(mk({ within: 7 })).join(), /multiple of 5/);
  assert.match(lint(mk({ within: undefined })).join(), /needs `within`/);
  assert.match(lint(mk({ value: 1 })).join(), /no `value`/);
  assert.match(lint(mk({ types: ["fire"] })).join(), /no `types`/);
  assert.match(lint({ ...def, effects: [{ modifier: { on: "ac", op: "add", value: 1, within: 60 } }] }).join(), /`within` is for a `mirror`/);
});

test("damage to the warded creature is halved by its Resistance, then the caster takes the same amount, of the same type", () => {
  const { s } = scene();
  const ev = harm(s, "fighter", 21, "fire");
  assert.equal(s.entities.fighter.hp, 90, "21 halved, rounded down: 10");
  assert.equal(s.entities.cleric.hp, 90, "the caster takes the 10 the warded creature took");
  assert.deepEqual(dmg(ev, "cleric").map((x) => [x.amount, x.dtype]), [[10, "fire"]]);
  assert.equal(modifiers(s, s.entities.fighter, "damage.taken", { target: s.entities.fighter }).mirror.length, 1);
  assert.ok(ev.some((x) => x.type === "note" && x.id === "cleric" && x.actor === "fighter"));
});

test("damage that is not shared: none to the caster itself, none from the DM's setting of Hit Points", () => {
  const { s } = scene();
  harm(s, "cleric", 20);
  assert.equal(s.entities.cleric.hp, 80);
  assert.equal(s.entities.fighter.hp, 100, "the caster is not the warded creature: nothing goes back");
  ok(apply(s, { type: "setHp", actor: "fighter", hp: 50 }, DM));
  assert.equal(s.entities.cleric.hp, 80, "the DM setting Hit Points is not damage taken");
});

test("the caster's own Resistance and Immunity apply to the share; its Vulnerability too", () => {
  let { s } = scene();
  s.entities.cleric.resist = ["fire"];
  harm(s, "fighter", 40, "fire");                                   // 20 taken, halved again for the caster
  assert.equal(s.entities.cleric.hp, 90);
  ({ s } = scene());
  s.entities.cleric.immune = ["fire"];
  const ev = harm(s, "fighter", 40, "fire");
  assert.equal(s.entities.cleric.hp, 100);
  assert.equal(dmg(ev, "cleric")[0].note, "immune");
  ({ s } = scene());
  s.entities.cleric.vuln = ["fire"];
  harm(s, "fighter", 40, "fire");
  assert.equal(s.entities.cleric.hp, 60, "20 doubled");
});

test("what Temporary Hit Points soak is still damage the warded creature took; the caster's own Temporary Hit Points soak its share", () => {
  const { s } = scene();
  s.entities.fighter.tempHp = 8;
  s.entities.cleric.tempHp = 4;
  harm(s, "fighter", 20, "fire");                                   // 10 taken: 8 temporary, 2 real
  assert.equal(s.entities.fighter.tempHp, 0);
  assert.equal(s.entities.fighter.hp, 98);
  assert.equal(s.entities.cleric.hp, 94, "the same 10: 4 temporary, 6 real");
  assert.equal(s.entities.cleric.tempHp, 0);
});

test("no sharing after the spell ends (the DM's endEffect, and the hour running out)", () => {
  let { s } = scene();
  ok(apply(s, { type: "endEffect", effect: bondOf(s).id }, DM));
  assert.equal(bondOf(s), undefined);
  harm(s, "fighter", 20);
  assert.equal(s.entities.fighter.hp, 80, "no Resistance either");
  assert.equal(s.entities.cleric.hp, 100);
  ({ s } = scene());
  ok(apply(s, { type: "advanceTime", minutes: 61 }, DM));
  assert.equal(bondOf(s), undefined);
  harm(s, "fighter", 20);
  assert.equal(s.entities.cleric.hp, 100);
});

test("the caster at 0 Hit Points ends it", () => {
  const { s } = scene();
  harm(s, "cleric", 100);
  assert.ok(s.entities.cleric.hp <= 0);
  assert.equal(bondOf(s), undefined, "ended after the action");
  harm(s, "fighter", 20);
  assert.equal(s.entities.fighter.hp, 80, "no Resistance, no share");
});

test("the caster at 0 Hit Points by the share: the bond ends and nothing more is run on it", () => {
  const { s } = scene({ cleric: { hp: 10 } });
  const ev = harm(s, "fighter", 60, "fire");                        // 30 taken, the caster has 10
  assert.equal(s.entities.fighter.hp, 70);
  assert.ok(s.entities.cleric.hp <= 0);
  assert.equal(bondOf(s), undefined);
  assert.equal(ev.filter((x) => x.type === "damage" && x.target === "cleric").length, 1);
  assert.ok(ev.some((x) => x.type === "effectEnd"));
  harm(s, "fighter", 20);
  assert.equal(s.entities.fighter.hp, 50, "no Resistance now");
});

test("more than 60 feet apart ends it: when the caster moves away, and when the warded creature is moved", () => {
  let { s } = scene();
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 14, r: 0 } }, DM));     // 14 hexes of 5 feet: 70 feet
  assert.equal(bondOf(s), undefined, "settled after the action");
  harm(s, "fighter", 20);
  assert.equal(s.entities.cleric.hp, 100);
  ({ s } = scene({ warded: [12, 0] }));                              // exactly 60 feet
  assert.ok(bondOf(s));
  harm(s, "fighter", 20);
  assert.equal(s.entities.cleric.hp, 90, "60 feet is within 60 feet");
  ok(apply(s, { type: "place", actor: "cleric", to: { q: -3, r: 0 } }, DM));
  assert.equal(bondOf(s), undefined);
});

test("damage to a warded creature that is out of range with nothing having checked ends the bond first and gives no Resistance", () => {
  const { s } = scene();
  s.entities.fighter.pos = { q: 20, r: 0 };                         // moved by hand, no action has settled it
  const ev = harm(s, "fighter", 20);
  assert.equal(s.entities.fighter.hp, 80);
  assert.equal(s.entities.cleric.hp, 100);
  assert.ok(ev.some((x) => x.type === "effectEnd" && /more than 60 feet apart/.test(x.why)));
});

test("cast again on either of the connected creatures ends the earlier bond; on another creature it does not", () => {
  const { s } = scene();
  const first = bondOf(s).id;
  s.entities.rogue.slots = { 2: 4 }; s.entities.wizard.slots = { 2: 4 };
  // The cleric wards the rogue as well: the first bond stands (the text ends it only on a cast at one of its two creatures).
  ok(apply(s, { type: "cast", actor: "cleric", spell: "warding-bond", targets: ["rogue"], slot: 2 }, DM));
  assert.equal(s.effects.filter((x) => x.spell === "warding-bond").length, 2);
  assert.ok(s.effects.some((x) => x.id === first));
  // Another caster wards the fighter: it is cast again on a creature of the first bond, which ends.
  s.entities.wizard.spells.push("warding-bond");
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 3, r: 0 } }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "warding-bond", targets: ["fighter"], slot: 2 }, DM));
  assert.ok(!s.effects.some((x) => x.id === first));
  assert.equal(s.effects.filter((x) => x.spell === "warding-bond").length, 2);
  // Cast on the caster of a standing bond (the cleric): the cleric's bond on the rogue ends.
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "warding-bond", targets: ["cleric"], slot: 2 }, DM));
  assert.ok(!s.effects.some((x) => x.spell === "warding-bond" && x.source === "cleric"));
});

test("a caster that wards itself gets nothing: the bond is for another creature", () => {
  const s = newGame(3);
  s.entities.cleric.spells.push("warding-bond");
  s.entities.cleric.slots = { 2: 3 };
  const before = s.entities.cleric.ac;
  const ev = ok(apply(s, { type: "cast", actor: "cleric", spell: "warding-bond", targets: ["cleric"], slot: 2 }, DM)).events;
  assert.equal(s.effects.filter((x) => x.spell === "warding-bond").length, 0);
  assert.equal(s.entities.cleric.ac, before);
  assert.ok(ev.some((x) => x.type === "manual" && /another creature/.test(x.text)));
});

test("a bond whose caster is itself warded passes the share on once, and a ring of bonds does not run round", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["fighter", "cleric", "wizard"].includes(id)) delete s.entities[id];
  for (let q = -10; q <= 10; q++) for (let r = -5; r <= 5; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  for (const [id, q, r] of [["cleric", 0, 0], ["fighter", 1, 0], ["wizard", -1, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const id of ["cleric", "fighter", "wizard"]) Object.assign(s.entities[id], { hp: 100, maxHp: 100, slots: { 2: 4 }, slotsMax: { 2: 4 }, resist: [], immune: [], vuln: [] });
  s.entities.wizard.spells.push("warding-bond"); s.entities.cleric.spells.push("warding-bond");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "warding-bond", targets: ["cleric"], slot: 2 }, DM));   // wizard -> cleric
  ok(apply(s, { type: "cast", actor: "cleric", spell: "warding-bond", targets: ["fighter"], slot: 2 }, DM));  // cleric -> fighter (not a cast on a creature of the first bond)
  assert.equal(s.effects.filter((x) => x.spell === "warding-bond").length, 2);
  harm(s, "fighter", 40);                                           // fighter takes 20 (Resistance); the cleric takes 20, halved by the Resistance the wizard's bond gives it: 10; the wizard takes that 10
  assert.equal(s.entities.fighter.hp, 80);
  assert.equal(s.entities.cleric.hp, 90);
  assert.equal(s.entities.wizard.hp, 90, "the cleric's 10 is shared with the wizard once");
  // A ring: the fighter's bond is made to name the wizard as its caster, the wizard's bond the fighter: no creature is dealt a share twice in a chain.
  const [a, b] = s.effects.filter((x) => x.spell === "warding-bond");
  const wizardsBond = a.source === "wizard" ? a : b, clericsBond = a === wizardsBond ? b : a;
  clericsBond.source = "wizard";
  wizardsBond.source = "fighter";
  const hp = (id) => s.entities[id].hp, before = ["fighter", "cleric", "wizard"].map(hp);
  harm(s, "fighter", 40);
  assert.ok(["fighter", "cleric", "wizard"].every((id, i) => hp(id) <= before[i]));
  assert.ok(hp("fighter") < before[0] && hp("wizard") < before[2], "it ran, and it came back");
});

test("a warded creature with no place on the map: the caster's share is the DM's", () => {
  const { s } = scene();
  s.entities.fighter.pos = null;                                     // (called on the damage itself: a creature with no place is not one the rest of apply() can settle)
  const ev = [];
  damage(s, s.entities.fighter, 20, "fire", ev);
  assert.equal(s.entities.cleric.hp, 100);
  assert.ok(ev.some((x) => x.type === "manual" && /takes the same/.test(x.text)));
  assert.ok(bondOf(s), "the engine cannot measure, so it does not end it");
});

test("a share that kills a caster with no Hit Points left runs nothing more on it, and a dead caster is not dealt a share", () => {
  const { s } = scene({ cleric: { hp: 3 } });
  harm(s, "fighter", 20);
  assert.ok(s.entities.cleric.hp <= 0);
  const downs = () => s.entities.cleric.death;
  const f0 = downs()?.f ?? 0;
  harm(s, "fighter", 20);
  assert.equal(downs()?.f ?? 0, f0, "the bond ended with the first share: nothing more is dealt to the caster at 0");
});
