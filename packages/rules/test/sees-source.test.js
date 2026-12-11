// #1566, #1571 (DEBT T312 (1) and (2), T317): `target.seesSource` is judged ("each creature in the area who can see the pattern", Hypnotic Pattern), and `whileCond` goes on an `eachTurn` step
// (Ensnaring Strike's 1d6 "While Restrained", Eyebite's Panicked reminder). docs/specs/rules-expansion.md, "Build notes: who sees the source, and a turn's steps held by a condition (#1566)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { breakConcentration, effectsOf, endPart } from "../src/durations.js";
import { judge } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { objectActor } from "../src/engine/world.js";
import { gridOf } from "../src/grid.js";
import { describe, twinRun } from "../../server/test/twin.js";      // the twin harness lives with the server tests; this one case belongs with the feature

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (d) => lintEntry("spells", d, { strict: false });
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// ---- (1) Hypnotic Pattern ----
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 0 } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("hypnotic-pattern", "eyebite");
  s.entities.wizard.abil.int = 30;
  return s;
}
function wolfIn(s, at = { q: 2, r: 0 }, monster = "dire-wolf") {
  const id = ok(apply(s, { type: "spawn", monster, at }, DM)).events[0].id, w = s.entities[id];
  w.hp = w.maxHp = 400; w.abil.wis = 1;      // fails every Wisdom save
  return w;
}
function fight(s) {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
}
const pattern = (s, w) => ok(apply(s, { type: "cast", actor: "wizard", spell: "hypnotic-pattern", slot: 3, hex: { q: w.pos.q, r: w.pos.r } }, DM));
const savesOf = (r, id) => r.events.filter((e) => e.type === "save" && e.id === id);
const askedDm = (r) => r.events.filter((e) => e.type === "manual" && /target\.seesSource|cannot judge/.test(e.text ?? ""));

test("judge: the target can see the source; no source or target, nothing to judge", () => {
  const s = field(), w = wolfIn(s), wiz = s.entities.wizard;
  assert.equal(judge("target.seesSource", { attacker: wiz, target: w }, s), true);
  ok(apply(s, { type: "condition", actor: w.id, condition: "blinded", on: true }, DM));
  assert.equal(judge("target.seesSource", { attacker: wiz, target: w }, s), false, "a Blinded target sees nothing");
  assert.equal(judge("target.seesSource", { attacker: w, target: wiz }, s), true, "the other way round, the wizard sees the wolf");
  assert.equal(judge("target.seesSource", { target: w }, s), null);
  assert.equal(judge("target.seesSource", { attacker: wiz }, s), null);
});

test("judge: a source that is a thing on the map is seen by sight, as anything is", () => {
  const s = field(), w = wolfIn(s);
  s.map.objects.push({ id: "rune", def: "teleportation-circle", at: { q: 1, r: 0 }, level: s.map.levels[0].id, state: "inscribed" });
  const rune = objectActor(s, "rune");
  assert.ok(rune?.object);
  assert.equal(judge("target.seesSource", { attacker: rune, target: w }, s), true, "in the open, in the light");
  w.cond.blinded = {};
  assert.equal(judge("target.seesSource", { attacker: rune, target: w }, s), false, "Blinded");
});

test("Hypnotic Pattern: a creature that can see the cube (and the caster) makes its save and is Charmed", () => {
  const s = field(), w = wolfIn(s);
  fight(s);
  const r = pattern(s, w);
  assert.equal(savesOf(r, w.id).length, 1, "it saved");
  assert.ok(w.cond.charmed && w.cond.incapacitated);
  assert.deepEqual(askedDm(r), [], "the engine judged it; the DM is not asked");
});

test("Hypnotic Pattern: a Blinded creature makes no save and is not Charmed, and its neighbour that sees does", () => {
  const s = field(), w = wolfIn(s), w2 = wolfIn(s, { q: 2, r: 3 });
  ok(apply(s, { type: "condition", actor: w.id, condition: "blinded", on: true }, DM));
  fight(s);
  const r = pattern(s, w);
  assert.equal(savesOf(r, w.id).length, 0, "no save");
  assert.ok(!w.cond.charmed && !w.cond.incapacitated);
  assert.equal(effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === w.id).length, 0, "nothing laid on it");
  assert.equal(savesOf(r, w2.id).length, 1);
  assert.ok(w2.cond.charmed && w2.cond.incapacitated);
  assert.deepEqual(askedDm(r), []);
});

// #1571: "can see the pattern" is read on the cube the cast laid out, not on the caster. The wolf stands at (2, 0), inside the 30-foot cube aimed at it.
const booth = (s, at) => { const c = gridOf(s.map).corners(at, 1); c.forEach((a, i) => s.map.walls.push({ id: `b${i}`, level: s.map.levels[0].id, kind: "curtain", a, b: c[(i + 1) % c.length] })); };

test("Hypnotic Pattern: an Invisible caster exempts nobody: a creature that sees the cube makes its save and is Charmed", () => {
  const s = field(), w = wolfIn(s);
  ok(apply(s, { type: "condition", actor: "wizard", condition: "invisible", on: true }, DM));
  fight(s);
  const r = pattern(s, w);
  assert.equal(savesOf(r, w.id).length, 1);
  assert.ok(w.cond.charmed && w.cond.incapacitated);
  assert.deepEqual(askedDm(r), []);
});

test("Hypnotic Pattern: a creature that cannot see any of the cube makes no save and is not Charmed: curtains round it, or the dark", () => {
  for (const [what, set] of [["a booth of curtains", (s, w) => booth(s, w.pos)], ["no light it can see by", (s, w) => { s.map.levels[0].light = "dark"; w.senses = {}; }]]) {
    const s = field(), w = wolfIn(s, { q: 2, r: 0 }, "goblin-warrior"), w2 = wolfIn(s, { q: 3, r: 1 }, "goblin-warrior");
    set(s, w);
    if (what !== "a booth of curtains") w2.senses = {};
    fight(s);
    const r = pattern(s, w);
    assert.equal(savesOf(r, w.id).length, 0, `${what}: no save`);
    assert.ok(!w.cond.charmed && !w.cond.incapacitated, what);
    assert.equal(effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === w.id).length, 0, "nothing laid on it");
    assert.deepEqual(askedDm(r), []);
    // Outside the booth its neighbour sees the cube; in the dark nobody does.
    assert.equal(savesOf(r, w2.id).length, what === "a booth of curtains" ? 1 : 0, `${what}: its neighbour`);
  }
});

test("Hypnotic Pattern: in the dark a creature with Truesight sees the cube and saves, and one without does not", () => {
  const s = field(), w = wolfIn(s, { q: 2, r: 0 }, "goblin-warrior"), w2 = wolfIn(s, { q: 3, r: 1 }, "goblin-warrior");
  s.map.levels[0].light = "dark";
  w.senses = { truesight: 60 }; w2.senses = {};
  fight(s);
  const r = pattern(s, w);
  assert.equal(savesOf(r, w.id).length, 1);
  assert.ok(w.cond.charmed);
  assert.equal(savesOf(r, w2.id).length, 0, "no sense that sees in the dark");
  assert.ok(!w2.cond.charmed);
});

test("Hypnotic Pattern: a Blinded caster casts at a point it cannot see, and a creature that sees the cube still saves", () => {
  const s = field(), v = wolfIn(s);
  s.entities.wizard.cond.blinded = {};
  fight(s);
  assert.equal(savesOf(pattern(s, v), v.id).length, 1);
  assert.ok(v.cond.charmed);
});

test("judge: with an area the source is the area; with none (an attack's hook) it is still the creature, as #1566 left it", () => {
  const s = field(), w = wolfIn(s, { q: 2, r: 0 }, "goblin-warrior"), wiz = s.entities.wizard;
  ok(apply(s, { type: "condition", actor: "wizard", condition: "invisible", on: true }, DM));
  const area = { hexes: [{ q: 3, r: 0 }, { q: 4, r: 0 }], z: 0 };
  assert.equal(judge("target.seesSource", { attacker: wiz, target: w }, s), false, "an Invisible attacker is not seen: the hook's meaning");
  assert.equal(judge("target.seesSource", { attacker: wiz, target: w, area }, s), true, "the area is seen whoever cast it");
  assert.equal(judge("target.seesSource", { target: w, area }, s), true, "no source is needed with an area");
  assert.equal(judge("target.seesSource", { attacker: wiz, target: w, area: { hexes: [], z: 0 } }, s), false, "an area of no columns is seen by nobody");
  booth(s, w.pos);
  assert.equal(judge("target.seesSource", { attacker: wiz, target: w, area }, s), false, "curtains round the target");
});

test("Hypnotic Pattern: the entry still lints, and stays assist (the shake is the DM's)", () => {
  const d = SPELLS["hypnotic-pattern"].def;
  assert.deepEqual(lint(d), []);
  assert.equal(d.tier, "assist", "the DM still ends it for a creature that is shaken awake");
  assert.ok(d.effects[0].when.includes("target.seesSource"));
});

// ---- (2) whileCond on an eachTurn step ----
const eachTurnLint = (turn, steps = [{ condition: "restrained" }]) => lint({ ...SPELLS["ensnaring-strike"].def, effects: [{ save: "str", onFail: [...steps, turn] }] });
test("whileCond on an eachTurn step: lint and reader", () => {
  const turn = { eachTurn: [{ damage: "1d6", type: "piercing" }], whileCond: "restrained" };
  assert.deepEqual(eachTurnLint(turn), []);
  assert.ok(eachTurnLint({ ...turn, whileCond: "restrained" }, [{ condition: "prone" }]).length, "an earlier condition step must put it on");
  assert.ok(eachTurnLint({ ...turn, whileCond: "exhaustion" }, [{ condition: "exhaustion" }]).length, "not Exhaustion");
  assert.ok(eachTurnLint({ ...turn, whileCond: "wet" }).length, "a condition");
  assert.ok(eachTurnLint({ ...turn, whileCond: "grappled" }, [{ condition: "grappled" }]).length, "not Grappled");
  assert.ok(eachTurnLint({ ...turn, whileCond: "restrained", ends: { on: "turnEnd", of: "target" } }).length, "no ending of its own");
  const inst = { ...SPELLS["thunderwave"].def, effects: [{ save: "con", onFail: [{ condition: "restrained" }, turn] }] };
  assert.ok(lint(inst).length, "a spell that does not last has nothing to hang it on");
  for (const id of ["ensnaring-strike", "eyebite"]) {
    const d = SPELLS[id].def;
    assert.deepEqual(lint(d), [], id);
    assert.match(JSON.stringify(readEntry("spell", d, {})), /only while the creature has the (Restrained|Frightened) condition/, id);
  }
  assert.equal(JSON.stringify(SPELLS["ensnaring-strike"].def.effects).includes('"whileCond":"restrained"'), true);
});

// The fighter, beside a foe, casts Ensnaring Strike on a weapon hit (as ensnaring-strike.test.js does). `immune`: conditions the foe cannot be given.
function strike(monster, { immune = [], web = false } = {}) {
  for (let seed = 1; seed < 300; seed++) {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.settings.autoEngage = false;
    for (const [id, [x, y]] of Object.entries({ wizard: [-2, 3], fighter: [-3, 0], rogue: [-6, -3], cleric: [-2, 1] })) ok(apply(s, { type: "place", actor: id, to: { q: x, r: y } }, DM));
    for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
    const f = s.entities.fighter;
    Object.assign(f, { spells: ["ensnaring-strike"], slots: { 1: 4 }, slotsMax: { 1: 4 } }); f.abil.str = 30; f.prof = 14;      // its save DC is out of reach of a Strength of 1
    const g = ok(apply(s, { type: "spawn", monster, at: { q: -2, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[g], { ac: 1, hp: 900, maxHp: 900, conditionImmune: [...(s.entities[g].conditionImmune ?? []), ...immune] }); s.entities[g].abil.str = 1; s.gob = g;
    ok(apply(s, { type: "startEncounter", center: { q: -2, r: 0 }, radius: 14 }, DM));
    if (web) {      // the wizard webs it first (Restrained by Web, which holds `cond.restrained.effect`), as escape-two-holds.test.js does
      const w = s.entities.wizard;
      Object.assign(w, { slots: { 1: 4, 2: 3 }, slotsMax: { 1: 4, 2: 3 } }); w.abil.int = 30; w.spells.push("web");
      Object.assign(s.entities[g].abil, { dex: 1 });
      turnOf(s, "wizard"); ok(apply(s, { type: "cast", actor: "wizard", spell: "web", slot: 2, hex: { q: -2, r: 0 } }, DM));
      turnOf(s, g);
      assert.ok(s.entities[g].cond.restrained, "Web holds it");
    }
    turnOf(s, "fighter");
    const att = f.attacks.find((a) => a.type === "melee");
    const r = apply(s, { type: "attack", actor: "fighter", target: g, attack: att.id, onHit: [{ spell: "ensnaring-strike" }] }, DM);
    if (r.ok && r.events.some((e) => e.type === "save" && e.id === g)) return { s, r, g };
  }
  assert.fail("no seed gave a hit");
}
const turnPart = (s, g) => effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === g && p.turn && !p.ended);
// The hit points it loses between the start of its own turn and the end of the round before it, over its turn's start.
function loses(s, g) {
  const was = s.entities[g].hp;
  turnOf(s, "fighter");
  if (s.entities[g].hp !== was) return was - s.entities[g].hp;
  turnOf(s, g);
  return was - s.entities[g].hp;
}

test("Ensnaring Strike: an ordinary creature is Restrained and takes the 1d6 at its turn", () => {
  const { s, g } = strike("goblin-warrior");
  assert.ok(s.entities[g].cond.restrained);
  const [p] = turnPart(s, g);
  assert.equal(p?.whileCond, "restrained");
  const was = s.entities[g].hp;
  turnOf(s, g);
  const lost = was - s.entities[g].hp;
  assert.ok(lost >= 1 && lost <= 6, `lost ${lost}`);
});

test("Ensnaring Strike: a creature immune to Restrained is not Restrained and takes no 1d6 at its turns", () => {
  const { s, g } = strike("goblin-warrior", { immune: ["restrained"] });
  assert.ok(!s.entities[g].cond.restrained, "the Restrained was refused");
  assert.equal(turnPart(s, g).length, 0, "no turn part was laid");
  const was = s.entities[g].hp;
  for (let i = 0; i < 2; i++) { turnOf(s, "fighter"); turnOf(s, g); }
  assert.equal(s.entities[g].hp, was, "no damage over two of its turns");
});

test("Ensnaring Strike: the 1d6 stops when the Restrained does (the DM takes it off, the creature breaks free)", () => {
  let { s, g } = strike("goblin-warrior");
  ok(apply(s, { type: "condition", actor: g, condition: "restrained", on: false }, DM));
  assert.equal(turnPart(s, g).length, 0, "the turn part was let go with the condition");
  let was = s.entities[g].hp;
  turnOf(s, g);
  assert.equal(s.entities[g].hp, was, "no damage once it is free");
  ({ s, g } = strike("goblin-warrior"));
  const fx = effectsOf(s).find((x) => x.spell === "ensnaring-strike");
  fx.escapeDc = 1; s.entities[g].abil.str = 30;
  turnOf(s, g);
  ok(apply(s, { type: "escape", actor: g }, DM));
  assert.ok(!s.entities[g].cond.restrained);
  assert.equal(turnPart(s, g).length, 0);
  was = s.entities[g].hp;
  turnOf(s, "fighter"); turnOf(s, g);
  assert.equal(s.entities[g].hp, was, "nothing after it broke free");
});

// #1571: "While Restrained by this spell". A creature Restrained by Web already is given the spell as a second holder (the engine's `alsoHeld`: it has the Restrained from both, `cond.restrained.effect` names Web, the first). The 1d6
// is laid (the spell's own Restrained is a part of it) but runs only while the spell is what holds the Restrained; it stops with the spell's own part for the condition, whoever else holds it.
const holder = (s, g) => effectsOf(s).find((x) => x.id === s.entities[g].cond.restrained?.effect)?.spell;
const ownPart = (s, g) => { const fx = effectsOf(s).find((x) => x.spell === "ensnaring-strike"); return { fx, p: fx?.parts.find((p) => p.target === g && p.cond === "restrained" && !p.ended) }; };
test("Ensnaring Strike on a creature already Restrained by Web: no 1d6 from the strike while Web holds it; the strike is a second holder", () => {
  const { s, g } = strike("goblin-warrior", { web: true });
  assert.equal(holder(s, g), "web", "Web is the first holder, and stays the one cond.effect names");
  assert.ok(ownPart(s, g).p, "the spell has its own Restrained part on it");
  const hp = s.entities[g].hp;
  for (let i = 0; i < 2; i++) { turnOf(s, "fighter"); turnOf(s, g); }
  assert.equal(s.entities[g].hp, hp, "no damage from the strike over two of its turns while Web holds it");
});

test("Ensnaring Strike on a creature Restrained by Web: when Web ends the spell holds it and the 1d6 runs; the ordinary case is as it was", () => {
  const { s, g } = strike("goblin-warrior", { web: true });
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: effectsOf(s).find((x) => x.spell === "web").id }, DM));
  assert.ok(s.entities[g].cond.restrained, "the spell holds it still");
  assert.equal(holder(s, g), "ensnaring-strike", "cond.effect was passed on to the spell");
  const lost = loses(s, g);
  assert.ok(lost >= 1 && lost <= 6, `lost ${lost}`);
  const o = strike("goblin-warrior");
  assert.equal(holder(o.s, o.g), "ensnaring-strike");
  const l2 = loses(o.s, o.g);
  assert.ok(l2 >= 1 && l2 <= 6, `lost ${l2}`);
});

test("Ensnaring Strike: the 1d6 stops when the spell's own Restrained ends, though Web keeps the creature Restrained", () => {
  const { s, g } = strike("goblin-warrior", { web: true });
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: effectsOf(s).find((x) => x.spell === "web").id }, DM));
  assert.equal(turnPart(s, g).length, 1, "laid, and running now that the spell holds it");
  // Web is cast again over it (the spell holds a second time), then the spell's own part is ended (not the spell: a part with its own ending would be).
  const { fx, p } = ownPart(s, g);
  const ev = [];
  const web2 = { id: "web2", spell: "web", name: "Web", source: "wizard", parts: [{ target: g, cond: "restrained" }] };
  s.effects.push(web2);
  endPart(s, ev, fx, p);
  assert.ok(s.entities[g].cond.restrained, "another holder keeps the Restrained");
  assert.equal(s.entities[g].cond.restrained.effect, "web2", "and is the one it names");
  assert.equal(turnPart(s, g).length, 0, "the 1d6 ended with the spell's own Restrained");
  const hp = s.entities[g].hp;
  turnOf(s, "fighter"); turnOf(s, g);
  assert.equal(s.entities[g].hp, hp, "nothing from the strike");
});

test("Ensnaring Strike first, then Web: the 1d6 runs while the strike holds the Restrained, and stops with the strike's Concentration while Web keeps it", () => {
  const { s, g } = strike("goblin-warrior");
  assert.equal(holder(s, g), "ensnaring-strike");
  const w = s.entities.wizard;
  Object.assign(w, { slots: { 1: 4, 2: 3 }, slotsMax: { 1: 4, 2: 3 } }); w.abil.int = 30; w.spells.push("web");
  Object.assign(s.entities[g].abil, { dex: 1 });
  turnOf(s, "wizard"); ok(apply(s, { type: "cast", actor: "wizard", spell: "web", slot: 2, hex: { q: -2, r: 0 } }, DM));
  const web = effectsOf(s).find((x) => x.spell === "web");
  turnOf(s, g);
  assert.ok(web.parts.some((p) => p.target === g && p.cond === "restrained" && !p.ended), "Web holds it as well");
  assert.equal(holder(s, g), "ensnaring-strike", "the strike was first, and is the one cond.effect names");
  const lost = loses(s, g);
  assert.ok(lost >= 1 && lost <= 6, `the strike still holds it: lost ${lost}`);
  // The fighter loses Concentration on the strike: the spell ends, Web keeps the creature Restrained, and the 1d6 is over.
  breakConcentration(s, [], "fighter", "the fighter lost Concentration");
  assert.ok(!effectsOf(s).some((x) => x.spell === "ensnaring-strike"), "the spell ended");
  assert.ok(s.entities[g].cond.restrained, "Web keeps it Restrained");
  assert.equal(holder(s, g), "web");
  assert.equal(turnPart(s, g).length, 0);
  const hp = s.entities[g].hp;
  turnOf(s, "fighter"); turnOf(s, g);
  assert.equal(s.entities[g].hp, hp, "no 1d6 after the strike's Concentration ended");
});

test("Eyebite, Panicked: the reminder is laid only on a Frightened creature and stops with the fear", () => {
  const cast = (s, w) => ok(apply(s, { type: "cast", actor: "wizard", spell: "eyebite", slot: 6, target: w.id, choice: "frightened" }, DM));
  const reminders = (s, w) => effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === w.id && p.turn && !p.ended);
  let s = field(), w = wolfIn(s);
  w.conditionImmune = [...(w.conditionImmune ?? []), "frightened"];
  fight(s);
  cast(s, w);
  assert.ok(!w.cond.frightened);
  assert.equal(reminders(s, w).length, 0, "an immune creature gets no reminder");
  s = field(); w = wolfIn(s);
  fight(s);
  cast(s, w);
  assert.ok(w.cond.frightened);
  assert.equal(reminders(s, w).length, 1);
  assert.equal(reminders(s, w)[0].whileCond, "frightened");
  ok(apply(s, { type: "condition", actor: w.id, condition: "frightened", on: false }, DM));
  assert.equal(reminders(s, w).length, 0, "the fear is over: no more reminders");
});

// ---- what a creature the party does not know of does to what players are sent ----
// A creature hiding in the cube joins the fight in both worlds (it takes a place in the order, told as "someone"): in the hidden one it stands in the cube, in the plain one far from it. Whether it sees the cube (and saves, and
// is Charmed, or saves and is not) or is Blinded (and makes no save) must tell the players nothing, whether the creature the party sees was caught or not: its save, its Charmed, and the effect's parts are not sent for it.
const turnOfW = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); };
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const lurker = (at, { wis = 1, blind = false }) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Lurker", hidden: true });
  const g = byName(w, "Lurker");
  Object.assign(g, { pos: at, hp: 500, maxHp: 500, hiding: true }); g.abil.wis = wis; if (blind) g.cond.blinded = {};
  delete g.hidden;
};
for (const seen of ["sees", "blind"]) for (const [what, o] of [["fails the save", {}], ["makes the save", { wis: 30 }], ["is Blinded", { blind: true }]]) {
  test(`twin: Hypnotic Pattern over a hiding creature that ${what}, with the creature the party sees ${seen === "sees" ? "caught" : "Blinded and not"}, is sent the same as with none there`, () => {
    const r = twinRun({
      players: ["Pat", "Sam"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const [id, q, r] of [["wizard", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["fighter", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, slots: { 3: 3 }, slotsMax: { 3: 3 } });
        s.entities.wizard.spells.push("hypnotic-pattern"); s.entities.wizard.abil.int = 30;
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "A" });
        const a = byName(w, "A");
        Object.assign(a, { hp: 500, maxHp: 500 }); a.abil.wis = 1;
        if (seen === "blind") a.cond.blinded = {};
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
        (w) => turnOfW(w, "wizard"),
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "hypnotic-pattern", slot: 3, hex: { q: 3, r: 0 } } },
        (w) => {
          const l = byName(w, "Lurker"), a = byName(w, "A");
          assert.equal(!!a.cond.charmed, seen === "sees", "the creature the party sees is Charmed only if it sees the cube");
          if (w.variant === "hidden") assert.equal(!!l.cond.charmed, !o.wis && !o.blind, "the hiding creature in the cube was caught, or not, as the case says");
          else assert.ok(!l.cond.charmed, "far from the cube, nothing happens to it");
        },
        { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
      ],
    }, { hide: lurker({ q: 4, r: 0, z: 0 }, o), plain: lurker({ q: 3, r: -6, z: 0 }, o) });
    for (const d of r.diffs) assert.fail(describe([d]));
  });
}

// #1571: the caster no longer matters to who saves, so a hiding creature that casts the pattern (the DM works it) changes nothing players are sent either: wherever it hides, the party's own creature in the cube (the fighter, which
// the hiding caster is hidden from: `hiddenFrom`, so under the reading of #1566 it saw no caster and made no save) is Charmed in both worlds, and the same bytes go to every player. The caster is unknown to the players in both worlds
// (its name and id are in nothing they are sent), and the cast is told as no one's. States: the caster stays, or is dead after the cast.
for (const [what, invisible] of [["hiding", false], ["Invisible and hiding", true]]) for (const after of ["stays", "dies after the cast"]) {
  test(`twin: Hypnotic Pattern cast by a creature the party does not know of that is ${what} and ${after} is sent the same wherever it stands`, () => {
    const caster = (at) => (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Lurker", hidden: true });
      const g = byName(w, "Lurker");
      Object.assign(g, { pos: at, hp: 500, maxHp: 500, hiding: true, spells: ["hypnotic-pattern"], slots: { 3: 3 }, slotsMax: { 3: 3 } }); g.abil.int = 30; g.castAbil = "int";      // its save DC
      if (invisible) g.cond.invisible = {};
      delete g.hidden;
    };
    let lurkerId = null;
    const r = twinRun({
      players: ["Pat", "Sam"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const [id, q, r] of [["wizard", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["fighter", 3, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.fighter, { hp: 500, maxHp: 500 }); s.entities.fighter.abil.wis = 1;
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
        (w) => { lurkerId = byName(w, "Lurker").id; turnOfW(w, lurkerId); },
        { by: "dm", act: (w) => ({ type: "cast", actor: byName(w, "Lurker").id, spell: "hypnotic-pattern", slot: 3, hex: { q: 3, r: 0 } }) },
        (w) => {
          assert.ok(w.state.entities.fighter.cond.charmed, "the party's creature saw the cube, whoever cast it (the caster is hidden from it), and failed its save");
          for (const n of w.names) assert.ok(!JSON.stringify(w.raw[n]).includes(lurkerId) && !JSON.stringify(w.raw[n]).includes("Lurker"), `${n} was told nothing of the caster`);
          if (after !== "stays") w.must({ type: "setHp", actor: lurkerId, hp: 0 });
        },
      ],
    }, { hide: caster({ q: -4, r: 0, z: 0 }), plain: caster({ q: 3, r: -6, z: 0 }) });
    for (const d of r.diffs) assert.fail(describe([d]));
    assert.ok(lurkerId, "the caster was in the fight");
  });
}

// ---- #1651 (DEBT T319 (1)): the area's own height ----
// A creature is asked about the pattern at the heights the area occupies. `begin` and `run` are the effect runner's own, so the frame below is the one a cast makes: its `src.area` is the spell's shape and size
// (engine/casting.js lays it in the frame; the tests below set it by hand where the cast cannot place a creature in the air), the cast event names the columns, and `src.origin` is where the area was laid out from.
import { seesArea } from "../src/sight.js";
import { CONTENT } from "../src/content/index.js";
import { begin, run } from "../src/effects.js";
import { KIT } from "../src/engine/resolve.js";

const cube = (size, at = { q: 6, r: 0 }, z = 0) => ({ hexes: [at], z, shape: "cube", size, origin: { q: at.q, r: at.r, z } });
function aloft(z, vertical) {      // a wolf at (0, 0), `z` feet up, and a curtain booth, 10 feet high, round the only column of the area at (6, 0)
  const s = field();
  if (vertical) s.settings.vertical = vertical;
  const w = wolfIn(s, { q: -3, r: 3 }, "goblin-warrior");
  booth(s, { q: 6, r: 0 });
  w.pos = { q: 0, r: 0, z };
  return { s, w };
}

test("seesArea: a viewer 15 feet up beside a 10-foot cube behind curtains sees none of it, where it looked at its own height over them before", () => {
  const { s, w } = aloft(15);
  assert.equal(seesArea(s, w, { hexes: [{ q: 6, r: 0 }], z: 0 }), true, "an area with no extent is looked at as #1571 left it: the space at the viewer's height over the curtains");
  assert.equal(seesArea(s, w, cube(10)), false, "the cube reaches 10 feet up, not 15: its spaces are behind the curtains");
  assert.equal(seesArea(s, w, cube(30)), true, "a 30-foot cube reaches the viewer's height");
  w.pos.z = 60;
  assert.equal(seesArea(s, w, cube(10)), true, "high enough, the top of the cube is seen over the curtains: the space at its top floor");
  w.pos.z = 0;
  assert.equal(seesArea(s, w, cube(10)), false, "on the ground the curtains hide it as before");
});

test("seesArea: a creature on the ground far below a cube that floats above it sees it over a wall that hides the ground", () => {
  const { s, w } = aloft(0);
  assert.equal(seesArea(s, w, { hexes: [{ q: 6, r: 0 }], z: 20 }), false, "as before the extent was known: the ground under the cube, behind curtains");
  assert.equal(seesArea(s, w, cube(10, { q: 6, r: 0 }, 20)), true, "the cube is the 10 feet from 20 up: its spaces stand above the curtains");
  assert.equal(seesArea(s, w, cube(10, { q: 6, r: 0 }, 0)), false, "and the cube on the ground is behind them");
});

test("seesArea: a sphere's far column reaches less high than its middle on a table that adds height to distance", () => {
  for (const [vertical, seen] of [["max", true], ["sum", false]]) {
    const { s, w } = aloft(15, vertical);
    booth(s, { q: 7, r: 0 });
    const far = { hexes: [{ q: 7, r: 0 }], z: 0, shape: "sphere", size: 20, origin: { q: 3, r: 0, z: 0 } };
    assert.equal(seesArea(s, w, far), seen, `${vertical}: the column 4 from the centre of a 20-foot sphere reaches ${vertical === "max" ? "up to 20 feet" : "no height at all"}`);
  }
});

// The runner's own use of it: the frame a cast makes (its steps, its `src.area` and `src.origin`, the cast event's columns) run on a wolf standing 15 feet up behind curtains.
const STEPS = CONTENT.spells["hypnotic-pattern"].effects;
function castOver(s, w, area) {
  const ev = [{ type: "cast", actor: "wizard", spell: "hypnotic-pattern", name: "Hypnotic Pattern", hexes: [{ q: 6, r: 0 }], targets: [w.id] }];
  begin(s, { steps: structuredClone(STEPS), actor: "wizard", targets: [w.id], src: { name: "Hypnotic Pattern", dc: 30, spell: "hypnotic-pattern", slot: 3, origin: { q: 6, r: 0, z: 0 }, ...(area ? { area } : {}) }, shared: null });
  run(s, ev, KIT);
  return ev;
}

test("a cast's frame carries the spell's area: a wolf 15 feet up sees a 30-foot cube and saves, and not a 10-foot one; a frame with no area is judged on the columns as before", () => {
  for (const [what, area, saves] of [["a 10-foot cube", { shape: "cube", size: 10 }, 0], ["a 30-foot cube", { shape: "cube", size: 30 }, 1], ["no area in the frame (a repeat, an item)", null, 1]]) {
    const { s, w } = aloft(15);
    const ev = castOver(s, w, area);
    assert.equal(ev.filter((e) => e.type === "save" && e.id === w.id).length, saves, what);
    assert.deepEqual(askedDm({ events: ev }), [], `${what}: the engine judged it; the DM is not asked`);
  }
});

// A real cast (#1651, T319 (1)): the cast's frame carries the spell's area (engine/casting.js), so a column of the cube is looked at only where the cube reaches. A goblin at (6, 0) stands in a 30-foot cube whose other column,
// (7, 0), is the bottom of a 40-foot pit, behind curtains round its rim. The pit's floor lies far below the cube (it reaches 0 to 25 feet), so it is no space of the cube: the goblin looks at (7, 0) at its own height, behind the curtains.
// Before, the pit's floor was looked at as the ground of the column, under the curtains, and the goblin saw "the pattern" there.
test("Hypnotic Pattern cast for real: a column whose ground lies far below the cube is not what makes it seen", () => {
  for (const [what, pit, curtains, saves] of [["a pit behind curtains", -40, true, 0], ["flat ground behind curtains", 0, true, 0], ["a pit, no curtains", -40, false, 1], ["flat ground, no curtains", 0, false, 1]]) {
    const s = newGame(5);
    for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
    const level = s.map.levels[0];
    level.tiles = { "6,0": { t: "grass" }, "7,0": { t: "grass", h: pit }, "-8,0": { t: "grass" } };
    s.settings.autoEngage = false;
    ok(apply(s, { type: "place", actor: "wizard", to: { q: -8, r: 0 } }, DM));
    Object.assign(s.entities.wizard, { slots: { 3: 3 }, slotsMax: { 3: 3 } });
    s.entities.wizard.spells.push("hypnotic-pattern"); s.entities.wizard.abil.int = 30;
    const g = wolfIn(s, { q: 6, r: 0 }, "goblin-warrior");
    if (curtains) booth(s, { q: 7, r: 0 });
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
    turnOf(s, "wizard");
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "hypnotic-pattern", slot: 3, hex: { q: 6, r: 0 } }, DM));
    assert.equal(r.events.find((e) => e.type === "cast").hexes.length, 2, `${what}: both columns are in the cube`);
    assert.equal(savesOf(r, g.id).length, saves, what);
    assert.equal(!!g.cond.charmed, saves === 1, what);
    assert.deepEqual(askedDm(r), [], what);
  }
});
