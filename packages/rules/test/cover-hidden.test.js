// #1462 (DEBT T226): the cover a roll is made with is read as if creatures the party does not know of were not there (the lead's ruling, as #1456 for a move and #1461 for a push). Before it, sight.js `coverOf`
// was handed every living creature, so a goblin the DM hid on the line of the fighter's javelin gave the goblin it was thrown at Half Cover, and players were sent `cover: "half"` and an Armor Class 2 higher
// than with it dead or gone (and the hit could go the other way). Now, where the party knows of the attacker or the target, such a creature gives none (engine/rolls.js `knownCover`), the roll is the one of the
// same table with nobody there, and the DM alone is told that by the rules there was cover (a `manual`, `partial`, no die). Where the party knows of neither, the real state as before. Walls and objects, and
// creatures the party knows of, give the cover they did.
// #1470 (T231 (2)): the DM is told only where the cover could have changed the roll, so each table here is set so that it would have (`close`: tried on a copy, then the target's Armor Class is put at the
// roll's total, or its Dexterity save 1 under the DC); the tests that asserted a note for any roll were changed to that, and the last tests hold the rolls it is not told for. T231 (1): a save from a point
// is handed the caster.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { bestSave, coverMoot, knownCover, savingThrow } from "../src/engine/rolls.js";
import { living } from "../src/engine/shared.js";
import { newGame } from "../src/scenario.js";
import { coverOf } from "../src/sight.js";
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
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 6: 2 }, slotsMax: { 1: 4, 2: 3, 3: 3, 6: 2 } });
  s.entities.wizard.spells.push("disintegrate");
  return s;
}
const goblin = (s, name, at, more = {}) => { must(s, { type: "spawn", monster: "goblin-warrior", at, name, ...more }); return byName(s, name); };
// The creature the party does not know of, a goblin the DM hid, put on `at` by hand once the fight is on (so it is not in it). `who`: "alive", "dead", "nobody".
function lurk(s, who, at, name = "Lurker") {
  const l = goblin(s, name, { q: -9, r: 0 }, { hidden: true });
  l.pos = { ...at, z: 0 };
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
}
const fight = (s) => must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
// The cover by the rules, every living creature counted, as the roll is about to be made: the hidden case is that the creature is on the line.
const real = (s, from, t) => coverOf(s, s.entities[from], s.entities[t], living(s));

// The ways a roll meets cover. Each returns { s, from, to, act }: the creature that attacks, the one aimed at, and the action. The line is 0,0 to 4,0; the creature the DM hid stands on 2,0.
const WAYS = {
  // The issue's own: the party's fighter throws a javelin at a goblin the party sees.
  javelin(who, at) {
    const s = field([FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]), g = goblin(s, "Seen", { q: 4, r: 0 });
    fight(s); turnOf(s, "fighter"); lurk(s, who, at);
    return { s, from: "fighter", to: g.id, act: { type: "attack", actor: "fighter", attack: "javelin-thrown", target: g.id } };
  },
  // A spell attack: the party's wizard casts Fire Bolt at it.
  firebolt(who, at) {
    const s = field([{ q: 0, r: 0 }, ...FAR]), g = goblin(s, "Seen", { q: 4, r: 0 });
    fight(s); turnOf(s, "wizard"); lurk(s, who, at);
    return { s, from: "wizard", to: g.id, act: { type: "cast", actor: "wizard", spell: "fire-bolt", target: g.id } };
  },
  // A goblin the party sees shoots the party's wizard.
  bow(who, at, hidden = false) {
    const s = field([{ q: 4, r: 0 }, ...FAR]), g = goblin(s, "Archer", { q: 0, r: 0 }, hidden ? { hidden: true } : {});
    fight(s); turnOf(s, g.id); lurk(s, who, at);
    return { s, from: g.id, to: "wizard", act: { type: "act", actor: g.id, action: "shortbow", target: "wizard" } };
  },
  // A goblin the DM hid shoots the party's wizard: the party knows of the target.
  ambush: (who, at) => WAYS.bow(who, at, true),
  // A Dexterity save: the party's wizard casts Disintegrate at a goblin the party sees; cover against the caster helps the save.
  disintegrate(who, at) {
    const s = field([{ q: 0, r: 0 }, ...FAR]), g = goblin(s, "Seen", { q: 4, r: 0 });
    g.hp = g.maxHp = 500;
    fight(s); turnOf(s, "wizard"); lurk(s, who, at);
    return { s, from: "wizard", to: g.id, act: { type: "cast", actor: "wizard", spell: "disintegrate", target: g.id, slot: 6 } };
  },
};
// What a player is sent of the action, and what it left: the events as Pat is sent them, the Hit Points of the two, the order of the fight and the dice.
// `close(p)`: the table is set so that the cover's 2 would have turned the roll. The action is tried on a copy; then the target's Armor Class is put at the roll's total (a hit by nothing, on a d20 that is
// neither a 1 nor a 20), or its Dexterity save at 1 under the DC. `by` moves it: `close(p, 2)` is a hit by 2 or a save failed by 3, which the cover does not turn.
function close(p, by = 0) {
  const x = rolled(apply(structuredClone(p.s), p.act, DM)), t = p.s.entities[p.to];
  assert.ok(x && (x.type === "save" || (x.nat > 1 && x.nat < 20)), "a roll the Armor Class decides");
  if (x.type === "attack") t.ac = x.total - by; else t.saveBonus = { ...(t.saveBonus ?? {}), dex: x.dc - 1 - by - x.roll };
}
function run(way, who, at = { q: 2, r: 0 }, by = 0) {
  const p = WAYS[way](who, at);
  if (by !== null) close(p, by);
  const before = real(p.s, p.from, p.to), r = apply(p.s, p.act, DM), s = p.s;
  const sent = JSON.stringify({ ok: r.ok, error: r.error ?? null, events: r.ok ? viewEvents(r.events, s, PAT) : null, hp: [s.entities[p.from]?.hp, s.entities[p.to]?.hp], order: s.encounter?.order.map((o) => o.id) ?? null, rng: s.rng });
  return { ...p, r, before, sent };
}
const notes = (r) => (r.events ?? []).filter((x) => x.type === "manual" && /Half Cover by the rules/.test(x.text ?? ""));
const rolled = (r) => (r.events ?? []).find((x) => x.type === "attack" || x.type === "save");

for (const way of Object.keys(WAYS)) for (const who of ["alive", "dead"]) test(`${way}: the roll is made as with nobody there, a hidden goblin on the line ${who}`, () => {
  const a = run(way, who), b = run(way, "nobody");
  assert.ok(a.r.ok && b.r.ok, a.r.error ?? b.r.error);
  // The hidden case happened: by the rules, every creature counted, the goblin on the line gives Half Cover (alive), and with it dead or nobody there, there is none.
  assert.equal(a.before, who === "alive" ? "half" : "none", "the creature is on the line");
  assert.equal(b.before, "none");
  assert.equal(a.sent, b.sent, "the same events as Pat is sent them, the same Hit Points, the same order of the fight, the same dice");
  const x = rolled(a.r), y = rolled(b.r);
  assert.ok(x && y && !("cover" in x) && !("cover" in y), "the roll says no cover");
  assert.equal(JSON.stringify(x), JSON.stringify(y), "the roll itself is the same, the DM's too: the Armor Class or the total, the hit or the save");
  const l = byName(a.s, "Lurker");
  assert.ok(unknown(a.s, l) && (who === "dead" ? l.dead : l.hp === l.maxHp), "the goblin is untouched and unknown");
  assert.equal(notes(a.r).length, who === "alive" ? 1 : 0, "the DM is told only where a living creature would have given cover");
  assert.equal(notes(b.r).length, 0);
  // The next roll a player makes is the same.
  for (const p of [a, b]) must(p.s, { type: "check", actor: "cleric", skill: "athletics" });
  assert.equal(JSON.stringify(a.s.rng), JSON.stringify(b.s.rng));
});

test("the DM's note for cover not counted: one, for the DM alone, no dice, and every other event is the same", () => {
  const a = run("javelin", "alive"), b = run("javelin", "nobody");
  const [n, ...more] = notes(a.r);
  assert.equal(more.length, 0);
  assert.equal(n.partial, true);
  assert.equal(n.actor, "fighter");
  const atk = rolled(a.r);
  assert.equal(n.text, `Seen has Half Cover by the rules: Lurker stands in the way, which the party does not know of. It adds 2 to Armor Class against Brenna's Javelin (thrown): the roll was ${atk.total} against ${atk.ac}, and with the cover it is against ${atk.ac + 2}. The engine rolled as if that creature were not there, so the players learn nothing; the DM settles what the roll did.`);
  assert.ok(!JSON.stringify(viewEvents(a.r.events, a.s, PAT)).includes("Lurker"), "Pat is sent nothing of it");
  assert.equal(a.s.rng, b.s.rng, "the note draws no dice");
  assert.equal(JSON.stringify(a.r.events.filter((x) => x !== n)), JSON.stringify(b.r.events), "every other event is the same, the DM's too");
  const c = run("disintegrate", "alive"), sv = rolled(c.r), m = notes(c.r)[0];
  assert.equal(m.actor, c.to);
  assert.match(m.text, new RegExp(`^Seen has Half Cover by the rules: Lurker stands in the way, which the party does not know of\\. It adds 2 to this Dexterity saving throw: the total was ${sv.total} against DC ${sv.dc}, and with the cover it is ${sv.total + 2}\\.`));
  const d = run("ambush", "alive");
  assert.match(notes(d.r)[0].text, /^Tavin has Half Cover by the rules: Lurker stands in the way/);
});

test("where the party knows of neither the attacker nor the target, cover is read on the real state: a hidden goblin shot at by another has Half Cover from a third", () => {
  const shoot = (who) => {
    const s = field([{ q: -5, r: 0 }, ...FAR]), a = goblin(s, "Archer", { q: 0, r: 0 }, { hidden: true }), t = goblin(s, "Mark", { q: 4, r: 0 }, { hidden: true });
    fight(s); turnOf(s, a.id); lurk(s, who, { q: 2, r: 0 });
    a.hidden = true; t.hidden = true;
    assert.ok(unknown(s, a) && unknown(s, t), "the party knows of neither");
    const r = apply(s, { type: "act", actor: a.id, action: "shortbow", target: t.id }, DM);
    assert.ok(r.ok, r.error);
    return { s, r, t };
  };
  const a = shoot("alive"), b = shoot("nobody"), x = rolled(a.r), y = rolled(b.r);
  assert.equal(x.cover, "half", "the hidden goblin between them gives cover, as before");
  assert.equal(x.ac, y.ac + 2);
  assert.ok(!("cover" in y));
  assert.equal(notes(a.r).length, 0, "nothing to settle: the rules were applied");
});

test("a creature the party knows of on the line gives Half Cover as before, with or without a hidden one beside it, and the DM is told of nothing", () => {
  const shoot = (who) => {
    const p = WAYS.javelin(who, { q: 3, r: 0 }), between = goblin(p.s, "Between", { q: 2, r: 0 });
    assert.ok(!unknown(p.s, between));
    const r = apply(p.s, p.act, DM);
    assert.ok(r.ok, r.error);
    return { ...p, r, sent: JSON.stringify({ events: viewEvents(r.events, p.s, PAT), rng: p.s.rng }) };
  };
  const a = shoot("alive"), b = shoot("nobody");
  assert.equal(rolled(a.r).cover, "half");
  assert.equal(rolled(b.r).cover, "half");
  assert.equal(rolled(a.r).ac, rolled(b.r).ac);
  assert.equal(a.sent, b.sent);
  assert.equal(notes(a.r).length + notes(b.r).length, 0, "the cover the roll was made with is the cover by the rules");
});

test("a creature that was hidden and has been found gives cover like any other", () => {
  const p = WAYS.javelin("alive", { q: 2, r: 0 }), l = byName(p.s, "Lurker");
  l.hidden = false;
  assert.ok(!unknown(p.s, l));
  const r = apply(p.s, p.act, DM);
  assert.ok(r.ok, r.error);
  assert.equal(rolled(r).cover, "half");
  assert.equal(notes(r).length, 0);
});

test("the table's rule that creatures give no cover: nothing is lost, and nothing is told", () => {
  const p = WAYS.javelin("alive", { q: 2, r: 0 });
  p.s.settings.creatureCover = "off";
  const r = apply(p.s, p.act, DM);
  assert.ok(r.ok, r.error);
  assert.ok(!("cover" in rolled(r)));
  assert.equal(notes(r).length, 0);
});

test("under the light rule a goblin in the dark that the party cannot see gives a goblin it does see no cover, and the DM is told", () => {
  const shoot = (who) => {
    const s = field([FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]), g = goblin(s, "Seen", { q: 4, r: 0 });
    fight(s); turnOf(s, "fighter");
    s.settings.sight = "light"; s.map.levels[0].light = "dark";
    for (const id of ["wizard", "fighter", "rogue", "cleric"]) s.entities[id].senses = {};
    g.light = { bright: 5, dim: 0 };                                                   // it carries a small light: the party sees it, and nothing between
    const dark = who === "nobody" ? null : goblin(s, "Dark", { q: -9, r: 0 });         // not hidden by the DM: only never seen
    if (dark) dark.pos = { q: 2, r: 0, z: 0 };
    assert.ok(!unknown(s, g), "the party sees the goblin with the light");
    if (dark) assert.ok(unknown(s, dark), "and not the one in the dark");
    const act = { type: "attack", actor: "fighter", attack: "javelin-thrown", target: g.id };
    close({ s, act, to: g.id });
    const before = real(s, "fighter", g.id), r = apply(s, act, DM);
    assert.ok(r.ok, r.error);
    return { s, r, before, sent: JSON.stringify({ events: viewEvents(r.events, s, PAT), rng: s.rng }) };
  };
  const a = shoot("alive"), b = shoot("nobody");
  assert.equal(a.before, "half");
  assert.equal(a.sent, b.sent);
  assert.equal(notes(a.r).length, 1);
  assert.match(notes(a.r)[0].text, /Dark stands in the way/);
});

// `knownCover` itself (engine/rolls.js), where an action cannot reach it on this field: from a point, and what it names.
test("knownCover: from a point (an area's point of origin) with no caster handed, a creature the party does not know of gives a target the party knows of none, and one it does not know of the real state (#1476, T248); two on the line are both named", () => {
  const s = field([{ q: -5, r: 0 }, ...FAR]), seen = goblin(s, "Seen", { q: 4, r: 0 }), hid = goblin(s, "Mark", { q: 4, r: -4 }, { hidden: true });
  lurk(s, "alive", { q: 2, r: 0 }); lurk(s, "alive", { q: 3, r: 0 }, "Other"); lurk(s, "alive", { q: 2, r: -2 }, "Third");
  const origin = { q: 0, r: 0, z: 0 };
  assert.equal(coverOf(s, origin, seen, living(s)), "half");
  const a = knownCover(s, origin, seen, living(s));
  assert.equal(a.cover, "none");
  assert.deepEqual(a.lost.map((o) => o.name).sort(), ["Lurker", "Other"], "each one that gives the cover alone is named, and no other");
  assert.equal(coverOf(s, origin, hid, living(s)), "half");
  const b = knownCover(s, origin, hid, living(s));
  assert.deepEqual(b, { cover: "half", lost: null }, "no caster is handed, so the target alone is read: the party does not know of it, so the real state (before #1476: none, whoever the target was)");
  // With a caster the party knows of handed, the party knows of one end: the hidden creature's cover is left out and named.
  const c = knownCover(s, origin, hid, living(s), seen);
  assert.equal(c.cover, "none");
  assert.deepEqual(c.lost.map((o) => o.name), ["Third"]);
  // With nobody on the line, or only walls' answers, it is `coverOf`'s own.
  assert.deepEqual(knownCover(s, origin, s.entities.wizard, living(s)), { cover: "none", lost: null });
});

test("a Dexterity save judged from a point: rolled as with nobody there, and the DM is told once it is rolled", () => {
  const save = (who, more = 0) => {
    const s = field([{ q: 4, r: 0 }, ...FAR]);
    lurk(s, who, { q: 2, r: 0 });
    const dc = savingThrow(structuredClone(s), s.entities.wizard, "dex", 15, null, null, null, null, null, null, false).total + 1 + more;      // failed by 1: the cover's 2 would have turned it
    const ev = [], sv = savingThrow(s, s.entities.wizard, "dex", dc, null, { q: 0, r: 0, z: 0 }, null, null, ev, null, false);
    return { s, ev, sv, dc };
  };
  const a = save("alive"), b = save("nobody");
  assert.equal(JSON.stringify(a.sv), JSON.stringify(b.sv));
  assert.ok(!("cover" in a.sv));
  assert.equal(a.s.rng, b.s.rng);
  assert.equal(a.ev.length, 1);
  assert.equal(b.ev.length, 0);
  assert.equal(a.ev[0].partial, true);
  assert.match(a.ev[0].text, new RegExp(`the total was ${a.sv.total} against DC ${a.dc}, and with the cover it is ${a.sv.total + 2}\\.`));
  // #1470: a save that fails either way (by 3 or more), and one that succeeds, are not told of; the roll is the same as with nobody there.
  for (const more of [1, 2, -1, -5]) {
    const c = save("alive", more), d = save("nobody", more);
    assert.equal(JSON.stringify(c.sv), JSON.stringify(d.sv));
    assert.equal(c.ev.length, more === 1 ? 1 : 0, `failed by ${1 + more}`);
    assert.equal(c.sv.success, more < 0);
  }
});

test("bestSave: the ability a Shove's target saves with is chosen as with nobody there, and the DM is told where the cover would have made it Dexterity", () => {
  const choose = (who, dex) => {
    const s = field([{ q: 4, r: 0 }, ...FAR]), g = goblin(s, "Shover", { q: 0, r: 0 });
    lurk(s, who, { q: 2, r: 0 });
    const w = s.entities.wizard, ev = [];
    w.saveBonus = { str: 3, dex };
    return { ev, abil: bestSave(s, w, ["str", "dex"], g, null, ev) };
  };
  // Strength 3 against Dexterity 2: with the cover's 2 Dexterity would be the better one.
  const a = choose("alive", 2), b = choose("nobody", 2);
  assert.equal(a.abil, "str");
  assert.equal(b.abil, "str");
  assert.equal(a.ev.length, 1);
  assert.match(a.ev[0].text, /^Tavin has Half Cover by the rules: Lurker stands in the way.*would have made Dexterity the better save for Tavin; the engine chose STR\./);
  assert.equal(b.ev.length, 0);
  // Where the choice is the same either way the choice tells nothing (the save, if it is a Dexterity one, tells of itself).
  assert.equal(choose("alive", 0).ev.length, 0);
  assert.deepEqual([choose("alive", 4).abil, choose("alive", 4).ev.length], ["dex", 0]);
});
