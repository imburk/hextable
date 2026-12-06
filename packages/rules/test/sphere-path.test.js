// #1373 (DEBT W45 (5)): Flaming Sphere rolls along the ground: over a step or barrier up to 5 feet tall, across a gap up to 10 feet wide,
// never through a wall or a closed door; a creature it rolls into is told in words; a refused roll changes nothing. On hexes and on squares.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const GRIDS = ["hex", "square"];
// The cell k steps from the sphere along its way: east on hexes (one way only), the diagonal on squares (one way only, so no tie decides the path).
const along = (grid, k) => (grid === "hex" ? { q: k, r: 0 } : { q: k, r: k });
// A wall or door on the line x = 12.5 feet, between cells 2 and 3 of the way on either grid, from far north to far south.
const LINE = { a: [12.5, -80], b: [12.5, 80] };

// The sphere stands at (0,0) on grass at height 0; `stripe(q)` gives the tile of every cell of column q (a step, a pit), `walls` and `objects` the map's.
function yard(grid, { stripe = () => null, walls = [], objects = [] } = {}) {
  const tiles = {};
  for (let q = -8; q <= 12; q++) for (let r = -8; r <= 12; r++) { const t = stripe(q); if (t !== undefined) tiles[`${q},${r}`] = t ?? { t: "grass" }; }
  for (let r = -8; r <= 12; r++) tiles[`-4,${r}`] = { t: "grass" };
  const map = newMap({ id: "yard", name: "Yard", grid, starts: [{ q: -4, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }], walls, objects: [] });
  const s = newGame(9);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: -4, r: 0, z: 0 }, slots: { 2: 4 }, slotsMax: { 2: 4 }, hp: 500, maxHp: 500, owner: "pat" });
  s.entities.wizard.spells.push("flaming-sphere");
  const far = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 6 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[far], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 12 }, DM));
  turnOf(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 0, r: 0 } }, DM));
  s.map.objects.push(...objects);
  turnOf(s);
  return s;
}
const nextTurn = (s) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s); };
function turnOf(s) { for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), "wizard"); }
const sphere = (s) => s.effects.find((fx) => fx.name === "Flaming Sphere").zone.origin;
const roll = (s, to, who = DM) => apply(s, { type: "moveZone", actor: "wizard", to }, who);
// A refused roll: the words match, and the game is the same to the byte.
function refused(s, to, words) {
  const before = JSON.stringify(s);
  const r = roll(s, to);
  assert.ok(!r.ok, "refused");
  assert.match(r.error, words);
  assert.equal(JSON.stringify(s), before, "a refused roll changes nothing");
  return r;
}

for (const grid of GRIDS) {
  test(`${grid}: the sphere rolls up a 5-foot step and down again; a 10-foot one is refused, naming the rise`, () => {
    const s = yard(grid, { stripe: (q) => (q === 2 ? { t: "grass", h: 5 } : null) });
    ok(roll(s, along(grid, 2)));
    assert.deepEqual(sphere(s), { ...along(grid, 2), z: 5 }, "on top of the step");
    nextTurn(s);
    ok(roll(s, along(grid, 4)));
    assert.deepEqual(sphere(s), { ...along(grid, 4), z: 0 }, "and down the far side");
    const t = yard(grid, { stripe: (q) => (q === 2 ? { t: "grass", h: 10 } : null) });
    refused(t, along(grid, 4), /can't roll up a rise of 10 feet: it goes over barriers up to 5 feet tall/);
    refused(t, along(grid, 2), /rise of 10 feet/);
  });

  test(`${grid}: the sphere jumps a 10-foot pit and lands beyond; a 15-foot one is refused, and so is stopping over the pit`, () => {
    const s = yard(grid, { stripe: (q) => (q === 1 || q === 2 ? { t: "grass", h: -10 } : null) });
    ok(roll(s, along(grid, 3)));
    assert.deepEqual(sphere(s), { ...along(grid, 3), z: 0 }, "across the pit");
    const t = yard(grid, { stripe: (q) => (q >= 1 && q <= 3 ? { t: "grass", h: -10 } : null) });
    refused(t, along(grid, 4), /can't jump a pit more than 10 feet across/);
    const u = yard(grid, { stripe: (q) => (q === 1 || q === 2 ? { t: "grass", h: -10 } : null) });
    refused(u, along(grid, 2), /can't stop over a pit/);
    // A hole in the map (no tile) is a drop: jumped as a pit is.
    const v = yard(grid, { stripe: (q) => (q === 1 || q === 2 ? undefined : null) });
    ok(roll(v, along(grid, 3)));
    // Water is not ground: jumped as a pit is, up to 10 feet.
    const w = yard(grid, { stripe: (q) => (q >= 1 && q <= 3 ? { t: "water", depth: 10 } : null) });
    refused(w, along(grid, 4), /can't jump water more than 10 feet across/);
  });

  test(`${grid}: a wall, a window and a closed door across the way are refused with words that name them; a rail is rolled over, an open door passed`, () => {
    refused(yard(grid, { walls: [{ id: "w", level: "g", ...LINE, kind: "wall" }] }), along(grid, 4), /can't roll through a wall/);
    refused(yard(grid, { walls: [{ id: "w", level: "g", ...LINE, kind: "window" }] }), along(grid, 4), /can't roll through a window/);
    const door = (state) => ({ id: "d", def: "door-wooden", level: "g", at: along(grid, 2), seg: { a: LINE.a, b: LINE.b }, state });
    refused(yard(grid, { objects: [door("closed")] }), along(grid, 4), /can't roll through a closed wooden door/);
    refused(yard(grid, { objects: [door("locked")] }), along(grid, 4), /closed wooden door/);
    const open = yard(grid, { objects: [door("open")] });
    ok(roll(open, along(grid, 4)));
    assert.deepEqual(sphere(open), { ...along(grid, 4), z: 0 });
    const rail = yard(grid, { walls: [{ id: "w", level: "g", ...LINE, kind: "rail" }] });
    ok(roll(rail, along(grid, 4)));
    assert.deepEqual(sphere(rail), { ...along(grid, 4), z: 0 }, "a rail is a low wall: it rolls over it");
    // A secret door not yet found is a wall to the words.
    const secret = yard(grid, { objects: [{ id: "d", def: "secret-door", level: "g", at: along(grid, 2), seg: { a: LINE.a, b: LINE.b }, state: "secret" }] });
    const r = refused(secret, along(grid, 4), /can't roll through a wall/);
    assert.ok(!/door/i.test(r.error), r.error);
  });

  test(`${grid}: rolled into a creature's space it stops there and the creature saves; the events and a note name it`, () => {
    const s = yard(grid, { stripe: (q) => (q === 2 ? { t: "grass", h: 5 } : null) });
    const g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: along(grid, 2) }, DM)).events[0].id];
    Object.assign(g, { hp: 500, maxHp: 500 });
    g.pos.z = 5;
    const r = ok(roll(s, along(grid, 5)));
    assert.deepEqual(sphere(s), { ...along(grid, 2), z: 5 }, "it stopped in the creature's space, on the step");
    assert.equal(r.events.find((e) => e.type === "zoneMoved").met, g.id);
    assert.equal(r.events.filter((e) => e.type === "save" && e.id === g.id).length, 1, "the creature saves");
    const note = r.events.find((e) => e.type === "note" && e.id === g.id);
    assert.ok(note && /Flaming Sphere rolled into .*space and stopped there/.test(note.text), JSON.stringify(note));
    assert.ok(viewEvents(r.events, s, PAT).some((e) => e.type === "note" && e.id === g.id), "a player who sees the creature is told");
    // Beyond a wall the creature is never reached: the wall refuses the roll, and the words do not name it.
    const t = yard(grid, { walls: [{ id: "w", level: "g", ...LINE, kind: "wall" }] });
    const h = t.entities[ok(apply(t, { type: "spawn", monster: "goblin-warrior", at: along(grid, 3), hidden: true }, DM)).events[0].id];
    const e = refused(t, along(grid, 4), /a wall/);
    assert.ok(!e.error.includes(h.name) && !e.error.includes("Goblin"), e.error);
    // In the pit it jumps over, a creature is not met: the sphere passes above it.
    const u = yard(grid, { stripe: (q) => (q === 1 || q === 2 ? { t: "grass", h: -10 } : null) });
    const low = u.entities[ok(apply(u, { type: "spawn", monster: "goblin-warrior", at: along(grid, 1) }, DM)).events[0].id];
    low.pos.z = -10;
    const j = ok(roll(u, along(grid, 3)));
    assert.equal(j.events.find((x) => x.type === "zoneMoved").met, undefined);
    assert.deepEqual(sphere(u), { ...along(grid, 3), z: 0 });
  });

  test(`${grid}: a player's roll into a room the party has not explored is refused in the same words whatever stands there (nothing, a wall, a pit, a rise, water, a closed door); the DM's is judged`, () => {
    // The room is every cell from column 2 east, or (`strip`) only columns 2 and 3, so that the place named is one the party has seen and only the way crosses the room.
    const dark = (s, strip = false) => { s.map.regions.push({ id: "hid", name: "Hid", level: "g", hexes: Object.keys(s.map.levels[0].tiles).filter((k) => { const q = Number(k.split(",")[0]); return q >= 2 && (!strip || q <= 3); }), revealed: false }); return s; };
    const rooms = {
      empty: {},
      wall: { walls: [{ id: "w", level: "g", a: [17.5, -80], b: [17.5, 80], kind: "wall" }] },
      pit: { stripe: (q) => (q >= 3 && q <= 5 ? { t: "grass", h: -10 } : null) },
      rise: { stripe: (q) => (q === 3 ? { t: "grass", h: 10 } : null) },
      water: { stripe: (q) => (q >= 3 && q <= 5 ? { t: "water", depth: 10 } : null) },
      door: { objects: [{ id: "d", def: "door-wooden", level: "g", at: along(grid, 2), seg: { a: LINE.a, b: LINE.b }, state: "closed" }] },
      hole: { stripe: (q) => (q === 3 ? undefined : null) },
    };
    const said = new Set();
    for (const [kind, room] of Object.entries(rooms)) for (const strip of [false, true]) {
      const s = dark(yard(grid, room), strip), before = JSON.stringify(s);
      const r = roll(s, along(grid, 5), PAT);
      assert.ok(!r.ok, `${kind}${strip ? " (strip)" : ""}`);
      said.add(r.error);
      assert.equal(JSON.stringify(s), before, `${kind}: nothing changed`);
      // Short of the room, on ground the party has seen, the same player's roll goes.
      ok(roll(s, along(grid, 1), PAT));
    }
    assert.deepEqual([...said], ["Pick a place the party has seen for Flaming Sphere."], "one answer, whatever is in the room");
    // The DM is not held to what the party has seen; the ground binds the DM all the same.
    refused(dark(yard(grid, rooms.wall)), along(grid, 5), /can't roll through a wall/);
    ok(roll(dark(yard(grid, rooms.empty)), along(grid, 5)));
  });

  test(`${grid}: a refused roll spends no Bonus Action, and the same roll made after the door is opened goes and replays`, () => {
    const s = yard(grid, { objects: [{ id: "d", def: "door-wooden", level: "g", at: along(grid, 2), seg: { a: LINE.a, b: LINE.b }, state: "closed" }] });
    const bonus = s.encounter.budget.bonus;
    refused(s, along(grid, 4), /closed wooden door/);
    assert.equal(s.encounter.budget.bonus, bonus);
    s.map.objects.find((o) => o.id === "d").state = "open";
    const copy = structuredClone(s);
    const a = ok(roll(s, along(grid, 4))), b = ok(roll(copy, along(grid, 4)));
    assert.deepEqual(a.events, b.events, "the same roll from the same game is the same");
    assert.equal(JSON.stringify(s), JSON.stringify(copy));
    assert.equal(s.encounter.budget.bonus, bonus - 1);
    assert.ok(view(s, PAT));
  });
}
