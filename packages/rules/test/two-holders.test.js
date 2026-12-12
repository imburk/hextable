// A condition held by two lasting effects (DEBT T158 (5)): the second effect gets its part, `t.cond[id]` names the first, and when that one ends the condition goes to the next instead of ending.
// Every test casts through apply(): Entangle (the cleric) and Web (the wizard) on one goblin, Sunburst for a timed Blinded. docs/specs/rules-expansion.md, "Build notes: a condition held by two effects".
import assert from "node:assert/strict";
import { test } from "node:test";
import { breakConcentration, effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const at = { q: 2, r: 0 };

// The wizard (Web) and the cleric (Entangle) with certain casts, and a goblin that fails every save; a fight is begun.
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 1] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  const w = s.entities.wizard, c = s.entities.cleric;
  Object.assign(w, { slots: { 1: 4, 2: 3, 3: 3, 8: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 8: 1 } }); w.abil.int = 30; w.abil.wis = 30; w.abil.cha = 30; w.spells.push("web", "sunburst");
  Object.assign(c, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } }); c.abil.wis = 30; c.spells.push("entangle");
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 900, maxHp: 900 }); s.entities[g].abil.str = 1; s.entities[g].abil.con = 1; s.entities[g].abil.dex = 1;
  s.gob = g;
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  return s;
}
const cast = (s, who, spell, extra = {}) => { turnOf(s, who); return ok(apply(s, { type: "cast", actor: who, spell, hex: at, ...extra }, DM)); };
const fxOf = (s, spell) => effectsOf(s).find((x) => x.spell === spell);
const live = (s, cond = "restrained") => effectsOf(s).flatMap((fx) => fx.parts.filter((p) => p.target === s.gob && p.cond === cond && !p.ended).map(() => fx));
// Each spell the goblin fails on, in the order given; Web's zone catches it at the start of its turn.
function both(order = ["entangle", "web"]) {
  const s = field();
  for (const sp of order) {
    if (sp === "entangle") cast(s, "cleric", "entangle"); else { cast(s, "wizard", "web", { slot: 2 }); turnOf(s, s.gob); }
    assert.ok(s.entities[s.gob].cond.restrained, `restrained after ${sp}`);
  }
  assert.deepEqual(names(s), ["entangle", "web"]);
  return s;
}
const names = (s) => live(s).map((x) => x.spell).sort();

test("Entangle then Web: both effects hold the Restrained; it names the first; one cond event", () => {
  const s = field();
  const r1 = cast(s, "cleric", "entangle"); cast(s, "wizard", "web", { slot: 2 });
  const r2 = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, s.gob);
  assert.deepEqual(names(s), ["entangle", "web"]);
  assert.equal(r1.events.filter((e) => e.type === "cond" && e.id === s.gob && e.cond === "restrained").length, 1);
  assert.equal(r2.events.filter((e) => e.type === "cond" && e.id === s.gob && e.cond === "restrained").length, 0, "no second cond event");
  assert.deepEqual(names(s), ["entangle", "web"]);
  assert.equal(s.entities[s.gob].cond.restrained.effect, fxOf(s, "entangle").id);
});

test("Entangle's Concentration drops: still Restrained by Web; then Web ends: free", () => {
  const s = both();
  const web = fxOf(s, "web");
  const ev = [];
  breakConcentration(s, ev, "cleric", "test");
  assert.ok(!fxOf(s, "entangle"));
  assert.ok(s.entities[s.gob].cond.restrained, "Web still holds it");
  assert.equal(s.entities[s.gob].cond.restrained.effect, web.id);
  assert.ok(!ev.some((e) => e.type === "condEnd" && e.id === s.gob), "no condEnd");
  const ev2 = [];
  breakConcentration(s, ev2, "wizard", "test");
  assert.equal(s.entities[s.gob].cond.restrained, undefined);
  assert.ok(ev2.some((e) => e.type === "condEnd" && e.id === s.gob));
});

test("the reverse order: Web first, then Entangle; Web ends, Entangle holds; then free", () => {
  const s = both(["web", "entangle"]);
  assert.equal(s.entities[s.gob].cond.restrained.effect, fxOf(s, "web").id);
  breakConcentration(s, [], "wizard", "test");
  assert.ok(s.entities[s.gob].cond.restrained);
  assert.equal(s.entities[s.gob].cond.restrained.effect, fxOf(s, "entangle").id);
  breakConcentration(s, [], "cleric", "test");
  assert.equal(s.entities[s.gob].cond.restrained, undefined);
});

test("the second effect ending first changes nothing on the creature", () => {
  const s = both();
  const before = JSON.stringify(s.entities[s.gob].cond);
  breakConcentration(s, [], "wizard", "test");
  assert.equal(JSON.stringify(s.entities[s.gob].cond), before);
  assert.deepEqual(names(s), ["entangle"]);
});

test("escape from one hold leaves the other; each is escaped in its turn", () => {
  const s = both();
  const g = s.entities[s.gob];
  fxOf(s, "entangle").escapeDc = 1; fxOf(s, "web").escapeDc = 1; g.abil.str = 30;
  ok(apply(s, { type: "endEncounter" }, DM));                               // out of a fight an attempt costs nothing
  ok(apply(s, { type: "escape", actor: s.gob, effect: fxOf(s, "entangle").id }, DM));           // two hold it: it says which (#1185)
  assert.ok(g.cond.restrained, "Web holds it");
  assert.equal(g.cond.restrained.effect, fxOf(s, "web").id);
  assert.deepEqual(names(s), ["web"]);
  assert.ok(fxOf(s, "entangle"), "the spell goes on for others");
  ok(apply(s, { type: "escape", actor: s.gob }, DM));
  assert.equal(g.cond.restrained, undefined);
});

// Blindness/Deafness (the cleric: Constitution save at the end of each of its turns) and Sunburst (the wizard: the same, and 1 minute from the cast: a timed part of a kid effect of its own).
const blind = (s, who, spell, slot) => { if (spell !== "sunburst") delete s.entities[who].cond.blinded; /* Sunburst blinds the caster too, and a Blinded caster cannot see its target (`see`, T400) */ cast(s, who, spell, { slot, ...(spell === "sunburst" ? {} : { target: s.gob, choice: "blinded" }) }); return s.entities[s.gob].cond.blinded; };
const dcOf = (s, spell, n) => { for (const fx of effectsOf(s)) if (fx.spell === spell) for (const p of fx.parts) if (p.target === s.gob && p.cond === "blinded") p.dc = n; };
function blinded(first) {
  const s = field();
  s.entities.cleric.spells.push("blindness-deafness"); s.entities.cleric.abil.wis = 30;
  const go = (sp) => (sp === "sunburst" ? blind(s, "wizard", "sunburst", 8) : blind(s, "cleric", "blindness-deafness", 2));
  go(first); go(first === "sunburst" ? "blindness-deafness" : "sunburst");
  assert.deepEqual(live(s, "blinded").map((x) => x.spell).sort(), ["blindness-deafness", "sunburst"]);
  return s;
}
const endRound = (s) => { const g = s.entities[s.gob]; turnOf(s, s.gob); ok(apply(s, { type: "endTurn", actor: s.gob }, DM)); return g; };

for (const first of ["sunburst", "blindness-deafness"]) {
  test(`a repeated save ends one Blinded part only (${first} first); the other holds until its own save`, () => {
    const s = blinded(first), g = s.entities[s.gob];
    const named = g.cond.blinded.effect, other = first === "sunburst" ? "blindness-deafness" : "sunburst";
    assert.equal(effectsOf(s).find((x) => x.id === named).spell, first);
    dcOf(s, first, 1); dcOf(s, other, 99);                                  // the first's save is certain, the other's cannot be made
    g.saveBonus = { con: 0 };
    endRound(s);
    assert.ok(g.cond.blinded, "still Blinded by the other");
    assert.equal(effectsOf(s).find((x) => x.id === g.cond.blinded.effect).spell, other);
    dcOf(s, other, 1);
    endRound(s);
    assert.equal(g.cond.blinded, undefined);
  });
}

test("a timed part and an untimed-by-clock one: the earlier clock ends first and the other holds; then the clock frees it", () => {
  const s = field();
  s.entities.cleric.spells.push("blindness-deafness");
  const g = s.entities[s.gob];
  g.saveBonus = { con: -100 };                                              // no passed save: only the clock ends them
  blind(s, "cleric", "blindness-deafness", 2);
  if (s.encounter) ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "advanceTime", minutes: 0.5 }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  cast(s, "wizard", "sunburst", { slot: 8 });
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.equal(live(s, "blinded").length, 2, "two holders");
  ok(apply(s, { type: "advanceTime", minutes: 0.6 }, DM));                  // 1.1 minutes: Blindness/Deafness is over, Sunburst has 0.4 left
  assert.ok(g.cond.blinded, "Sunburst holds it");
  assert.equal(effectsOf(s).find((x) => x.id === g.cond.blinded.effect).spell, "sunburst");
  ok(apply(s, { type: "advanceTime", minutes: 0.5 }, DM));
  assert.equal(g.cond.blinded, undefined);
});

test("a cure ends the Blinded whole, whoever holds it; a later end of either effect cannot bring it back or end anything else", () => {
  const s = blinded("sunburst"), g = s.entities[s.gob];
  s.entities.cleric.spells.push("lesser-restoration"); s.entities.cleric.slots[2] = 3;
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "cast", actor: "cleric", spell: "lesser-restoration", target: s.gob, slot: 2, choice: "blinded" }, DM));
  assert.equal(g.cond.blinded, undefined);
  assert.equal(live(s, "blinded").length, 0, "every part is let go");
  ok(apply(s, { type: "condition", actor: s.gob, condition: "blinded", on: true }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "blindness-deafness");
  if (fx) breakConcentration(s, [], "cleric", "test");
  assert.ok(g.cond.blinded, "the DM's later Blinded is not taken by an old effect's end");
});

test("a condition the DM put on (no effect) is not ended by an effect's part ending", () => {
  const s = field();
  const g = s.entities[s.gob];
  ok(apply(s, { type: "condition", actor: s.gob, condition: "restrained", on: true }, DM));
  assert.equal(g.cond.restrained.effect, undefined);
  cast(s, "cleric", "entangle");
  assert.equal(g.cond.restrained.effect, undefined, "still the DM's");
  assert.deepEqual(names(s), ["entangle"], "the spell holds a part");
  breakConcentration(s, [], "cleric", "test");
  assert.ok(g.cond.restrained, "the DM's condition stays");
});

test("a cure ends an effect left with only ended parts, and its Concentration (Blindness/Deafness is held beside Sunburst's name)", () => {
  const s = field();
  s.entities.cleric.spells.push("blindness-deafness", "lesser-restoration"); s.entities.cleric.slots[2] = 3;
  blind(s, "wizard", "sunburst", 8); blind(s, "cleric", "blindness-deafness", 2);
  const bd = effectsOf(s).find((x) => x.spell === "blindness-deafness");
  bd.conc = true; s.entities.cleric.concentrating = { fx: bd.id, spell: "blindness-deafness" };      // the spell of 5.2 is not a Concentration one: make it one to see the release
  const g = s.entities[s.gob];
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 1, r: 0 } }, DM));
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "lesser-restoration", target: s.gob, slot: 2, choice: "blinded" }, DM));
  assert.equal(g.cond.blinded, undefined);
  assert.ok(!effectsOf(s).includes(bd), "the emptied effect is over");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.fx === bd.id));
});

test("the DM taking a condition off lets go of every holder; a later effect is then the only holder", () => {
  const s = both();
  const g = s.entities[s.gob];
  ok(apply(s, { type: "condition", actor: s.gob, condition: "restrained", on: false }, DM));
  assert.equal(live(s).length, 0, "no stale part");
  assert.ok(fxOf(s, "entangle") && fxOf(s, "web"), "an effect with an area stays (its zone)");
  ok(apply(s, { type: "condition", actor: s.gob, condition: "restrained", on: true }, DM));
  assert.equal(g.cond.restrained.effect, undefined);
});
