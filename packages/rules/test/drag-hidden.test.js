// #1458 (DEBT T222, T220 (2)): what a foe the party knows of drags, and where one that walks into a fight going on joins it, are worked out as if a creature the party does not know of were
// not there, as its own walk is since #1456. Before, the drag's pulls (engine/world.js `dragStep`, `forcedStep`) counted every creature, so a seen Giant Frog holding the wizard was refused
// ("Frog can't drag Tavin that way"), or pulled the wizard by another cell, with a goblin the DM hid in the way, and players were sent the difference (the review of #1456: 45 of 1260 cases
// of the sweep below); and a seen goblin that stepped into the arena on the cell where a hidden one stands walked on instead of joining the fight there (engine/movement.js `walk`).
// Each case is held to the same table with the creature dead and with nobody there. A mover the party does not know of kept the real map until #1501 (DEBT T260 (2)).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { forcedStep } from "../src/engine/world.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const WHO = ["alive", "dead", "nobody"];

// An open field with nothing on it but the party, placed at `party` (wizard, fighter, rogue, cleric).
function field(party) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => must(s, { type: "place", actor: id, to: party[i] }));
  return s;
}
// The creature the party does not know of: a goblin the DM hid, put on `at` by hand once the fight is on (so it is not in it). `who`: "alive", "dead", "nobody".
function lurk(s, who, at) {
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const l = byName(s, "Lurker");
  l.pos = { ...at, z: 0 };
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
}
// What a player is sent of an action, and what it left: the events as Pat is sent them (or the refusal), where the creatures are, the order of the fight, the dice.
const told = (s, r, ...ids) => JSON.stringify({ ok: r.ok, error: r.error ?? null, events: r.ok ? viewEvents(r.events, s, PAT) : null, at: ids.map((id) => s.entities[id]?.pos), order: s.encounter?.order.map((o) => o.id) ?? null, rng: s.rng });
const notes = (r) => (r.events ?? []).filter((x) => x.type === "manual" && /does not know of/.test(x.text ?? ""));
const pathOf = (r, id) => (r.events ?? []).filter((x) => x.type === "moved" && x.id === id).flatMap((x) => x.path).map(key);

// ---------- the drag ----------
// The review's table: `Frog`, a Giant Frog the party sees, at 0,0, holding the wizard (Tavin) at 1,0; a fight, and the frog's turn; the goblin on `at`. `frogHidden`: the DM hid the frog too.
function dragTable({ who = "alive", at, frogHidden = false, range = 5 }) {
  const s = field([{ q: 1, r: 0 }, { q: -5, r: 9 }, { q: -4, r: 9 }, { q: -3, r: 9 }]);
  must(s, { type: "spawn", monster: "giant-frog", at: { q: 0, r: 0 }, name: "Frog" });
  const frog = byName(s, "Frog");
  s.entities.wizard.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range }] };
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  lurk(s, who, at);
  for (let i = 0; i < 10 && current(s) !== frog.id; i++) must(s, { type: "endTurn", actor: current(s) });
  assert.equal(current(s), frog.id, "the frog's turn");
  if (frogHidden) frog.hidden = true;
  return { s, frog };
}
function drag(opts, to) {
  const t = dragTable(opts), r = apply(t.s, { type: "move", actor: t.frog.id, to: hex(to) }, DM);
  return { ...t, r, sent: told(t.s, r, t.frog.id, "wizard") };
}

test("the case: with nobody there the frog drags the wizard three cells west, the wizard through -1,0 where the goblin stands in the other table", () => {
  const p = drag({ who: "nobody", at: hex("-1,0") }, "-3,0");
  assert.ok(p.r.ok, p.r.error);
  assert.equal(key(p.frog.pos), "-3,0");
  assert.equal(key(p.s.entities.wizard.pos), "-2,0");
  assert.ok(pathOf(p.r, "wizard").includes("-1,0"));
});

// A handful of the sweep's 45 cases (goblin's cell > where the frog is sent), each of which sent players something else with the goblin alive than with it gone: a refusal against a
// drag, or the wizard pulled by another cell. `ends`: the wizard is left in the goblin's space; `through`: it is pulled through it and on, or the frog walks through it.
const CASES = [
  { at: "-1,0", to: "-3,0", through: true },      // the issue's example: refused, "Frog can't drag Tavin that way"
  { at: "-2,0", to: "-3,0", ends: true },
  { at: "1,-1", to: "0,-1", ends: true },         // one step: the pull itself goes into the goblin's cell
  { at: "1,-1", to: "-1,-1", through: true },
  { at: "2,0", to: "2,1", ends: true },
  { at: "2,-1", to: "3,-3", through: true },
  { at: "0,1", to: "0,3", through: true },
];
for (const c of CASES) for (const who of ["alive", "dead"]) test(`a seen frog sent to ${c.to} drags the wizard as with nobody there, the goblin at ${c.at} ${who}`, () => {
  const a = drag({ who, at: hex(c.at) }, c.to), b = drag({ who: "nobody", at: hex(c.at) }, c.to);
  assert.ok(b.r.ok, "with nobody there it is a drag");
  assert.equal(a.sent, b.sent, "the same events as Pat is sent them, the same places, the same dice");
  assert.deepEqual(pathOf(a.r, "wizard"), pathOf(b.r, "wizard"));
  // The hidden case happened: the wizard was pulled into the goblin's cell, or the frog walked through it.
  assert.ok(pathOf(a.r, "wizard").includes(c.at) || pathOf(a.r, a.frog.id).includes(c.at), "the drag went by the goblin's cell");
  assert.equal(key(a.s.entities.wizard.pos) === c.at, !!c.ends);
  const l = byName(a.s, "Lurker");
  assert.ok(key(l.pos) === c.at && unknown(a.s, l) && (who === "dead" ? l.dead : l.hp === l.maxHp), "the goblin is where it was put, untouched and unknown");
  assert.equal(notes(a.r).length, who === "alive" && c.ends ? 1 : 0, "the DM is told only where the wizard is left in a living creature's space");
  assert.equal(notes(b.r).length, 0);
});

test("the DM's note for a creature dragged into a hidden creature's space: one, for the DM alone, under the frog's name, and no dice", () => {
  const a = drag({ at: hex("-2,0") }, "-3,0"), b = drag({ who: "nobody", at: hex("-2,0") }, "-3,0");
  const [n, ...more] = notes(a.r);
  assert.equal(more.length, 0);
  assert.equal(n.partial, true);
  assert.equal(n.actor, a.frog.id);
  assert.match(n.text, /^Tavin, which Frog holds and drags, is in the space where Lurker stands, which the party does not know of\./);
  assert.match(n.text, /the DM settles where each of them ends up\.$/);
  assert.ok(!JSON.stringify(viewEvents(a.r.events, a.s, PAT)).includes("Lurker"), "Pat is sent nothing of it");
  assert.equal(a.s.rng, b.s.rng, "the note draws no dice");
  assert.equal(JSON.stringify(a.r.events.filter((x) => x !== n)), JSON.stringify(b.r.events), "every other event is the same, the DM's too");
});

test("a drag that only passes the wizard through the goblin's space tells the DM nothing", () => {
  const a = drag({ at: hex("-1,0") }, "-3,0");
  assert.ok(pathOf(a.r, "wizard").includes("-1,0"), "the wizard was pulled through the goblin's cell");
  assert.equal(notes(a.r).length, 0, "the note of the step that left it there is taken back");
});

// #1461 changed this one (the lead's ruling: what decides it is the creature that is moved, not who moves it). Before it, a frog the party does not know of dragged on the real map and the goblin in the way refused
// the drag; then the frog planned its own way on the real map (it might not stop on the goblin's cell), but the wizard it drags is a creature the party knows of and is pulled as if the goblin were not there, as by a seen frog.
// #1501 changed it again (DEBT T260 (2), the lead's ruling): a creature the party does not know of lays its own ways out as if the other creatures the party does not know of were not there, so the frog
// may stop on the goblin's cell, as with nobody there, and the DM alone is told of the shared space.
test("a frog the party does not know of walks as if the goblin were not there, and drags the wizard as if the goblin were not there (#1461, #1501)", () => {
  const a = drag({ at: hex("-1,0"), frogHidden: true }, "-1,0"), b = drag({ who: "nobody", at: hex("-1,0"), frogHidden: true }, "-1,0");
  assert.ok(a.r.ok, a.r.error);
  assert.ok(b.r.ok, b.r.error);
  assert.equal(a.sent, b.sent, "the frog may stop on the goblin's cell: the same as with nobody there");
  assert.equal(key(a.frog.pos), "-1,0", "the hidden case happened: it stopped in the goblin's space");
  assert.equal(notes(a.r).filter((n) => /^Frog ended its move in the space where Lurker stands/.test(n.text)).length, 1, "the DM is told of the shared space");
  // Through the goblin's cell, and where the pull goes into it, the wizard goes as with nobody there, and the DM is told where it is left.
  const c = drag({ at: hex("-1,0"), frogHidden: true }, "-3,0"), d = drag({ who: "nobody", at: hex("-1,0"), frogHidden: true }, "-3,0");
  assert.ok(c.r.ok && d.r.ok);
  assert.equal(c.sent, d.sent);
  const e = drag({ at: hex("1,-1"), frogHidden: true }, "0,-1"), f = drag({ who: "nobody", at: hex("1,-1"), frogHidden: true }, "0,-1");
  assert.ok(e.r.ok, e.r.error);
  assert.equal(e.sent, f.sent);
  assert.equal(key(e.s.entities.wizard.pos), "1,-1", "the wizard is pulled into the goblin's space");
  assert.equal(notes(e.r).length, 1);
  assert.equal(notes(f.r).length, 0);
});

// #1461 changed this one too: #1458 passed over hidden creatures for a drag's pull only (and knew it by its shape, `pulledBlind`, T224); now every forced move of a creature the party knows of does, whoever moves it, except the pull of the party's own drag, which stands as #474 has it (push-hidden.test.js, grapple-drag.test.js).
test("a forced move of a creature the party knows of passes over a hidden creature, whoever moves it and whichever way; one the party does not know of does not", () => {
  // The wizard put two cells from the frog by hand, the goblin between them.
  const apartBy2 = (opts) => { const t = dragTable(opts); t.s.entities.wizard.pos = { q: 2, r: 0, z: 0 }; return t; };
  const into = { q: 1, r: 0, z: 0 }, behind = { q: 3, r: 0, z: 0 };
  const at = (t, sign, from = t.frog.pos) => forcedStep(t.s, t.s.entities.wizard, from, sign).h;
  for (const [name, opts, where, sign, from] of [
    ["a pull toward the creature that holds it", { at: hex("1,0") }, into, -1],
    ["a pull within its hold's range", { at: hex("1,0"), range: 10 }, into, -1],
    ["a pull toward anywhere else", { at: hex("1,0") }, null, -1, { q: -1, r: 0, z: 0 }],
    ["a push away from the frog", { at: hex("3,0") }, behind, 1],
    ["a pull by a frog the party does not know of", { at: hex("1,0"), frogHidden: true }, into, -1],
  ]) {
    const hidden = apartBy2(opts), empty = apartBy2({ ...opts, who: "nobody" });
    assert.deepEqual(at(hidden, sign, from), at(empty, sign, from), name);
    assert.ok(where === null || key(at(hidden, sign, from)) === key(where), `${name}: goes into the cell where the goblin stands`);
  }
  // A creature the party does not know of is moved on the real state: the frog, pushed away from the wizard onto the goblin's cell, is turned aside; with nobody there it goes in.
  const frogs = (who) => { const t = dragTable({ who, at: hex("-1,0"), frogHidden: true }); return forcedStep(t.s, t.frog, t.s.entities.wizard.pos, 1).h; };
  assert.deepEqual(frogs("nobody"), { q: -1, r: 0, z: 0 });
  assert.notDeepEqual(frogs("alive"), { q: -1, r: 0, z: 0 });
  // The creature that pushes or pulls is still in the way: a pull toward the cell where a creature the party does not know of stands, as when that creature is the one that pulls, stops short of it.
  const puller = apartBy2({ at: hex("1,0") });
  assert.equal(forcedStep(puller.s, puller.s.entities.wizard, { q: 1, r: 0, z: 0 }, -1).why, "blocked");
});

// ---------- the walker that joins a fight ----------
// A fight round 0,0 (radius 3) between the party and `Foe`, a goblin at 2,0; `Walker`, a goblin the party sees, comes in afterwards at 6,0, outside the arena and so not in the fight;
// the hidden goblin on the arena's cell 3,0. The DM walks Walker to `to`. `walkerHidden`: the DM hid Walker too.
function arena({ who = "alive", walkerHidden = false }, to) {
  const s = field([{ q: 0, r: 0 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: -1 }]);
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Foe" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Walker", ...(walkerHidden ? { hidden: true } : {}) });
  const walker = byName(s, "Walker");
  assert.ok(!s.encounter.order.some((o) => o.id === walker.id), "Walker is not in the fight");
  lurk(s, who, { q: 3, r: 0 });
  const r = apply(s, { type: "move", actor: walker.id, to: hex(to) }, DM);
  return { s, walker, r, sent: told(s, r, walker.id), joined: s.encounter.order.some((o) => o.id === walker.id) };
}

for (const to of ["3,0", "2,1", "1,0"]) for (const who of ["alive", "dead"]) test(`a seen goblin sent to ${to} joins the fight on the arena's cell where a hidden goblin stands (${who}), as with nobody there`, () => {
  const a = arena({ who }, to), b = arena({ who: "nobody" }, to);
  assert.ok(b.r.ok && b.joined && key(b.walker.pos) === "3,0", "with nobody there it joins the fight on 3,0 and stops");
  assert.equal(a.sent, b.sent, "the same events as Pat is sent them, the same place, the same order of the fight, the same dice");
  assert.equal(key(a.walker.pos), "3,0", "the hidden case happened: it stopped in the goblin's space");
  assert.ok(a.joined);
  assert.equal(notes(a.r).length, who === "alive" ? 1 : 0, "the DM is told of the shared space, only with the goblin alive");
  if (who === "alive") assert.match(notes(a.r)[0].text, /^Walker ended its move in the space where Lurker stands/);
  assert.equal(notes(b.r).length, 0);
});

// #1501 changed this one (DEBT T260 (2), the lead's ruling): a walker the party does not know of joined a fight by the real map, walking on over the cell where the hidden goblin stands; it now joins
// where it would with nobody there (its ways are laid out as if the other creatures the party does not know of were not there, world.js `unknownTo`), and the DM alone is told of the shared space.
test("a walker the party does not know of joins a fight on the cell where the hidden goblin stands, as with nobody there (#1501)", () => {
  const a = arena({ walkerHidden: true }, "2,1"), b = arena({ who: "nobody", walkerHidden: true }, "2,1");
  assert.ok(a.r.ok && b.r.ok);
  assert.equal(key(b.walker.pos), "3,0", "with nobody there it joins on 3,0");
  assert.equal(key(a.walker.pos), "3,0", "the hidden case happened: with the goblin there it joins on 3,0 too");
  assert.ok(a.joined && b.joined);
  assert.equal(notes(a.r).length, 1, "the DM is told of the shared space");
  assert.match(notes(a.r)[0].text, /^Walker ended its move in the space where Lurker stands/);
  assert.equal(notes(b.r).length, 0);
});
