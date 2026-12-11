// A Large creature and a pit (#1622, DEBT T310 (3); docs/specs/maps-and-objects.md, "Build notes: a Large creature and a pit"): the engine's pit is the one hex it was placed on, so a creature whose space covers
// more than a hex falls in only when its whole footprint has floor at the bottom. One too big for it springs the pit and stays where it is, and the DM is told; a creature that fits (a Medium one, a Large one over
// a hole of three hexes) falls as before, to the bottom under its own footprint.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { comeDown, fall } from "../src/engine/resolve.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { footprint } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const tiles = () => Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
const pit = (at = { q: 1, r: 0 }, id = "pit") => ({ id, def: "hidden-pit", level: "ground", at, state: "hidden" });
const of = (r, type) => r.events.filter((e) => e.type === type);
const manuals = (r) => r.events.filter((e) => e.type === "manual" && e.name === "Falling");

function world(objects = [pit()], low = [], size = "large") {
  const s = newGame(8);
  const t = tiles();
  for (const k of low) t[k] = { t: "stone", h: -10 };
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pit", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: t }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  s.entities.fighter.hp = s.entities.fighter.maxHp = 400;
  s.entities.fighter.size = size;
  return s;
}
const fighter = (s) => s.entities.fighter;
const tile = (s, k = "1,0") => s.map.levels[0].tiles[k];

test("a Large creature whose anchor is on the pit's hex does not fall: the pit is sprung and dug, it stays on the rim unhurt, and the DM is told", () => {
  const s = world();
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 2, r: 0 } }, DM));
  const hp = fighter(s).hp;
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT));
  assert.deepEqual(fighter(s).pos, { q: 1, r: 0, z: 0 }, "still at the height of the rim, with its anchor over the hole");
  assert.equal(s.map.objects[0].state, "open");
  assert.equal(tile(s).h, -10, "the pit is dug as for anyone");
  assert.equal(of(r, "fell").length, 0);
  assert.equal(of(r, "damage").length, 0);
  assert.equal(fighter(s).hp, hp);
  assert.ok(!fighter(s).cond.prone);
  assert.equal(manuals(r).length, 1);
  assert.equal(manuals(r)[0].partial, true);
  assert.match(manuals(r)[0].text, /one hex wide/);
  assert.equal(comeDown(s, fighter(s), [], null), null, "the gravity pass does not drop it down a hole it only straddles");
});

test("a Large creature whose anchor is off the pit but whose space covers it does not fall either, and the DM is told (it was a plain note before)", () => {
  const s = world();
  const hp = fighter(s).hp;
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT));
  assert.ok(footprint(fighter(s)).some((f) => f.q === 1 && f.r === 0), "the pit's hex is under its space");
  assert.equal(fighter(s).pos.z, 0);
  assert.equal(s.map.objects[0].state, "open");
  assert.equal(tile(s).h, -10);
  assert.equal(fighter(s).hp, hp);
  assert.equal(manuals(r).length, 1);
  assert.match(manuals(r)[0].text, /fills 3 hexes/);
});

test("a Large creature that straddles a dug pit walks away from it", () => {
  const s = world();
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 2, r: 0 } }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT));
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 3, r: 0 } }, PAT));
  assert.equal(fighter(s).pos.z, 0);
  assert.equal(fighter(s).pos.q, 3);
});

test("a Large creature whose whole footprint is over a hole three hexes wide falls to the bottom under its own footprint, once, with no note of its being too big", () => {
  // Hexes 1,0 and 2,0 and 1,1 are the footprint of a Large creature anchored at 1,0: two are dug already (the anchor's own is one of them), the third, 2,0, is the closed pit it springs.
  const s = world([pit({ q: 2, r: 0 })], ["1,0", "1,1"]);
  fighter(s).pos = { q: 1, r: 0, z: 0 };
  const ev = [];
  fall(s, fighter(s), 10, ev, s.map.objects[0]);
  assert.deepEqual(fighter(s).pos, { q: 1, r: 0, z: -10 });
  assert.equal(tile(s, "2,0").h, -10, "the pit's own hex is dug");
  assert.equal(s.map.objects[0].sunk, 10);
  assert.equal(ev.filter((e) => e.type === "fell").length, 1);
  assert.equal(ev.filter((e) => e.type === "damage").length, 1);
  assert.ok(fighter(s).cond.prone);
  assert.ok(!ev.some((e) => e.type === "manual" && /one hex wide/.test(e.text)));
});

test("a Large creature over a pit with one of its other hexes on the rim stays up, though two hexes are dug", () => {
  const s = world([pit({ q: 1, r: 0 })], ["2,0"]);
  fighter(s).pos = { q: 1, r: 0, z: 0 };
  const ev = [];
  fall(s, fighter(s), 10, ev, s.map.objects[0]);
  assert.equal(fighter(s).pos.z, 0);
  assert.equal(s.map.objects[0].sunk, 10, "the pit is dug");
  assert.equal(ev.filter((e) => e.type === "fell").length, 0);
  assert.equal(ev.filter((e) => e.type === "manual").length, 1);
});

test("a Medium creature falls as before: to the bottom of the pit, 1d6, Prone", () => {
  const s = world([pit()], [], "medium");
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT));
  assert.deepEqual(fighter(s).pos, { q: 1, r: 0, z: -10 });
  assert.equal(of(r, "fell").length, 1);
  assert.equal(of(r, "damage").length, 1);
  assert.ok(fighter(s).cond.prone);
  assert.equal(manuals(r).length, 0);
});

test("the bottom's room is read for the whole footprint: a Large creature falling in beside another Large one at the bottom lands where all three of its hexes are free", () => {
  // The hole: the other creature's space (anchor 1,0: 1,0 2,0 1,1) and, beside it, a second Large space (anchor 3,0: 3,0 4,0 3,1) and 2,1, which the falling creature (anchor 2,0: 2,0 3,0 2,1) also covers.
  const s = world([pit({ q: 2, r: 0 })], ["1,0", "1,1", "2,1", "3,0", "4,0", "3,1"]);
  const other = s.entities.cleric;
  other.size = "large";
  other.pos = { q: 1, r: 0, z: -10 };
  fighter(s).pos = { q: 2, r: 0, z: 0 };
  const ev = [];
  fall(s, fighter(s), 10, ev, s.map.objects[0]);
  assert.deepEqual(fighter(s).pos, { q: 3, r: 0, z: -10 }, "the nearest anchor whose whole footprint is free");
  const mine = footprint(fighter(s)), theirs = footprint(other);
  assert.ok(!mine.some((a) => theirs.some((b) => a.q === b.q && a.r === b.r)), "no hex of the two is shared");
  assert.equal(ev.filter((e) => e.type === "fell").length, 1);
});

test("with no whole space free at the bottom the DM is told and the creature is not dropped on the one there", () => {
  const s = world([pit({ q: 2, r: 0 })], ["1,0", "1,1", "2,1", "3,0"]);
  const other = s.entities.cleric;
  other.size = "large";
  other.pos = { q: 1, r: 0, z: -10 };
  fighter(s).pos = { q: 2, r: 0, z: 0 };
  const ev = [];
  fall(s, fighter(s), 10, ev, s.map.objects[0]);
  assert.ok(fighter(s).pos.z === 0, "it did not come down");
  assert.equal(ev.filter((e) => e.type === "fell").length, 0);
  assert.match(ev.find((e) => e.type === "manual").text, /holds no room/);
});
