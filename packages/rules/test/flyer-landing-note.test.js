// #1508 (DEBT T252, the lead's ruling V082). A flyer the party sees that comes down straight onto a floor players are not sent (a loft in a room not revealed) lands where the real column has it, as it always did:
// nothing is moved differently. The DM alone is told (`unsentFloorNote`, world.js, asked after each step of a walk beside `sharedSpaceNote`), a manual event with `partial`; players are sent no note and no event
// of it (`viewEvents`). Every game test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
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
