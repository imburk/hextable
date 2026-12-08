// #1472 (DEBT T243, T237's first sentence, T242 (1) and (2)): what is left of "a creature the party knows of is handled as if what players are not sent were not there; the DM alone is told" (#1462-#1470).
// (1) Sneak Attack was dealt on a ranged attack that by the rules has Disadvantage from a creature the party does not know of (Ranged Attacks in Close Combat, `closeFoes`; or `enemy.adjacent`), and the DM was not told
//     it is not owed: `resolve.js` read Sneak Attack from the mode players see and from `real`, which held only what `rollMode`'s `hidden` adds. Now the mode Sneak Attack is read from counts the lost close-combat
//     Disadvantage too (`realMode`'s `close`), and where the dice were dealt and are not owed the DM alone is told (`sneakOwedNote`: `manual`, `partial`, no dice). The dice drawn and what players are sent are
//     those of the same table with nobody there: players get the Sneak Attack either way.
// (2) A strike at a wall hands `closeNote` what the roll left open, so the DM is told of a lost Disadvantage only where it could have changed the roll (not for a miss of a panel), as #1470 does for attacks.
// (3) A zone's own Dexterity save from a point (Reverse Gravity's hold, `upfall`) is handed the zone's caster, as #1470 did for a spell's save step: where the party knows of neither it nor the target, the real state.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { closeFoes, realMode, rollMode } from "../src/engine/rolls.js";
import { KIT } from "../src/engine/resolve.js";
import { hostile, living, up } from "../src/engine/shared.js";
import { incapacitated, judge, realState } from "../src/modifiers.js";
import { newMap } from "../src/map.js";
import { die } from "../src/rng.js";
import { newGame } from "../src/scenario.js";
import { apart } from "../src/space.js";
import { canSee, coverOf } from "../src/sight.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }];

// Open grass, nothing on it but the party (wizard Tavin, fighter Brenna, rogue Pip, cleric) at `party`.
function field(party) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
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
function shot(who, { flank = true, adv = false, lurkAt = { q: -1, r: 0 }, lurkMore = {}, pip = {} } = {}) {
  const s = field([FAR[0], flank ? { q: 5, r: 0 } : FAR[1], { q: 0, r: 0 }, FAR[2]]), g = spawn(s, "Seen", { q: 4, r: 0 });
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

// ---------- (1) Sneak Attack dealt and not owed ----------
for (const who of ["alive", "dead"]) test(`a ranged attack in close combat with an ally beside the target: Sneak Attack is dealt as with nobody there, a hidden creature beside the attacker ${who}; the DM is told it is not owed only with it alive`, () => {
  const p = shot(who), byRules = closeBy(p.s, p.s.entities.rogue);
  const a = run(p), b = run(shot("nobody"));
  assert.equal(byRules, who === "alive", "the hidden case happened: by the rules the shot is in close combat");
  assert.equal(a.sent, b.sent, "what Pat is sent, the Hit Points and the dice are those of the table with nobody there");
  assert.equal(JSON.stringify(rolled(a.r)), JSON.stringify(rolled(b.r)));
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).rolls.length, rolled(a.r).hit], ["normal", 1, true]);
  assert.equal(sneaked(a.r), 1, "Sneak Attack is dealt, as with nobody there");
  assert.equal(sneaked(b.r), 1);
  assert.equal(told(a.r, OWED).length, who === "alive" ? 1 : 0, "the DM is told the dice are not owed, only with the creature alive");
  assert.equal(told(a.r, CLOSE).length, who === "alive" ? 1 : 0, "and of the Disadvantage on the roll");
  assert.equal(told(a.r, LOST).length, 0);
  assert.equal(told(b.r, OWED).length, 0);
  assert.equal(JSON.stringify(a.r.events.filter((x) => !(x.type === "manual" && (OWED.test(x.text) || CLOSE.test(x.text))))), JSON.stringify(b.r.events), "every event but the notes is the same");
});

test("the DM's note: one, for the DM alone, no dice, naming the dice dealt and what they came to", () => {
  const a = run(shot("alive")), [n] = told(a.r, OWED);
  assert.deepEqual([n.name, n.partial, n.actor, "dice" in n, "rolls" in n], ["Sneak Attack", true, "rogue", false, false]);
  const m = /^Pip's Shortbow hit Seen, and the engine dealt Sneak Attack damage \(1d6(, doubled on a Critical Hit)?, (\d+) on the dice\), which by the rules it does not deal: its attack roll has Disadvantage by the rules \(see the note on the roll\)\. The engine rolled as if the creature the party does not know of were not there, so the players learn nothing; the DM takes the Sneak Attack damage off\. By the rules Sneak Attack was not used this turn; the engine counts it as used, so a later hit this turn that should deal it is the DM's to settle\.$/.exec(n.text);
  assert.ok(m, n.text);
  assert.equal(!!m[1], rolled(a.r).crit);
  assert.ok(+m[2] >= 1 && +m[2] <= (m[1] ? 12 : 6));
  assert.equal(viewEvents(a.r.events, a.s, PAT).some((x) => x.type === "manual"), false, "Pat is sent no note");
});

test("Advantage the DM grants and no ally beside the target: Sneak Attack is dealt on the Advantage, which by the rules the lost Disadvantage cancels, and the DM is told", () => {
  const a = run(shot("alive", { flank: false, adv: true })), b = run(shot("nobody", { flank: false, adv: true }));
  assert.equal(a.sent, b.sent);
  assert.equal(rolled(a.r).mode, "adv");
  assert.equal(sneaked(a.r), 1);
  const [n] = told(a.r, OWED);
  assert.ok(n, "the DM is told");
  assert.match(n.text, /which by the rules it does not deal: by the rules its attack roll has no Advantage \(see the note on the roll\) and no ally of it is within 5 feet of the target\./);
  assert.equal(told(b.r, OWED).length, 0);
  // With Brenna beside Seen, a normal roll by the rules still gives it: nothing to tell.
  const c = run(shot("alive", { adv: true }));
  assert.equal(sneaked(c.r), 1);
  assert.equal(told(c.r, OWED).length, 0);
});

test("T237: a hidden creature's Disadvantage through `enemy.adjacent` leaves Sneak Attack dealt, and the DM is told it is not owed", () => {
  // A feat of the test's own: Disadvantage on Pip's attack rolls while an enemy is within 5 feet of her (no entry uses `enemy.adjacent`). The hidden creature beside her is Blinded, so it gives no Disadvantage
  // through close combat (it cannot see her): only through the tag.
  const pip = { feats: [{ id: "crowded", name: "Crowded", modifiers: [{ on: "attack.roll", op: "disadvantage", when: ["enemy.adjacent"] }] }] }, lurkMore = { cond: { blinded: {} } };
  const p = shot("alive", { pip, lurkMore }), e = p.s.entities.rogue;
  assert.deepEqual(closeFoes(p.s, e), { close: false, lost: null }, "no close combat");
  assert.equal(realState(() => judge("enemy.adjacent", { attacker: e, target: p.s.entities[p.to] }, p.s)), true, "by the rules an enemy is beside Pip");
  assert.deepEqual(rollMode(p.s, e, p.s.entities[p.to], e.attacks.find((x) => x.id === "shortbow")).hidden?.dis, ["Crowded"]);
  const a = run(p), b = run(shot("nobody", { pip, lurkMore }));
  assert.equal(a.sent, b.sent);
  assert.equal(sneaked(a.r), 1);
  assert.equal(told(a.r, OWED).length, 1);
  assert.match(told(a.r, OWED)[0].text, /its attack roll has Disadvantage by the rules/);
  assert.equal(told(b.r, OWED).length, 0);
});

test("a creature the party knows of beside Pip gives the Disadvantage as before: no Sneak Attack, nothing to tell", () => {
  const p = shot("nobody");
  spawn(p.s, "Known", { q: -1, r: 0 }).side = "wild";
  const a = run(p);
  assert.equal(rolled(a.r).mode, "dis");
  assert.equal(sneaked(a.r), 0);
  assert.equal(told(a.r, OWED).length + told(a.r, LOST).length + told(a.r, CLOSE).length, 0);
});

test("an ally the party does not know of beside the target and an enemy it does not know of beside the attacker: by the rules no Sneak Attack, so the DM is not told to add it", () => {
  // The party's rogue, put on the foes' side, shoots Tavin (Armor Class out of reach): a goblin the DM hid beside Tavin would give Sneak Attack, and a creature of a third side the DM hid beside the rogue gives the
  // roll Disadvantage, which takes it away. Before #1472 the DM was told to add the Sneak Attack dice (the mode was read without the close-combat Disadvantage).
  const go = (who) => {
    const s = field([{ q: 4, r: 0 }, ...FAR]), g = s.entities.rogue;
    Object.assign(g, { side: "foe", owner: null, pos: { q: 0, r: 0, z: 0 } });
    fight(s); turnOf(s, "rogue");
    s.entities.wizard.ac = -40;
    lurk(s, who, { q: 5, r: 0 }, "Ally", { side: "foe" });
    lurk(s, who, { q: -1, r: 0 });
    dice(s, (d) => d > 1);
    return run({ s, to: "wizard", act: { type: "attack", actor: "rogue", attack: "shortbow", target: "wizard" } });
  };
  const a = go("alive"), b = go("nobody");
  assert.equal(a.sent, b.sent);
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).hit], ["normal", true]);
  assert.equal(sneaked(a.r), 0);
  assert.equal(told(a.r, CLOSE).length, 1, "the DM is told of the Disadvantage");
  assert.equal(told(a.r, LOST).length, 0, "and not that Sneak Attack is owed");
  assert.equal(told(a.r, OWED).length, 0);
});

test("realMode: the lost close-combat Disadvantage is counted only where it is handed", () => {
  const lurker = [{ id: "x", name: "X" }];
  assert.equal(realMode([], [], null), null);
  assert.equal(realMode([], [], null, null), null);
  assert.equal(realMode([], [], null, []), null);
  assert.equal(realMode([], [], null, lurker), "dis");
  assert.equal(realMode(["granted"], [], null, lurker), "normal");
  assert.equal(realMode([], [], { adv: ["Pack Tactics"], dis: [], by: lurker }), "adv");
  assert.equal(realMode([], [], { adv: ["Pack Tactics"], dis: [], by: lurker }, lurker), "normal");
});

// ---------- (2) a strike at a wall ----------
test("a strike at a wall: the DM is told of the Disadvantage for a roll that hit the panel, and not for a miss", () => {
  const strike = (who, by) => {
    const s = field([{ q: 0, r: 0 }, { q: 3, r: 0 }, ...FAR.slice(0, 2)]);
    s.entities.wizard.spells.push("wall-of-stone");
    Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
    must(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
    lurk(s, who, { q: 2, r: 0 }, "Lurker", { side: "foe" });
    dice(s, (d) => d > 1 && d < 20);
    const act = { type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "javelin-thrown" };
    const x = rolled(apply(structuredClone(s), act, DM));
    s.map = { ...s.map, walls: s.map.walls.map((w) => (Number.isInteger(w.ac) ? { ...w, ac: x.total - by } : w)) };       // a hit by `by`, a miss for less than 0
    const r = apply(s, act, DM);
    assert.ok(r.ok, r.error);
    return { r, sent: JSON.stringify({ events: viewEvents(r.events, s, PAT), rng: s.rng }) };
  };
  for (const [by, n] of [[0, 1], [3, 1], [-1, 0], [-5, 0]]) {
    const a = strike("alive", by), b = strike("nobody", by), x = rolled(a.r);
    assert.equal(a.sent, b.sent);
    assert.deepEqual([x.mode, x.rolls.length, x.hit], ["normal", 1, by >= 0]);
    assert.equal(told(a.r, CLOSE).length, n, `a roll ${by} over the wall's Armor Class`);
    assert.equal(told(b.r, CLOSE).length, 0);
  }
});

// ---------- (3) a zone's own save from a point ----------
// Reverse Gravity's hold: the cylinder's point of origin at 0,0; the target at -4,0 beside a crate (something fixed to grab, so it saves); a creature the party does not know of on the line at -2,0.
test("Reverse Gravity's hold: the save from the point is handed the zone's caster; where the party knows of neither it nor the target, the hidden creature's cover counts", () => {
  const hold = (casterKnown, targetKnown) => {
    const tiles = {};
    for (let q = -16; q <= 16; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
    const s = newGame(7);
    for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
    must(s, { type: "loadMap", map: newMap({ id: "yard", name: "Yard", starts: [{ q: -15, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }], objects: [{ id: "crate1", def: "crate", level: "g", at: { q: -5, r: 0 }, state: "standing" }] }) });
    s.settings.autoEngage = false;
    s.entities.wizard.pos = { q: -15, r: 0, z: 0 };
    const c = spawn(s, "Caster", { q: 3, r: 6 }, casterKnown ? {} : { hidden: true }), t = spawn(s, "Mark", { q: 8, r: 8 }, targetKnown ? {} : { hidden: true });
    t.pos = { q: -4, r: 0, z: 0 };
    const l = spawn(s, "Lurker", { q: 9, r: 9 }, { hidden: true });
    l.pos = { q: -2, r: 0, z: 0 };
    assert.deepEqual([unknown(s, c), unknown(s, t), unknown(s, l)], [!casterKnown, !targetKnown, true]);
    const origin = { q: 0, r: 0, z: 0 };
    assert.equal(coverOf(s, origin, t, living(s)), "half", "by the rules, every creature counted");
    s.effects = [{ id: "fx-rg", name: "Reverse Gravity", source: c.id, spell: "reverse-gravity", parts: [], zone: { origin, area: { shape: "cylinder", size: 50, height: 100 } } }];
    const ev = [];
    KIT.upfall(s, t, { actor: c.id, src: { name: "Reverse Gravity", dc: 15, fx: "fx-rg", origin } }, ev);
    return ev.find((x) => x.type === "save");
  };
  assert.equal(hold(false, false).cover, "half", "the party knows of neither: the real state");
  assert.equal(hold(true, false).cover ?? "none", "none", "the party knows of the caster: the hidden creature gives none");
  assert.equal(hold(false, true).cover ?? "none", "none", "the party knows of the target: none");
});
