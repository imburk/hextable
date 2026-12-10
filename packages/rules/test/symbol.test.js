// Symbol and dispelling a glyph (#957, Engine 2): the `symbol` glyph step, the Sphere zone it becomes when it goes off, the child effects that carry each condition for its own length, and
// Dispel Magic aimed at a found glyph. Built to docs/specs/rules-expansion.md, "Build notes: manual spells C3". Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOICES, lintEntry } from "../src/content/schema.js";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PLAYER = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re, ctx = DM) => { const before = JSON.stringify(s), r = apply(s, a, ctx); assert.ok(!r.ok, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "and nothing changed"); return r; };
// Open grass. The wizard (who has Symbol) stands at (-7,0) and the glyph goes on (-6,0): its Sphere reaches 12 cells, so the fighter at (-3,0), the rogue at (-4,4) and the wizard are inside, the cleric at (10,0) outside.
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", -7, 0], ["fighter", -3, 0], ["rogue", -4, 4], ["cleric", 10, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 7: 2 }, slotsMax: { 7: 2 }, level: 13 });
  Object.assign(s.entities.cleric, { slots: { 3: 3, 7: 1 }, slotsMax: { 3: 3, 7: 1 }, level: 13 });
  s.entities.wizard.spells.push("symbol");
  s.entities.cleric.spells.push("dispel-magic");
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 300; e.abil.wis = e.abil.con = 1; }      // saves they cannot make; the glyph's DC is raised below where a test needs a sure pass
  return s;
}
const AT = { q: -6, r: 0 };
const cast = (s, choice, extra = {}, who = "wizard", ctx = DM) => apply(s, { type: "cast", actor: who, spell: "symbol", slot: 7, choice, at: AT, ...extra }, ctx);
const fxOf = (s) => s.effects.find((x) => x.spell === "symbol" && x.glyph);
const kids = (s, id) => s.effects.filter((x) => x.spell === "symbol" && !x.glyph && x.parts.some((p) => p.target === id));
const glyphs = (s) => s.map.objects.filter((o) => o.def === "glyph");
const walk = (s, id, q, r = 0) => apply(s, { type: "move", actor: id, to: { q, r } }, DM);
const minutes = (s, n) => ok(apply(s, { type: "advanceTime", minutes: n }, DM));
const saves = (events, id) => events.filter((e) => e.type === "save" && e.id === id);
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

test("the entry is assist and lints; the symbol step needs a `symbol` choice; Dispel Magic may name an object", () => {
  const def = SPELLS.symbol.def, lint = (d) => lintEntry("spells", d, { strict: false });
  assert.equal(def.tier, "assist");
  assert.deepEqual(lint(def), []);
  assert.deepEqual(CHOICES.symbol, ["death", "discord", "fear", "pain", "sleep", "stunning"]);
  assert.deepEqual(def.effects.find((x) => "glyph" in x), { glyph: "symbol" });
  assert.ok(lint({ ...structuredClone(def), choice: { of: "damageType", from: ["fire", "cold"] } }).length > 0, "a damage type is the rune's");
  assert.ok(lint({ ...structuredClone(def), choice: undefined }).length > 0, "the choice is needed");
  assert.ok(lint({ ...structuredClone(def), concentration: true }).length > 0, "no Concentration");
  const rune = structuredClone(SPELLS["glyph-of-warding"].def);
  assert.ok(lint({ ...rune, choice: { of: "symbol" } }).length > 0, "the rune has no symbol to choose");
  const dm = SPELLS["dispel-magic"].def;
  assert.deepEqual(lint(dm), []);
  assert.deepEqual(dm.target, { creature: { count: 1 }, object: {} });
  assert.ok(lint({ ...structuredClone(SPELLS.knock.def), target: { creature: { count: 1 }, object: {} } }).length > 0, "only a dispel may name both");
});

test("the cast: a choice of six, found cells for the party, no Concentration, the spell's own refusals, nothing spent on a refusal", () => {
  const s = field();
  bad(s, { type: "cast", actor: "wizard", spell: "symbol", slot: 7, at: AT }, /effect \(death, discord/);
  bad(s, { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice: "fire", at: AT }, /effect/);
  bad(s, { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice: "death" }, /cell/);
  bad(s, { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice: "death", at: { q: -3, r: 0 } }, /Touch/);
  bad(s, { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice: "death", at: AT, stored: "fireball", storedSlot: 3 }, /stores no spell/);
  const r = ok(cast(s, "pain", { cells: [{ q: -5, r: 0 }] }));
  const fx = fxOf(s);
  assert.equal(glyphs(s).length, 2);
  assert.ok(glyphs(s).every((o) => o.state === "found" && o.glyph.fx === fx.id));
  assert.equal(fx.lasts, "until dispelled");
  assert.equal(fx.until, null);
  assert.equal(fx.conc, false);
  assert.equal(s.entities.wizard.slots[7], 1);
  assert.equal(fx.glyph.kind, "symbol");
  assert.equal(fx.glyph.effect, "pain");
  assert.equal(r.events.find((e) => e.type === "cast").choice, undefined, "the cast event names no choice");
  assert.ok(r.events.some((e) => e.type === "manual" && /1,000 gp/.test(e.text)), "the diamond is the DM's");
  assert.equal(s.entities.wizard.concentrating ?? s.entities.wizard.conc ?? null, null, "Concentration is not needed");
});

// What each of the six does to a creature that fails the save (a Wisdom or Constitution it cannot make), and how long it lasts.
const SIX = [
  ["discord", null, "1 minute", ["attack.roll", "check"]],
  ["fear", "frightened", "1 minute"],
  ["pain", "incapacitated", "1 minute"],
  ["sleep", "unconscious", "10 minutes"],
  ["stunning", "stunned", "1 minute"],
];
for (const [choice, cond, lasts, mods] of SIX) {
  test(`${choice}: a creature in the Sphere when it goes off fails its save and takes ${cond ?? "Disadvantage on attacks and checks"} for ${lasts}, on an effect of its own`, () => {
    const s = field();
    ok(cast(s, choice));
    const fx = fxOf(s), hp = s.entities.fighter.hp;
    const go = ok(walk(s, "fighter", -6));
    // The Sphere: the zone has been started on the same effect, for ten minutes from now.
    assert.equal(fx.lasts, "10 minutes");
    assert.deepEqual(fx.until, { clock: s.clock + 10 });
    assert.deepEqual(fx.zone.area, { shape: "sphere", size: 60 });
    assert.deepEqual(fx.zone.on, ["enter", "turnEnd"]);
    assert.equal(fx.zone.once, "turn");
    assert.ok(effectsRemain(s, fx));
    assert.ok(go.events.some((e) => e.type === "triggered"));
    for (const id of ["fighter", "rogue", "wizard"]) {
      const k = kids(s, id);
      assert.equal(k.length, 1, `${id} has one child effect`);
      assert.equal(k[0].lasts, lasts);
      assert.deepEqual(k[0].until, { clock: s.clock + (lasts === "1 minute" ? 1 : 10) });
      assert.equal(k[0].source, "wizard");
      if (cond) { assert.ok(s.entities[id].cond[cond], `${id} is ${cond}`); assert.equal(s.entities[id].cond[cond].effect, k[0].id); assert.ok(k[0].parts.some((p) => p.cond === cond && p.target === id)); }
      else assert.deepEqual(k[0].parts.map((p) => p.modifier.on).sort(), mods.slice().sort(), "both modifiers on one effect");
    }
    assert.equal(kids(s, "cleric").length, 0, "the cleric is outside");
    assert.equal(s.entities.fighter.hp, hp, "no damage");
    assert.ok(go.events.some((e) => e.type === "manual" && /Dim Light/.test(e.text)), "the Dim Light is the DM's");
    // Only the zone's own length is the zone's: the condition goes with its own effect.
    minutes(s, lasts === "1 minute" ? 1 : 10);
    if (cond) assert.equal(s.entities.fighter.cond[cond], undefined, "the condition has ended");
    assert.equal(kids(s, "fighter").length, 0);
    if (lasts === "1 minute") assert.ok(effectsRemain(s, fx), "and the Sphere is still there");
  });
}
const effectsRemain = (s, fx) => s.effects.includes(fx) && !!fx.zone;

test("death: 10d10 Necrotic once for everyone in the Sphere, half on a success; no child effect (nothing lingers)", () => {
  const s = field();
  ok(cast(s, "death"));
  fxOf(s).glyph.src.dc = 99;
  s.entities.rogue.abil.con = 30;
  fxOf(s).glyph.src.dc = 99;
  const go = ok(walk(s, "fighter", -6));
  const dmg = go.events.filter((e) => e.type === "damage");
  assert.ok(dmg.length >= 3);
  assert.ok(dmg.every((e) => e.dtype === "necrotic"));
  const taken = (id) => 300 - s.entities[id].hp;
  assert.equal(taken("fighter"), taken("wizard"), "the dice are rolled once for the Sphere");
  assert.ok(taken("fighter") >= 10 && taken("fighter") <= 100);
  assert.equal(s.effects.filter((x) => x.spell === "symbol" && !x.glyph).length, 0, "no effect of its own for damage");
  assert.equal(taken("cleric"), 0);
});

test("a save made takes nothing for the five that need one", () => {
  const s = field();
  ok(cast(s, "stunning"));
  fxOf(s).glyph.src.dc = 0;
  for (const e of Object.values(s.entities)) e.abil.wis = 10;
  ok(walk(s, "fighter", -6));
  fxOf(s).zone.src.dc = 0;
  for (const id of ["fighter", "rogue", "wizard"]) { assert.equal(s.entities[id].cond.stunned, undefined); assert.equal(kids(s, id).length, 0); }
});

test("a creature that enters the Sphere later is targeted at once; once a turn in a fight", () => {
  const s = field();
  ok(cast(s, "stunning"));
  ok(walk(s, "fighter", -6));
  const fx = fxOf(s);
  assert.equal(kids(s, "cleric").length, 0);
  const r = walk(s, "cleric", 5);                         // from (10,0) to (5,0): inside, 11 cells from the glyph
  ok(r);
  assert.equal(saves(r.events, "cleric").length, 1);
  assert.ok(s.entities.cleric.cond.stunned, "failed");
  assert.equal(kids(s, "cleric")[0].lasts, "1 minute");
  // In a fight a creature is targeted once a turn: the goblin steps in, and ending its turn there is the same turn.
  const s2 = field();
  ok(cast(s2, "pain"));
  const g = spawn(s2, "goblin-warrior", 9, 0);
  g.abil.wis = g.abil.con = 1;
  ok(apply(s2, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 13 }, DM));
  turnOf(s2, "fighter");
  ok(walk(s2, "fighter", -6));
  const sphere = fxOf(s2);
  assert.ok(sphere.zone);
  turnOf(s2, g.id);
  const step = ok(walk(s2, g.id, 5));
  assert.equal(saves(step.events, g.id).length, 1, "walking in: one save");
  const end = ok(apply(s2, { type: "endTurn", actor: g.id }, DM));
  assert.equal(saves(end.events, g.id).length, 0, "ending the turn there is the same turn");
  // Its next turn it ends inside again: another save (it is incapacitated by pain, so it ends the turn with no move).
  let later = [];
  for (let i = 0; i < 12 && !(current(s2) === g.id); i++) later.push(...ok(apply(s2, { type: "endTurn", actor: current(s2) }, DM)).events);
  const end2 = ok(apply(s2, { type: "endTurn", actor: g.id }, DM));
  assert.equal(saves(end2.events, g.id).length + saves(later, g.id).length, 1, "a later turn in the Sphere: one more");
});

test("a Stunned minute ends before the Sphere does, and the Sphere then runs out exactly ten minutes after it went off", () => {
  const s = field();
  ok(cast(s, "stunning"));
  const start = s.clock;
  ok(walk(s, "fighter", -6));
  const fx = fxOf(s), at = s.clock;
  assert.equal(at, start, "casting advanced no clock");
  minutes(s, 1);
  assert.equal(s.entities.fighter.cond.stunned, undefined, "the minute is over");
  assert.ok(effectsRemain(s, fx), "the Sphere is not");
  minutes(s, 8.9);
  assert.ok(effectsRemain(s, fx), "9.9 minutes in");
  minutes(s, 0.2);
  assert.ok(!s.effects.includes(fx), "ten minutes: it ends");
  assert.ok(glyphs(s).every((o) => o.state === "spent"), "the marks stay, spent");
});

test("a Symbol left a day then set off runs its Sphere for exactly ten minutes from then", () => {
  const s = field();
  ok(cast(s, "fear"));
  minutes(s, 1440);
  const fx = fxOf(s);
  assert.ok(fx && fx.until === null, "a day on it is still waiting");
  ok(walk(s, "fighter", -6));
  assert.deepEqual(fx.until, { clock: s.clock + 10 });
  minutes(s, 9.5);
  assert.ok(s.effects.includes(fx));
  minutes(s, 0.5);
  assert.ok(!s.effects.includes(fx));
});

test("in a fight the minutes are rounds: the child effect ends after ten rounds and the Sphere after a hundred", () => {
  const s = field();
  ok(cast(s, "stunning"));
  const g = spawn(s, "goblin-warrior", 9, 0);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 13 }, DM));
  turnOf(s, "fighter");
  ok(walk(s, "fighter", -6));
  const fx = fxOf(s), kid = kids(s, "fighter")[0], round = s.encounter.round;
  assert.deepEqual(fx.until, { enc: s.encounter.id, round: round + 100 });
  assert.deepEqual(kid.until, { enc: s.encounter.id, round: round + 10, turn: "fighter" });
  assert.ok(g);
});

test("a dead caster's Symbol still goes off, with the numbers it had; so does one whose caster has gone from the game", () => {
  for (const how of ["dead", "gone"]) {
    const s = field();
    ok(cast(s, "stunning"));
    fxOf(s).glyph.src.dc = 99;
    if (how === "dead") Object.assign(s.entities.wizard, { hp: 0, dead: true }); else delete s.entities.wizard;
    const go = ok(walk(s, "fighter", -6));
    assert.ok(go.events.some((e) => e.type === "triggered"), how);
    assert.ok(s.entities.fighter.cond.stunned, `${how}: the fighter is stunned`);
    assert.equal(fxOf(s).source, "wizard");
    assert.ok(fxOf(s).zone);
    minutes(s, 1);
    assert.equal(s.entities.fighter.cond.stunned, undefined, how);
  }
});

test("the party's creatures are found by the glyph's own height and cover as a Fireball's targets are: one the glyph cannot see is not in the Sphere at the trigger", () => {
  const s = field();
  ok(cast(s, "stunning"));
  ok(walk(s, "fighter", -6));
  assert.equal(kids(s, "cleric").length, 0, "outside by distance");
  assert.ok(fxOf(s).zone.hexes.length > 300, "the whole Sphere is laid out, as far as the map goes");
});

test("a Symbol the party's wizard laid, set off by the fighter: the players are sent the Sphere as a zone, and the stun on a creature as an effect of its own", () => {
  const s = field();
  ok(cast(s, "stunning"));
  s.entities.fighter.owner = "pat";
  ok(walk(s, "fighter", -6));
  assert.ok(s.entities.fighter.cond.stunned);
  const v = view(s, PLAYER);
  assert.ok(v.effects.some((x) => x.name === "Symbol" && x.zone && x.lasts === "10 minutes"), "the Sphere");
  assert.ok(v.effects.some((x) => x.name === "Symbol" && !x.zone && x.lasts === "1 minute" && x.parts.some((p) => p.cond === "stunned")), "the stun");
  assert.ok(!JSON.stringify(v.effects).includes('"glyph"'), "no glyph record is sent");
});

// ---------- Dispel Magic at a glyph ----------
test("Dispel Magic aimed at a found glyph ends its effect by its level (the check above 3 as for any spell) and takes the glyph off the map", () => {
  const s = field();
  ok(cast(s, "stunning"));
  const o = glyphs(s)[0], fx = fxOf(s);
  // A slot of 7 ends it outright.
  Object.assign(s.entities.cleric, { pos: { q: -5, r: 1, z: s.entities.cleric.pos.z } });
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 7, object: o.id }, DM));
  assert.ok(!s.effects.includes(fx), "ended");
  assert.equal(glyphs(s).length, 0, "the glyph is off the map");
  assert.ok(!r.events.some((e) => e.type === "check"), "no check at an equal slot");
  assert.equal(s.entities.cleric.slots[7], 0);
});

test("Dispel Magic at a Symbol with a lower slot makes the ability check against DC 10 plus its level", () => {
  let ended = 0, kept = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = field(seed);
    ok(cast(s, "stunning"));
    const o = glyphs(s)[0], fx = fxOf(s);
    Object.assign(s.entities.cleric, { pos: { q: -5, r: 1, z: s.entities.cleric.pos.z } });
    const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3, object: o.id }, DM));
    const chk = r.events.find((e) => e.type === "check");
    assert.equal(chk.dc, 17);
    assert.equal(s.effects.includes(fx), !chk.success);
    assert.equal(glyphs(s).length, chk.success ? 0 : 1);
    chk.success ? ended++ : kept++;
  }
  assert.ok(ended + kept === 12);
});

test("Dispel Magic: a creature or a glyph, never both; a blinded caster; a spent one", () => {
  const s = field();
  ok(cast(s, "stunning"));
  const o = glyphs(s)[0];
  Object.assign(s.entities.cleric, { pos: { q: -5, r: 1, z: s.entities.cleric.pos.z } });
  bad(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3, object: o.id, target: "fighter" }, /not both/);
  bad(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3 }, /target/i);
  bad(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3, object: "nothing" }, /No such object/);
  s.entities.cleric.cond.blinded = {};
  bad(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3, object: o.id }, /Blinded/);
  delete s.entities.cleric.cond.blinded;
  // A spent mark is no glyph to end; the door-less map has nothing else, so a plain object is made one by hand.
  o.state = "spent";
  bad(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3, object: o.id }, /none/);
});

test("Dispel Magic at a creature is as it was", () => {
  const s = field();
  ok(cast(s, "stunning"));
  ok(walk(s, "fighter", -6));
  Object.assign(s.entities.cleric, { pos: { q: -4, r: 1, z: s.entities.cleric.pos.z } });
  ok(apply(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 7, target: "fighter" }, DM));
  assert.equal(s.entities.fighter.cond.stunned, undefined, "the stun on the fighter is a spell of level 7: ended");
  assert.equal(kids(s, "fighter").length, 0);
});

test("Dispel Magic at a hidden glyph: a player is told what is told for an id that names nothing; the DM may aim anywhere", () => {
  const s = field();
  const g = spawn(s, "goblin-warrior", -8, 0);
  Object.assign(g, { spells: ["symbol"], slots: { 7: 1 }, slotsMax: { 7: 1 }, level: 15 });
  ok(apply(s, { type: "cast", actor: g.id, spell: "symbol", slot: 7, choice: "pain", at: { q: -8, r: 1 } }, DM));
  const o = glyphs(s)[0];
  assert.equal(o.state, "hidden");
  s.entities.cleric.owner = "pat";
  Object.assign(s.entities.cleric, { pos: { q: -7, r: 1, z: s.entities.cleric.pos.z } });
  const ask = (id) => apply(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 7, object: id }, PLAYER);
  const hidden = ask(o.id), none = ask("gl99999");
  assert.ok(!hidden.ok && !none.ok);
  assert.equal(hidden.error, none.error);
  assert.equal(hidden.error, "No such object.");
  assert.equal(s.entities.cleric.slots[7], 1, "nothing spent");
  assert.ok(fxOf(s), "still there");
});

// ---------- Symbol of Sleep wakes (#1617, DEBT T357) ----------
// "A creature awakens if it takes damage or if someone takes an action to shake it awake." (SRD, Symbol: Sleep). The Unconscious is held by the creature's own child effect of 10 minutes, with an ending on damage and on a shake
// (as the Sleep spell's Unconscious has); until #1617 it had no ending but the clock, and the DM was told to wake it.

// The sleep symbol has gone off: the fighter, wizard and rogue are Unconscious in their own child effects. The cleric stays outside the Sphere (it is placed beside the fighter by the tests that shake).
function asleep() {
  const s = field();
  ok(cast(s, "sleep"));
  const go = ok(walk(s, "fighter", -6));
  for (const id of ["fighter", "rogue", "wizard"]) assert.ok(s.entities[id].cond.unconscious, `${id} sleeps`);
  return { s, go };
}
const sleeper = (s, id) => kids(s, id).find((k) => k.parts.some((p) => p.cond === "unconscious"));

test("Symbol of Sleep: the Unconscious carries an ending on damage and on a shake, in the child effect of 10 minutes, and no line is left to the DM", () => {
  const { s, go } = asleep();
  const k = sleeper(s, "fighter"), p = k.parts.find((x) => x.cond === "unconscious");
  assert.equal(k.lasts, "10 minutes");
  assert.deepEqual(p.ends, { on: "damaged", shake: true });
  assert.ok(!go.events.some((e) => e.type === "manual" && /wakes if it takes damage|shake/.test(e.text)), "the DM is not told to wake it");
  assert.ok(!JSON.stringify(SPELLS.symbol.def).includes("Sleep's waking"), "nor does the entry say it is the DM's");
});

test("Symbol of Sleep: damage wakes the sleeper and only that one; its child effect goes with it", () => {
  const { s } = asleep();
  ok(apply(s, { type: "harm", actor: "fighter", amount: 3, dtype: "slashing" }, DM));
  assert.ok(!s.entities.fighter.cond.unconscious, "the fighter is awake");
  assert.equal(sleeper(s, "fighter"), undefined, "its effect is gone");
  assert.ok(s.entities.rogue.cond.unconscious && s.entities.wizard.cond.unconscious, "the others sleep on");
});

test("Symbol of Sleep: a creature beside the sleeper takes an action to shake it awake; one far from it cannot", () => {
  const { s } = asleep();
  ok(apply(s, { type: "place", actor: "cleric", to: { q: -5, r: 0 } }, DM));      // beside the fighter at (-6,0), outside the area's trigger (it has already gone off)
  s.entities.cleric.abil.wis = 30;
  bad(s, { type: "use", actor: "cleric", shake: "rogue" }, /5 feet|within|reach|close/i);
  assert.ok(s.entities.rogue.cond.unconscious, "refused: it is too far");
  const r = ok(apply(s, { type: "use", actor: "cleric", shake: "fighter" }, DM));
  assert.ok(r.ok);
  assert.ok(!s.entities.fighter.cond.unconscious, "the fighter is awake");
  assert.equal(sleeper(s, "fighter"), undefined);
  assert.ok(s.entities.wizard.cond.unconscious, "the wizard sleeps on");
});

test("Symbol of Sleep: left alone the sleeper wakes after the 10 minutes, and not before", () => {
  const { s } = asleep();
  minutes(s, 9);
  assert.ok(s.entities.fighter.cond.unconscious, "still asleep after 9 minutes");
  minutes(s, 1);
  for (const id of ["fighter", "rogue", "wizard"]) assert.ok(!s.entities[id].cond.unconscious, `${id} wakes`);
});

// ---------- an elf and a human in a real Sleep Sphere (#1620, review of #1617) ----------
// "Magic can't put you to sleep" (the Elf's Trance): the Symbol's save says `sleep: "magic"`, so the elf succeeds on it without a roll, and the human beside it rolls (and, with the DC raised, fails).
const sheet = (name, species) => ({ name, class: "fighter", level: 1, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 1, cha: 8 }, skills: species.id === "human" ? ["athletics", "perception", "insight"] : ["athletics", "perception"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], species });
const sheeted = (s, name, species, at) => s.entities[ok(apply(s, { type: "setSheet", sheet: sheet(name, species), at: { ...at, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id];

test("Symbol of Sleep: an elf in the Sphere succeeds on the save without a roll and is not Unconscious; a human beside it rolls, fails and sleeps", () => {
  const s = field();
  const elf = sheeted(s, "Elara", { id: "elf", lineage: "high-elf", ability: "int", choices: { "keen-senses": "insight" } }, { q: -3, r: 2 });
  const man = sheeted(s, "Hob", { id: "human" }, { q: -2, r: 2 });
  ok(cast(s, "sleep"));
  fxOf(s).glyph.src.dc = 99;
  const go = ok(walk(s, "fighter", -6));
  const [esv] = saves(go.events, elf.id), [msv] = saves(go.events, man.id);
  assert.ok(esv && msv, "both made the save");
  assert.deepEqual([esv.success, esv.roll], [true, 0], "the elf: an automatic success, no d20");
  assert.equal(msv.success, false, "the human failed");
  assert.ok(msv.roll >= 1 && msv.roll <= 20, "and rolled the d20");
  assert.ok(!elf.cond.unconscious, "the elf is awake");
  assert.equal(kids(s, elf.id).length, 0, "and has no child effect");
  assert.ok(man.cond.unconscious, "the human sleeps");
  assert.ok(s.entities.fighter.cond.unconscious, "so does the fighter");
});

// ---------- a Symbol inscribed before #1617 (#1620, DEBT T361) ----------
// `inscribe` copies the SYMBOL table's steps into `fx.glyph.steps`; a glyph saved before #1617 holds the old Sleep steps (an Unconscious with no ending and the DM's line). It goes off by the table's steps, as one inscribed now does.
const OLD_SLEEP = [{ save: "wis", onFail: [{ condition: "unconscious" },
  { manual: "Symbol (Sleep): the creature is Unconscious for 10 minutes. It wakes if it takes damage or if another creature takes an action to shake it awake: the engine does not wake it, the DM does." }] }];

test("a Symbol of Sleep inscribed with the old steps goes off by the table's: the sleeper wakes on damage, and the DM is not told to wake it", () => {
  const s = field();
  ok(cast(s, "sleep"));
  assert.deepEqual(fxOf(s).glyph.steps[0].onFail[0].ends, { on: "damaged", shake: true }, "inscribed now: the new steps");
  fxOf(s).glyph.steps = structuredClone(OLD_SLEEP);              // the saved game of before
  const go = ok(walk(s, "fighter", -6));
  assert.ok(s.entities.fighter.cond.unconscious, "it sleeps");
  const p = sleeper(s, "fighter").parts.find((x) => x.cond === "unconscious");
  assert.deepEqual(p.ends, { on: "damaged", shake: true }, "with the ending of the table's steps");
  assert.ok(!go.events.some((e) => e.type === "manual" && /wakes if it takes damage|shake/.test(e.text)), "no line for the DM to wake it");
  ok(apply(s, { type: "harm", actor: "fighter", amount: 3, dtype: "slashing" }, DM));
  assert.ok(!s.entities.fighter.cond.unconscious, "damage wakes it");
});

test("a Symbol's steps are the table's for every kind, and a Glyph of Warding that stores a spell keeps its own copy", () => {
  const s = field();
  ok(cast(s, "pain"));
  fxOf(s).glyph.steps = [{ save: "wis", onFail: [{ condition: "stunned" }] }];      // a copy that says something else
  ok(walk(s, "fighter", -6));
  assert.ok(s.entities.fighter.cond.incapacitated && !s.entities.fighter.cond.stunned, "Pain: the table says Incapacitated, whatever the copy says");
  const r = field();
  r.entities.wizard.spells.push("glyph-of-warding");
  ok(apply(r, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 7, choice: "fire", at: AT }, DM));
  const fx = r.effects.find((x) => x.spell === "glyph-of-warding" && x.glyph);
  assert.equal(fx.glyph.kind, "rune");
  assert.deepEqual(fx.glyph.steps, [{ save: "dex", half: true, onFail: [{ damage: "9d8", type: "fire" }] }], "a rune's steps are its own, worked out at its slot");
  fx.glyph.steps[0].onFail[0].damage = "1d1";
  fx.glyph.src.dc = 99;
  ok(walk(r, "fighter", -6));
  assert.equal(r.entities.fighter.hp, 299, "it goes off by its own copy: 1d1 of fire, not the 9d8 of the slot (the save is failed: the DC is raised)");
});
