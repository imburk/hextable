// A 10-foot pit is a place (#1555, DEBT T307 (1); docs/specs/maps-and-objects.md, "Build notes: a pit is a place"): the SRD's Hidden Pit and Spiked Pit drop a creature to the bottom of a pit whose smooth walls "need a
// Climb Speed, climbing gear, or magic such as Spider Climb". The hex of the pit goes down by its depth as a trench's does (the tile's own height, `sunk` on the object), the creature falls onto the bottom, and
// everything that reads where it stands (reach, the way out) follows. Nothing here is special-cased for sight or areas: those read the creature's height and the tile's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { fall } from "../src/engine/resolve.js";
import { moveOptions } from "../src/engine/world.js";
import * as H from "../src/hex.js";
import { newMap, lintMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { apart } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const tiles = () => Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
const pit = (more = {}, def = "hidden-pit") => ({ id: "pit", def, level: "ground", at: { q: 1, r: 0 }, state: "hidden", ...more });
const of = (r, type) => r.events.filter((e) => e.type === type);

// A stone floor with the pit at 1,0, the fighter (Pat's, with hit points to spare) at -2,0 and the cleric at -1,1.
function world(objects = [pit()], levels = null) {
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pit", starts: [{ q: -4, r: 0 }], levels: levels ?? [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 1 } }, DM));
  for (const id of ["fighter", "cleric"]) s.entities[id].hp = s.entities[id].maxHp = 400;
  return s;
}
const walk = (s, q, r, actor = "fighter") => apply(s, { type: "move", actor, to: { q, r } }, actor === "fighter" ? PAT : DM);
const tile = (s, k = "1,0") => s.map.levels[0].tiles[k];
const obj = (s) => s.map.objects.find((o) => o.id === "pit");
const BOTTOM = { q: 1, r: 0, z: -10 };

test("a creature that steps on the lid falls to the bottom: the hex goes down 10 feet, it takes 1d6 and lands Prone, and the lid stays open", () => {
  const s = world();
  assert.equal(tile(s).h, undefined);
  const r = ok(walk(s, 1, 0));
  assert.deepEqual(s.entities.fighter.pos, BOTTOM);
  assert.equal(tile(s).h, -10, "the pit's own ground is the tile's height, as a trench's is");
  assert.equal(obj(s).state, "open");
  assert.equal(obj(s).sunk, 10);
  assert.equal(of(r, "fell")[0].feet, 10);
  assert.deepEqual(of(r, "damage").map((e) => [e.dtype, e.dice.length, e.dice[0].sides]), [["bludgeoning", 1, 6]]);
  assert.ok(s.entities.fighter.cond.prone);
  assert.equal(tile(s, "0,0").h, undefined, "no other hex went down");
});

test("a Spiked Pit puts the 2d8 Piercing after the fall, and the creature is at the bottom as well", () => {
  const s = world([pit({}, "spiked-pit")]);
  const r = ok(walk(s, 1, 0));
  assert.deepEqual(of(r, "damage").map((e) => [e.dtype, e.dice.length, e.dice[0].sides]), [["bludgeoning", 1, 6], ["piercing", 2, 8]]);
  assert.deepEqual(s.entities.fighter.pos, BOTTOM);
});

test("reach follows from where it stands: a creature on the rim and one at the bottom are two cells apart, not one", () => {
  const s = world();
  ok(walk(s, 1, 0));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 0 } }, DM));
  assert.equal(apart(s, s.entities.cleric, s.entities.fighter), 2, "10 feet of height between them: out of a 5-foot reach");
});

test("the smooth walls: with no Climb Speed, climbing gear or magic the creature cannot walk out, and the refusal says why; nothing changes", () => {
  const s = world();
  ok(walk(s, 1, 0));
  const before = JSON.stringify(s.entities.fighter.pos);
  for (const to of [[0, 0], [2, 0], [1, -1]]) {
    const r = walk(s, ...to);
    assert.ok(!r.ok);
    assert.match(r.error, /bottom of a pit whose smooth walls it cannot walk up: it needs a Climb Speed, climbing gear or magic/);
  }
  assert.equal(JSON.stringify(s.entities.fighter.pos), before);
  const far = walk(s, 5, 5);
  assert.ok(!far.ok, "a place no way reaches is refused as it always was");
});

test("a Climb Speed climbs out; so do a Climber's Kit and flying; the DM can always move a creature out (a rope lowered from above)", () => {
  // A Climb Speed of its own (the DM's setSpeed).
  const a = world();
  ok(walk(a, 1, 0));
  ok(apply(a, { type: "setSpeed", actor: "fighter", mode: "climb", feet: 30 }, DM));
  ok(walk(a, 0, 0));
  assert.deepEqual(a.entities.fighter.pos, { q: 0, r: 0, z: 0 });
  // A Climber's Kit it carries (the SRD's climbing gear), in any case and with a price after it; other gear is not read.
  const b = world();
  ok(walk(b, 1, 0));
  b.entities.fighter.gear = ["Rope", "Iron Spikes (10)"];
  assert.ok(!walk(b, 0, 0).ok, "a rope is nothing the engine reads: the DM's");
  b.entities.fighter.gear = ["Rope", "climber’s kit"];
  ok(walk(b, 0, 0));
  assert.equal(b.entities.fighter.pos.z, 0);
  // Flying is not walking up the wall.
  const c = world();
  ok(walk(c, 1, 0));
  ok(apply(c, { type: "setSpeed", actor: "fighter", mode: "fly", feet: 30 }, DM));
  c.entities.fighter.cond = {};
  ok(walk(c, 0, 0));
  assert.equal(c.entities.fighter.pos.z, 0);
  // The DM places it where it should be.
  const d = world();
  ok(walk(d, 1, 0));
  ok(apply(d, { type: "place", actor: "fighter", to: { q: 0, r: 0, z: 0 } }, DM));
  assert.deepEqual(d.entities.fighter.pos, { q: 0, r: 0, z: 0 });
});

test("Spider Climb lends the Climb Speed: the creature climbs out of the pit while it lasts", () => {
  const s = world();
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -2, r: 1 } }, DM));
  Object.assign(s.entities.wizard, { slots: { 2: 3 }, slotsMax: { 2: 3 } });
  s.entities.wizard.spells.push("spider-climb");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "spider-climb", slot: 2, targets: ["fighter"] }, DM));
  ok(walk(s, 1, 0));
  ok(walk(s, 0, 0));
  assert.equal(s.entities.fighter.pos.z, 0);
  ok(walk(s, 1, 0));
  ok(apply(s, { type: "advanceTime", minutes: 61 }, DM));
  assert.ok(!walk(s, 0, 0).ok, "the spell is over: the walls are smooth again");
});

test("a creature that climbs out and walks back onto the open pit falls in as it did onto the lid, and the pit is not dug twice", () => {
  const s = world([pit({ state: "found" }, "spiked-pit")]);
  s.entities.fighter.gear = ["Climber's Kit"];
  ok(walk(s, 1, 0));
  ok(walk(s, 0, 0));
  const r = ok(walk(s, 1, 0));
  assert.deepEqual(s.entities.fighter.pos, BOTTOM);
  assert.equal(of(r, "fell").length, 1);
  assert.equal(of(r, "damage").filter((e) => e.dtype === "bludgeoning").length, 1);
  assert.equal(of(r, "mapEdit").length, 0, "the hole was made the first time");
  assert.equal(tile(s).h, -10, "and is still 10 feet deep, not 20");
});

test("a creature already at the bottom is not dropped again; the next creature to step on the open lid is refused while the hex is taken", () => {
  const s = world();
  ok(walk(s, 1, 0));
  const hp = s.entities.fighter.hp, ev = [];
  fall(s, s.entities.fighter, 10, ev, obj(s));
  assert.deepEqual(ev, []);
  assert.equal(s.entities.fighter.hp, hp);
  assert.deepEqual(s.entities.fighter.pos, BOTTOM);
  const r = walk(s, 1, 0, "cleric");
  assert.ok(!r.ok, "the hex is occupied");
});

test("the next creature falls into the pit once the first has climbed out: the lid stays open", () => {
  const s = world();
  s.entities.fighter.gear = ["Climber's Kit"];
  ok(walk(s, 1, 0));
  ok(walk(s, 0, 0));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 2, r: 0 } }, DM));
  const r = ok(walk(s, 1, 0, "cleric"));
  assert.deepEqual(s.entities.cleric.pos, BOTTOM);
  assert.equal(of(r, "fell")[0].feet, 10);
});

test("a creature that can walk to the edge but flies over the pit does not fall in, and the pit is not dug", () => {
  const s = world();
  ok(apply(s, { type: "setSpeed", actor: "fighter", mode: "fly", feet: 30 }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0, z: 0 } }, PAT));
  assert.equal(s.entities.fighter.pos.z, 0);
  assert.equal(obj(s).sunk, undefined);
  assert.equal(tile(s).h, undefined);
});

test("a pit that cannot be dug (a floor of another level 5 feet under it) leaves the creature where it is with the fall's damage, and tells the DM", () => {
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }, { id: "crawl", name: "Crawl", z: -5, tiles: { "1,0": { t: "stone" } } }];
  const s = world([pit()], levels);
  const r = ok(walk(s, 1, 0));
  assert.equal(obj(s).sunk, undefined);
  assert.equal(tile(s).h, undefined);
  assert.equal(of(r, "fell")[0].feet, 10);
  assert.match(of(r, "manual").map((e) => e.text).join(" "), /could not sink the ground there \(a floor of another level lies within the depth under it\)/);
  assert.equal(s.entities.fighter.pos.z, 0);
});

test("a deeper pit with a floor below is as it was (deep-pits.test.js), and the map with a dug pit still lints", () => {
  const s = world();
  ok(walk(s, 1, 0));
  assert.deepEqual(lintMap(s.map), []);
  const t = world([pit({ fall: 30 })], [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles() }]);
  ok(walk(t, 1, 0));
  assert.deepEqual(t.entities.fighter.pos, { q: 1, r: 0, z: -30 });
  assert.equal(obj(t).sunk, undefined, "a pit with a floor below is not dug");
});

test("the ways out are laid out as they were for anyone not in a pit", () => {
  const s = world();
  const f = s.entities.fighter;
  const before = [...moveOptions(s, f).keys()].length;
  ok(walk(s, 1, 0));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0, z: 0 } }, DM));
  assert.ok([...moveOptions(s, f).keys()].length > 0 && before > 0);
});
