// #1467 (DEBT T232, T233, T234 (1)): an ally (or an enemy) beside a target or an attacker is counted as if creatures the party does not know of were not there (the lead's ruling, as #1462 for cover and #1464 for
// Ranged Attacks in Close Combat). Before it, Pack Tactics (`ally.adjacentToTarget`, modifiers.js `judge`) and the Sneak Attack rule's "an enemy of the target is within 5 feet of it" (engine/resolve.js `flank`) read every
// living creature: a wolf the party sees biting the wizard with a second wolf the DM hid beside the wizard rolled with Advantage (`adv: ["Pack Tactics"]`, two dice, both sent to players) and with that wolf dead or gone
// one die, and a creature of the DM's with Sneak Attack, with an ally the DM hid beside the party creature it hit, dealt the extra dice and said `Sneak Attack`. Now, where the party knows of the attacker, such a creature is
// not counted: the roll and the damage are those of the same table with nobody there, the same dice drawn, and the DM alone is told what the rules would have given (a `manual`, `partial`, no die). Where the party does
// not know of the attacker, the real state as before.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { flankers, rollMode } from "../src/engine/rolls.js";
import { gathering, judge, realState } from "../src/modifiers.js";
import { die } from "../src/rng.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }];

// Open grass, nothing on it but the party (wizard Tavin at `party[0]`, then fighter, rogue, cleric).
function field(party) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => must(s, { type: "place", actor: id, to: party[i] }));
  return s;
}
const spawn = (s, monster, name, at, more = {}) => { must(s, { type: "spawn", monster, at, name, ...more }); return byName(s, name); };
const fight = (s) => must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
// The creature the party does not know of, put on `at` by hand once the fight is on (so it is not in it). `who`: "alive", "dead", "nobody".
function lurk(s, who, at, monster = "wolf", more = {}) {
  const l = spawn(s, monster, "Lurker", { q: -9, r: 0 }, { hidden: true });
  l.pos = { ...at, z: 0 };
  Object.assign(l, more);
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
  return l;
}
// Is `by` beside `t` by the rules, with every creature counted: Pack Tactics' own test.
const beside = (s, a, t) => realState(() => judge("ally.adjacentToTarget", { attacker: a, target: t }, s));

// A wolf the party sees (Biter at 3,0) bites the party's wizard (at 4,0); a second wolf the DM hid is beside the wizard (at 5,0).
const WAYS = {
  biter(who, { attackerHidden = false, bitten = {} } = {}) {
    const s = field([{ q: 4, r: 0 }, ...FAR]), w = spawn(s, "wolf", "Biter", { q: 3, r: 0 });
    fight(s); turnOf(s, w.id);
    lurk(s, who, { q: 5, r: 0 });
    if (attackerHidden) w.hidden = true;
    Object.assign(w, bitten);
    return { s, from: w.id, act: { type: "act", actor: w.id, action: "bite", target: "wizard" } };
  },
  // A creature of the DM's with Sneak Attack (the party's rogue, put on the foes' side with her own bow: only a creature with a sheet makes the `attack` action) shoots the wizard, with a goblin the DM hid beside the wizard.
  // Tavin's Armor Class is put out of reach of a miss but a 1.
  sneak(who, { attackerHidden = false } = {}) {
    const s = field([{ q: 4, r: 0 }, ...FAR]), g = s.entities.rogue;
    Object.assign(g, { side: "foe", owner: null, pos: { q: 0, r: 0, z: 0 } });
    fight(s); turnOf(s, g.id);
    s.entities.wizard.ac = -40;
    lurk(s, who, { q: 5, r: 0 }, "goblin-warrior");
    if (attackerHidden) g.hidden = true;
    return { s, from: g.id, act: { type: "attack", actor: g.id, attack: "shortbow", target: "wizard" } };
  },
};
// What a player is sent of the action, and what it left: the events as Pat is sent them, the Hit Points, the order of the fight and the dice.
function run(way, who, opt) {
  const p = WAYS[way](who, opt), r = apply(p.s, p.act, DM), s = p.s;
  const sent = JSON.stringify({ ok: r.ok, error: r.error ?? null, events: r.ok ? viewEvents(r.events, s, PAT) : null, hp: Object.values(s.entities).filter((e) => e.side === "party").map((e) => e.hp), rng: s.rng });
  return { ...p, r, sent };
}
const PACK = /has Pack Tactics by the rules/, SNEAK = /deals Sneak Attack damage/;
const told = (r, re) => (r.events ?? []).filter((x) => x.type === "manual" && re.test(x.text ?? ""));
const rolled = (r) => (r.events ?? []).find((x) => x.type === "attack");
const noted = (r) => (r.events ?? []).filter((x) => x.type === "note" && /Sneak Attack/.test(x.text ?? ""));

for (const who of ["alive", "dead"]) test(`Pack Tactics: the roll is made as with nobody there, a hidden wolf beside the wizard ${who}`, () => {
  const a = run("biter", who), b = run("biter", "nobody");
  assert.ok(a.r.ok && b.r.ok, a.r.error ?? b.r.error);
  // The hidden case happened: by the rules, every creature counted, a wolf is beside the wizard (alive); with it dead or nobody there, none is.
  assert.equal(beside(a.s, a.s.entities[a.from], a.s.entities.wizard), who === "alive", "the wolf is beside the wizard");
  assert.equal(beside(b.s, b.s.entities[b.from], b.s.entities.wizard), false);
  assert.equal(a.sent, b.sent, "the same events as Pat is sent them, the same Hit Points, the same dice");
  const x = rolled(a.r);
  assert.deepEqual([x.mode, x.why, x.rolls.length], ["normal", [], 1], "one die, no Advantage");
  assert.equal(JSON.stringify(x), JSON.stringify(rolled(b.r)), "the roll itself is the same, the DM's too");
  assert.equal(told(a.r, PACK).length, who === "alive" ? 1 : 0, "the DM is told only where a living wolf would have given Advantage");
  assert.equal(told(b.r, PACK).length, 0);
  for (const p of [a, b]) must(p.s, { type: "check", actor: "cleric", skill: "athletics" });          // the next roll a player makes is the same
  assert.equal(JSON.stringify(a.s.rng), JSON.stringify(b.s.rng));
});

test("Pack Tactics: the DM's note is one, for the DM alone, with no dice, and every other event is the same", () => {
  const a = run("biter", "alive"), b = run("biter", "nobody");
  const [n, ...more] = told(a.r, PACK), x = rolled(a.r);
  assert.equal(more.length, 0);
  assert.equal(n.partial, true);
  assert.equal(n.actor, a.from);
  assert.equal(n.name, "Pack Tactics");
  assert.equal(n.text, `Biter's Bite against Tavin has Pack Tactics by the rules, because of Lurker, which the party does not know of: Advantage. The engine rolled one d20 and the total was ${x.total} against Armor Class ${x.ac}; with Advantage the DM rolls a second d20 and, if it is higher than ${x.rolls[0]}, takes it, which raises the total by the difference. The engine rolled as if that creature were not there, so the players learn nothing; the DM settles what the roll did.`);
  assert.ok(!JSON.stringify(viewEvents(a.r.events, a.s, PAT)).includes("Lurker"), "Pat is sent nothing of it");
  assert.equal(JSON.stringify(a.s.rng), JSON.stringify(b.s.rng), "the note draws no dice");
  assert.equal(JSON.stringify(a.r.events.filter((e) => e !== n)), JSON.stringify(b.r.events), "every other event is the same, the DM's too");
});

test("Pack Tactics: a wolf the party knows of beside the wizard gives the Advantage as before, with or without a hidden one, and the DM is told of nothing", () => {
  const bite = (who) => {
    const p = WAYS.biter(who), second = spawn(p.s, "wolf", "Second", { q: 4, r: 1 });
    assert.ok(!unknown(p.s, second));
    const r = apply(p.s, p.act, DM);
    assert.ok(r.ok, r.error);
    return { ...p, r, sent: JSON.stringify({ events: viewEvents(r.events, p.s, PAT), rng: p.s.rng }) };
  };
  const a = bite("alive"), b = bite("nobody");
  for (const p of [a, b]) assert.deepEqual([rolled(p.r).mode, rolled(p.r).why, rolled(p.r).rolls.length], ["adv", ["Pack Tactics"], 2]);
  assert.equal(a.sent, b.sent);
  assert.equal(told(a.r, PACK).length + told(b.r, PACK).length, 0);
});

// Changed by #1483 (DEBT T249 (1)). This test held the real state for an attacker the party does not know of: Advantage and two d20s with its mate beside the wizard, one d20 with nobody there, so the dice of
// every later roll, and whether the party's wizard was hit, told of the mate. Against a target the party knows of, such a roll is now that of the table with nobody there, and the DM is told
// (engine/resolve.js `rollAlone`); where the party knows of neither, the real state still (packages/rules/test/unknown-rolls.test.js).
test("Pack Tactics: where the party does not know of the attacker either, a hidden wolf with its mate beside the party's wizard rolls as with nobody there, and the DM is told", () => {
  const a = run("biter", "alive", { attackerHidden: true }), b = run("biter", "nobody", { attackerHidden: true });
  assert.ok(unknown(a.s, a.s.entities[a.from]), "the party does not know of the attacker");
  assert.deepEqual([rolled(a.r).mode, rolled(a.r).why, rolled(a.r).rolls.length], ["normal", [], 1], "the wolf beside the wizard is not counted");
  assert.deepEqual(rolled(a.r), rolled(b.r));
  assert.deepEqual(a.s.rng, b.s.rng, "the same dice were drawn");
  assert.equal(told(a.r, PACK).length, 1);
  assert.equal(told(b.r, PACK).length, 0);
});

test("Pack Tactics: a wolf that was hidden and has been found gives the Advantage like any other", () => {
  const p = WAYS.biter("alive"), l = byName(p.s, "Lurker");
  l.hidden = false;
  assert.ok(!unknown(p.s, l));
  const r = apply(p.s, p.act, DM);
  assert.ok(r.ok, r.error);
  assert.deepEqual([rolled(r).mode, rolled(r).why], ["adv", ["Pack Tactics"]]);
  assert.equal(told(r, PACK).length, 0);
});

test("Pack Tactics: an Incapacitated wolf beside the wizard gives none, hidden or not: nothing is lost, nothing is told", () => {
  const p = WAYS.biter("alive");
  byName(p.s, "Lurker").cond = { incapacitated: { level: 1 } };
  const r = apply(p.s, p.act, DM);
  assert.equal(told(r, PACK).length, 0);
  assert.equal(rolled(r).mode, "normal");
});

test("a Disadvantage the roll has anyway and a hidden Advantage that would have cancelled it: the roll keeps the Disadvantage, and the DM is told", () => {
  // #1470 (T231 (2)): the DM is told only where the first d20 is not the one the Disadvantage kept (the roll would have been another); the table's dice are drawn until the next two are so (`first`),
  // or until the first is the lower, which the note is not sent for.
  const bite = (who, first = (d1, d2) => d1 > d2) => {
    const p = WAYS.biter(who, { bitten: { cond: { poisoned: { level: 1 } } } });
    for (let i = 0; i < 200; i++) { const g = { rng: structuredClone(p.s.rng) }; if (first(die(g, 20), die(g, 20))) break; die(p.s, 20); }
    return { ...p, r: apply(p.s, p.act, DM) };
  };
  const a = bite("alive"), b = bite("nobody"), x = rolled(a.r), [n] = told(a.r, PACK);
  assert.deepEqual([x.mode, x.why.length, x.rolls.length], ["dis", 1, 2]);
  assert.ok(x.rolls[0] > x.rolls[1]);
  const c = bite("alive", (d1, d2) => d1 < d2 && d1 > 1), d = bite("nobody", (d1, d2) => d1 < d2 && d1 > 1), y = rolled(c.r);
  assert.ok(y.mode === "dis" && y.rolls[0] < y.rolls[1] && y.nat === y.rolls[0], "the first d20 is the one kept: the roll is the same by the rules");
  assert.equal(told(c.r, PACK).length, 0, "so the DM is told of nothing");
  assert.equal(JSON.stringify(c.r.events), JSON.stringify(d.r.events));
  assert.equal(JSON.stringify(x), JSON.stringify(rolled(b.r)));
  assert.equal(told(b.r, PACK).length, 0);
  assert.match(n.text, new RegExp(`^Biter's Bite against Tavin has Pack Tactics by the rules, because of Lurker, which the party does not know of: a normal roll\\. The engine rolled two d20s \\(${x.rolls[0]} and ${x.rolls[1]}\\) with Disadvantage, which that would have cancelled, leaving the first, ${x.rolls[0]}: the roll came to ${x.total} against Armor Class ${x.ac}, and with the first d20 it comes to ${x.total - Math.min(...x.rolls) + x.rolls[0]}\\.`));
  assert.equal(a.s.rng === b.s.rng || JSON.stringify(a.s.rng) === JSON.stringify(b.s.rng), true, "the same dice");
});

test("rollMode and the modifiers' judge: the creatures named are those beside the target the party does not know of, and enemy.adjacent asks the same", () => {
  const p = WAYS.biter("alive"), l = byName(p.s, "Lurker"), w = p.s.entities[p.from], t = p.s.entities.wizard;
  const lost = [];
  assert.equal(gathering(lost, () => judge("ally.adjacentToTarget", { attacker: w, target: t }, p.s)), false);
  assert.deepEqual(lost, [l]);
  assert.equal(realState(() => judge("ally.adjacentToTarget", { attacker: w, target: t }, p.s)), true);
  // `enemy.adjacent` (T234 (1)): an enemy of the attacker within 5 feet of it. The wizard is beside the hidden wolf, which is the wizard's enemy; the party's wizard is the attacker, the wolf is not counted.
  const mine = [];
  assert.equal(gathering(mine, () => judge("enemy.adjacent", { attacker: t, target: w }, p.s)), true, "the seen wolf at 3,0 is beside the wizard");
  assert.deepEqual(mine, [], "and nothing is lost");
  const q = WAYS.biter("alive"); q.s.entities[q.from].pos = { q: 0, r: 0, z: 0 };
  const lost2 = [];
  assert.equal(gathering(lost2, () => judge("enemy.adjacent", { attacker: q.s.entities.wizard, target: q.s.entities[q.from] }, q.s)), false, "only the hidden wolf is beside the wizard");
  assert.deepEqual(lost2.map((o) => o.name), ["Lurker"]);
  assert.equal(realState(() => judge("enemy.adjacent", { attacker: q.s.entities.wizard, target: q.s.entities[q.from] }, q.s)), true);
  // Where the party does not know of the attacker (the hidden wolf itself), everyone counts.
  const r = WAYS.biter("alive", { attackerHidden: true });
  const lost3 = [];
  assert.equal(gathering(lost3, () => judge("enemy.adjacent", { attacker: r.s.entities[r.from], target: r.s.entities.wizard }, r.s)), true);
  assert.deepEqual(lost3, []);
});

// ---------- Sneak Attack ----------
// A seed where the arrow hits whatever else is told: the table's own dice do not depend on the hidden goblin, so one that hits with nobody there hits with it dead or alive.
for (const who of ["alive", "dead"]) test(`Sneak Attack: the damage is dealt as with nobody there, a hidden ally beside the target ${who}`, () => {
  const a = run("sneak", who), b = run("sneak", "nobody");
  assert.ok(a.r.ok && b.r.ok, a.r.error ?? b.r.error);
  assert.ok(rolled(b.r).hit, "the arrow hits");
  // The hidden case happened: by the rules, every creature counted, an ally of the archer is beside the wizard (alive).
  assert.equal(realState(() => flankers(a.s, a.s.entities[a.from], a.s.entities.wizard, Object.values(a.s.entities)).flank), who === "alive");
  assert.equal(realState(() => flankers(b.s, b.s.entities[b.from], b.s.entities.wizard, Object.values(b.s.entities)).flank), false);
  assert.equal(a.sent, b.sent, "the same events as Pat is sent them, the same Hit Points, the same dice");
  assert.equal(noted(a.r).length, 0, "no `Sneak Attack` in the note players are sent");
  assert.equal(told(a.r, SNEAK).length, who === "alive" ? 1 : 0, "the DM is told only where a living creature would have given it");
  assert.equal(told(b.r, SNEAK).length, 0);
  for (const p of [a, b]) must(p.s, { type: "check", actor: "cleric", skill: "athletics" });
  assert.equal(JSON.stringify(a.s.rng), JSON.stringify(b.s.rng));
});

test("Sneak Attack: the DM's note is one, for the DM alone, with no dice, and every other event is the same", () => {
  const a = run("sneak", "alive"), b = run("sneak", "nobody");
  const [n, ...more] = told(a.r, SNEAK);
  assert.equal(more.length, 0);
  assert.equal(n.partial, true);
  assert.equal(n.name, "Sneak Attack");
  assert.equal(n.text, `${a.s.entities.rogue.name}'s Shortbow hit Tavin, and by the rules it deals Sneak Attack damage (1d6) because Lurker is within 5 feet of Tavin and not Incapacitated, which the party does not know of. The engine dealt none and rolled as if that creature were not there, so the players learn nothing; the DM rolls the dice and adds them to the damage.`);
  assert.ok(!JSON.stringify(viewEvents(a.r.events, a.s, PAT)).includes("Lurker"));
  assert.equal(JSON.stringify(a.r.events.filter((e) => e !== n)), JSON.stringify(b.r.events));
});

test("Sneak Attack: an ally the party knows of beside the target gives it as before, with or without a hidden one", () => {
  const shoot = (who) => {
    const p = WAYS.sneak(who);
    spawn(p.s, "goblin-warrior", "Known", { q: 4, r: 1 });          // a goblin of the DM's the party sees
    const r = apply(p.s, p.act, DM);
    assert.ok(r.ok, r.error);
    return { ...p, r, sent: JSON.stringify({ events: viewEvents(r.events, p.s, PAT), rng: p.s.rng }) };
  };
  const a = shoot("alive"), b = shoot("nobody");
  for (const p of [a, b]) { assert.equal(noted(p.r).length, 1, "Sneak Attack is dealt"); assert.equal(told(p.r, SNEAK).length, 0); }
  assert.equal(a.sent, b.sent);
});

// Changed by #1483 (DEBT T249 (1)), as the Pack Tactics test above: this held the real state (Sneak Attack dice on the party's wizard with the hidden ally beside it, none with nobody there). Now none is
// dealt, as with nobody there, and the DM is told it is owed (engine/resolve.js `flankAlone`).
test("Sneak Attack: where the party does not know of the attacker either, the hidden ally beside the party's wizard does not give it, and the DM is told", () => {
  const a = run("sneak", "alive", { attackerHidden: true }), b = run("sneak", "nobody", { attackerHidden: true });
  assert.ok(unknown(a.s, a.s.entities[a.from]));
  assert.equal(noted(a.r).length, 0);
  assert.equal(noted(b.r).length, 0);
  assert.deepEqual(a.r.events.filter((x) => x.type === "damage"), b.r.events.filter((x) => x.type === "damage"), "the damage is that of the table with nobody there");
  assert.deepEqual(a.s.rng, b.s.rng, "the same dice were drawn");
  assert.equal(told(a.r, SNEAK).length, 1);
  assert.equal(told(b.r, SNEAK).length, 0);
});

test("Sneak Attack: Advantage the DM grants gives it whichever creatures stand there, and the DM is told of nothing", () => {
  const shoot = (who) => { const p = WAYS.sneak(who); return { ...p, r: apply(p.s, { ...p.act, adv: "advantage" }, DM) }; };
  const a = shoot("alive");
  assert.ok(a.r.ok, a.r.error);
  assert.equal(rolled(a.r).mode, "adv");
  assert.equal(noted(a.r).length, 1);
  assert.equal(told(a.r, SNEAK).length, 0);
});
