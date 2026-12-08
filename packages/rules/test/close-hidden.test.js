// #1464 (DEBT T229): Ranged Attacks in Close Combat (SRD) is read as if creatures the party does not know of were not there (the lead's ruling, as #1462 for cover). Before it, `rollMode` (and a strike at a
// wall) counted every living enemy within 5 feet, so a goblin the DM hid on a cell beside the party's fighter gave its javelin Disadvantage: players were sent `mode: "dis"` and the reason, and two dice were
// drawn where with the goblin dead or gone one is. Now, where the party knows of the attacker, such a creature is not counted (engine/rolls.js `closeFoes`), the roll and the dice are those of the same table
// with nobody there, and the DM alone is told that by the rules there was Disadvantage (a `manual`, `partial`, no die). Where the party does not know of the attacker, the real state as before.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { closeFoes, rollMode } from "../src/engine/rolls.js";
import { apart } from "../src/space.js";
import { hostile, living, up } from "../src/engine/shared.js";
import { incapacitated } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { canSee } from "../src/sight.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }];

// Open grass, nothing on it but the party (wizard Tavin, fighter Brenna, rogue, cleric) at `party`.
function field(party) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => must(s, { type: "place", actor: id, to: party[i] }));
  return s;
}
const goblin = (s, name, at, more = {}) => { must(s, { type: "spawn", monster: "goblin-warrior", at, name, ...more }); return byName(s, name); };
// The creature the party does not know of, a goblin the DM hid, put on `at` by hand once the fight is on (so it is not in it). `who`: "alive", "dead", "nobody".
function lurk(s, who, at, name = "Lurker", more = {}) {
  const l = goblin(s, name, { q: -9, r: 0 }, { hidden: true });
  l.pos = { ...at, z: 0 };
  Object.assign(l, more);
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
  return l;
}
const fight = (s) => must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
// Is a ranged attack by `e` in close combat by the rules: every living creature counted, as the roll is about to be made.
const byRules = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");

// The ways a ranged attack meets a creature beside it (behind the attacker: not on the line, so no cover is in question). Each returns { s, from, act }: the creature that attacks and the action. The hidden creature stands on `at`, a cell beside `from`.
const WAYS = {
  // The issue's own: the party's fighter at 0,0 throws a javelin at a goblin the party sees.
  javelin(who, at = { q: -1, r: 0 }, act = {}) {
    const s = field([FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]), g = goblin(s, "Seen", { q: 4, r: 0 });
    fight(s); turnOf(s, "fighter"); lurk(s, who, at);
    return { s, from: "fighter", act: { type: "attack", actor: "fighter", attack: "javelin-thrown", target: g.id, ...act } };
  },
  // A spell attack at range: Fire Bolt is a ranged attack roll.
  firebolt(who, at = { q: -1, r: 0 }) {
    const s = field([{ q: 0, r: 0 }, ...FAR]), g = goblin(s, "Seen", { q: 4, r: 0 });
    fight(s); turnOf(s, "wizard"); lurk(s, who, at);
    return { s, from: "wizard", act: { type: "cast", actor: "wizard", spell: "fire-bolt", target: g.id } };
  },
  // A goblin the party sees shoots the party's wizard, with a creature of a third side the DM hid beside the goblin: hostile to it, and not known to the party.
  seen(who, at = { q: 1, r: 0 }) {
    const s = field([{ q: 4, r: 0 }, ...FAR]), g = goblin(s, "Archer", { q: 0, r: 0 });
    fight(s); turnOf(s, g.id); lurk(s, who, at, "Lurker", { side: "wild" });
    return { s, from: g.id, act: { type: "act", actor: g.id, action: "shortbow", target: "wizard" } };
  },
  // A goblin the DM hid shoots the party's wizard, with the party's rogue beside it: the party does not know of the attacker, and the rogue is known (the real state, as before).
  ambush(who, at = { q: 1, r: 0 }) {
    const s = field([{ q: 4, r: 0 }, ...FAR]), g = goblin(s, "Archer", { q: 0, r: 0 }, { hidden: true });
    fight(s); turnOf(s, g.id); lurk(s, who, at, "Lurker", { side: "wild" });
    g.hidden = true;
    return { s, from: g.id, act: { type: "act", actor: g.id, action: "shortbow", target: "wizard" } };
  },
};
// What a player is sent of the action, and what it left: the events as Pat is sent them, the Hit Points, the order of the fight and the dice.
function run(way, who, ...args) {
  const p = WAYS[way](who, ...args), before = byRules(p.s, p.s.entities[p.from]), r = apply(p.s, p.act, DM), s = p.s;
  const sent = JSON.stringify({ ok: r.ok, error: r.error ?? null, events: r.ok ? viewEvents(r.events, s, PAT) : null, hp: Object.values(s.entities).filter((e) => e.side === "party").map((e) => e.hp), order: s.encounter?.order.map((o) => o.id) ?? null, rng: s.rng });
  return { ...p, r, before, sent };
}
const notes = (r) => (r.events ?? []).filter((x) => x.type === "manual" && /by the rules that is Disadvantage/.test(x.text ?? ""));
const rolled = (r) => (r.events ?? []).find((x) => x.type === "attack");

for (const way of ["javelin", "firebolt", "seen"]) for (const who of ["alive", "dead"]) test(`${way}: the roll is made as with nobody there, a hidden creature beside the attacker ${who}`, () => {
  const a = run(way, who), b = run(way, "nobody");
  assert.ok(a.r.ok && b.r.ok, a.r.error ?? b.r.error);
  // The hidden case happened: by the rules, every creature counted, the creature beside the attacker gives Disadvantage (alive), and with it dead or nobody there it does not.
  assert.equal(a.before, who === "alive", "the creature is beside the attacker");
  assert.equal(b.before, false);
  assert.equal(a.sent, b.sent, "the same events as Pat is sent them, the same Hit Points, the same order of the fight, the same dice");
  const x = rolled(a.r), y = rolled(b.r);
  assert.equal(x.mode, "normal");
  assert.equal(x.rolls.length, 1, "one die");
  assert.equal(JSON.stringify(x), JSON.stringify(y), "the roll itself is the same, the DM's too");
  const l = byName(a.s, "Lurker");
  assert.ok(unknown(a.s, l) && (who === "dead" ? l.dead : l.hp === l.maxHp), "the creature is untouched and unknown");
  assert.equal(notes(a.r).length, who === "alive" ? 1 : 0, "the DM is told only where a living creature would have given Disadvantage");
  assert.equal(notes(b.r).length, 0);
  for (const p of [a, b]) must(p.s, { type: "check", actor: "cleric", skill: "athletics" });          // the next roll a player makes is the same
  assert.equal(JSON.stringify(a.s.rng), JSON.stringify(b.s.rng));
});

test("the DM's note: one, for the DM alone, no dice, and every other event is the same", () => {
  const a = run("javelin", "alive"), b = run("javelin", "nobody");
  const [n, ...more] = notes(a.r), atk = rolled(a.r);
  assert.equal(more.length, 0);
  assert.equal(n.partial, true);
  assert.equal(n.actor, "fighter");
  assert.equal(n.text, `Brenna's Javelin (thrown) is a ranged attack roll with Lurker within 5 feet of Brenna, which the party does not know of: by the rules that is Disadvantage. The engine rolled one d20 and the total was ${atk.total} against Armor Class ${atk.ac}; with Disadvantage the DM rolls a second d20 and, if it is lower than ${atk.nat}, takes it, which lowers the total by the difference. The engine rolled as if that creature were not there, so the players learn nothing; the DM settles what the roll did.`);
  assert.ok(!JSON.stringify(viewEvents(a.r.events, a.s, PAT)).includes("Lurker"), "Pat is sent nothing of it");
  assert.equal(a.s.rng, b.s.rng, "the note draws no dice");
  assert.equal(JSON.stringify(a.r.events.filter((x) => x !== n)), JSON.stringify(b.r.events), "every other event is the same, the DM's too");
});

test("Advantage the DM grants and a creature beside the attacker the party does not know of: the roll keeps the Advantage and the DM is told it would have cancelled", () => {
  const a = run("javelin", "alive", undefined, { adv: "advantage" }), b = run("javelin", "nobody", undefined, { adv: "advantage" });
  assert.equal(a.sent, b.sent);
  const x = rolled(a.r), [n] = notes(a.r);
  assert.equal(x.mode, "adv");
  assert.equal(x.rolls.length, 2);
  assert.match(n.text, new RegExp(`^Brenna's Javelin \\(thrown\\) is a ranged attack roll with Lurker within 5 feet of Brenna, which the party does not know of: by the rules that is Disadvantage\\. The engine rolled two d20s \\(${x.rolls[0]} and ${x.rolls[1]}\\) with Advantage, which the Disadvantage would have cancelled, leaving the first, ${x.rolls[0]}: the roll came to ${x.total} against Armor Class ${x.ac}, and with the first d20 it comes to ${x.total - Math.max(...x.rolls) + x.rolls[0]}\\.`));
});

test("a Disadvantage the roll has anyway is not changed by a creature the party does not know of, and the DM is told of nothing", () => {
  // Long range: Disadvantage whatever stands beside the fighter.
  const shoot = (who) => {
    const p = WAYS.javelin(who);
    p.s.entities[byName(p.s, "Seen").id].pos = { q: 7, r: 0, z: 0 };            // 35 feet: beyond the javelin's normal range of 30
    return { ...p, r: apply(p.s, p.act, DM) };
  };
  const a = shoot("alive"), b = shoot("nobody"), x = rolled(a.r);
  assert.ok(a.r.ok, a.r.error);
  assert.deepEqual([x.mode, x.why], ["dis", ["long range"]]);
  assert.equal(JSON.stringify(x), JSON.stringify(rolled(b.r)));
  assert.equal(notes(a.r).length, 0);
});

test("a creature the party knows of beside the attacker gives the Disadvantage as before, with or without a hidden one, and the DM is told of nothing", () => {
  const shoot = (who) => {
    const p = WAYS.javelin(who, { q: 0, r: 1 }), beside = goblin(p.s, "Beside", { q: 1, r: 0 });
    assert.ok(!unknown(p.s, beside));
    const r = apply(p.s, p.act, DM);
    assert.ok(r.ok, r.error);
    return { ...p, r, sent: JSON.stringify({ events: viewEvents(r.events, p.s, PAT), rng: p.s.rng }) };
  };
  const a = shoot("alive"), b = shoot("nobody");
  for (const p of [a, b]) assert.deepEqual([rolled(p.r).mode, rolled(p.r).why, rolled(p.r).rolls.length], ["dis", ["enemy within 5 ft"], 2]);
  assert.equal(a.sent, b.sent);
  assert.equal(notes(a.r).length + notes(b.r).length, 0);
});

// Changed by #1483 (DEBT T249 (1)). This test held the real state for an attacker the party does not know of: Disadvantage and two d20s with a creature beside it, one d20 with nobody there, so the dice of
// every later roll, and whether its target was hit, told of that creature. Against a target the party knows of, such a roll is now that of the table with nobody there, and the DM is told
// (engine/resolve.js `rollAlone`); where the party knows of neither, the real state still (packages/rules/test/unknown-rolls.test.js).
test("where the party does not know of the attacker either, a hidden goblin shooting a target the party knows of from beside a creature of a third side rolls as with nobody there, and the DM is told", () => {
  const a = run("ambush", "alive"), b = run("ambush", "nobody");
  assert.ok(unknown(a.s, a.s.entities[a.from]), "the party does not know of the attacker");
  assert.ok(!unknown(a.s, a.s.entities[rolled(a.r).target]), "and knows of its target");
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).why, rolled(a.r).rolls.length], ["normal", [], 1], "the creature beside it is not counted");
  assert.deepEqual(rolled(a.r), rolled(b.r));
  assert.deepEqual(a.s.rng, b.s.rng, "the same dice were drawn");
  assert.equal(notes(a.r).length, 1);
  assert.equal(notes(b.r).length, 0);
});

test("a creature that was hidden and has been found gives the Disadvantage like any other", () => {
  const p = WAYS.javelin("alive"), l = byName(p.s, "Lurker");
  l.hidden = false;
  assert.ok(!unknown(p.s, l));
  const r = apply(p.s, p.act, DM);
  assert.ok(r.ok, r.error);
  assert.deepEqual([rolled(r).mode, rolled(r).why], ["dis", ["enemy within 5 ft"]]);
  assert.equal(notes(r).length, 0);
});

test("an Incapacitated creature, or one that cannot see the attacker, beside it gives none, hidden or not: nothing is lost, nothing is told", () => {
  const p = WAYS.javelin("alive");
  byName(p.s, "Lurker").cond = { incapacitated: { level: 1 } };
  assert.equal(byRules(p.s, p.s.entities.fighter), false);
  const r = apply(p.s, p.act, DM);
  assert.equal(notes(r).length, 0);
  assert.equal(rolled(r).mode, "normal");
});

test("closeFoes and rollMode: the creatures named are those beside the attacker the party does not know of, and a melee attack asks nothing of them", () => {
  const p = WAYS.javelin("alive"), l = byName(p.s, "Lurker"), f = p.s.entities.fighter, jav = f.attacks.find((x) => x.id === "javelin-thrown");
  assert.deepEqual(closeFoes(p.s, f), { close: false, lost: [l] });
  assert.deepEqual(rollMode(p.s, f, byName(p.s, "Seen"), jav).close, [l]);
  assert.deepEqual(rollMode(p.s, f, byName(p.s, "Seen"), jav).dis, []);
  const melee = f.attacks.find((x) => x.type === "melee");
  assert.equal(rollMode(p.s, f, byName(p.s, "Seen"), melee).close, null);
  const q = WAYS.javelin("alive", { q: 3, r: 0 });
  assert.deepEqual(closeFoes(q.s, q.s.entities.fighter), { close: false, lost: null }, "a creature not beside it is not counted");
});

test("a strike at a wall: rolled as with nobody there, and the DM is told", () => {
  const strike = (who) => {
    const s = field([{ q: 0, r: 0 }, { q: 3, r: 0 }, ...FAR.slice(0, 2)]);
    s.entities.wizard.spells.push("wall-of-stone");
    Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
    must(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
    lurk(s, who, { q: 2, r: 0 });
    const r = apply(s, { type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "javelin-thrown" }, DM);
    return { s, r, sent: JSON.stringify({ events: r.ok ? viewEvents(r.events, s, PAT) : r.error, rng: s.rng }) };
  };
  const a = strike("alive"), b = strike("nobody");
  assert.ok(a.r.ok, a.r.error);
  assert.equal(a.sent, b.sent);
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).rolls.length], ["normal", 1]);
  assert.equal(JSON.stringify(rolled(a.r)), JSON.stringify(rolled(b.r)));
  assert.equal(notes(a.r).length, 1);
  assert.match(notes(a.r)[0].text, /^Brenna's Javelin \(thrown\) is a ranged attack roll with Lurker within 5 feet of Brenna/);
  assert.equal(notes(b.r).length, 0);
  assert.equal(a.s.rng, b.s.rng);
});
