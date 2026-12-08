// #1470 (DEBT T231 (1), (2)): loose ends of "a creature the party knows of is handled as if what players are not sent were not there; the DM alone is told" (#1462 cover, #1464 close combat, #1467 Pack Tactics).
// (2) The DM's notes were sent for every roll made without what a creature the party does not know of gives by the rules, also one it could not have changed. Now each is sent only where it could have:
//     cover (2 more Armor Class, 2 more on a Dexterity save) for a hit by less than 2, or one the target would have answered otherwise (Shield), or a save failed by no more than 2; a Disadvantage for a roll
//     that hit; an Advantage for one that is not already a Critical Hit; two dice that would have been the first, where the first is not the one kept. The roll itself is never changed by this: every test
//     compares it with the same table with nobody there.
// (1) A Dexterity save from a point (an area's point of origin) is handed the creature that made the effect, so "where the party knows of neither, the real state" holds for it as for an attack.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { closeNote, coverMoot, packNote, savingThrow } from "../src/engine/rolls.js";
import { living } from "../src/engine/shared.js";
import { die } from "../src/rng.js";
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
  s.entities.wizard.spells.push("disintegrate", "shield", "fireball");
  return s;
}
const spawn = (s, monster, name, at, more = {}) => { must(s, { type: "spawn", monster, at, name, ...more }); return byName(s, name); };
// The creature the party does not know of, hidden by the DM and put on `at` by hand once the fight is on (so it is not in it). `who`: "alive" or "nobody".
function lurk(s, who, at, monster = "goblin-warrior", more = {}) {
  const l = spawn(s, monster, "Lurker", { q: -9, r: 0 }, { hidden: true });
  l.pos = { ...at, z: 0 };
  Object.assign(l, more);
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
}
const fight = (s) => must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
const rolled = (r) => (r.events ?? []).find((x) => x.type === "attack" || x.type === "save");
const COVER = /Half Cover by the rules/, CLOSE = /by the rules that is Disadvantage/, PACK = /has Pack Tactics by the rules/;
const told = (r, re) => (r.events ?? []).filter((x) => x.type === "manual" && re.test(x.text ?? ""));
// The table's dice are drawn until the next two d20s are as `ok` wants them (the same number in both worlds: the hidden creature draws none).
const dice = (s, ok) => { for (let i = 0; i < 2000; i++) { const g = { rng: structuredClone(s.rng) }; if (ok(die(g, 20), die(g, 20))) return; die(s, 20); } assert.fail("no such dice"); };
// The target's Armor Class is put `by` under the roll's total (tried on a copy first): 0 is a hit by nothing, -1 a miss by 1. For a save, its Dexterity save is put `by` + 1 under the DC.
function margin(p, by) {
  const x = rolled(apply(structuredClone(p.s), p.act, DM)), t = p.s.entities[p.to];
  if (x.type === "attack") t.ac = x.total - by; else t.saveBonus = { ...(t.saveBonus ?? {}), dex: x.dc - 1 - by - x.roll };
}

// The ways. Each returns { s, to, act }; the line of the shot is 0,0 to 4,0.
const WAYS = {
  // Cover: the party's fighter throws a javelin at a goblin the party sees, with the hidden goblin on the line at 2,0.
  javelin(who) {
    const s = field([FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]), g = spawn(s, "goblin-warrior", "Seen", { q: 4, r: 0 });
    fight(s); turnOf(s, "fighter"); lurk(s, who, { q: 2, r: 0 });
    return { s, to: g.id, act: { type: "attack", actor: "fighter", attack: "javelin-thrown", target: g.id } };
  },
  // Cover: a goblin the party sees shoots the party's wizard, who has Shield (`shield`: its standing instruction), with the hidden goblin on the line.
  bow(who, shield = "never") {
    const s = field([{ q: 4, r: 0 }, ...FAR]), g = spawn(s, "goblin-warrior", "Archer", { q: 0, r: 0 });
    must(s, { type: "reactions", actor: "wizard", set: { shield } });
    fight(s); turnOf(s, g.id); lurk(s, who, { q: 2, r: 0 });
    return { s, to: "wizard", act: { type: "act", actor: g.id, action: "shortbow", target: "wizard" } };
  },
  // Cover on a Dexterity save: the party's wizard casts Disintegrate at a goblin the party sees.
  disintegrate(who) {
    const s = field([{ q: 0, r: 0 }, ...FAR]), g = spawn(s, "goblin-warrior", "Seen", { q: 4, r: 0 }, {});
    g.hp = g.maxHp = 500;
    fight(s); turnOf(s, "wizard"); lurk(s, who, { q: 2, r: 0 });
    return { s, to: g.id, act: { type: "cast", actor: "wizard", spell: "disintegrate", target: g.id, slot: 6 } };
  },
  // Close combat: the javelin again, with the hidden goblin behind the fighter at -1,0 (beside it, and not on the line). `adv`: the DM grants Advantage.
  close(who, adv = false) {
    const s = field([FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]), g = spawn(s, "goblin-warrior", "Seen", { q: 4, r: 0 });
    fight(s); turnOf(s, "fighter"); lurk(s, who, { q: -1, r: 0 });
    return { s, to: g.id, act: { type: "attack", actor: "fighter", attack: "javelin-thrown", target: g.id, ...(adv ? { adv: "advantage" } : {}) } };
  },
  // Pack Tactics: a wolf the party sees (at 3,0) bites the party's wizard (at 4,0), with a second wolf the DM hid beside the wizard (at 5,0).
  bite(who) {
    const s = field([{ q: 4, r: 0 }, ...FAR]), w = spawn(s, "wolf", "Biter", { q: 3, r: 0 });
    fight(s); turnOf(s, w.id); lurk(s, who, { q: 5, r: 0 }, "wolf");
    return { s, to: "wizard", act: { type: "act", actor: w.id, action: "bite", target: "wizard" } };
  },
};
// The action with the hidden creature there and with nobody: the roll, what Pat is sent and the dice are the same whatever the DM is told. `set(p)` prepares each table alike. Returns the DM's notes with it alive.
function both(way, set, re, ...args) {
  const go = (who) => {
    const p = WAYS[way](who, ...args);
    set(p);
    const r = apply(p.s, p.act, DM);
    assert.ok(r.ok, r.error);
    return { ...p, r, sent: JSON.stringify({ events: viewEvents(r.events, p.s, PAT), rng: p.s.rng }) };
  };
  const a = go("alive"), b = go("nobody");
  assert.equal(a.sent, b.sent, "what Pat is sent, and the dice, are those of the table with nobody there");
  assert.equal(JSON.stringify(rolled(a.r)), JSON.stringify(rolled(b.r)), "the roll itself too");
  assert.equal(JSON.stringify(a.r.events.filter((x) => !(x.type === "manual" && re.test(x.text ?? "")))), JSON.stringify(b.r.events), "and every event but the note");
  assert.equal(told(b.r, re).length, 0);
  return { n: told(a.r, re).length, x: rolled(a.r), a };
}

test("cover on an attack roll: the DM is told for a hit by less than 2, and not for a hit by 2 or more, a miss, or a natural 20", () => {
  for (const [by, n] of [[0, 1], [1, 1], [2, 0], [5, 0], [-1, 0], [-6, 0]]) {
    const r = both("javelin", (p) => { dice(p.s, (d) => d > 1 && d < 20); margin(p, by); }, COVER);
    assert.equal(r.x.hit, by >= 0);
    assert.equal(r.x.total - r.x.ac, by);
    assert.equal(r.n, n, `a roll ${by} over the Armor Class`);
  }
  // A natural 20 hits whatever the Armor Class: the cover changes nothing, though the total is under it.
  const crit = both("javelin", (p) => { dice(p.s, (d) => d === 20); p.s.entities[p.to].ac = 40; }, COVER);
  assert.ok(crit.x.nat === 20 && crit.x.hit && crit.x.total < crit.x.ac);
  assert.equal(crit.n, 0);
  // A natural 1 misses whatever it comes to.
  const one = both("javelin", (p) => { dice(p.s, (d) => d === 1); p.s.entities[p.to].ac = 2; }, COVER);
  assert.ok(one.x.nat === 1 && !one.x.hit && one.x.total >= one.x.ac);
  assert.equal(one.n, 0);
});

test("cover and the target's Shield: the DM is told where the cover would have changed whether Shield was cast, and not where the answer is the same", () => {
  // `miss`: Shield (5 to Armor Class) is cast only where it turns the hit. By 1: with the cover the arrow misses and no slot is spent. By 2 to 4: Shield is cast and turns it either way. By 5 or 6: Shield
  // could not have turned it, and with the cover's 2 it would have. By 7: neither.
  for (const [by, n, cast] of [[1, 1, true], [2, 0, true], [4, 0, true], [5, 1, false], [6, 1, false], [7, 0, false], [-1, 0, false]]) {
    const r = both("bow", (p) => { dice(p.s, (d) => d > 1 && d < 20); margin(p, by); }, COVER, "miss");
    assert.equal(r.a.r.events.some((x) => x.type === "cast" && x.spell === "shield"), cast, `Shield, for a roll ${by} over the Armor Class`);
    assert.equal(r.x.hit, by >= 5);
    assert.equal(r.n, n, `a roll ${by} over the Armor Class`);
  }
  // With no Shield to cast (`never`), a hit by 5 is a hit either way.
  assert.equal(both("bow", (p) => { dice(p.s, (d) => d > 1 && d < 20); margin(p, 5); }, COVER, "never").n, 0);
  assert.equal(both("bow", (p) => { dice(p.s, (d) => d > 1 && d < 20); margin(p, 1); }, COVER, "never").n, 1);
});

test("coverMoot: no roll that can hit, a die or a reroll spent on the roll, a duplicate hit, and a caller that hands nothing", () => {
  const open = { cannot: false, spent: false, landed: true, crit: false, reads: false };
  assert.equal(coverMoot(null, { total: 30, ac: 10, ac2: 10, hit: true }), false, "a caller that says nothing of the roll is told as before");
  assert.equal(coverMoot({ ...open, cannot: true }, { total: 15, ac: 15, ac2: 15, hit: false }), true, "under water beyond range: no roll can hit");
  assert.equal(coverMoot({ ...open, spent: true, landed: false }, { total: 5, ac: 15, ac2: 15, hit: false }), false, "a rescue die was rolled: with the cover it might not have been");
  assert.equal(coverMoot({ ...open, spent: true }, { total: 25, ac: 15, ac2: 15, hit: true }), false, "Heroic Inspiration was spent on it");
  assert.equal(coverMoot(open, { total: 16, ac: 15, ac2: 15, hit: false, aside: true }), false, "a duplicate was destroyed by a hit the cover would have made a miss");
  assert.equal(coverMoot(open, { total: 17, ac: 15, ac2: 15, hit: false, aside: true }), true);
  assert.equal(coverMoot(open, { total: 17, ac: 15, ac2: 15, hit: true, wards: [Infinity] }), false, "a reaction spell that does not say what it adds");
  assert.equal(coverMoot(open, { total: 21, ac: 15, ac2: 20, hit: true, warded: true }), false, "Shield was cast and the roll still hit by 1");
  assert.equal(coverMoot(open, { total: 22, ac: 15, ac2: 20, hit: true, warded: true }), true);
  assert.equal(coverMoot({ ...open, crit: true }, { total: 3, ac: 15, ac2: 15, hit: true }), true);
  assert.equal(coverMoot({ ...open, landed: false }, { total: 3, ac: 15, ac2: 15, hit: false }), true);
});

test("cover on a Dexterity save: the DM is told for a save failed by no more than 2, and not for one failed by more or one that succeeds", () => {
  for (const [by, n] of [[0, 1], [1, 1], [2, 0], [6, 0], [-1, 0], [-4, 0]]) {
    const r = both("disintegrate", (p) => margin(p, by), COVER);
    assert.equal(r.x.success, by < 0);
    assert.equal(r.x.dc - r.x.total, by + 1);
    assert.equal(r.n, n, `a save failed by ${by + 1}`);
  }
});

test("a ranged attack in close combat: the DM is told of the Disadvantage for a roll that hit, and not for a miss; with Advantage, only where the first d20 is not the one kept", () => {
  for (const [by, n] of [[0, 1], [3, 1], [-1, 0], [-5, 0]]) {
    const r = both("close", (p) => { dice(p.s, (d) => d > 1 && d < 20); margin(p, by); }, CLOSE);
    assert.deepEqual([r.x.mode, r.x.rolls.length, r.x.hit], ["normal", 1, by >= 0]);
    assert.equal(r.n, n, `a roll ${by} over the Armor Class`);
  }
  // A natural 20 is still told: the second d20 could be lower.
  assert.equal(both("close", (p) => dice(p.s, (d) => d === 20), CLOSE).n, 1);
  // Advantage the DM grants, which the Disadvantage would have cancelled, leaving the first d20.
  const first = both("close", (p) => { dice(p.s, (d1, d2) => d1 > d2 && d2 > 1); margin(p, 0); }, CLOSE, true);
  assert.ok(first.x.mode === "adv" && first.x.rolls[0] === first.x.nat && first.x.hit, "the first d20 is the one kept: the same roll by the rules");
  assert.equal(first.n, 0);
  const second = both("close", (p) => { dice(p.s, (d1, d2) => d1 < d2 && d1 > 1 && d2 < 20); margin(p, 0); }, CLOSE, true);
  assert.ok(second.x.mode === "adv" && second.x.rolls[1] === second.x.nat && second.x.hit);
  assert.equal(second.n, 1, "the second d20 was kept and hit: with the first it might not have");
  const miss = both("close", (p) => { dice(p.s, (d1, d2) => d1 < d2 && d1 > 1 && d2 < 20); margin(p, -1); }, CLOSE, true);
  assert.ok(!miss.x.hit);
  assert.equal(miss.n, 0, "a miss with the higher d20 is a miss with the first");
});

test("Pack Tactics: the DM is told of the Advantage for a miss and for a hit, and not for a roll that is a Critical Hit already", () => {
  for (const [by, n] of [[0, 1], [4, 1], [-1, 1], [-7, 1]]) {
    const r = both("bite", (p) => { dice(p.s, (d) => d > 1 && d < 20); margin(p, by); }, PACK);
    assert.deepEqual([r.x.mode, r.x.rolls.length, r.x.hit], ["normal", 1, by >= 0]);
    assert.equal(r.n, n, `a roll ${by} over the Armor Class: a second d20 could make it a hit, or a Critical Hit`);
  }
  const crit = both("bite", (p) => dice(p.s, (d) => d === 20), PACK);
  assert.ok(crit.x.nat === 20 && crit.x.crit);
  assert.equal(crit.n, 0, "a second d20 changes nothing");
});

test("closeNote and packNote: what they are handed of the roll, and a roll whose damage reads the mode is still told of", () => {
  const e = { id: "a", name: "Ann", features: {} }, t = { id: "b", name: "Bo" }, atk = { name: "Bow" }, lurker = [{ id: "c", name: "Cy" }];
  const open = { cannot: false, spent: false, landed: true, crit: false, reads: false };
  const close = (o, mode = "normal", rolls = [12], adv = mode === "adv" ? ["x"] : []) => { const ev = []; closeNote(ev, e, atk, lurker, { mode, adv, rolls, total: 15, against: "Armor Class 12", ...(o ? { open: o } : {}) }); return ev.length; };
  assert.equal(close(null), 1, "a caller that says nothing of the roll (a strike at a wall) is told as before");
  assert.equal(close(open), 1);
  assert.equal(close({ ...open, landed: false }), 0);
  assert.equal(close({ ...open, landed: false, spent: true }), 1, "a die was spent on the miss");
  assert.equal(close({ ...open, cannot: true }), 0);
  assert.equal(close(open, "adv", [15, 9]), 0);
  assert.equal(close({ ...open, reads: true }, "adv", [15, 9]), 1, "Sneak Attack reads the Advantage the Disadvantage would have cancelled");
  assert.equal(close(open, "adv", [9, 15]), 1);
  const pack = (o, mode, real, rolls) => { const ev = [], h = { adv: real === "adv" || mode === "dis" ? ["Pack Tactics"] : [], dis: real === "dis" || mode === "adv" ? ["Foe Beside"] : [], by: lurker }; packNote(ev, e, t, atk, h, real, { mode, rolls, total: 15, against: "Armor Class 12", ...(o ? { open: o } : {}) }); return ev.length; };
  assert.equal(pack(null, "normal", "adv", [20]), 1);
  assert.equal(pack({ ...open, crit: true }, "normal", "adv", [20]), 0);
  assert.equal(pack({ ...open, crit: true, reads: true }, "normal", "adv", [20]), 1, "Sneak Attack reads the Advantage");
  assert.equal(pack({ ...open, crit: true, spent: true }, "normal", "adv", [20]), 1);
  assert.equal(pack(open, "normal", "adv", [12]), 1);
  assert.equal(pack({ ...open, landed: false }, "normal", "adv", [3]), 1, "a miss the Advantage could turn");
  assert.equal(pack({ ...open, landed: false }, "normal", "dis", [3]), 0, "a miss a Disadvantage cannot turn");
  assert.equal(pack(open, "normal", "dis", [12]), 1);
  assert.equal(pack(open, "adv", "normal", [15, 9]), 0, "the first d20 was the one kept");
  assert.equal(pack(open, "adv", "normal", [9, 15]), 1);
  assert.equal(pack({ ...open, landed: false }, "adv", "normal", [3, 5]), 0);
  assert.equal(pack(open, "dis", "normal", [9, 15]), 0);
  assert.equal(pack({ ...open, reads: true }, "dis", "normal", [9, 15]), 1);
  assert.equal(pack({ ...open, landed: false }, "dis", "normal", [15, 9]), 1, "the first d20 is higher: it might have hit");
  assert.equal(pack({ ...open, crit: true }, "dis", "normal", [20, 20]), 0);
  assert.equal(pack({ ...open, cannot: true, landed: false }, "dis", "normal", [15, 9]), 0);
});

// ---------- (1) a save from a point is handed the creature that made the effect ----------
test("savingThrow from a point with the caster handed: where the party knows of neither the caster nor the target the cover is the real state's; where it knows of either, a hidden creature gives none", () => {
  const save = (casterKnown, targetKnown, by = true) => {
    const s = field([{ q: -5, r: 0 }, ...FAR]);
    const c = spawn(s, "goblin-warrior", "Caster", { q: -2, r: 3 }, casterKnown ? {} : { hidden: true }), t = spawn(s, "goblin-warrior", "Mark", { q: 4, r: 0 }, targetKnown ? {} : { hidden: true });
    lurk(s, "alive", { q: 2, r: 0 });
    assert.deepEqual([unknown(s, c), unknown(s, t)], [!casterKnown, !targetKnown]);
    const origin = { q: 0, r: 0, z: 0 };
    assert.equal(coverOf(s, origin, t, living(s)), "half", "by the rules, every creature counted");
    const dc = savingThrow(structuredClone(s), t, "dex", 15, null, null, null, null, null, null, false).total + 1;      // failed by 1 with no cover
    const ev = [], sv = savingThrow(s, t, "dex", dc, null, origin, null, null, ev, null, false, by ? c : null);
    return { sv, ev };
  };
  const neither = save(false, false);
  assert.equal(neither.sv.cover, "half", "the real state: nobody the party knows of is in it");
  assert.equal(neither.sv.success, true);
  assert.equal(neither.ev.length, 0, "and nothing for the DM to settle");
  for (const [c, t] of [[true, false], [false, true], [true, true]]) {
    const r = save(c, t);
    assert.ok(!("cover" in r.sv) && !r.sv.success, "no cover from a creature the party does not know of");
    assert.equal(r.ev.length, 1);
    assert.match(r.ev[0].text, /^Mark has Half Cover by the rules: Lurker stands in the way/);
  }
  // With no caster handed (a zone's own save, a hold whose caster is gone), the target alone is read (#1476, T248; before, none whoever the target was): the real state where the party does not know of it.
  const none = save(false, false, false);
  assert.equal(none.sv.cover, "half");
  assert.equal(none.sv.success, true);
  assert.equal(none.ev.length, 0);
  const seen = save(false, true, false);
  assert.ok(!("cover" in seen.sv) && !seen.sv.success, "a target the party knows of: no cover from a creature it does not know of");
  assert.equal(seen.ev.length, 1);
  assert.match(seen.ev[0].text, /^Mark has Half Cover by the rules: Lurker stands in the way/);
});

test("a hidden caster of an area is a creature like any other on the line from its point of origin: it gives a target the party knows of no cover", () => {
  const s = field([{ q: 4, r: 0 }, ...FAR]), c = spawn(s, "goblin-warrior", "Caster", { q: 2, r: 0 }, { hidden: true }), w = s.entities.wizard, origin = { q: 0, r: 0, z: 0 };
  assert.ok(unknown(s, c));
  assert.equal(coverOf(s, origin, w, living(s)), "half");
  const dc = savingThrow(structuredClone(s), w, "dex", 15, null, null, null, null, null, null, false).total + 1;
  const ev = [], sv = savingThrow(s, w, "dex", dc, null, origin, null, null, ev, null, false, c);
  assert.ok(!("cover" in sv));
  assert.match(ev[0].text, /^Tavin has Half Cover by the rules: Caster stands in the way/);
});

// Through a cast (effects.js hands the caster): under the `light` rule, in the dark, a caster the party cannot see lays Fireball on two goblins the party has never seen, one behind the other from the
// point of origin. They are in the area, so they save; nobody the party knows of is in it, so the one behind has the Half Cover the rules give it, and the DM is told of nothing.
test("Fireball cast by a creature the party does not know of at creatures it does not know of: the save has the cover of the real state", () => {
  const cast = (casterKnown) => {
    const s = field([{ q: -4, r: 0 }, ...FAR]), w = s.entities.wizard;
    s.settings.sight = "light"; s.map.levels[0].light = "dark";
    for (const id of ["wizard", "fighter", "rogue", "cleric"]) s.entities[id].senses = {};
    if (!casterKnown) Object.assign(w, { side: "foe", owner: null, ownerName: null });
    spawn(s, "goblin-warrior", "Other", { q: 0, r: -6 });                                // a foe for the fight, out of the fire
    fight(s); turnOf(s, "wizard");
    const near = spawn(s, "goblin-warrior", "Near", { q: -9, r: 0 }), back = spawn(s, "goblin-warrior", "Back", { q: -9, r: 1 });
    near.pos = { q: 4, r: 0, z: 0 }; back.pos = { q: 5, r: 0, z: 0 };
    for (const g of [near, back]) g.hp = g.maxHp = 500;
    assert.deepEqual([unknown(s, w), unknown(s, near), unknown(s, back)], [!casterKnown, true, true]);
    const origin = { q: 2, r: 0, z: 0 };
    assert.equal(coverOf(s, origin, back, living(s)), "half", "by the rules the one behind has Half Cover from the point of origin");
    const r = apply(s, { type: "cast", actor: "wizard", spell: "fireball", hex: { q: 2, r: 0 }, slot: 3 }, DM);
    assert.ok(r.ok, r.error);
    return { r, sv: r.events.find((x) => x.type === "save" && x.id === back.id) };
  };
  const a = cast(false);
  assert.equal(a.sv.cover, "half", "the party knows of neither the caster nor the target: the real state");
  assert.equal(told(a.r, COVER).length, 0);
  // The party's own wizard casts the same: it knows of the caster, so the goblin it does not know of gives none.
  const b = cast(true);
  assert.ok(!("cover" in b.sv));
});
