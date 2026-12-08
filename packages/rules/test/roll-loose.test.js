// #1476 (DEBT T241): what was left unprobed of "a roll is made as if creatures the party does not know of were not there; the DM alone is told", probed, and fixed where it differed.
// Each case is played with the creature the DM hid alive, dead and gone, and what Pat is sent (the events, the target's Hit Points, the dice) is compared with the table with nobody there.
//   (1) Brutal Strike on a roll that by the rules has Disadvantage from such a creature (a thrown weapon in close combat): it was not refused (right: a refusal tells the players), but the DM was not told it could
//       not have been used, and the note on the roll said Disadvantage and had the DM roll a second d20, where by the rules no Advantage is forgone and the two cancel: the normal roll the engine made. FIXED.
//   (2) Cunning Strike named for an attack whose Sneak Attack was lost to such a creature: the note that Sneak Attack is owed did not say that the Cunning Strike is owed too. FIXED.
//   (3) An attacker that took the Hide action: read as unknown, so a creature the DM hid gave its roll Pack Tactics and players were sent the reason. FIXED: read as the party knows of it once the roll is made.
//   (4) A rider and its mount on the line of a shot; a creature that took the Hide action on the line or beside the shooter: probes, no difference.
// The twins are packages/server/test/twin-roll-loose.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { hostile, living, up } from "../src/engine/shared.js";
import { incapacitated, judge, realState } from "../src/modifiers.js";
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
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }, { q: -6, r: -2 }];
const WHO = ["alive", "dead", "nobody"];

// Open grass, nothing on it but the party (wizard Tavin, fighter Brenna, rogue Pip, cleric) at `party`.
function field(party, { grid, sight } = {}) {
  const s = grid ? newGame(5, { grid }) : newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  if (sight) must(s, { type: "setting", key: "sight", value: sight });
  // A cell one of the party still stands on is tried again once the others have moved.
  let left = ["wizard", "fighter", "rogue", "cleric"].map((id, i) => [id, party[i]]);
  for (let n = 0; left.length && n < 4; n++) left = left.filter(([id, to]) => !apply(s, { type: "place", actor: id, to }, DM).ok);
  assert.equal(left.length, 0, "the party is placed");
  return s;
}
const spawn = (s, name, at, more = {}, monster = "goblin-warrior") => { must(s, { type: "spawn", monster, at, name, ...more }); return byName(s, name); };
// A creature the party does not know of, hidden by the DM and put on `at` by hand once the fight is on (so it is not in it): of a third side unless `more` says. `who`: "alive", "dead" or "nobody".
function lurk(s, who, at, name = "Lurker", more = {}, monster = "goblin-warrior") {
  const l = spawn(s, name, { q: -9, r: 0 }, { hidden: true }, monster);
  Object.assign(l, { pos: { ...at, z: 0 }, side: "wild" }, more);
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
  return l;
}
const fight = (s) => must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
// The table's dice are drawn until the next two d20s are as `ok` wants them (the same number in both worlds: the hidden creature draws none).
const dice = (s, ok) => { for (let i = 0; i < 2000; i++) { const g = { rng: structuredClone(s.rng) }; if (ok(die(g, 20), die(g, 20))) return; die(s, 20); } assert.fail("no such dice"); };
const next = (s) => die({ rng: structuredClone(s.rng) }, 20);
// By the rules, every living creature counted: is a ranged attack by `e` in close combat?
const closeBy = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");
// What Pat is sent of the action and what it left: the events, the target's Hit Points and the dice.
function run(p) {
  const r = apply(p.s, p.act, DM);
  assert.ok(r.ok, r.error);
  return { ...p, r, sent: JSON.stringify({ events: viewEvents(r.events, p.s, PAT), hp: p.s.entities[p.to].hp, rng: p.s.rng }) };
}
const manuals = (r) => (r.events ?? []).filter((x) => x.type === "manual");
const rolled = (r) => (r.events ?? []).find((x) => x.type === "attack");
const noNote = (x) => assert.equal(viewEvents(x.r.events, x.s, PAT).some((e) => e.type === "manual"), false, "Pat is sent no note");
// The three worlds of a case, and that Pat is sent the same in each.
function three(make) {
  const [a, d, n] = WHO.map((who) => run(make(who)));
  assert.equal(a.sent, n.sent, "alive: what Pat is sent is that of the table with nobody there");
  assert.equal(d.sent, n.sent, "dead: the same");
  noNote(a);
  assert.equal(manuals(d.r).length + manuals(n.r).length, 0, "the DM is told of nothing with the creature dead or gone");
  return { a, d, n };
}

// ---------- (1) Brutal Strike ----------
// Ur, a level 9 Barbarian of the party (at 0,0), takes Reckless Attack and throws a javelin (a ranged attack using Strength) at Seen, a goblin the party sees at 4,0, with Brutal Strike: Hamstring Blow. The
// creature the DM hid stands behind Ur (at -1,0): by the rules the throw is in close combat, so it has Disadvantage and Brutal Strike cannot be used on it. `ur`: more for Ur; `lurkMore`: more for the creature.
const A = { str: 18, dex: 14, con: 16, int: 8, wis: 12, cha: 10 };
const barb = { name: "Ur", class: "barbarian", level: 9, subclass: "berserker", abilities: A, skills: ["athletics", "survival", "perception"], weapons: ["greataxe", "javelin"] };
const CROWDED = { id: "crowded", name: "Crowded", modifiers: [{ on: "attack.roll", op: "disadvantage", when: ["enemy.adjacent"] }] };
const LONELY = { id: "lonely", name: "Lonely", modifiers: [{ on: "attack.roll", op: "advantage", when: ["enemy.adjacent"] }] };
function thrown(who, { feat = null, lurkMore = {}, ac = -40, brutal = "hamstring-blow", second = "lower" } = {}) {
  const s = field(FAR), g = spawn(s, "Seen", { q: 4, r: 0 });
  Object.assign(g, { hp: 500, maxHp: 500, ac });
  s.entities.hero = makeEntity(derive(barb).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  if (feat) s.entities.hero.feats.push(structuredClone(feat));
  fight(s); turnOf(s, "hero"); lurk(s, who, { q: -1, r: 0 }, "Lurker", lurkMore);
  must(s, { type: "feature", actor: "hero", feature: "reckless-attack" });
  dice(s, (d1, d2) => d1 > 1 && d1 < 20 && d2 > 1 && d2 < 20 && (second === "lower" ? d2 < d1 : d2 > d1));      // a second d20 would be lower: Disadvantage would have changed the roll
  return { s, to: g.id, act: { type: "attack", actor: "hero", attack: "javelin-thrown", target: g.id, ...(brutal ? { brutal } : {}) } };
}
const BARRED = /so by the rules Brutal Strike cannot be used on it/;

test("Brutal Strike on a throw that a hidden creature puts in close combat: taken as with nobody there, and the DM is told it could not have been used; the roll is the one the rules give", () => {
  const { a, n } = three((who) => thrown(who));
  assert.equal(closeBy(thrown("alive").s, thrown("alive").s.entities.hero), true, "the hidden case: by the rules the throw is in close combat");
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).rolls.length, rolled(a.r).hit], ["normal", 1, true], "one d20: the Advantage of Reckless Attack forgone, as with nobody there");
  assert.ok(a.r.events.some((x) => x.type === "note" && /Brutal Strike: Hamstring Blow/.test(x.text)) && n.r.events.some((x) => x.type === "note" && /Brutal Strike: Hamstring Blow/.test(x.text)), "Brutal Strike was used in both");
  const m = manuals(a.r);
  assert.equal(m.length, 1, `one note, of Brutal Strike: ${JSON.stringify(m.map((x) => x.text))}`);
  assert.deepEqual([m[0].name, m[0].partial, m[0].actor], ["Brutal Strike", true, "hero"]);
  assert.match(m[0].text, /^Ur's Javelin \(thrown\) against Seen has Disadvantage by the rules \(Ranged Attacks in Close Combat\), because of Lurker, which the party does not know of, so by the rules Brutal Strike cannot be used on it\./);
  assert.match(m[0].text, /the attack hit, so the DM takes the Brutal Strike damage \(1d10\) off and undoes Hamstring Blow/);
  // By the rules no Advantage is forgone, and Reckless Attack's cancels the Disadvantage: a normal roll, as made. No note says Disadvantage.
  assert.equal(m.some((x) => /by the rules that is Disadvantage/.test(x.text) || x.name === "Disadvantage"), false, "no note has the DM roll a second d20");
});

test("Brutal Strike so taken on a throw that misses: the DM is told there is nothing to take off", () => {
  const { a } = three((who) => thrown(who, { ac: 60 }));
  assert.equal(rolled(a.r).hit, false);
  const m = manuals(a.r);
  assert.equal(m.length, 1);
  assert.match(m[0].text, BARRED);
  assert.match(m[0].text, /the attack did not hit, so there is nothing to take off/);
});

test("Brutal Strike with a Disadvantage through a feat and the close-combat one, both from one hidden creature: one note, of Brutal Strike, naming both; none on the roll (the merged note of #1475 with `forgo`)", () => {
  const { a } = three((who) => thrown(who, { feat: CROWDED }));
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).rolls.length], ["normal", 1]);
  const m = manuals(a.r);
  assert.equal(m.length, 1, JSON.stringify(m.map((x) => x.text)));
  assert.match(m[0].text, /has Disadvantage by the rules \(Crowded and Ranged Attacks in Close Combat\), because of Lurker, which the party does not know of, so by the rules Brutal Strike cannot be used on it/);
  // Only the feat's: the creature is Blinded, so it does not put the throw in close combat.
  const b = three((who) => thrown(who, { feat: CROWDED, lurkMore: { cond: { blinded: {} } } })), mb = manuals(b.a.r);
  assert.equal(mb.length, 1, JSON.stringify(mb.map((x) => x.text)));
  assert.match(mb[0].text, /has Disadvantage by the rules \(Crowded\), because of Lurker/);
});

test("Brutal Strike forgoes Advantage whichever creature gave it: an Advantage a hidden creature gives is forgone too, and there is nothing to tell", () => {
  // The creature is Blinded (it does not put the throw in close combat) and gives Ur's test feat its Advantage by the rules.
  const { a } = three((who) => thrown(who, { feat: LONELY, lurkMore: { cond: { blinded: {} } } }));
  const p = thrown("alive", { feat: LONELY, lurkMore: { cond: { blinded: {} } } });
  assert.equal(realState(() => judge("enemy.adjacent", { attacker: p.s.entities.hero, target: p.s.entities[p.to] }, p.s)), true, "the hidden case: by the rules an enemy is beside Ur");
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).rolls.length], ["normal", 1], "one d20");
  assert.equal(manuals(a.r).length, 0, "by the rules the roll is normal too, and Brutal Strike may be used");
});

test("without Brutal Strike the same throw is told of as before: by the rules Disadvantage cancels Reckless Attack's Advantage", () => {
  const { a } = three((who) => thrown(who, { brutal: null, second: "higher" }));      // the second d20 is the one kept: with the first, the roll is another
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).rolls.length], ["adv", 2]);
  const m = manuals(a.r);
  assert.equal(m.length, 1);
  assert.equal(m[0].name, "Disadvantage");
  assert.match(m[0].text, /with Advantage, which the Disadvantage would have cancelled, leaving the first/);
});

// ---------- (2) Cunning Strike with Sneak Attack lost to a hidden creature ----------
// Sly, a level 9 Rogue of the party (at 0,0), shoots Seen (at 4,0) and names Cunning Strike: Trip. No ally is beside Seen. The creature the DM hid (of a third side, an enemy of Seen) stands beside Seen at 5,0:
// by the rules an enemy of the target is within 5 feet of it, so Sneak Attack, and the Trip with it. The engine deals none and says "No Sneak Attack, so no Cunning Strike", as with nobody there.
const rogue = { name: "Sly", class: "rogue", level: 9, subclass: "thief", abilities: { str: 10, dex: 18, con: 14, int: 12, wis: 12, cha: 10 }, skills: ["stealth", "perception", "acrobatics", "deception"], expertise: ["stealth", "perception", "acrobatics", "deception"], weapons: ["rapier", "shortbow", "club"] };
function tripShot(who, cunning = ["trip"]) {
  const s = field(FAR), g = spawn(s, "Seen", { q: 4, r: 0 });
  Object.assign(g, { hp: 500, maxHp: 500, ac: -40 });
  s.entities.hero = makeEntity(derive(rogue).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  fight(s); turnOf(s, "hero"); lurk(s, who, { q: 5, r: 0 });
  dice(s, (d1) => d1 > 1 && d1 < 20);
  return { s, to: g.id, act: { type: "attack", actor: "hero", attack: "shortbow", target: g.id, ...(cunning ? { cunning } : {}) } };
}
test("Cunning Strike with Sneak Attack lost to a hidden creature beside the target: none applied, as with nobody there; the DM is told Sneak Attack is owed and the Cunning Strike with it", () => {
  const { a, n } = three((who) => tripShot(who));
  for (const x of [a, n]) assert.ok(x.r.events.some((e) => e.type === "note" && e.text === "No Sneak Attack, so no Cunning Strike"), "no Sneak Attack, as with nobody there");
  assert.equal(a.s.entities[a.to].cond?.prone, undefined, "no Trip");
  const m = manuals(a.r);
  assert.equal(m.length, 1, JSON.stringify(m.map((x) => x.text)));
  assert.equal(m[0].name, "Sneak Attack");
  assert.match(m[0].text, /by the rules it deals Sneak Attack damage \(5d6\) because Lurker is within 5 feet of Seen/);
  assert.match(m[0].text, /Sly named Cunning Strike \(Trip\), which the engine did not apply: by the rules it costs 1 of those dice, so the DM rolls 4d6, and the DM applies what it does\./);
  // With no Cunning Strike named, the note reads as before.
  const plain = manuals(three((who) => tripShot(who, null)).a.r);
  assert.equal(plain.length, 1);
  assert.doesNotMatch(plain[0].text, /Cunning Strike/);
});

// ---------- (3) an attacker that took the Hide action ----------
// Biter, a wolf the party has seen (at 0,0), took the Hide action; it bites Tavin (at 1,0). A second wolf, which the DM hid, stands at 2,0, beside Tavin: by the rules Pack Tactics. The bite ends Biter's hiding and
// players are sent the roll with its reasons, so the hidden wolf must give it nothing: before #1476 Biter was read as unknown (`hiding`), the real state held, and `why` named Pack Tactics.
function hiddenBite(who, { grid, sight } = {}) {
  const s = field([{ q: 1, r: 0 }, FAR[0], FAR[1], FAR[2]], { grid, sight }), b = spawn(s, "Biter", { q: 0, r: 0 }, {}, "wolf");
  Object.assign(s.entities.wizard, { hp: 300, maxHp: 300 });
  fight(s); turnOf(s, b.id);
  b.hiding = { dc: 30 };
  assert.ok(unknown(s, b), "hiding, it is a creature players are not sent");
  lurk(s, who, { q: 2, r: 0 }, "Lurker", { side: "foe" }, "wolf");
  dice(s, (d1, d2) => d1 > 1 && d2 > 1);
  return { s, to: "wizard", by: b.id, act: { type: "act", actor: b.id, action: "bite", target: "wizard" } };
}
for (const grid of [undefined, "square"]) for (const sight of ["rooms", "los", "light"]) test(`${grid ?? "hex"}, sight ${sight}: a wolf that took the Hide action bites with a wolf the DM hid beside its target: the roll is that of the table with nobody there`, () => {
  const p = hiddenBite("alive", { grid, sight });
  assert.equal(realState(() => judge("ally.adjacentToTarget", { attacker: p.s.entities[p.by], target: p.s.entities.wizard }, p.s)), true, "the hidden case: by the rules an ally of the wolf is beside its target");
  const [a, d, n] = WHO.map((who) => run(hiddenBite(who, { grid, sight })));
  assert.equal(a.sent, n.sent);
  assert.equal(d.sent, n.sent);
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).why], ["adv", ["attacker hidden"]], "Advantage for the hiding alone");
  assert.ok(viewEvents(a.r.events, a.s, PAT).some((e) => e.type === "attack" && e.actor === p.by), "Pat is sent the roll: the bite ended the hiding");
  assert.equal(a.s.entities[p.by].hiding, undefined);
  assert.equal(manuals(a.r).length, 0, "by the rules the roll has Advantage too: nothing to tell");
});

// The same for Ranged Attacks in Close Combat. A creature beside a hiding archer does not see it, so it gives its shot nothing; one with Truesight does, and by the rules the shot then has Disadvantage, which cancels the
// Advantage of the hiding. Archer, a goblin the party has seen (at 0,0), took the Hide action and shoots Tavin (at 4,0); the creature the DM hid, with Truesight, stands behind it at -1,0.
function hiddenShot(who) {
  const s = field([{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]]), g = spawn(s, "Archer", { q: 0, r: 0 });
  Object.assign(s.entities.wizard, { hp: 300, maxHp: 300 });
  fight(s); turnOf(s, g.id);
  g.hiding = { dc: 30 };
  lurk(s, who, { q: -1, r: 0 }, "Lurker", { senses: { truesight: 30 } });
  dice(s, (d1, d2) => d1 > 1 && d2 > d1);                    // the second d20 is the one kept
  return { s, to: "wizard", by: g.id, act: { type: "act", actor: g.id, action: "shortbow", target: "wizard" } };
}
test("an archer that took the Hide action shoots with a creature the DM hid beside it that sees it (Truesight): the roll is that of the table with nobody there, and the DM is told", () => {
  const p = hiddenShot("alive");
  assert.equal(closeBy(p.s, p.s.entities[p.by]), true, "the hidden case: by the rules the shot is in close combat");
  const [a, d, n] = WHO.map((who) => run(hiddenShot(who)));
  assert.equal(a.sent, n.sent);
  assert.equal(d.sent, n.sent);
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).why, rolled(a.r).rolls.length], ["adv", ["attacker hidden"], 2]);
  const m = manuals(a.r);
  assert.equal(m.length, 1);
  assert.match(m[0].text, /with Lurker within 5 feet of Archer, which the party does not know of: by the rules that is Disadvantage\. The engine rolled two d20s .* with Advantage, which the Disadvantage would have cancelled/);
  assert.equal(manuals(d.r).length + manuals(n.r).length, 0);
  noNote(a);
});

// ---------- (4) probes: no difference ----------
// Brenna (at 0,0) throws a javelin at Seen (at 4,0), whose Armor Class is put at the roll's total, so that the 2 of Half Cover would turn the hit. `way(s, who)` puts what the DM hid on the table.
function javelin(who, way, { grid, sight } = {}) {
  const s = field([FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]], { grid, sight }), g = spawn(s, "Seen", { q: 4, r: 0 });
  Object.assign(g, { hp: 500, maxHp: 500 });
  const known = way.before?.(s);
  fight(s); turnOf(s, "fighter");
  way.put(s, who, known);
  const d = next(s);
  assert.ok(d > 1 && d < 20, `the table's next d20 leaves the roll to the Armor Class: ${d}`);
  g.ac = d + 5;
  return { s, to: g.id, act: { type: "attack", actor: "fighter", attack: "javelin-thrown", target: g.id } };
}
const coverByRules = (p) => coverOf(p.s, p.s.entities.fighter, p.s.entities[p.to], living(p.s).filter((o) => o.id !== "fighter"));
const mount = (s, rider, m) => { rider.pos = { ...m.pos }; rider.riding = { on: m.id, controlled: false, size: m.size ?? "medium" }; m.rider = rider.id; };

test("probe: a rider and its mount the DM hid on the line of a shot give no cover, and the DM is told of both", () => {
  const way = { put(s, who) { const m = lurk(s, who, { q: 2, r: 0 }, "Mount", {}, "wolf"), r = lurk(s, who, { q: 2, r: 0 }, "Rider"); if (who !== "nobody") mount(s, r, m); } };
  assert.equal(coverByRules(javelin("alive", way)), "half", "the hidden case");
  const [a, d, n] = WHO.map((who) => run(javelin(who, way)));
  assert.equal(a.sent, n.sent);
  assert.equal(d.sent, n.sent);
  assert.deepEqual([rolled(a.r).cover, rolled(a.r).hit], [undefined, true]);
  assert.equal(manuals(a.r).length, 1);
  assert.match(manuals(a.r)[0].text, /^Seen has Half Cover by the rules: Mount and Rider stand in the way, which the party does not know of\./);
  assert.equal(manuals(d.r).length + manuals(n.r).length, 0);
  noNote(a);
});

test("probe: a rider the DM hid on a mount the party sees, on the line: the mount gives the cover in every world, and there is nothing to tell", () => {
  const way = { before: (s) => spawn(s, "Mount", { q: 2, r: 0 }, {}, "wolf"), put(s, who, m) { const r = lurk(s, who, { q: 2, r: 0 }, "Rider", { side: "foe" }); if (who !== "nobody") mount(s, r, m); } };
  const [a, d, n] = WHO.map((who) => run(javelin(who, way)));
  assert.equal(a.sent, n.sent);
  assert.equal(d.sent, n.sent);
  assert.deepEqual([rolled(a.r).cover, rolled(a.r).hit], ["half", false], "Half Cover from the mount the party sees");
  assert.equal(manuals(a.r).length + manuals(d.r).length + manuals(n.r).length, 0);
});

// A goblin the party saw, which then took the Hide action: it is a creature players are not sent, so it gives no cover and no close-combat Disadvantage, and the DM is told (though players knew of it before it hid).
// `who`: it stays where it hid (alive), dies there, or is no longer there.
const hider = (at) => ({
  before: (s) => spawn(s, "Hider", at),
  put(s, who, h) { h.hiding = { dc: 30 }; assert.ok(unknown(s, h)); if (who === "dead") { h.hp = 0; h.dead = true; } if (who === "nobody") delete s.entities[h.id]; },
});
for (const grid of [undefined, "square"]) for (const sight of ["rooms", "los", "light"]) test(`probe, ${grid ?? "hex"}, sight ${sight}: a creature that took the Hide action on the line of a shot gives no cover; the DM is told`, () => {
  assert.equal(coverByRules(javelin("alive", hider({ q: 2, r: 0 }), { grid, sight })), "half", "the hidden case");
  const [a, d, n] = WHO.map((who) => run(javelin(who, hider({ q: 2, r: 0 }), { grid, sight })));
  assert.equal(a.sent, n.sent);
  assert.equal(d.sent, n.sent);
  assert.deepEqual([rolled(a.r).cover, rolled(a.r).hit], [undefined, true]);
  assert.equal(manuals(a.r).length, 1);
  assert.match(manuals(a.r)[0].text, /^Seen has Half Cover by the rules: Hider stands in the way, which the party does not know of\./);
  assert.equal(manuals(d.r).length + manuals(n.r).length, 0);
  noNote(a);
});
for (const grid of [undefined, "square"]) for (const sight of ["rooms", "los", "light"]) test(`probe, ${grid ?? "hex"}, sight ${sight}: a creature that took the Hide action beside the shooter gives no close-combat Disadvantage; the DM is told`, () => {
  const p = javelin("alive", hider({ q: -1, r: 0 }), { grid, sight });
  assert.equal(closeBy(p.s, p.s.entities.fighter), true, "the hidden case: by the rules the throw is in close combat");
  const [a, d, n] = WHO.map((who) => run(javelin(who, hider({ q: -1, r: 0 }), { grid, sight })));
  assert.equal(a.sent, n.sent);
  assert.equal(d.sent, n.sent);
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).rolls.length, rolled(a.r).hit], ["normal", 1, true]);
  assert.equal(manuals(a.r).length, 1);
  assert.match(manuals(a.r)[0].text, /with Hider within 5 feet of Brenna, which the party does not know of: by the rules that is Disadvantage/);
  assert.equal(manuals(d.r).length + manuals(n.r).length, 0);
  noNote(a);
});
