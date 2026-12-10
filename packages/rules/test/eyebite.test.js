// Eyebite (SRD 5.2.1, level 6): a choice of effect for each target, a later action at another creature that never goes back to one that saved against this casting,
// and Asleep's ending on damage (#1050; docs/specs/rules-expansion.md, "Build notes: Eyebite"). Asleep also ends when another creature within 5 feet takes an action to shake it awake (#1612). What stays with the DM: the Panicked creature's Dash.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lintEntry } from "../src/content/schema.js";
import { SPELLS } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { breakConcentration } from "../src/durations.js";
import { RESISTANCE } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (r, re) => { assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); };
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 2, 7: 1 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("eyebite");
  s.entities.wizard.owner = "pat";
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
// A goblin that always fails a Wisdom save (`weak`) or always makes it.
const spawn = (s, q, r, wis) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.wis = wis; return e; };
const weak = (s, q, r) => spawn(s, q, r, -100), strong = (s, q, r) => spawn(s, q, r, 100);
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const later = (s, id) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, id); };
const fxOf = (s) => s.effects.find((x) => x.name === "Eyebite");
const cast = (s, target, choice, who = DM) => apply(s, { type: "cast", actor: "wizard", spell: "eyebite", slot: 6, target, choice }, who);
const again = (s, target, choice, who = DM) => apply(s, { type: "again", actor: "wizard", effect: fxOf(s).id, target, choice }, who);

test("the entry: assist, a choice of Unconscious, Frightened or Poisoned, and a later action that skips what saved", () => {
  const d = SPELLS.eyebite.def;
  assert.equal(d.tier, "assist");
  assert.deepEqual(d.again, { time: "action", aim: "new", unsaved: true });
  assert.deepEqual(d.choice, { of: "condition", from: ["unconscious", "frightened", "poisoned"] });
  const read = JSON.stringify(readEntry("spells", d, { strict: false }));
  assert.match(read, /succeeded on a saving throw against this casting/);
  assert.match(read, /The choice the cast makes is made again each time/);
  assert.match(read, /only if the caster chose Unconscious/);
});

test("lint: `again.unsaved` is true, for a later action at a new aim of a spell that saves", () => {
  const one = (extra = {}) => ({ ...structuredClone(SPELLS.eyebite.def), id: "hb-eye-gaze", name: "Gaze", source: "homebrew:eye", checked: false, ...extra });
  const probs = (e) => JSON.stringify(lintEntry("spells", e, { strict: true, pack: "eye" }));
  assert.deepEqual(JSON.parse(probs(one())), []);
  assert.match(probs(one({ again: { time: "action", aim: "new", unsaved: false } })), /again\.unsaved/);
  assert.match(probs(one({ again: { time: "action", aim: "same", unsaved: true } })), /unsaved/);
  const noSave = one({ again: { time: "action", unsaved: true }, effects: [{ condition: "poisoned" }] }); delete noSave.choice;
  assert.match(probs(noSave), /unsaved/);
  assert.match(probs(one({ target: { area: { shape: "sphere", size: 5 } } })), /unsaved/);
  // `ends.keeps` on damage is allowed; `ifChoice` of a condition choice lists its values.
  assert.match(probs(one({ effects: [{ save: "wis", onFail: [{ condition: "unconscious", ifChoice: ["prone"] }] }] })), /ifChoice/);
});

test("Asleep: a creature within 5 feet that takes an action to shake it awake wakes it, and the spell goes on (#1612)", () => {
  const s = field(), g = weak(s, 3, 0);
  fight(s); turnOf(s, "wizard");
  ok(cast(s, g.id, "unconscious"));
  assert.ok(g.cond.unconscious, "asleep");
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 2, r: 0 } }, DM));
  later(s, "fighter");
  const r = ok(apply(s, { type: "use", actor: "fighter", shake: g.id }, DM));
  assert.ok(!g.cond.unconscious, "a shake wakes it");
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === g.id && e.cond === "unconscious"));
  assert.ok(fxOf(s), "the spell goes on after a shake as after damage: `ends.keeps`");
});

test("Asleep: Unconscious until it takes damage, and the spell and its later action go on after it wakes", () => {
  const s = field(), g = weak(s, 3, 0), h = weak(s, 4, 1);
  fight(s); turnOf(s, "wizard");
  bad(cast(s, g.id), /Choose a condition/);
  bad(cast(s, g.id, "prone"), /Choose a condition/);
  const r = ok(cast(s, g.id, "unconscious"));
  assert.ok(g.cond.unconscious, "asleep");
  assert.equal(r.events.find((e) => e.type === "cast").choice, "unconscious");
  assert.ok(!g.cond.frightened && !g.cond.poisoned, "only the chosen effect");
  assert.ok(!r.events.some((e) => e.type === "manual" && /shake it awake|DM (judges|wakes)/.test(e.text)), "the shake awake is the engine's (#1612): no line tells the DM to wake it");
  // Damage wakes it, and the effect outlasts the part.
  ok(apply(s, { type: "harm", actor: g.id, amount: 1, dtype: "bludgeoning" }, DM));
  assert.ok(!g.cond.unconscious, "any damage wakes it");
  assert.ok(fxOf(s), "the spell goes on: `ends.keeps`");
  // The later action, on another creature, with a choice of its own.
  later(s, "wizard");
  const slots = { ...s.entities.wizard.slots }, action = s.encounter.budget.action;
  bad(again(s, h.id), /Choose a condition/);
  const r2 = ok(again(s, h.id, "poisoned"));
  assert.ok(h.cond.poisoned && !h.cond.unconscious, "Sickened is Poisoned");
  assert.equal(s.encounter.budget.action, action - 1, "a Magic action");
  assert.deepEqual(s.entities.wizard.slots, slots, "no slot");
  assert.equal(r2.events.some((e) => e.type === "cast"), false);
  assert.equal(s.effects.filter((x) => x.name === "Eyebite").length, 1, "the same effect");
});

test("Panicked: Frightened, and the engine reminds the DM of the Dash at the start of its turns", () => {
  const s = field(), g = weak(s, 3, 0);
  fight(s); turnOf(s, "wizard");
  ok(cast(s, g.id, "frightened"));
  assert.ok(g.cond.frightened && !g.cond.unconscious);
  const turn = fxOf(s).parts.find((p) => p.target === g.id && p.turn);
  assert.ok(turn, "an each-turn part hands the DM the Dash");
  let told = false;
  for (let i = 0; i < 12 && !told; i++) { const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); told = r.events.some((e) => e.type === "manual" && /Panicked/.test(e.text ?? "")); }
  assert.ok(told, "the DM is told at its turn");
});

test("a creature that succeeded on a save against this casting is never targeted again; one still held is not another", () => {
  const s = field(), g = strong(s, 3, 0), h = weak(s, 4, 1), k = weak(s, 5, 0);
  fight(s); turnOf(s, "wizard");
  const r = ok(cast(s, g.id, "unconscious"));
  assert.ok(r.events.some((e) => e.type === "save" && e.id === g.id && e.success));
  assert.ok(!g.cond.unconscious);
  assert.deepEqual(fxOf(s).saved, [g.id], "kept on the lasting effect");
  later(s, "wizard");
  const before = JSON.stringify(s);
  bad(again(s, g.id, "frightened"), /succeeded on a saving throw against this Eyebite/);
  bad(again(s, g.id, "frightened", PAT), /succeeded on a saving throw against this Eyebite/);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
  ok(again(s, h.id, "poisoned"));
  later(s, "wizard");
  bad(again(s, h.id, "frightened"), /already held by this Eyebite/);
  ok(again(s, k.id, "frightened"));
  assert.deepEqual(fxOf(s).saved, [g.id], "a failure is not remembered");
});

test("a creature that saved on the later action is remembered too, and a new casting starts a new memory", () => {
  const s = field(), g = weak(s, 3, 0), h = strong(s, 4, 1);
  fight(s); turnOf(s, "wizard");
  ok(cast(s, g.id, "poisoned"));
  later(s, "wizard");
  ok(again(s, h.id, "poisoned"));
  assert.deepEqual(fxOf(s).saved, [h.id]);
  assert.ok(!h.cond.poisoned);
  // Concentration ends with the spell: the next casting (the wizard's own) has a memory of its own.
  ok(apply(s, { type: "endEffect", effect: fxOf(s).id }, DM));
  assert.equal(fxOf(s), undefined);
  later(s, "wizard");
  ok(cast(s, h.id, "frightened"));
  assert.ok(!fxOf(s).saved.includes(g.id));
});

test("the later action's choice is checked before anything is spent", () => {
  const s = field(), g = weak(s, 3, 0), h = weak(s, 4, 1);
  fight(s); turnOf(s, "wizard");
  ok(cast(s, g.id, "frightened"));
  later(s, "wizard");
  const before = JSON.stringify(s);
  bad(again(s, h.id, "charmed"), /Choose a condition \(unconscious, frightened, poisoned\) for Eyebite/);
  bad(again(s, h.id), /Choose a condition/);
  assert.equal(JSON.stringify(s), before);
});

test("a failed save turned into a success by Legendary Resistance is remembered, and refused later", () => {
  const s = field();
  ok(apply(s, { type: "spawn", monster: "adult-green-dragon", at: { q: 4, r: 0 }, name: "Verdigris" }, DM));
  const d = Object.values(s.entities).find((e) => e.name === "Verdigris");
  d.abil.wis = -100; d.hp = d.maxHp = 500;
  ok(apply(s, { type: "setting", key: "legendaryWindows", value: false }, DM));
  ok(apply(s, { type: "reactions", actor: d.id, set: { [RESISTANCE]: "always" } }, DM));
  fight(s); turnOf(s, "wizard");
  const r = ok(cast(s, d.id, "frightened"));
  assert.ok(r.events.some((e) => e.type === "save" && e.id === d.id && e.success), "the failed roll became a success");
  assert.ok(!d.cond.frightened);
  assert.deepEqual(fxOf(s).saved, [d.id], "remembered after Legendary Resistance had its word");
  later(s, "wizard");
  bad(again(s, d.id, "poisoned"), /succeeded on a saving throw against this Eyebite/);
});

test("Careful Spell's success is remembered too (the `sure` branch is the caster's own free cast, which Eyebite cannot aim at itself)", () => {
  const s = field(), g = weak(s, 3, 0);
  Object.assign(s.entities.wizard, { feats: [...(s.entities.wizard.feats ?? []), { id: "metamagic-careful", name: "Careful Spell", metamagic: { id: "careful", cost: 1, pool: "sorcery" } }], uses: { ...(s.entities.wizard.uses ?? {}), sorcery: 0 } });
  s.entities.wizard.abil.cha = 14;
  fight(s); turnOf(s, "wizard");
  const r = apply(s, { type: "cast", actor: "wizard", spell: "eyebite", slot: 6, target: g.id, choice: "poisoned", metamagic: ["careful"], careful: [g.id] }, DM);
  if (!r.ok) { assert.match(r.error, /Sorcery|Metamagic/, r.error); s.entities.wizard.uses.sorcery = 5; }
  const r2 = r.ok ? r : ok(apply(s, { type: "cast", actor: "wizard", spell: "eyebite", slot: 6, target: g.id, choice: "poisoned", metamagic: ["careful"], careful: [g.id] }, DM));
  assert.ok(r2.events.some((e) => e.type === "save" && e.id === g.id && e.careful), "protected by Careful Spell");
  assert.deepEqual(fxOf(s).saved, [g.id]);
  assert.ok(!g.cond.poisoned);
});

test("when the spell ends, by Concentration or by the DM, every creature it held is freed", () => {
  for (const how of ["concentration", "endEffect"]) {
    const s = field(), g = weak(s, 3, 0), h = weak(s, 4, 1), k = weak(s, 5, 0);
    fight(s); turnOf(s, "wizard");
    ok(cast(s, g.id, "unconscious"));
    later(s, "wizard"); ok(again(s, h.id, "frightened"));
    later(s, "wizard"); ok(again(s, k.id, "poisoned"));
    assert.ok(g.cond.unconscious && h.cond.frightened && k.cond.poisoned);
    if (how === "concentration") breakConcentration(s, [], "wizard", "test"); else ok(apply(s, { type: "endEffect", effect: fxOf(s).id }, DM));
    assert.equal(fxOf(s), undefined, how);
    for (const x of [g, h, k]) assert.deepEqual(Object.keys(x.cond).filter((c) => x.cond[c]), [], `${how}: ${x.name} is free`);
  }
});
