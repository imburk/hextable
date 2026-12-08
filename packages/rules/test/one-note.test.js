// #1475 (DEBT T245, T246): the DM is told one note for what a roll lost to creatures the party does not know of, and what was left unprobed of Sneak Attack's notes is probed.
// (1) T245: where creatures the party does not know of give one attack roll both an Advantage or Disadvantage (`rollMode`'s `hidden`) and the close-combat Disadvantage (`close`), `closeNote` and `packNote` each told half of it,
//     one saying Disadvantage and the other what the rules give without that. Now one note (`packNote` handed `close`) tells the mode by the rules counting both, and only where it differs from the roll made (as for each alone).
// (2) T246, probed: the Sneak Attack notes under the `light` and `los` sight rules and on squares; through an Opportunity Attack; and a Reverse Gravity hold whose caster is no longer there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { closeFoes, rollMode } from "../src/engine/rolls.js";
import { KIT } from "../src/engine/resolve.js";
import { hostile, living, up } from "../src/engine/shared.js";
import { incapacitated, realState } from "../src/modifiers.js";
import { newMap } from "../src/map.js";
import { die } from "../src/rng.js";
import { newGame } from "../src/scenario.js";
import { apart } from "../src/space.js";
import { canSee } from "../src/sight.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }];

// Open grass, nothing on it but the party (wizard Tavin, fighter Brenna, rogue Pip, cleric) at `party`.
function field(party, { grid, sight } = {}) {
  const s = grid ? newGame(5, { grid }) : newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  if (sight) must(s, { type: "setting", key: "sight", value: sight });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => must(s, { type: "place", actor: id, to: party[i] }));
  return s;
}
const spawn = (s, name, at, more = {}) => { must(s, { type: "spawn", monster: "goblin-warrior", at, name, ...more }); return byName(s, name); };
// A creature the party does not know of, hidden by the DM and put on `at` by hand once the fight is on (so it is not in it): of a third side unless `more` says. `who`: "alive", "dead" or "nobody".
function lurk(s, who, at, name = "Lurker", more = {}) {
  const l = spawn(s, name, { q: -9, r: 0 }, { hidden: true });
  Object.assign(l, { pos: { ...at, z: 0 }, side: "wild" }, more);
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
  return l;
}
const fight = (s) => must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
// The table's dice are drawn until the next two d20s are as `ok` wants them (the same number in both worlds: the hidden creature draws none).
const dice = (s, ok) => { for (let i = 0; i < 2000; i++) { const g = { rng: structuredClone(s.rng) }; if (ok(die(g, 20), die(g, 20))) return; die(s, 20); } assert.fail("no such dice"); };
// By the rules, every living creature counted: is a ranged attack by `e` in close combat?
const closeBy = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");

// Pip (at 0,0) shoots her Shortbow at Seen, a goblin the party sees at 4,0 (its Armor Class out of reach of a miss but a 1). `flank`: Brenna stands beside Seen (at 5,0), so Sneak Attack is owed unless the roll has
// Disadvantage. The creature the DM hid stands behind Pip (at -1,0): beside her, not on the line. `adv`: the DM grants Advantage. `lurkMore`, `pip`: more for the hidden creature and for Pip.
function shot(who, { flank = true, adv = false, lurkAt = { q: -1, r: 0 }, lurkMore = {}, pip = {}, grid, sight } = {}) {
  const s = field([FAR[0], flank ? { q: 5, r: 0 } : FAR[1], { q: 0, r: 0 }, FAR[2]], { grid, sight }), g = spawn(s, "Seen", { q: 4, r: 0 });
  Object.assign(g, { hp: 500, maxHp: 500, ac: -40 });
  Object.assign(s.entities.rogue, pip);
  fight(s); turnOf(s, "rogue"); lurk(s, who, lurkAt, "Lurker", lurkMore);
  dice(s, (d1, d2) => d1 > 1 && (!adv || d2 > 1));
  return { s, to: g.id, act: { type: "attack", actor: "rogue", attack: "shortbow", target: g.id, ...(adv ? { adv: "advantage" } : {}) } };
}
// What Pat is sent of the action and what it left: the events, the target's Hit Points and the dice.
function run(p) {
  const r = apply(p.s, p.act, DM);
  assert.ok(r.ok, r.error);
  return { ...p, r, sent: JSON.stringify({ events: viewEvents(r.events, p.s, PAT), hp: p.s.entities[p.to].hp, rng: p.s.rng }) };
}
const OWED = /which by the rules it does not deal/, LOST = /by the rules it deals Sneak Attack damage/, CLOSE = /by the rules that is Disadvantage/;
const told = (r, re) => (r.events ?? []).filter((x) => x.type === "manual" && re.test(x.text ?? ""));
const rolled = (r) => (r.events ?? []).find((x) => x.type === "attack");
const sneaked = (r) => (r.events ?? []).filter((x) => x.type === "note" && /Sneak Attack/.test(x.text ?? "")).length;
// The notes on what the roll lost: every `manual` of the action but the Sneak Attack ones.
const rollNotes = (r) => (r.events ?? []).filter((x) => x.type === "manual" && x.name !== "Sneak Attack");

// ---------- (1) T245: one note ----------
// Pip has a feat of the test's own, since no entry has a Disadvantage or Advantage through `enemy.adjacent`; a creature the DM hid beside her gives it by the rules, and by the rules her shot is in close combat too.
const CROWDED = { feats: [{ id: "crowded", name: "Crowded", modifiers: [{ on: "attack.roll", op: "disadvantage", when: ["enemy.adjacent"] }] }] };
const LONELY = { feats: [{ id: "lonely", name: "Lonely", modifiers: [{ on: "attack.roll", op: "advantage", when: ["enemy.adjacent"] }] }] };

test("T245: a Disadvantage through a feat and the close-combat Disadvantage, both from one hidden creature, are told in one note", () => {
  const a = run(shot("alive", { pip: CROWDED })), b = run(shot("nobody", { pip: CROWDED }));
  assert.equal(a.sent, b.sent, "what Pat is sent is that of the table with nobody there");
  assert.equal(rolled(a.r).mode, "normal");
  const n = rollNotes(a.r);
  assert.equal(n.length, 1, `one note: ${JSON.stringify(n.map((x) => x.text))}`);
  assert.match(n[0].text, /has Crowded and Ranged Attacks in Close Combat by the rules, because of Lurker, which the party does not know of: Disadvantage\./);
  assert.equal(n[0].partial, true);
  assert.equal(rollNotes(b.r).length, 0);
  assert.equal(rollNotes(run(shot("dead", { pip: CROWDED })).r).length, 0, "dead, it gives neither");
});

test("T245: Advantage the DM grants, which the Disadvantage of the feat and of close combat cancel by the rules: one note, a normal roll, not two that disagree", () => {
  const a = run(shot("alive", { pip: CROWDED, adv: true })), b = run(shot("nobody", { pip: CROWDED, adv: true }));
  assert.equal(a.sent, b.sent);
  assert.equal(rolled(a.r).mode, "adv");
  const n = rollNotes(a.r);
  assert.equal(n.length, 1, `one note: ${JSON.stringify(n.map((x) => x.text))}`);
  assert.match(n[0].text, /has Crowded and Ranged Attacks in Close Combat by the rules, because of Lurker, which the party does not know of: a normal roll\./);
  assert.match(n[0].text, /with Advantage, which that would have cancelled, leaving the first/);
});

test("T245: an Advantage and the close-combat Disadvantage that cancel leave the roll as the engine made it: no note", () => {
  const a = run(shot("alive", { pip: LONELY })), b = run(shot("nobody", { pip: LONELY }));
  assert.equal(a.sent, b.sent);
  assert.equal(rolled(a.r).mode, "normal");
  assert.equal(closeBy(a.s, a.s.entities.rogue), true, "the hidden case happened: by the rules the shot is in close combat");
  assert.deepEqual(rollMode(a.s, a.s.entities.rogue, a.s.entities[a.to], a.s.entities.rogue.attacks.find((x) => x.id === "shortbow")).hidden?.adv, ["Lonely"]);
  assert.equal(rollNotes(a.r).length, 0, "by the rules the roll is normal, as made");
});

test("T245: where only one applies, the note reads as before", () => {
  // Only the close-combat Disadvantage.
  const c = rollNotes(run(shot("alive")).r);
  assert.equal(c.length, 1);
  assert.match(c[0].text, CLOSE);
  assert.equal(c[0].name, "Disadvantage");
  // Only the feat's: the creature is Blinded, so it does not give close combat.
  const d = rollNotes(run(shot("alive", { pip: CROWDED, lurkMore: { cond: { blinded: {} } } })).r);
  assert.equal(d.length, 1);
  assert.match(d[0].text, /has Crowded by the rules, because of Lurker, which the party does not know of: Disadvantage\./);
  assert.doesNotMatch(d[0].text, /Close Combat/);
});

// ---------- (2) T246 probes ----------
// The Sneak Attack note (the dice dealt and not owed) under each sight rule, on hexes and on squares: Pat is sent what the table with nobody there is sent, and the DM is told only with the creature alive.
for (const grid of [undefined, "square"]) for (const sight of ["rooms", "los", "light"]) test(`${grid ?? "hex"}, sight ${sight}: Sneak Attack dealt and not owed: as with nobody there, the DM told only with the creature alive`, () => {
  const p = shot("alive", { grid, sight }), d = shot("dead", { grid, sight }), n = shot("nobody", { grid, sight });
  assert.equal(closeBy(p.s, p.s.entities.rogue), true, "by the rules the shot is in close combat");
  assert.equal(closeBy(d.s, d.s.entities.rogue), false);
  const a = run(p), b = run(n), c = run(d);
  assert.equal(a.sent, b.sent);
  assert.equal(c.sent, b.sent);
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).rolls.length, rolled(a.r).hit], ["normal", 1, true]);
  assert.equal(sneaked(a.r), 1);
  assert.equal(told(a.r, OWED).length, 1, JSON.stringify(a.r.events.filter((x) => x.type === "manual")));
  assert.equal(told(a.r, CLOSE).length, 1);
  assert.equal(told(c.r, OWED).length + told(c.r, CLOSE).length + told(b.r, OWED).length + told(b.r, CLOSE).length, 0);
  assert.equal(viewEvents(a.r.events, a.s, PAT).some((x) => x.type === "manual"), false, "Pat is sent no note");
});

// Under `light` a creature is unknown to the party also where nobody in it can see it, though the DM has not hidden it: an Invisible one beside Pip, which sees her. The same notes, on hexes and squares. (Under `los`
// only geometry hides a creature, and none that sees Pip beside her is out of her sight: the hidden ones above are the case there.)
for (const grid of [undefined, "square"]) for (const sight of ["light"]) test(`${grid ?? "hex"}, sight ${sight}: an Invisible creature beside the shooter, not hidden by the DM, is left out as a hidden one is`, () => {
  const more = { lurkMore: { hidden: false, cond: { invisible: {} } }, grid, sight };
  const p = shot("alive", more), n = shot("nobody", more);
  assert.equal(p.s.entities[byName(p.s, "Lurker").id].hidden, false);
  const a = run(p), b = run(n), c = run(shot("dead", more));
  assert.equal(a.sent, b.sent);
  assert.equal(c.sent, b.sent);
  assert.equal(sneaked(a.r), 1);
  assert.equal(told(a.r, OWED).length, 1);
  assert.equal(told(a.r, CLOSE).length, 1);
  assert.equal(told(c.r, OWED).length + told(c.r, CLOSE).length, 0);
});

// ---------- Sneak Attack through an Opportunity Attack (the same `resolveAttack`) ----------
// Pip, put on the foes' side with her Shortsword (as the tests of #1467 do), has an Opportunity Attack on Tavin (at 1,0), who walks out of her reach (to 2,-1) on his turn. A foe the DM hid stands at 2,0, beside him
// where he is and where he goes: by the rules Pip has an ally beside her target, so Sneak Attack; the party does not know of it, so the engine deals none (the same table with nobody there) and the DM is told it is owed.
// (The other way, the dice dealt and not owed, cannot be had here: a Disadvantage a hidden creature gives a melee attack comes through a test feat that the target, beside her when she strikes, gives the roll too.)
function leaves(who) {
  const s = field([{ q: 1, r: 0 }, FAR[0], { q: 0, r: 0 }, FAR[2]]);
  Object.assign(s.entities.rogue, { side: "foe", owner: null });
  Object.assign(s.entities.wizard, { ac: -40 });
  fight(s); turnOf(s, "wizard"); lurk(s, who, { q: 2, r: 0 }, "Ally", { side: "foe" });
  dice(s, (d) => d > 1);
  return { s, to: "wizard", act: { type: "move", actor: "wizard", to: { q: 2, r: -1 } } };
}
test("Sneak Attack through an Opportunity Attack: not dealt as with nobody there, the DM told it is owed only with the hidden ally alive", () => {
  const a = run(leaves("alive")), b = run(leaves("nobody")), c = run(leaves("dead"));
  const oa = a.r.events.filter((x) => x.type === "attack" && x.actor === "rogue");
  assert.equal(oa.length, 1, "Pip made the Opportunity Attack");
  assert.equal(oa[0].opportunity, true);
  assert.equal(oa[0].hit, true);
  assert.equal(a.sent, b.sent);
  assert.equal(c.sent, b.sent);
  assert.equal(sneaked(a.r) + sneaked(b.r) + sneaked(c.r), 0, "no Sneak Attack dealt, as with nobody there");
  assert.equal(told(a.r, LOST).length, 1, "the DM is told it is owed");
  assert.equal(told(b.r, LOST).length + told(c.r, LOST).length, 0);
  assert.equal(viewEvents(a.r.events, a.s, PAT).some((x) => x.type === "manual"), false);
});

// ---------- a Reverse Gravity hold whose caster is no longer there ----------
// The cylinder's point of origin at 0,0; the target at -4,0 beside a crate (something fixed to grab, so it saves); a creature the party does not know of on the line at -2,0, which gives the target Half Cover from the
// point. The caster has left `s.entities` (killed and cleared away, or removed by the DM) but the effect is still on: `KIT.upfall` is handed its id and finds nobody, so the save is handed no caster (rolls.js `knownCover`).
function holdWithoutCaster(targetKnown, lurker) {       // `lurker`: "alive", "dead" or "nobody"
  const tiles = {};
  for (let q = -16; q <= 16; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  must(s, { type: "loadMap", map: newMap({ id: "yard", name: "Yard", starts: [{ q: -15, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }], objects: [{ id: "crate1", def: "crate", level: "g", at: { q: -5, r: 0 }, state: "standing" }] }) });
  s.settings.autoEngage = false;
  s.entities.wizard.pos = { q: -15, r: 0, z: 0 };
  const c = spawn(s, "Caster", { q: 3, r: 6 }), t = spawn(s, "Mark", { q: 8, r: 8 }, targetKnown ? {} : { hidden: true });
  t.pos = { q: -4, r: 0, z: 0 };
  if (lurker !== "nobody") { const l = spawn(s, "Lurker", { q: 9, r: 9 }, { hidden: true }); l.pos = { q: -2, r: 0, z: 0 }; if (lurker === "dead") { l.hp = 0; l.dead = true; } }
  const origin = { q: 0, r: 0, z: 0 };
  s.effects = [{ id: "fx-rg", name: "Reverse Gravity", source: c.id, spell: "reverse-gravity", parts: [], zone: { origin, area: { shape: "cylinder", size: 50, height: 100 } } }];
  const gone = c.id;
  delete s.entities[gone];
  dice(s, (d) => d === 12);                                                     // 12 and the bonus of 2 is 14 against DC 15: the 2 of Half Cover would have turned it
  const ev = [];
  KIT.upfall(s, t, { actor: gone, src: { name: "Reverse Gravity", dc: 15, fx: "fx-rg", origin } }, ev);
  return { ev, s, save: ev.find((x) => x.type === "save"), t };
}
test("Reverse Gravity's hold with its caster gone: the hidden creature's cover is left out for a target the party knows of, as with nobody there; the DM is told", () => {
  const a = holdWithoutCaster(true, "alive"), b = holdWithoutCaster(true, "nobody"), c = holdWithoutCaster(true, "dead");
  assert.ok(a.save && b.save && c.save, "the target saved");
  assert.equal(a.save.cover ?? "none", "none");
  for (const x of [a, c]) {
    assert.equal(JSON.stringify(viewEvents(x.ev, x.s, PAT)), JSON.stringify(viewEvents(b.ev, b.s, PAT)), "what Pat is sent is that of the table with nobody there");
    assert.equal(JSON.stringify(x.s.rng), JSON.stringify(b.s.rng), "the same dice are drawn");
  }
  assert.equal(a.ev.filter((x) => x.type === "manual" && x.name === "Cover").length, 1, "the DM is told of the cover left out, with the creature alive");
  assert.equal(b.ev.filter((x) => x.type === "manual" && x.name === "Cover").length + c.ev.filter((x) => x.type === "manual" && x.name === "Cover").length, 0, "and not with it dead or gone");
});
// A target the party does not know of: players are sent nothing of it in either world, so nothing leaks. With no caster handed, `knownCover` reads the target alone (#1476, T248): the party does not know of it, so the real
// state holds, as with the caster there where the party knows of neither (the first test of (3) in sneak-owed.test.js): the cover counts and the DM has nothing to settle. (Before #1476 the cover was left out whoever the
// target was, the save failed at 14 where 16 saves, and the DM was told.)
test("Reverse Gravity's hold with its caster gone and a target the party does not know of: players are sent the same, and the DM is told nothing (the real state)", () => {
  const a = holdWithoutCaster(false, "alive"), b = holdWithoutCaster(false, "nobody"), c = holdWithoutCaster(false, "dead");
  for (const x of [a, c]) {
    assert.equal(JSON.stringify(viewEvents(x.ev, x.s, PAT)), JSON.stringify(viewEvents(b.ev, b.s, PAT)));
    assert.equal(JSON.stringify(x.s.rng), JSON.stringify(b.s.rng));
  }
  assert.equal(viewEvents(a.ev, a.s, PAT).length, 0, "Pat is sent nothing of a save by a creature the party does not know of");
  for (const x of [a, b, c]) assert.equal(x.ev.filter((y) => y.type === "manual" && y.name === "Cover").length, 0, "no cover was left out");
});
test("Reverse Gravity's hold with its caster gone and a target the party does not know of: the real state holds, as with the caster there (T248)", () => {
  const a = holdWithoutCaster(false, "alive"), b = holdWithoutCaster(false, "nobody"), c = holdWithoutCaster(false, "dead");
  assert.equal(a.save.cover, "half");
  assert.deepEqual([a.save.total, a.save.success], [16, true], "a 12, the bonus of 2 and the cover's 2 against DC 15");
  for (const x of [b, c]) { assert.equal(x.save.cover ?? "none", "none"); assert.deepEqual([x.save.total, x.save.success], [14, false], "dead or gone, it gives no cover"); }
});
