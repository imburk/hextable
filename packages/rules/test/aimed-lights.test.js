// #1688 (DEBT T389): Sunbeam's light sits on its caster, not on each creature in the line (a `light` step with `to: "caster"`), and Starry Wisp's hit lights its target until the end of
// the caster's next turn (a `light` step with `ends`), though the cantrip is instant. docs/specs/rules-expansion.md, "Build notes: aimed lights (#1688)".
// SRD 5.2.1: Sunbeam ("a mote of brilliant radiance shines above you. It sheds Bright Light in a 30-foot radius and Dim Light for an additional 30 feet. This light is sunlight");
// Starry Wisp ("On a hit, ... until the end of your next turn, it emits Dim Light in a 10-foot radius and can't benefit from the Invisible condition").
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { lightAt } from "../src/sight.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 10, dex: 14, con: 14, int: 16, wis: 16, cha: 16 };
const SHEETS = {
  wizard: { name: "Vex", class: "wizard", level: 11, abilities: A, skills: ["arcana", "history"], spells: ["sunbeam"] },
  bo: { name: "Bo", class: "bard", level: 5, subclass: "lore", abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 }, skills: ["persuasion", "performance", "insight"], spells: ["starry-wisp"] },
};
const lint = (def) => lintEntry("spells", def, { strict: false });

// Open grass on a dark night, the caster at the origin and a goblin (or two) in a row east of it.
function table(who, goblins = [3], seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.levels[0].light = "dark";
  s.settings.autoEngage = false;
  const sheet = SHEETS[who];
  s.entities[who] = makeEntity(derive(sheet).record, { id: who, kind: "pc", side: "party", owner: "pat", ownerName: "Pat", pos: { q: 0, r: 0, z: 0 } });
  s.entities[who].sheet = structuredClone(sheet);
  const ids = goblins.map((q) => {
    const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r: 0 } }, DM)).events[0].id;
    Object.assign(s.entities[g], { hp: 300, maxHp: 300 });
    s.entities[g].abil.con = 1; s.entities[g].abil.dex = 1;      // a failed save, whatever the die says, and a low Armor Class
    return g;
  });
  return { s, ids };
}
const at = (q) => ({ q, r: 0, z: 0 });
const lit = (s, qs) => qs.map((q) => lightAt(s, at(q)));
const lightOf = (s, id) => s.entities[id].light && [s.entities[id].light.bright, s.entities[id].light.dim];
const effectsOf = (s, spell) => (s.effects ?? []).filter((fx) => fx.spell === spell);
const fight = (s, radius = 8) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius }, DM));
function until(s, id) { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); }
const lightEvents = (r) => r.events.filter((e) => e.type === "light");
const manuals = (r, re) => r.events.filter((e) => e.type === "manual" && re.test(e.text));

test("the entries lint, and each holds the light step it needs: Sunbeam's on the caster, Starry Wisp's with its own ending", () => {
  const sun = SPELLS.sunbeam.def, wisp = SPELLS["starry-wisp"].def;
  assert.deepEqual(lint(sun), []);
  assert.deepEqual(lint(wisp), []);
  assert.deepEqual(sun.effects.find((st) => st.light), { light: { bright: 30, dim: 30 }, to: "caster" });
  assert.deepEqual(wisp.effects[0].onHit.find((st) => st.light), { light: { bright: 0, dim: 10 }, ends: { on: "turnEnd", of: "source" } });
  // Starry Wisp has nothing left for the DM; Sunbeam keeps its sunlight clause, which the engine cannot say.
  assert.equal(wisp.tier, "auto");
  assert.ok(!JSON.stringify(wisp.effects).includes('"manual"'), "no manual step in Starry Wisp");
  assert.equal(sun.tier, "assist");
  assert.ok(sun.effects.some((st) => /sunlight/i.test(st.manual ?? "")), "Sunbeam says what the engine cannot: the light is sunlight");
});

test("the vocabulary: `to: \"caster\"` on a light step is for a top-level step of a spell that lasts; `ends` is a turn boundary", () => {
  const sun = SPELLS.sunbeam.def, wisp = SPELLS["starry-wisp"].def;
  const says = (def, effects) => lint({ ...def, effects }).join(" | ");
  const light = { light: { bright: 30, dim: 30 } };
  assert.deepEqual(lint({ ...sun, effects: [sun.effects[0], { ...light, to: "caster" }] }), []);
  assert.match(says(sun, [sun.effects[0], { ...light, to: "target" }]), /`to`/);
  assert.match(says(sun, [{ save: "con", onFail: [{ ...light, to: "caster" }] }]), /top-level/);
  assert.match(says(sun, [sun.effects[0], { ...light, to: "caster", ends: { on: "turnEnd" } }]), /`to`/);
  assert.match(says({ ...sun, duration: "instant", concentration: false, again: undefined }, [sun.effects[0], { ...light, to: "caster" }]), /`to`/);
  assert.match(says(wisp, [{ attack: "ranged", kind: "spell", onHit: [{ light: { bright: 0, dim: 10 }, ends: { on: "save", save: "dex", at: "turnEnd" } }] }]), /`ends`/);
  assert.match(says(wisp, [{ attack: "ranged", kind: "spell", onHit: [{ light: { bright: 0, dim: 10 }, ends: { on: "turnEnd", keeps: true } }] }]), /`ends`/);
  assert.deepEqual(says(wisp, [{ attack: "ranged", kind: "spell", onHit: [{ light: { bright: 0, dim: 5 }, ends: { on: "turnStart", of: "source" } }] }]), "");
});

test("Sunbeam: the caster sheds Bright Light 30 feet and Dim Light 30 feet more, and no creature in the line does", () => {
  const { s, ids } = table("wizard", [2, 4]);
  fight(s); until(s, "wizard");
  assert.deepEqual(lit(s, [0, 5, 6, 7, 8, 9, 10, 11, 12]), Array(9).fill("dark"));
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "sunbeam", slot: 6, hex: { q: 5, r: 0 } }, DM));
  assert.ok(r.events.filter((e) => e.type === "save").length === 2, "the line caught both goblins");
  assert.deepEqual(lightEvents(r).map((e) => [e.id, e.bright, e.dim]), [["wizard", 30, 30]], "one light, on the caster, however many the line caught");
  assert.deepEqual(lightOf(s, "wizard"), [30, 30]);
  for (const g of ids) assert.equal(s.entities[g].light, undefined, "no creature in the line sheds the light");
  assert.equal(manuals(r, /already carries a light/).length, 0, "nothing is handed to the DM for a second light");
  // 30 feet Bright, 30 more Dim: six hexes of five feet each.
  assert.deepEqual(lit(s, [0, 5, 6, 7, 11, 12, 13]), ["bright", "bright", "bright", "dim", "dim", "dim", "dark"]);
  assert.equal(lightAt(s, at(6)), "bright");
  assert.equal(lightAt(s, at(7)), "dim");
  assert.equal(lightAt(s, at(12)), "dim");
  assert.equal(lightAt(s, at(13)), "dark");
  // It goes where the caster goes (the goblins stay dark).
  s.entities.wizard.pos = at(-10);
  assert.equal(lightAt(s, at(-10 + 6)), "bright");
  assert.equal(lightAt(s, at(4)), "dark");
});

test("Sunbeam: the line catching nobody still lights the caster, and a later action of the spell adds no second light and no word to the DM about one", () => {
  const { s } = table("wizard", [9]);
  fight(s, 12); until(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "sunbeam", slot: 6, hex: { q: -5, r: 0 } }, DM));
  assert.equal(r.events.filter((e) => e.type === "save").length, 0, "nobody in the line");
  assert.deepEqual(lightOf(s, "wizard"), [30, 30], "the caster is lit all the same");
  const [fx] = effectsOf(s, "sunbeam");
  assert.equal(fx.parts.filter((p) => p.light).length, 1);
  // The sunlight clause is the DM's, said with the cast.
  assert.equal(manuals(r, /sunlight/i).length, 1);
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); until(s, "wizard");
  const again = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 5, r: 0 } }, DM));
  assert.equal(lightEvents(again).length, 0, "the light is already there: none is laid again");
  assert.equal(manuals(again, /already carries a light/).length, 0);
  assert.equal(effectsOf(s, "sunbeam")[0].parts.filter((p) => p.light).length, 1, "and the effect holds the one part");
  assert.deepEqual(lightOf(s, "wizard"), [30, 30]);
});

test("Sunbeam: the light goes out when the spell ends (Concentration broken), and not before", () => {
  const { s } = table("wizard", [3]);
  fight(s); until(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "sunbeam", slot: 6, hex: { q: 5, r: 0 } }, DM));
  const [fx] = effectsOf(s, "sunbeam");
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); until(s, "wizard");
  assert.deepEqual(lightOf(s, "wizard"), [30, 30], "still lit a round later");
  const r = ok(apply(s, { type: "endEffect", actor: "wizard", effect: fx.id }, { role: "player", userId: "pat" }));
  assert.ok(r.events.some((e) => e.type === "light" && e.id === "wizard" && e.bright === 0 && e.dim === 0), "the light is put out");
  assert.equal(s.entities.wizard.light, undefined);
  assert.equal(effectsOf(s, "sunbeam").length, 0);
  assert.equal(lightAt(s, at(2)), "dark");
});

test("Sunbeam: a caster already carrying a light keeps it, and the DM is told once", () => {
  const { s } = table("wizard", [3]);
  ok(apply(s, { type: "setLight", actor: "wizard", light: { bright: 20, dim: 20 } }, DM));
  fight(s); until(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "sunbeam", slot: 6, hex: { q: 5, r: 0 } }, DM));
  assert.equal(manuals(r, /already carries a light/).length, 1);
  assert.deepEqual(lightOf(s, "wizard"), [20, 20], "the light it carried stands");
});

// A hit and a miss are both wanted: the goblin's Armor Class is set to settle it, and a seed where the die is not a 1 or a 20 is taken.
const wisp = (s, g) => ok(apply(s, { type: "cast", actor: "bo", spell: "starry-wisp", target: g }, DM));
const hit = (r, g) => r.events.some((e) => e.type === "damage" && e.target === g);
function aimed(wantHit, goblins = [4]) {
  for (let seed = 1; seed < 60; seed++) {
    const { s, ids } = table("bo", goblins, seed);
    for (const g of ids) s.entities[g].ac = wantHit ? 1 : 40;
    fight(s); until(s, "bo");
    const probe = structuredClone(s);
    if (hit(wisp(probe, ids[0]), ids[0]) === wantHit) return { s, g: ids[0], ids };
  }
  assert.fail("no seed");
}

test("Starry Wisp: a hit lights the target with Dim Light 10 feet, until the end of the caster's next turn and not before", () => {
  const { s, g } = aimed(true);
  assert.deepEqual(lit(s, [1, 2, 3, 4, 5, 6, 7]), Array(7).fill("dark"));
  const r = wisp(s, g);
  assert.ok(hit(r, g));
  assert.deepEqual(lightEvents(r).map((e) => [e.id, e.bright, e.dim]), [[g, 0, 10]]);
  assert.equal(manuals(r, /Dim Light/).length, 0, "nothing of the light is the DM's now");
  assert.deepEqual(lightOf(s, g), [0, 10]);
  assert.equal(lightAt(s, at(4)), "dim", "on the target");
  assert.equal(lightAt(s, at(6)), "dim", "10 feet round it (two hexes)");
  assert.equal(lightAt(s, at(7)), "dark", "and no more");
  const [fx] = effectsOf(s, "starry-wisp");
  assert.ok(fx.parts.some((p) => p.light && p.target === g && p.ends?.on === "turnEnd"), "the part keeps its own turn end");
  // Through the rest of this round, and the caster's next turn, until it ends.
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
  assert.deepEqual(lightOf(s, g), [0, 10], "still lit through the rest of the round");
  until(s, "bo");
  assert.deepEqual(lightOf(s, g), [0, 10], "and at the start of the caster's next turn");
  const end = ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
  assert.ok(end.events.some((e) => e.type === "light" && e.id === g && e.bright === 0 && e.dim === 0), "put out at the end of that turn");
  assert.equal(s.entities[g].light, undefined);
  assert.equal(lightAt(s, at(4)), "dark");
  assert.equal(effectsOf(s, "starry-wisp").length, 0, "and the effect that held it is gone with its parts");
});

test("Starry Wisp: a miss lights nothing and leaves no effect behind", () => {
  const { s, g } = aimed(false);
  const r = wisp(s, g);
  assert.ok(!hit(r, g));
  assert.equal(lightEvents(r).length, 0);
  assert.equal(s.entities[g].light, undefined);
  assert.equal(effectsOf(s, "starry-wisp").length, 0);
  assert.equal(lightAt(s, at(4)), "dark");
});

test("Starry Wisp: a target already carrying a light keeps it, the DM is told, and the denial still holds", () => {
  const { s, g } = aimed(true);
  ok(apply(s, { type: "setLight", actor: g, light: { bright: 5, dim: 5 } }, DM));
  const r = wisp(s, g);
  assert.ok(hit(r, g));
  assert.equal(manuals(r, /already carries a light/).length, 1);
  assert.deepEqual(lightOf(s, g), [5, 5], "the light it carried stands");
  const [fx] = effectsOf(s, "starry-wisp");
  assert.ok(fx.parts.some((p) => p.modifier?.op === "deny" && p.target === g), "the Invisible denial is laid all the same");
  assert.ok(!fx.parts.some((p) => p.light));
});

test("Starry Wisp: hit again before the light is out, the target is lit to the end of the caster's next turn from now, as one light", () => {
  const { s, g } = aimed(true);
  wisp(s, g);
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM)); until(s, "bo");
  assert.deepEqual(lightOf(s, g), [0, 10], "the first light is still on it at the caster's next turn");
  s.entities[g].hp = s.entities[g].maxHp = 300;
  const r = wisp(s, g);
  assert.ok(hit(r, g), "hit again (the Armor Class is 1)");
  assert.equal(manuals(r, /already carries a light/).length, 0, "its own earlier light is not another's: the DM is told nothing");
  assert.deepEqual(lightOf(s, g), [0, 10]);
  assert.equal(s.entities[g].light.fx, effectsOf(s, "starry-wisp").find((fx) => fx.parts.some((p) => p.light && !p.ended)).id, "held by the new effect");
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
  assert.deepEqual(lightOf(s, g), [0, 10], "the first effect's end passes it by: this turn's end does not take the new light");
  until(s, "bo");
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
  assert.equal(s.entities[g].light, undefined, "gone at the end of the caster's next turn from the second hit");
});

test("Starry Wisp: two goblins hit on different turns are each lit to the end of the caster's next turn after their own hit", () => {
  const { s, ids } = aimed(true, [4, 5]);
  const [a, b] = ids;
  wisp(s, a);
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM)); until(s, "bo");
  const r = wisp(s, b);
  assert.ok(hit(r, b));
  assert.deepEqual(lightOf(s, a), [0, 10]);
  assert.deepEqual(lightOf(s, b), [0, 10]);
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
  assert.equal(s.entities[a].light, undefined, "the first goblin's light is out at the end of this turn");
  assert.deepEqual(lightOf(s, b), [0, 10], "the second's is not");
  until(s, "bo");
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
  assert.equal(s.entities[b].light, undefined);
});

test("Starry Wisp: the caster dies after the hit, the light and the Invisible denial from the same hit are gone at once, and the effect with them", () => {
  const { s, g } = aimed(true);
  wisp(s, g);
  assert.deepEqual(lightOf(s, g), [0, 10]);
  assert.ok(effectsOf(s, "starry-wisp").length, "held by its bound effect");
  const r = ok(apply(s, { type: "harm", actor: "bo", amount: 999 }, DM));
  assert.ok(s.entities.bo.dead, "the caster is dead");
  assert.ok(r.events.some((e) => e.type === "light" && e.id === g && e.bright === 0 && e.dim === 0), "the light is put out");
  assert.equal(s.entities[g].light, undefined);
  assert.equal(effectsOf(s, "starry-wisp").length, 0, "no effect is left to wait for a turn that never comes");
  assert.ok(!s.effects.some((fx) => fx.parts.some((p) => p.modifier?.op === "deny" && !p.ended && p.target === g)), "and the denial of Invisible is gone too");
  assert.equal(lightAt(s, at(4)), "dark");
});

test("a caster at 0 Hit Points but not dead still has its turns: the light stays to the end of its next turn", () => {
  const { s, g } = aimed(true);
  wisp(s, g);
  s.entities.bo.hp = 0;
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
  assert.deepEqual(lightOf(s, g), [0, 10]);
});

// A caster that dies OFF its own turn: no turn end of its own is left to put the light out, so the death must (the normal boundary is not what ends it). A second party member stays alive, so the fight goes on
// (the end of a fight clears effects too). Three ways to die: massive damage / a kill, damage to a creature already dying, a third failed Death Saving Throw.
function offTurn() {
  const { s, g } = aimed(true);
  s.entities.fighter = makeEntity(derive({ name: "Fi", class: "fighter", level: 5, abilities: A, skills: ["athletics"] }).record, { id: "fighter", kind: "pc", side: "party", owner: "pat", ownerName: "Pat", pos: { q: -1, r: 0, z: 0 } });
  s.encounter.order.push({ id: "fighter", init: 1, dex: 10 });
  wisp(s, g);
  assert.deepEqual(lightOf(s, g), [0, 10]);
  ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
  assert.notEqual(current(s), "bo", "it is not the caster's turn");
  return { s, g };
}
const goneOut = (s, g, r) => {
  assert.ok(s.entities.bo.dead);
  assert.ok(s.encounter, "the fight goes on");
  assert.equal(s.entities[g].light, undefined, "the light is out");
  assert.ok(r.events.some((e) => e.type === "light" && e.id === g && e.bright === 0 && e.dim === 0));
  assert.equal(effectsOf(s, "starry-wisp").length, 0);
  assert.ok(!s.effects.some((fx) => fx.parts.some((p) => p.modifier?.op === "deny" && !p.ended && p.target === g)), "and so is the denial of Invisible");
};

test("Starry Wisp: the caster dies off its own turn (massive damage), and the light goes out then", () => {
  const { s, g } = offTurn();
  goneOut(s, g, ok(apply(s, { type: "harm", actor: "bo", amount: 999 }, DM)));
});

test("Starry Wisp: a caster already dying takes damage and dies, and the light goes out then", () => {
  const { s, g } = offTurn();
  ok(apply(s, { type: "harm", actor: "bo", amount: s.entities.bo.hp }, DM));
  assert.ok(!s.entities.bo.dead && s.entities.bo.death, "dying, not dead");
  assert.deepEqual(lightOf(s, g), [0, 10], "a dying caster has its turns still");
  s.entities.bo.death.f = 2;
  goneOut(s, g, ok(apply(s, { type: "harm", actor: "bo", amount: 1 }, DM)));
});

test("Starry Wisp: a caster's third failed Death Saving Throw ends the light", () => {
  const { s, g } = offTurn();
  ok(apply(s, { type: "harm", actor: "bo", amount: s.entities.bo.hp }, DM));
  let all = [];
  for (let i = 0; i < 200 && !s.entities.bo.dead; i++) {
    if (current(s) !== "bo" && s.entities.bo.death) s.entities.bo.death = { s: 0, f: 2 };      // two failures: one more kills it, and its save comes at the start of its turn
    const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); all.push(...r.events);
  }
  assert.ok(all.some((e) => e.type === "deathSave" && e.dead), "it died of its third failed save");
  goneOut(s, g, { events: all });
});
