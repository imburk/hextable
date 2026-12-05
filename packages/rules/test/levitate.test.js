// Levitate (DEBT W93 (5); docs/specs/rules-expansion.md, "Build notes: Levitate"): the `levitate` step lifts one creature 20 feet and holds it there (a `held` part with `gentle`), the caster changes its height with
// the later action (`again: { shift: true }`, `feet`), and the end of the spell lowers it with no fall. Played through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, moveOptions } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);

// Ground from q -16 to 30, r -12 to 12; a roof 30 feet up over q 4 to 6, r -1 to 1.
function yard() {
  const tiles = {}, roof = {};
  for (let q = -16; q <= 30; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
  for (let q = 4; q <= 6; q++) for (let r = -1; r <= 1; r++) roof[`${q},${r}`] = { t: "stone" };
  return newMap({ id: "yard", name: "Yard", starts: [{ q: -15, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }, { id: "roof", name: "Roof", z: 30, tiles: roof }], objects: [] });
}
function game({ dc = "high" } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: yard() }, DM));
  s.settings.autoEngage = false;
  const w = s.entities.wizard;
  Object.assign(w, { pos: { q: -1, r: 0, z: 0 }, slots: { 2: 3 }, slotsMax: { 2: 3 }, hp: 500, maxHp: 500 });
  w.abil.int = dc === "high" ? 30 : 1;
  w.spells.push("levitate");
  return s;
}
const spawn = (s, at, { con = 1 } = {}) => {
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
  const e = s.entities[id];
  Object.assign(e, { pos: { ...at, z: at.z ?? 0 }, hp: 5000, maxHp: 5000 });
  e.abil.con = con;
  return id;
};
const cast = (s, target, extra = {}) => apply(s, { type: "cast", actor: "wizard", spell: "levitate", target, slot: 2, ...extra }, DM);
const shift = (s, feet, extra = {}) => apply(s, { type: "again", actor: "wizard", effect: s.effects.find((x) => x.spell === "levitate")?.id, feet, ...extra }, DM);
const parts = (s) => s.effects.flatMap((fx) => fx.parts.filter((p) => p.held));
const damageTo = (r, id) => r.events.filter((e) => e.type === "damage" && (e.id ?? e.target) === id).reduce((n, e) => n + e.amount, 0);
const end = (s) => ok(apply(s, { type: "endEffect", actor: "wizard", effect: s.effects.find((x) => x.spell === "levitate").id }, DM));

test("the entry: assist, lints, reads, and holds a creature with the new step and later action", () => {
  const d = SPELLS.levitate.def;
  assert.equal(d.tier, "assist");
  assert.ok(d.effects.some((st) => st.levitate === true) && d.again.shift === true);
  assert.deepEqual(lintEntry("spells", d, { pack: "t" }).filter((x) => !/homebrew|hb-t|checked|source|name of an SRD/.test(x)), []);
  assert.match(readEntry("spell", d).lines.join("\n"), /rises straight up 20 feet/);
  assert.match(readEntry("spell", d).lines.join("\n"), /change the height of the creature it holds/);
});

test("the lint wants the step in a Concentration spell aimed at one creature, and the shift in one that has the step", () => {
  const d = SPELLS.levitate.def, bad = (x) => lintEntry("spells", x, { pack: "t" }).filter((m) => /levitate|shift/.test(m) && !/homebrew|hb-t|name of an SRD/.test(m));
  assert.deepEqual(bad(d), []);
  assert.ok(bad({ ...d, concentration: false }).length >= 1);
  assert.equal(bad({ ...d, target: { area: { shape: "sphere", size: 20 } } }).length, 1);
  assert.equal(bad({ ...d, again: { time: "bonus", shift: true } }).length, 1);
  assert.equal(bad({ ...d, again: { time: "action", shift: true, aim: "same" } }).length, 1);
  assert.ok(bad({ ...d, effects: [{ manual: "x" }] }).length >= 1);
});

test("a creature that fails its Constitution save rises 20 feet, takes no harm, and stays up (no fall); one that saves is unaffected", () => {
  const s = game(), a = spawn(s, { q: -10, r: 0 }), b = spawn(s, { q: -10, r: 3 }, { con: 30 });
  s.entities.wizard.abil.int = 30;
  const r = ok(cast(s, a));
  assert.equal(s.entities[a].pos.z, 20);
  assert.equal(damageTo(r, a), 0);
  assert.equal(parts(s).length, 1);
  assert.equal(parts(s)[0].gentle, true);
  assert.ok(r.events.some((e) => e.type === "save" && e.id === a && e.success === false));
  // Another action: the gravity pass leaves it there.
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  assert.equal(s.entities[a].pos.z, 20);
  // The unwilling one that saves.
  const low = game({ dc: "low" }), c = spawn(low, { q: -10, r: 0 }, { con: 30 });
  const r2 = ok(cast(low, c));
  assert.ok(r2.events.some((e) => e.type === "save" && e.id === c && e.success === true));
  assert.equal(low.entities[c].pos.z, 0);
  assert.equal(parts(low).length, 0);
  assert.equal(s.entities[b].pos.z, 0);
});

test("the caster as the target takes no save and is lifted", () => {
  const s = game(), r = ok(cast(s, "wizard"));
  assert.equal(s.entities.wizard.pos.z, 20);
  assert.ok(!r.events.some((e) => e.type === "save"));
});

test("under a low ceiling the lift is the room there is", () => {
  const s = game();
  // A roof 15 feet up over q 4 to 6.
  const m = yard(); m.levels.find((l) => l.id === "roof").z = 15;
  ok(apply(s, { type: "loadMap", map: m }, DM));
  s.entities.wizard.pos = { q: -1, r: 0, z: 0 };
  const id = spawn(s, { q: 5, r: 0 });
  const r = ok(cast(s, id));
  assert.equal(s.entities[id].pos.z, 10, "15 feet less 5 feet of headroom");
  assert.equal(damageTo(r, id), 0);
  assert.ok(!r.events.some((e) => e.type === "fell"));
});

test("a held creature cannot walk or step", () => {
  const s = game(), id = spawn(s, { q: -2, r: 0 });
  ok(cast(s, id));
  assert.deepEqual([...moveOptions(s, s.entities[id]).values()].filter((v) => v.h.q !== -2 || v.h.r !== 0 || (v.h.z ?? 20) !== 20), []);
  assert.equal(apply(s, { type: "move", actor: id, to: { q: -3, r: 0 } }, DM).ok, false);
});

test("the caster moves the target up and down by up to 20 feet; further, past a ceiling or below the ground, or out of range is refused and changes nothing", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  ok(cast(s, id));
  ok(shift(s, 20));
  assert.equal(s.entities[id].pos.z, 40);
  assert.equal(parts(s)[0].held.z, 40, "still held where it now is");
  ok(shift(s, -15));
  assert.equal(s.entities[id].pos.z, 25);
  const before = json(s);
  for (const feet of [21, -21, 0, 2.5, "10", undefined]) { assert.equal(shift(s, feet).ok, false, String(feet)); assert.equal(json(s), before, `${feet}: nothing changed`); }
  ok(shift(s, -20));
  assert.equal(s.entities[id].pos.z, 5);
  const low = json(s);
  assert.equal(shift(s, -10).ok, false, "not below the ground");
  assert.equal(json(s), low);
  ok(shift(s, -5));
  assert.equal(s.entities[id].pos.z, 0, "on the ground, still held by the spell");
  // Out of range: the target 55 feet away horizontally, 20 up is 'max' of the two (the table rule): raise it past 60.
  const far = game(), f = spawn(far, { q: -4, r: 0 });
  ok(cast(far, f));
  assert.equal(shift(far, 20).ok, true);
  assert.equal(shift(far, 20).ok, true, "60 feet up, 15 feet across: 60 away");
  const r = shift(far, 20);
  assert.equal(r.ok, false);
  assert.match(r.error, /away|reaches/);
  // A ceiling.
  const roof = game(), g = spawn(roof, { q: 5, r: 0 });
  ok(cast(roof, g));
  const rb = json(roof);
  const rr = shift(roof, 20);
  assert.equal(rr.ok, false);
  assert.match(rr.error, /ceiling/);
  assert.equal(json(roof), rb);
});

test("only the caster may shift it, and an effect with nothing held is refused", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  ok(cast(s, id));
  const fx = s.effects.find((x) => x.spell === "levitate");
  assert.equal(apply(s, { type: "again", actor: id, effect: fx.id, feet: 5 }, DM).ok, false);
  const low = game({ dc: "low" }), c = spawn(low, { q: -10, r: 0 }, { con: 30 });
  ok(cast(low, c));
  assert.equal(shift(low, 5).ok, false, "the creature saved: nothing is held");
});

test("in a fight, another creature costs a Magic action on the caster's turn, and the caster as the target spends movement instead", () => {
  const s = game(), id = spawn(s, { q: -12, r: 0 });
  s.encounter = null;
  ok(apply(s, { type: "startEncounter", center: { q: -6, r: 0 }, radius: 12 }, DM));
  const w = s.entities.wizard, turn = () => s.encounter.order[s.encounter.turn].id;
  for (let i = 0; i < 12 && turn() !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: turn() }, DM));
  ok(cast(s, "wizard"));
  const bud = s.encounter.budget;
  const act = bud.action, moved = bud.move;
  ok(shift(s, 10));
  assert.equal(s.entities.wizard.pos.z, 30);
  assert.equal(s.encounter.budget.action, act, "no action for the caster as the target");
  assert.equal(s.encounter.budget.move, moved - 10, "10 feet of movement");
  assert.equal(w.pos.z, 30);
});

test("ending the spell lowers the creature gently: no fall damage, not Prone, nothing held", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  ok(cast(s, id));
  ok(shift(s, 20));
  const r = end(s);
  assert.equal(s.entities[id].pos.z, 0);
  assert.equal(damageTo(r, id), 0);
  assert.equal(s.entities[id].hp, 5000);
  assert.ok(!s.entities[id].cond.prone);
  assert.ok(!r.events.some((e) => e.type === "fell"));
  assert.equal(parts(s).length, 0);
});

test("a creature standing on a roof is lifted from the roof and comes down onto it", () => {
  const s = game(), id = spawn(s, { q: 5, r: 0, z: 30 });
  ok(cast(s, id));
  assert.equal(s.entities[id].pos.z, 50);
  end(s);
  assert.equal(s.entities[id].pos.z, 30);
  assert.ok(!s.entities[id].cond.prone);
});

test("Concentration lost ends it the same way: the caster failing a check brings the target down gently", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  ok(cast(s, id));
  s.entities.wizard.abil.con = 1;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "levitate", target: id, slot: 2 }, DM));      // a new Levitate ends the first (one Concentration)
  const first = s.effects.filter((x) => x.spell === "levitate");
  assert.equal(first.length, 1);
  assert.equal(s.entities[id].pos.z, 20, "held by the new one");
});

test("a creature moved by other means is no longer held: the gravity pass drops it with the fall's damage", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  ok(cast(s, id));
  ok(apply(s, { type: "place", actor: id, to: { q: -9, r: 0 } }, DM));
  assert.equal(s.entities[id].pos.z, 0);
  assert.equal(shift(s, 5).ok, false);
});

test("a flyer is held too, and stays up when the spell ends (it flies)", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  s.entities[id].speeds = { ...s.entities[id].speeds, fly: 30 };
  ok(cast(s, id));
  assert.equal(s.entities[id].pos.z, 20);
  end(s);
  assert.equal(s.entities[id].pos.z, 20, "its own wings hold it up");
});

test("a rider and its mount are the DM's, not parted", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  s.entities[id].riding = { on: "nobody" };
  const r = ok(cast(s, id));
  assert.equal(s.entities[id].pos.z, 0);
  assert.ok(r.events.some((e) => e.type === "manual" && /riding or being ridden/.test(e.text)));
});

test("a rejected cast or shift changes nothing", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  s.entities.wizard.slots = { 2: 0 };
  const before = json(s);
  assert.equal(cast(s, id).ok, false);
  assert.equal(json(s), before);
});

test("in a fight the shift is on the caster's own turn, and a caster with too little movement left cannot shift itself; nothing changes", () => {
  const s = game(), id = spawn(s, { q: -12, r: 0 });
  ok(apply(s, { type: "startEncounter", center: { q: -6, r: 0 }, radius: 12 }, DM));
  const turn = () => s.encounter.order[s.encounter.turn].id;
  for (let i = 0; i < 12 && turn() !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: turn() }, DM));
  ok(cast(s, "wizard"));
  s.encounter.budget.move = 5;
  const before = json(s);
  const r = shift(s, 10);
  assert.equal(r.ok, false);
  assert.match(r.error, /movement left/);
  assert.equal(json(s), before);
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  assert.notEqual(turn(), "wizard");
  const after = json(s), r2 = shift(s, -5);
  assert.equal(r2.ok, false);
  assert.match(r2.error, /own turn/);
  assert.equal(json(s), after);
  assert.equal(s.entities[id].pos.z, 0);
});

test("Befuddlement bars the Magic action: the caster may shift itself (part of its move), not another creature", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  ok(cast(s, id));
  const fx = s.effects.find((x) => x.spell === "levitate");
  fx.parts.push({ target: "wizard", noCast: { save: "wis", dc: 10, days: 1, next: 0 } });
  const before = json(s), r = shift(s, 5);
  assert.equal(r.ok, false);
  assert.match(r.error, /Magic action/);
  assert.equal(json(s), before);
  const me = game(), w = ok(cast(me, "wizard"));
  me.effects.find((x) => x.spell === "levitate").parts.push({ target: "wizard", noCast: { save: "wis", dc: 10, days: 1, next: 0 } });
  ok(shift(me, 5));
  assert.equal(me.entities.wizard.pos.z, 25);
  assert.ok(w.ok);
});

test("a creature held by Levitate that tries to move is told which spell holds it, not Reverse Gravity", () => {
  const s = game(), id = spawn(s, { q: -2, r: 0 });
  ok(cast(s, id));
  const r = apply(s, { type: "move", actor: id, to: { q: -3, r: 0 } }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /held aloft by Levitate/);
});

test("the caster dropped to 0 Hit Points ends the spell and the target floats gently down: no damage, not Prone", () => {
  const s = game(), id = spawn(s, { q: -10, r: 0 });
  ok(cast(s, id));
  ok(shift(s, 20));
  assert.equal(s.entities[id].pos.z, 40);
  const r = ok(apply(s, { type: "setHp", actor: "wizard", hp: 0 }, DM));
  assert.equal(s.effects.some((x) => x.spell === "levitate"), false, "the spell ended");
  assert.equal(s.entities[id].pos.z, 0);
  assert.equal(damageTo(r, id), 0);
  assert.ok(!s.entities[id].cond.prone);
  assert.ok(!r.events.some((e) => e.type === "fell"));
});
