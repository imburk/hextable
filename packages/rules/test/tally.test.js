// #1081: a repeated save counted to a tally (`ends.tally`): Flesh to Stone and Contagion. Built to docs/specs/rules-expansion.md, "Build notes: #1081".
// The DC is the part's own (`p.dc`), so a test makes a save certain by moving it: very low always succeeds, very high always fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { effectsOf, startEffect } from "../src/durations.js";
import { KIT } from "../src/engine/resolve.js";
import { playerView } from "../src/view.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 0 } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("flesh-to-stone", "contagion");
  s.entities.wizard.abil.int = 30;          // a Spell Save DC no Constitution 1 creature can meet
  return s;
}
const spawn = (s, monster, q, r, con = 1) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 400; e.abil.con = con; return e; };
const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), "wizard"); };
// Play on until `id`'s turn has ended once (the wizard's turn is passed too); the events of that last turn's end.
function turnOf(s, id) {
  for (let i = 0; i < 60; i++) {
    const was = current(s), r = ok(apply(s, { type: "endTurn", actor: was }, DM));
    if (was === id) return r.events;
  }
  assert.fail("its turn never came");
}
const fxOf = (s, name) => effectsOf(s).find((x) => x.name === name);
const partOf = (s, name, cond) => fxOf(s, name)?.parts.find((p) => p.cond === cond);
const setDc = (s, name, cond, dc) => { partOf(s, name, cond).dc = dc; };
const saves = (ev) => ev.filter((x) => x.type === "save");
function stoned() {
  const s = field(), wolf = spawn(s, "dire-wolf", 3, 0);
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "flesh-to-stone", slot: 6, targets: [wolf.id], target: wolf.id }, DM));
  assert.ok(wolf.cond.restrained, "restrained by a failed first save");
  return { s, wolf };
}

test("Flesh to Stone: three successes, not in a row, end the spell on the target", () => {
  const { s, wolf } = stoned();
  const seq = [true, false, true, false, true];
  let ev;
  seq.forEach((win, i) => {
    setDc(s, "Flesh to Stone", "restrained", win ? -99 : 99);
    ev = turnOf(s, wolf.id);
    assert.equal(saves(ev).length, 1, `one save at the end of turn ${i + 1}`);
    if (i < 4) { assert.ok(wolf.cond.restrained, `still restrained after save ${i + 1}`); assert.ok(!wolf.cond.petrified); }
  });
  assert.equal(wolf.cond.restrained, undefined, "the third success lets it go");
  assert.equal(wolf.cond.petrified, undefined);
  assert.equal(fxOf(s, "Flesh to Stone"), undefined, "the spell is over");
  assert.equal(s.entities.wizard.concentrating ?? null, null, "and the caster's Concentration with it");
});

test("Flesh to Stone: three failures, not in a row, turn it to stone and the saves stop", () => {
  const { s, wolf } = stoned();
  const seq = [false, true, false, true, false];
  seq.forEach((win, i) => {
    setDc(s, "Flesh to Stone", "restrained", win ? -99 : 99);
    turnOf(s, wolf.id);
    assert.equal(!!wolf.cond.petrified, i === 4, `petrified only on the third failure (turn ${i + 1})`);
  });
  const p = partOf(s, "Flesh to Stone", "restrained");
  assert.deepEqual([p.tally.ok, p.tally.bad, p.tally.done], [2, 3, true]);
  assert.ok(wolf.cond.restrained && wolf.cond.petrified);
  setDc(s, "Flesh to Stone", "restrained", -99);
  assert.equal(saves(turnOf(s, wolf.id)).length, 0, "no more saves once it is stone");
  assert.ok(wolf.cond.petrified);
});

test("Flesh to Stone: Concentration lost before three ends it, and nothing is turned to stone", () => {
  const { s, wolf } = stoned();
  setDc(s, "Flesh to Stone", "restrained", 99);
  turnOf(s, wolf.id); turnOf(s, wolf.id);
  assert.equal(partOf(s, "Flesh to Stone", "restrained").tally.bad, 2);
  const r = ok(apply(s, { type: "endEffect", actor: "wizard", effect: fxOf(s, "Flesh to Stone").id }, DM));
  assert.ok(r.events.some((e) => e.type === "effectEnd"));
  assert.equal(wolf.cond.restrained, undefined);
  assert.equal(wolf.cond.petrified, undefined);
});

test("Flesh to Stone: the stone stays if Concentration lasts the whole minute, and goes with it if not", () => {
  const { s, wolf } = stoned();
  setDc(s, "Flesh to Stone", "restrained", 99);
  for (let i = 0; i < 3; i++) turnOf(s, wolf.id);
  assert.ok(wolf.cond.petrified);
  for (let i = 0; i < 14 && fxOf(s, "Flesh to Stone"); i++) turnOf(s, wolf.id);
  assert.equal(fxOf(s, "Flesh to Stone"), undefined, "the minute is up");
  assert.ok(wolf.cond.petrified, "it stays stone");
  assert.equal(wolf.cond.petrified.effect, undefined, "with nothing of the spell holding it");
  assert.equal(wolf.cond.restrained, undefined);
  // The other way: Concentration given up after the failures took hold.
  const t = stoned();
  setDc(t.s, "Flesh to Stone", "restrained", 99);
  for (let i = 0; i < 3; i++) turnOf(t.s, t.wolf.id);
  assert.ok(t.wolf.cond.petrified);
  ok(apply(t.s, { type: "endEffect", actor: "wizard", effect: fxOf(t.s, "Flesh to Stone").id }, DM));
  assert.equal(t.wolf.cond.petrified, undefined, "broken early, the stone goes too");
});

test("Flesh to Stone: a success on the first save leaves its Speed 0 until the caster's next turn, and no tally", () => {
  const s = field(), wolf = spawn(s, "dire-wolf", 3, 0, 30);
  s.entities.wizard.abil.int = 1;
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "flesh-to-stone", slot: 6, targets: [wolf.id], target: wolf.id }, DM));
  assert.equal(wolf.cond.restrained, undefined);
  const fx = fxOf(s, "Flesh to Stone");
  assert.ok(fx.parts.some((p) => p.modifier?.on === "speed" && p.modifier.value === 0));
  assert.ok(!fx.parts.some((p) => p.tally));
});

test("Contagion: three failures stop the saves and the poison lasts; three successes end it", () => {
  const s = field(), wolf = spawn(s, "dire-wolf", 1, 0);
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "contagion", target: wolf.id, choice: "str" }, DM));
  assert.ok(wolf.cond.poisoned);
  setDc(s, "Contagion", "poisoned", 99);
  for (let i = 0; i < 3; i++) turnOf(s, wolf.id);
  const p = partOf(s, "Contagion", "poisoned");
  assert.deepEqual([p.tally.ok, p.tally.bad, p.tally.done], [0, 3, true]);
  assert.ok(wolf.cond.poisoned, "still poisoned");
  setDc(s, "Contagion", "poisoned", -99);
  assert.equal(saves(turnOf(s, wolf.id)).length, 0, "no more saves");
  assert.ok(fxOf(s, "Contagion"), "the spell goes on");
  // Three successes.
  const t = field(), w2 = spawn(t, "dire-wolf", 1, 0);
  fight(t);
  ok(apply(t, { type: "cast", actor: "wizard", spell: "contagion", target: w2.id, choice: "str" }, DM));
  setDc(t, "Contagion", "poisoned", -99);
  for (let i = 0; i < 2; i++) { turnOf(t, w2.id); assert.ok(w2.cond.poisoned); }
  turnOf(t, w2.id);
  assert.equal(w2.cond.poisoned, undefined);
  assert.equal(fxOf(t, "Contagion"), undefined, "the spell ends");
});

test("the key is checked and read in words", () => {
  const def = SPELLS["flesh-to-stone"].def, lint = (d) => lintEntry("spells", d, { strict: false });
  assert.deepEqual(lint(def), []);
  const bad = (f) => { const d = structuredClone(def); f(d.effects[0].onFail[0].ends); return lint(d).join(" "); };
  assert.match(bad((e) => { e.tally = 1; }), /tally/);
  assert.match(bad((e) => { e.tally = 9; }), /tally/);
  assert.match(bad((e) => { e.at = "damaged"; }), /tally|turn boundary/);
  assert.match(bad((e) => { e.onFails = [{ condition: "petrified", ends: { on: "turnEnd" } }]; }), /onFails/);
  assert.match(bad((e) => { delete e.onFails; }), /stays/);
  const d2 = structuredClone(def); d2.effects[0].onFail[0].ends = { on: "turnEnd", tally: 3 };
  assert.match(lint(d2).join(" "), /tally/);
  const d3 = structuredClone(SPELLS.contagion.def); d3.duration = "instant"; d3.concentration = false;
  assert.match(lint(d3).join(" "), /tally|lasts/);
  assert.match(JSON.stringify(readEntry("spell", def, {})), /three failures|3 failures/);
  assert.match(JSON.stringify(readEntry("spell", SPELLS.contagion.def, {})), /3 successes end it/);
});

test("what players are sent: the tally of a creature of the party's own, the condition alone of a foe they see, nothing of one they do not know of", () => {
  // A party creature held by a DM monster's Flesh to Stone (the caster is the monster, so the effect is sent for the party's creature).
  const s = field(), goblin = spawn(s, "goblin-warrior", 3, 0);
  const rogue = s.entities.rogue; rogue.abil.con = 1;
  fight(s);
  const mine = (id) => playerView(s).effects.flatMap((fx) => fx.parts).filter((p) => p.target === id);
  // The party's own creature is restrained by hand-built part (the cast would need the monster's turn): same engine step as a cast.
  const fx = startEffect(s, { name: "Flesh to Stone", spell: "flesh-to-stone", source: goblin.id, conc: true, duration: "1 minute" });
  KIT.condition(s, rogue, "restrained", [], { actor: goblin.id, src: { name: "Flesh to Stone", spell: "flesh-to-stone", dc: 99, fx: fx.id } }, SPELLS["flesh-to-stone"].def.effects[0].onFail[0]);
  KIT.condition(s, goblin, "restrained", [], { actor: goblin.id, src: { name: "Flesh to Stone", spell: "flesh-to-stone", dc: 99, fx: fx.id } }, SPELLS["flesh-to-stone"].def.effects[0].onFail[0]);
  for (const id of [rogue.id, goblin.id]) fx.parts.find((p) => p.target === id).tally = { ok: 1, bad: 2 };
  const own = mine(rogue.id).find((p) => p.cond === "restrained");
  assert.deepEqual(own.tally, { ok: 1, bad: 2 }, "a party creature's own tally is sent");
  const foe = mine(goblin.id).find((p) => p.cond === "restrained");
  assert.equal(foe?.tally, undefined, "a foe's is not");
  assert.equal(foe?.ends, undefined);
  assert.deepEqual(Object.keys(foe ?? { target: 1, cond: 1 }).sort(), ["cond", "target"]);
  goblin.hidden = true;
  assert.deepEqual(mine(goblin.id), [], "nothing of a creature they do not know of");
});
