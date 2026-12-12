// Aura of Life (#1682): "While in the aura, you and your allies have Resistance to Necrotic damage, and your Hit Point maximums can't be reduced. If an ally with 0 Hit Points starts its turn in the aura,
// that ally regains 1 Hit Point." The aura covers the caster and every ally by where they stand now (`allies: 30` on the steps: modifiers.js `sources`, effects.js `turnSteps`), and
// `{ on: "hp.max", op: "immune" }` makes durations.js `lowerMaxHp` refuse a reduction an effect makes (a Vampire Spawn's Bite) and say why.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { lowerMaxHp } from "../src/durations.js";
import { maxHpHeld, modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { playerView } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const put = (s, id, q, r = 0) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
// The wizard casts; the fighter, the rogue and the cleric are its allies. The cast names nobody: the aura is its Emanation.
function field({ cast = true } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  put(s, "wizard", 0); put(s, "fighter", 3); put(s, "rogue", 3, 3); put(s, "cleric", -3, 0);
  Object.assign(s.entities.wizard, { slots: { 4: 2 }, slotsMax: { 4: 2 } });
  s.entities.wizard.spells.push("aura-of-life");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 40;
  if (cast) ok(apply(s, { type: "cast", actor: "wizard", spell: "aura-of-life" }, DM));
  return s;
}
const necrotic = (s, e) => modifiers(s, e, "damage.taken", { target: e, spellId: "x" }).resist;
const goblin = (s, q, r = 0) => s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id];
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// A Vampire Spawn beside `who` bites it on a failed save (its Hit Point maximum drops by the Necrotic damage, drain-max.test.js); returns what happened.
function bite(s, who, at) {
  const w = s.entities[who];
  put(s, who, at);
  const id = ok(apply(s, { type: "spawn", monster: "vampire-spawn", at: { q: at + 1, r: 0 } }, DM)).events[0].id;
  Object.assign(w, { hp: 300, maxHp: 300 }); w.abil.con = -100;
  s.entities[id].maxHp = 200; s.entities[id].hp = 50;
  ok(apply(s, { type: "startEncounter", center: { q: at, r: 0 }, radius: 30 }, DM));
  turnOf(s, id);
  const r = ok(apply(s, { type: "act", actor: id, action: "bite", target: who }, DM));
  return { r, w, necrotic: r.events.filter((e) => e.type === "damage" && e.target === who && e.dtype === "necrotic").reduce((n, e) => n + e.amount, 0), notes: r.events.filter((e) => e.type === "note" && e.id === who) };
}

test("data: no choice at the cast, three steps for the caster and its allies, and nothing left to the DM", () => {
  const d = SPELLS["aura-of-life"].def;
  assert.equal(d.tier, "auto");
  assert.deepEqual(d.target, { area: { shape: "emanation", size: 30 } });
  assert.equal(d.effects.some((x) => "manual" in x), false);
  assert.ok(d.effects.every((x) => x.allies === 30));
  assert.equal(lintEntry("spells", structuredClone(d), { strict: false }).length, 0);
});

test("a drain of the Hit Point maximum on an ally inside the aura is refused, and the log says why; the damage still lands", () => {
  const s = field();
  const { w, necrotic: n, notes, r } = bite(s, "fighter", 3);
  assert.ok(n > 0, "the Bite's Necrotic damage landed");
  assert.equal(w.maxHp, 300, "the maximum did not drop");
  assert.equal(w.maxLost, undefined);
  assert.equal(r.events.some((e) => e.type === "maxHp" && e.id === "fighter"), false);
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /Aura of Life.*Hit Point maximum cannot be reduced/);
  assert.ok(w.hp < 300, "the damage was taken");
});

test("the caster itself is held, and an ally outside the aura loses the maximum", () => {
  const c = field(), w = c.entities.wizard, ev = [];
  lowerMaxHp(c, ev, w, 20, true);
  assert.equal(w.maxHp, 40);
  assert.deepEqual(ev.map((e) => e.type), ["note"]);
  lowerMaxHp(c, ev, w, 10);                 // not a drain: a maximum an effect raised, given back (Aid ending)
  assert.equal(w.maxHp, 30, "what is only given back is not a reduction");
  const s = field();
  const b = bite(s, "fighter", 12);          // 60 feet from the caster
  assert.ok(b.w.maxHp < 300, "outside the aura it lands");
  assert.equal(b.w.maxLost, 300 - b.w.maxHp);
  assert.equal(b.notes.length, 0);
});

test("an ally that was not chosen and walks into the moving aura is covered; a foe in it is not", () => {
  const s = field(), r = s.entities.rogue, c = s.entities.cleric, g = goblin(s, 2, 1);
  assert.deepEqual([necrotic(s, r), necrotic(s, c)], [["necrotic"], ["necrotic"]], "allies in the aura, none named at the cast");
  assert.deepEqual(necrotic(s, g), [], "a foe in the aura");
  assert.equal(maxHpHeld(s, g), null);
  assert.equal(maxHpHeld(s, r), "Aura of Life");
  put(s, "rogue", 10);
  assert.deepEqual([necrotic(s, r), maxHpHeld(s, r)], [[], null], "50 feet out");
  put(s, "wizard", 6);                      // the aura moves with the caster: the rogue is 20 feet from it now
  assert.deepEqual([necrotic(s, r), maxHpHeld(s, r)], [["necrotic"], "Aura of Life"], "walks into the moving aura");
  ok(apply(s, { type: "harm", actor: "rogue", amount: 10, dtype: "necrotic" }, DM));
  assert.equal(r.hp, 35);
  ok(apply(s, { type: "harm", actor: "rogue", amount: 10, dtype: "fire" }, DM));
  assert.equal(r.hp, 25, "only Necrotic is resisted");
  r.dead = true;
  assert.deepEqual(necrotic(s, r), [], "a dead creature is nobody's ally here");
});

test("an ally at 0 Hit Points that starts its turn in the aura regains 1 Hit Point, chosen or not; a foe, or one out of the aura, or one that is up, does not", () => {
  for (const [who, at, hp, want] of [["rogue", null, 0, 1], ["fighter", null, 0, 1], ["rogue", 12, 0, 0], ["rogue", null, 20, 20]]) {
    const s = field(), e = s.entities[who];
    if (at !== null) put(s, who, at); e.hp = hp; if (hp === 0) e.cond.unconscious = true;
    goblin(s, 13, 0).hp = 300;
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
    for (let i = 0; i < 60 && current(s) !== who && s.encounter; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    assert.ok(s.encounter, "the fight goes on");
    assert.equal(e.hp, want, `${who} at ${at}, ${hp} Hit Points`);
  }
  const s = field(), g = goblin(s, 2, 1);
  g.hp = 0; g.cond.unconscious = true;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 60 && current(s) !== g.id && s.encounter; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(g.hp, 0, "a foe of the caster in the aura is not healed");
});

test("the aura is laid once whoever stands in it, and goes with Concentration", () => {
  const s = field();
  goblin(s, 1, 1); goblin(s, -1, 1);
  const s2 = field({ cast: false });
  goblin(s2, 1, 1); goblin(s2, -1, 1);
  ok(apply(s2, { type: "cast", actor: "wizard", spell: "aura-of-life" }, DM));
  assert.equal(s2.effects[0].parts.length, 3, "one part for each step, whatever stands in the aura");
  const fx = s.effects[0];
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(s.effects.length, 0);
  assert.deepEqual(necrotic(s, s.entities.fighter), []);
  assert.equal(maxHpHeld(s, s.entities.fighter), null);
  const b = bite(s, "fighter", 3);
  assert.ok(b.w.maxHp < 300, "after the spell ends the drain lands");
});

test("a caster that is gone holds nobody", () => {
  const s = field(), w = s.entities.wizard;
  assert.equal(s.effects[0].conc, true);
  w.dead = true;
  assert.deepEqual(necrotic(s, s.entities.fighter), [], "no caster, no aura");
  assert.equal(maxHpHeld(s, s.entities.fighter), null);
});

test("what players are sent of the effect: the size, and nothing of where anyone stands or what runs on a turn", () => {
  const s = field(), v = (id) => JSON.stringify(playerView(s, id).effects);
  const before = v("p1");
  put(s, "fighter", 12);
  assert.equal(v("p1"), before, "walking out of the aura changes nothing they are sent about it");
  assert.match(before, /"allies":true/);
  assert.doesNotMatch(before, /"turn"/);
});

test("lint and reader: allies is the size of a lasting Emanation with no choice, on a modifier put on the caster; hp.max immune stands alone", () => {
  const def = SPELLS["aura-of-life"].def;
  const bad = (edit, re) => { const e = structuredClone(def); edit(e); assert.match(lintEntry("spells", e, { strict: false }).join("\n"), re); };
  bad((e) => { e.target.area.choose = 20; }, /allies/);
  bad((e) => { e.target.area.size = 20; }, /size of the spell's Emanation/);
  bad((e) => { e.duration = "instant"; e.concentration = false; }, /allies/);
  bad((e) => { delete e.effects[0].to; }, /allies.*to: "caster"/);
  bad((e) => { e.effects[2].allies = "30"; }, /allies/);
  bad((e) => { e.effects[1].modifier.value = 1; }, /hp\.max/);
  const text = JSON.stringify(readEntry("spell", def));
  assert.match(text, /every creature on its side within 30 feet/);
  assert.match(text, /no effect can reduce/);
  // nowhere but the spell's own steps: a step inside a zone's effects, a phase or bolts is never run as one
  const moon = structuredClone(SPELLS.moonbeam.def), step = { modifier: { on: "hp.max", op: "immune" }, to: "caster", allies: 60 };
  assert.deepEqual(lintEntry("spells", structuredClone(moon), { strict: false }), []);
  for (const put of [(e) => { (e.zone.effects ??= []).push(step); }, (e) => { e.zone.phases = [{ from: 2, effects: [step] }]; }, (e) => { e.zone.phases = [{ from: 2, bolts: [step] }]; }]) {
    const e = structuredClone(moon); put(e);
    assert.match(lintEntry("spells", e, { strict: false }).join("\n"), /allies/);
  }
});
