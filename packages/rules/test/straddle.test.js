// A creature of several hexes at the edge of any hole (DEBT T364 (1), (3); docs/specs/maps-and-objects.md, "Build notes: a Large creature at the edge of any hole"): held up by the floor under its other hexes whether
// the hole is a dug pit, a lowered tile or a gap in an upper level; it leaps and sets plates off from that floor; a wide pit laid as several hexes tells the DM for each pit sprung (#1641: it was once for a step).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { comeDown, fall } from "../src/engine/resolve.js";
import { plates } from "../src/engine/movement.js";
import { holdFloor, standing, straddles } from "../src/engine/world.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const pit = (at, id) => ({ id, def: "hidden-pit", level: "ground", at, state: "hidden" });
const manuals = (r) => r.events.filter((e) => e.type === "manual" && e.name === "Falling");

// A floor of stone in a disc; `low` are the tiles lowered 10 feet; `upper` makes a second level 20 feet up with those tiles missing (a gap) over a disc.
function world({ objects = [], low = [], size = "large", gap = null } = {}) {
  const s = newGame(8);
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  for (const k of low) ground[k] = { t: "stone", h: -10 };
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: ground }];
  if (gap) levels.push({ id: "upper", name: "Upper", z: 20, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 3).map((h) => [H.col(h), { t: "stone" }]).filter(([k]) => k !== gap)) });
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Edge", starts: [{ q: -4, r: 0 }], levels, objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  s.entities.fighter.hp = s.entities.fighter.maxHp = 400;
  s.entities.fighter.size = size;
  return s;
}
const fighter = (s) => s.entities.fighter;

test("a Large creature with its anchor over a lowered tile and its other hexes on the floor is held up: it does not fall", () => {
  const s = world({ low: ["1,0"] });
  fighter(s).pos = { q: 1, r: 0, z: 0 };                      // its space: 1,0 (lowered), 2,0 and 1,1 (floor)
  assert.ok(straddles(s, fighter(s)));
  assert.equal(comeDown(s, fighter(s), [], null), null);
  assert.deepEqual(fighter(s).pos, { q: 1, r: 0, z: 0 });
  // Through an action too: the DM places it there and nothing drops it.
  const hp = fighter(s).hp;
  const r = ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: 0, z: 0 } }, DM));
  assert.equal(r.events.filter((e) => e.type === "fell").length, 0);
  assert.equal(fighter(s).pos.z, 0);
  assert.equal(fighter(s).hp, hp);
});

test("a Large creature with no floor under any hex falls", () => {
  const t = world({ low: ["1,0", "2,0", "1,1"] });           // all three hexes of the space are over the hole
  fighter(t).pos = { q: 1, r: 0, z: 0 };
  assert.ok(!straddles(t, fighter(t)));
  const fell = comeDown(t, fighter(t), [], null);
  assert.ok(fell && fell.feet === 10, "it falls");
  assert.equal(fighter(t).pos.z, -10);
});

test("a floor a step under the creature's height does not hold it: a Large creature that cannot fly, 5 feet up over flat ground, falls", () => {
  const s = world();
  assert.ok(!(fighter(s).speeds?.fly > 0));
  fighter(s).pos = { q: 1, r: 0, z: 5 };                      // every hex of its space has floor at 0
  assert.ok(!straddles(s, fighter(s)));
  assert.equal(holdFloor(s, fighter(s)), null);
  const fell = comeDown(s, fighter(s), [], null);
  assert.ok(fell && fell.feet === 5, "it is not held in the air");
  assert.equal(fighter(s).pos.z, 0);
});

test("a Large flyer hovering 5 feet over a plate under one of its other hexes does not set it off", () => {
  const plate = { id: "plate", def: "fire-casting-statue", level: "ground", at: { q: 2, r: 0 }, state: "found" };
  const s = world({ objects: [plate] });
  fighter(s).speeds = { ...fighter(s).speeds, fly: 30 };
  fighter(s).pos = { q: 1, r: 0, z: 5 };
  const ev = [];
  plates(s, fighter(s), ev);
  assert.equal(ev.filter((e) => e.type === "triggered").length, 0);
  assert.equal(s.map.objects[0].state, "found");
});

test("a Medium creature over the same hole falls as before", () => {
  const s = world({ low: ["1,0"], size: "medium" });
  fighter(s).pos = { q: 1, r: 0, z: 0 };
  assert.ok(!straddles(s, fighter(s)));
  const fell = comeDown(s, fighter(s), [], null);
  assert.ok(fell && fell.feet === 10);
  assert.equal(fighter(s).pos.z, -10);
});

test("a Large creature on an upper level over a gap in it stands on the floor of its other hexes; with the hole under every hex it falls", () => {
  const s = world({ gap: "1,0" });
  fighter(s).pos = { q: 1, r: 0, z: 20 };
  assert.ok(straddles(s, fighter(s)));
  assert.equal(standing(s, fighter(s)).level.id, "upper");
  assert.equal(comeDown(s, fighter(s), [], null), null);
  assert.equal(fighter(s).pos.z, 20);
  const t = world({ gap: "1,0" });
  fighter(t).pos = { q: 3, r: 0, z: 20 };                      // 3,0 is the edge of the upper level: its other hexes (4,0 and 3,1) have no floor at 20
  assert.ok(!straddles(t, fighter(t)));
});

test("a Large creature that straddles a hole leaps from the floor it stands on", () => {
  const s = world({ low: ["1,0"] });
  fighter(s).pos = { q: 1, r: 0, z: 0 };
  const r = ok(apply(s, { type: "leap", actor: "fighter", to: { q: -1, r: 0 } }, PAT));
  assert.deepEqual(fighter(s).pos, { q: -1, r: 0, z: 0 });
  assert.ok(r.events.length > 0);
});

test("a plate under one of a straddler's other hexes goes off at the start of its turn", () => {
  const plate = { id: "plate", def: "fire-casting-statue", level: "ground", at: { q: 2, r: 0 }, state: "found" };
  const s = world({ low: ["1,0"], objects: [plate] });
  fighter(s).pos = { q: 1, r: 0, z: 0 };
  const ev = [];
  plates(s, fighter(s), ev);
  assert.equal(ev.filter((e) => e.type === "triggered").length, 1);
  assert.equal(s.map.objects[0].state, "pressed");
});

test("a wide pit too small for the creature sprung hex by hex gives the DM a note for each pit sprung (#1641; it was one, from the last hex)", () => {
  const s = world({ objects: [pit({ q: -1, r: 0 }, "a"), pit({ q: -2, r: 1 }, "b")] });
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM));
  const hp = fighter(s).hp;
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: -2, r: 0 } }, PAT));   // one step: its space now covers both pits, and the rim hex -2,0 between
  assert.deepEqual(s.map.objects.map((o) => o.sunk), [10, 10], "both are sprung and dug");
  assert.equal(fighter(s).pos.z, 0);
  assert.equal(fighter(s).hp, hp);
  assert.equal(manuals(r).length, 2, "a note for each pit sprung, each naming its hex");
  assert.match(manuals(r)[0].text, /at -1,0 is sprung[^]*fills 3 hexes/);
  assert.match(manuals(r)[1].text, /at -2,1 is sprung[^]*fills 3 hexes/);
});

test("a hex of the pit the creature already stood over does not go off again: the DM is still told, once", () => {
  // Pit b's hex (-2,1) is under the space it moves from (anchor -3,1), so the step does not spring it; only pit a does, and the creature is stranded on the rim.
  const s = world({ objects: [pit({ q: -1, r: 0 }, "a"), pit({ q: -2, r: 1 }, "b")] });
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 1 } }, DM));
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: -2, r: 0 } }, PAT));
  assert.deepEqual(s.map.objects.map((o) => o.sunk), [10, undefined], "only a is sprung");
  assert.equal(fighter(s).pos.z, 0);
  assert.equal(manuals(r).length, 1);
});
