// #1508 (DEBT T252, the lead's ruling V082). A flyer the party sees that comes down straight onto a floor players are not sent (a loft in a room not revealed) lands where the real column has it, as it always did:
// nothing is moved differently. The DM alone is told (`unsentFloorNote`, world.js, asked after each step of a walk beside `sharedSpaceNote`), a manual event with `partial`; players are sent no note and no event
// of it (`viewEvents`). Every game test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { floorNote } from "../src/engine/world.js";
import { newGame } from "../src/scenario.js";
import { unknown } from "../src/vision.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const AT = { q: 8, r: 0 };
const isNote = (e) => e.type === "manual" && e.partial && /a floor the party has not made out \(Loft, \d+ feet up\)/.test(e.text);

// Open grass, the party on it, a flyer `z` feet up over `AT`; a loft `loftZ` feet up over `AT` and the cells round it in a room revealed or not (`loft`: "none", "hidden", "shown"). The yard is revealed.
function room({ z = 8, loftZ = 3, loft = "hidden", monster = "animated-flying-sword" } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  const cells = [`${AT.q},${AT.r}`, `${AT.q + 1},${AT.r}`, `${AT.q - 1},${AT.r}`];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: [...Object.keys(lv.tiles)], revealed: true });
  s.settings.autoEngage = false;
  ok(apply(s, { type: "spawn", monster, at: AT, name: "Wing" }, DM));      // before the loft: no one is put under a floor 3 feet up
  const foe = byName(s, "Wing");
  foe.pos = { ...AT, z };
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: loftZ, tiles: Object.fromEntries(cells.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: cells, revealed: loft === "shown" });
  }
  return { s, foe };
}
const fly = (s, foe, to) => ok(apply(s, { type: "move", actor: foe.id, to }, DM));

test("a seen flyer that comes down straight onto a loft not revealed stands on it, and the DM alone is told", () => {
  const { s, foe } = room();
  assert.equal(unknown(s, foe), false, "the flyer over the loft is seen");
  const r = fly(s, foe, { ...AT, z: 3 });
  assert.deepEqual(s.entities[foe.id].pos, { ...AT, z: 3 }, "it lands on the real column's floor");
  const notes = r.events.filter(isNote);
  assert.equal(notes.length, 1, "one note for the move");
  assert.equal(notes[0].actor, foe.id);
  assert.equal(unknown(s, s.entities[foe.id]), false, "still seen");
});

test("the note reaches no player: not in the events they are sent, nor in their view", () => {
  const { s, foe } = room();
  const r = fly(s, foe, { ...AT, z: 3 });
  assert.equal(r.events.filter(isNote).length, 1);
  const sent = viewEvents(r.events, s, PAT);
  assert.equal(sent.some((e) => e.type === "manual"), false, "no manual event of any kind");
  assert.equal(JSON.stringify(sent).includes("floor the party has not made out"), false);
  assert.equal(JSON.stringify(view(s, PAT)).includes("floor the party has not made out"), false);
  assert.equal(viewEvents(r.events, s, DM).filter(isNote).length, 1, "the DM is sent it");
});

test("nothing is moved differently: the flyer ends where it did before, with the note or without it", () => {
  const a = room(), b = room({ loft: "none" });
  fly(a.s, a.foe, { ...AT, z: 3 });
  assert.equal(a.s.entities[a.foe.id].pos.z, 3);
  const r = fly(b.s, b.foe, { ...AT, z: 3 });                      // over bare ground it hovers 3 feet up: no floor, no note
  assert.equal(r.events.filter(isNote).length, 0);
});

test("no note for a landing on the ground, on a loft that is revealed, or for a flyer that only hovers over the loft", () => {
  for (const [name, o, to] of [["ground", {}, { ...AT, z: 0 }], ["a revealed loft", { loft: "shown" }, { ...AT, z: 3 }], ["hovering over the loft", {}, { q: AT.q + 1, r: AT.r, z: 8 }]]) {
    const { s, foe } = room(o);
    const r = ok(apply(s, { type: "move", actor: foe.id, to }, DM));
    assert.deepEqual(s.entities[foe.id].pos, to, name);
    assert.equal(r.events.filter(isNote).length, 0, name);
  }
});

test("the note of an earlier step of a walk is taken back: one note for a walk of two steps along the loft", () => {
  const { s, foe } = room();
  foe.pos = { q: AT.q - 1, r: AT.r, z: 3 };
  assert.equal(unknown(s, foe), false);
  const r = fly(s, foe, { q: AT.q + 1, r: AT.r, z: 3 });
  assert.deepEqual(s.entities[foe.id].pos, { q: AT.q + 1, r: AT.r, z: 3 });
  assert.equal(r.events.filter(isNote).length, 1);
});

// ---------- #1510 (DEBT T264): the same note for a move that is not a walk ----------
// A push, a pull, a teleport and a fall end in `push`, `teleport` and `fall` (engine/resolve.js), and each asks `floorNote` (world.js) there: the same note for the DM alone, in the words of the move ("was pushed onto").
// Nothing is moved differently and no die is drawn: each case is held to the same table with the loft revealed (the same events but for the note, the same dice after).
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const noteOf = (r, how) => r.events.filter((e) => isNote(e) && e.text.includes(`, which the party sees, ${how} onto a floor the party has not made out (Loft, `));
const rest = (r) => r.events.filter((e) => !isNote(e));
const hush = (r, s) => {
  const sent = viewEvents(r.events, s, PAT);
  assert.equal(sent.some((e) => e.type === "manual" && e.partial), false, "no note of the DM's among what Pat is sent");
  assert.equal(JSON.stringify(sent).includes("floor the party has not made out"), false);
  assert.equal(JSON.stringify(view(s, PAT)).includes("floor the party has not made out"), false);
};
// Open grass, all of it revealed; the wizard at 5,0 and the rest of the party far off; `monster` (named Wing) at `at`, `z` feet up; a loft `loftZ` feet up over `cells` in a room revealed or not
// (`loft`: "none", "hidden", "shown"); `deck`: a floor at the loft's height over that one cell, in a room that is revealed.
function yard({ loft = "hidden", loftZ = 3, cells = ["7,0", "8,0", "9,0"], monster = "animated-flying-sword", at = { q: 7, r: 0 }, z = loftZ, deck = null } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: [...Object.keys(lv.tiles)], revealed: true });
  s.settings.autoEngage = false;
  for (const [id, to] of [["wizard", { q: 5, r: 0 }], ["fighter", { q: -6, r: 0 }], ["rogue", { q: -6, r: 2 }], ["cleric", { q: -6, r: 4 }]]) ok(apply(s, { type: "place", actor: id, to }, DM));
  ok(apply(s, { type: "spawn", monster, at, name: "Wing" }, DM));      // before the loft: no one is put under a floor
  const foe = byName(s, "Wing");
  foe.pos = { ...at, z };
  foe.hp = foe.maxHp = 200;
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: loftZ, tiles: Object.fromEntries(cells.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: cells, revealed: loft === "shown" });
  }
  if (deck) {
    s.map.levels.push({ id: "deck", name: "Deck", z: loftZ, tiles: { [deck]: { t: "stone" } } });
    s.map.regions.push({ id: "deckroom", name: "Deck", level: "deck", hexes: [deck], revealed: true });
  }
  return { s, foe };
}
// The DM's call for initiative shows the room of a foe it brings in (#1719); these are asked of a party that has not seen it, so the rooms are put back as they were.
function fightAsSeen(s) {
  const was = s.map.regions.map((r) => r.revealed);
  ok(apply(s, { type: "startEncounter", center: { q: 5, r: 0 }, radius: 8 }, DM));
  s.map.regions.forEach((r, i) => { r.revealed = was[i]; });
}
// The party's wizard casts Thunderwave at Wing on 7,0, which cannot make the save: pushed 10 feet, to 8,0 then 9,0.
function thunderwave(o) {
  const { s, foe } = yard(o);
  Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
  s.entities.wizard.spells.push("thunderwave");
  foe.saveBonus = { con: -40 };
  fightAsSeen(s);
  turnOf(s, "wizard");
  const known = !unknown(s, foe);
  return { s, foe, known, r: ok(apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 6, r: 0 } }, DM)) };
}
// A Merrow on the ground throws its harpoon at Wing, which stands on a revealed deck at 9,0 beside the loft (7,0 and 8,0): pulled 15 feet toward the Merrow, onto the loft as far as it goes. It hits unless the die shows a 1.
function harpoon(o) {
  const { s, foe } = yard({ at: { q: 9, r: 0 }, cells: ["7,0", "8,0"], deck: "9,0", ...o });
  ok(apply(s, { type: "spawn", monster: "merrow", at: { q: 4, r: 2 }, name: "Hook" }, DM));
  const m = byName(s, "Hook");
  foe.ac = 1;
  fightAsSeen(s);
  turnOf(s, m.id);
  const known = !unknown(s, foe);
  return { s, foe, known, r: ok(apply(s, { type: "act", actor: m.id, action: "harpoon-thrown", target: foe.id }, DM)) };
}
// Wing, on the ground at 6,-3 in the party's sight, casts Misty Step to `to`.
function mistyStep(o, to) {
  const { s, foe } = yard({ at: { q: 6, r: -3 }, z: 0, loftZ: 5, ...o });
  Object.assign(foe, { spells: ["misty-step"], slots: { 2: 1 }, slotsMax: { 2: 1 }, spellcasting: { ability: "int" } });
  assert.equal(unknown(s, foe), false, "the party sees it before it goes");
  return { s, foe, r: ok(apply(s, { type: "cast", actor: foe.id, spell: "misty-step", hex: to }, DM)) };
}

test("a push: a seen flyer left standing on a loft not revealed is told to the DM alone, and is pushed as with the loft revealed", () => {
  const a = thunderwave(), b = thunderwave({ loft: "shown" });
  assert.ok(a.known && b.known, "the flyer on the loft is seen");
  assert.deepEqual(a.s.entities[a.foe.id].pos, { q: 9, r: 0, z: 3 }, "pushed two cells along the loft, where the real map has it");
  assert.equal(unknown(a.s, a.s.entities[a.foe.id]), false, "still seen");
  assert.equal(noteOf(a.r, "was pushed").length, 1, "one note for the push of two steps");
  assert.equal(a.r.events.filter(isNote).length, 1);
  assert.equal(noteOf(a.r, "was pushed")[0].actor, a.foe.id);
  hush(a.r, a.s);
  assert.equal(viewEvents(a.r.events, a.s, DM).filter(isNote).length, 1, "the DM is sent it");
  assert.equal(b.r.events.filter(isNote).length, 0, "none over a loft that is revealed");
  assert.deepEqual(rest(a.r), rest(b.r), "every other event is the same: nothing is moved differently");
  assert.deepEqual(a.s.rng, b.s.rng, "no die is drawn for the note");
});

test("a push: no note over ground players are sent, nor for a creature the party does not know of", () => {
  const g = thunderwave({ loft: "none", z: 0 });
  assert.deepEqual(g.s.entities[g.foe.id].pos, { q: 9, r: 0, z: 0 }, "pushed along the ground");
  assert.equal(g.r.events.filter(isNote).length, 0, "sent ground");
  const u = thunderwave({ monster: "goblin-warrior" });                // a walker on the loft stands in a room not revealed: the party does not know of it
  assert.equal(u.known, false, "the goblin on the loft is not known");
  assert.deepEqual(u.s.entities[u.foe.id].pos, { q: 9, r: 0, z: 3 }, "it is pushed all the same, on the real map");
  assert.equal(unknown(u.s, u.s.entities[u.foe.id]), true);
  assert.equal(u.r.events.filter(isNote).length, 0, "none for a creature the party does not know of");
});

test("a pull: a seen flyer pulled off a revealed deck onto a loft not revealed is told to the DM alone, and is pulled as with the loft revealed", () => {
  const a = harpoon(), b = harpoon({ loft: "shown" });
  assert.ok(a.known && b.known);
  assert.deepEqual(a.s.entities[a.foe.id].pos, { q: 7, r: 0, z: 3 }, "pulled along the loft to its edge");
  assert.equal(a.s.map.regions.find((x) => x.id === "loftroom").revealed, false, "the loft stays not revealed");
  assert.equal(noteOf(a.r, "was pulled").length, 1);
  assert.equal(a.r.events.filter(isNote).length, 1);
  hush(a.r, a.s);
  assert.equal(b.r.events.filter(isNote).length, 0, "none over a loft that is revealed");
  assert.deepEqual(rest(a.r), rest(b.r), "every other event is the same");
  assert.deepEqual(a.s.rng, b.s.rng, "no die is drawn for the note");
  const g = harpoon({ loft: "none", cells: [], at: { q: 9, r: 0 }, z: 0, deck: null });
  assert.deepEqual(g.s.entities[g.foe.id].pos, { q: 6, r: 1, z: 0 }, "on the ground it is pulled 15 feet toward the Merrow");
  assert.equal(g.r.events.filter(isNote).length, 0, "none over ground players are sent");
});

test("a teleport: a seen flyer that arrives standing on a loft not revealed is told to the DM alone; a player is sent what a hover there sends", () => {
  const to = { q: 8, r: 0, z: 5 };
  const a = mistyStep({}, to), b = mistyStep({ loft: "none" }, to), c = mistyStep({ loft: "shown" }, to);
  for (const x of [a, b, c]) assert.deepEqual(x.s.entities[x.foe.id].pos, to);
  assert.equal(unknown(a.s, a.s.entities[a.foe.id]), false, "still seen, as one in the air there");
  assert.equal(noteOf(a.r, "teleported").length, 1);
  assert.equal(a.r.events.filter(isNote).length, 1);
  assert.equal(noteOf(a.r, "teleported")[0].actor, a.foe.id);
  hush(a.r, a.s);
  assert.equal(viewEvents(a.r.events, a.s, DM).filter(isNote).length, 1, "the DM is sent it");
  assert.equal(b.r.events.filter(isNote).length, 0, "no loft: it hovers 5 feet up, no note");
  assert.equal(c.r.events.filter(isNote).length, 0, "none on a loft that is revealed");
  assert.deepEqual(viewEvents(a.r.events, a.s, PAT), viewEvents(b.r.events, b.s, PAT), "Pat is sent the same events as with no loft");
  assert.deepEqual(rest(a.r), rest(b.r));
  assert.deepEqual(a.s.rng, b.s.rng, "no die is drawn for the note");
});

test("a teleport: no note for an arrival on the ground, nor for a creature the party no longer knows of where it arrives", () => {
  const g = mistyStep({}, { q: 8, r: 0, z: 0 });
  assert.deepEqual(g.s.entities[g.foe.id].pos, { q: 8, r: 0, z: 0 });
  assert.equal(g.r.events.filter(isNote).length, 0, "the ground under the loft is sent");
  const u = mistyStep({ monster: "goblin-warrior" }, { q: 8, r: 0, z: 5 });      // a walker on the loft stands in a room not revealed
  assert.deepEqual(u.s.entities[u.foe.id].pos, { q: 8, r: 0, z: 5 });
  assert.equal(unknown(u.s, u.s.entities[u.foe.id]), true, "on the loft the party does not know of it");
  assert.equal(u.r.events.filter(isNote).length, 0);
});

// A fall of a creature the party knows of comes to rest on the floors players are sent (#1451, `fall` and `comeDown`: the loft neither stops it nor is where it lands), so no fall the engine works out leaves a seen
// creature on a floor players are not sent: `fall` asks all the same, at its end, and here it has nothing to tell.
test("a fall: a seen flyer knocked out of the air over a loft not revealed comes to rest on the ground players are sent, so there is nothing to tell", () => {
  const { s, foe } = yard({ at: { q: 8, r: 0 }, z: 18 });
  delete foe.hover;
  assert.equal(unknown(s, foe), false);
  const r = ok(apply(s, { type: "condition", actor: foe.id, condition: "prone", on: true }, DM));
  assert.ok(r.events.some((e) => e.type === "fell" && e.id === foe.id), "it fell");
  assert.deepEqual(s.entities[foe.id].pos, { q: 8, r: 0, z: 0 }, "through the loft, to the ground players are sent");
  assert.equal(r.events.filter(isNote).length, 0);
});

test("one note for a creature in an action: asked again, the earlier note is taken back, and it is gone when the creature no longer stands there", () => {
  const { s, foe } = yard();
  const ev = [{ type: "note", id: foe.id, text: "kept" }];
  floorNote(s, ev, foe, "was pushed");
  floorNote(s, ev, foe, "fell");
  assert.equal(ev.filter(isNote).length, 1);
  assert.match(ev.find(isNote).text, /which the party sees, fell onto a floor/);
  foe.pos = { q: 6, r: 0, z: 0 };
  floorNote(s, ev, foe, "was pushed");
  assert.deepEqual(ev, [{ type: "note", id: foe.id, text: "kept" }], "on sent ground the note is taken back and nothing else is touched");
});

// Under the `light` rule a tile is sent once the party has made it out, which is kept when the action is done: ground the party first sees as a foe carries its light onto it is sent with that very action.
test("under the light rule, a seen foe that carries its light onto dark ground the party now makes out stands on ground players are sent: no note", () => {
  const { s, foe } = yard({ loft: "none", monster: "goblin-warrior", at: { q: 8, r: 0 }, z: 0 });
  s.settings.sight = "light"; s.map.levels[0].light = "dark";
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) s.entities[id].senses = {};
  foe.light = { bright: 5, dim: 5 };
  ok(apply(s, { type: "check", actor: "wizard", skill: "athletics" }, DM));      // what the party sees now is kept
  const made = () => s.map.seen.tiles[s.map.levels[0].id] ?? [];
  assert.equal(unknown(s, foe), false, "the party sees it by its own light");
  assert.equal(made().includes("11,0"), false, "the ground it walks to is not made out yet");
  const r = ok(apply(s, { type: "move", actor: foe.id, to: { q: 11, r: 0 } }, DM));
  assert.deepEqual(s.entities[foe.id].pos, { q: 11, r: 0, z: 0 });
  assert.equal(made().includes("11,0"), true, "the action made it out, so players are sent it");
  assert.equal(r.events.filter((e) => e.type === "manual" && /floor the party has not made out/.test(e.text)).length, 0);
});

// Not covered by #1510 (the end of the move is in a file outside its lane): the DM's `place` (engine/dm.js).
test("the DM's place of a seen flyer onto a loft not revealed tells the DM too", { todo: "T264: `place` ends in engine/dm.js, outside #1510's files" }, () => {
  const { s, foe } = yard({ at: { q: 6, r: -3 }, z: 0 });
  const r = ok(apply(s, { type: "place", actor: foe.id, to: { q: 8, r: 0, z: 3 } }, DM));
  assert.deepEqual(s.entities[foe.id].pos, { q: 8, r: 0, z: 3 });
  assert.equal(r.events.filter(isNote).length, 1);
});
