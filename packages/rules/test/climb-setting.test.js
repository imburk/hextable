// The table's Climbing setting off means "no climbing without a means of one's own" (lead ruling on DEBT T315, docs/specs/maps-and-objects.md, "Build notes: a pit is a place"):
// a Climb Speed climbs as with the setting on, a Climber's Kit climbs out of a pit and no other face, and a creature with neither is refused, with the reason.
// And a Climber's Kit is read by its id, not by one spelling of its name (DEBT T310 (6)).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { climbingGear } from "../src/engine/world.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const BOTTOM = { q: 1, r: 0, z: -10 };
const RIM = { q: 0, r: 0, z: 0 }, FOOT = { q: 2, r: 0, z: 0 }, LEDGE = { q: 3, r: 0, z: 10 };

// Stone floor, a pit at 1,0 (already sprung: the fighter is put at its bottom when asked), a ledge 10 feet up at 3,0, the fighter (Pat's) at the foot of it.
function world({ climbing = "off", gear = [], climb = 0, inPit = false } = {}) {
  const s = newGame(8);
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  delete ground["3,0"];
  const pit = { id: "pit", def: "hidden-pit", level: "ground", at: { q: 1, r: 0 }, state: "hidden" };
  ok(apply(s, { type: "loadMap", map: newMap({ id: "c", name: "Climb", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }, { id: "ledge", name: "Ledge", z: 10, tiles: { "3,0": { t: "stone" } } }], objects: [pit] }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  for (const id of Object.keys(s.entities)) if (id !== "fighter") delete s.entities[id];
  const f = s.entities.fighter;
  f.hp = f.maxHp = 400;
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: -1 } }, DM));
  if (inPit) { ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT)); assert.deepEqual(f.pos, BOTTOM); }
  else ok(apply(s, { type: "place", actor: "fighter", to: { q: 2, r: 0 } }, DM));
  f.gear = gear;
  if (climb) ok(apply(s, { type: "setSpeed", actor: "fighter", mode: "climb", feet: climb }, DM));
  ok(apply(s, { type: "setting", key: "climbing", value: climbing }, DM));
  return s;
}
const go = (s, to) => apply(s, { type: "move", actor: "fighter", to: { q: to.q, r: to.r } }, PAT);
const SETTING = /does not allow climbing faces too high to step up/, PIT = /smooth walls it cannot walk up/;

test("the setting off, with a Climb Speed: a wall is climbed and so is the way out of a pit, as with the setting on", () => {
  const wall = world({ climb: 30 });
  ok(go(wall, LEDGE));
  assert.deepEqual(wall.entities.fighter.pos, LEDGE);
  const pit = world({ climb: 30, inPit: true });
  ok(go(pit, RIM));
  assert.deepEqual(pit.entities.fighter.pos, RIM);
});

test("the setting off, with a Climber's Kit: the way out of a pit is climbed, a plain wall is not, and the refusal says why", () => {
  const pit = world({ gear: ["Climber's Kit"], inPit: true });
  ok(go(pit, RIM));
  assert.deepEqual(pit.entities.fighter.pos, RIM);
  const wall = world({ gear: ["Climber's Kit"] });
  const r = go(wall, LEDGE);
  assert.ok(!r.ok);
  assert.match(r.error, SETTING);
  assert.deepEqual(wall.entities.fighter.pos, FOOT, "a refused move changes nothing");
  // The same kit takes the wall with the setting on.
  ok(apply(wall, { type: "setting", key: "climbing", value: "on" }, DM));
  ok(go(wall, LEDGE));
  assert.deepEqual(wall.entities.fighter.pos, LEDGE);
});

test("the setting off, with neither: a wall and the way out of a pit are both refused, each with its reason, and nothing moves", () => {
  const wall = world();
  const r = go(wall, LEDGE);
  assert.ok(!r.ok);
  assert.match(r.error, SETTING);
  assert.deepEqual(wall.entities.fighter.pos, FOOT);
  const pit = world({ inPit: true });
  const p = go(pit, RIM);
  assert.ok(!p.ok);
  assert.match(p.error, PIT, "the pit's own refusal names the way out: a Climb Speed, gear or magic");
  assert.deepEqual(pit.entities.fighter.pos, BOTTOM);
  // A place no climb reaches is refused as it always was, not as the setting's.
  const far = go(world(), { q: 5, r: 5 });
  assert.ok(!far.ok && !SETTING.test(far.error), far.error);
});

test("the setting on plays as before: a creature with no means climbs a wall, and is held in a pit by the smooth walls", () => {
  const wall = world({ climbing: "on" });
  ok(go(wall, LEDGE));
  assert.deepEqual(wall.entities.fighter.pos, LEDGE);
  const pit = world({ climbing: "on", inPit: true });
  const p = go(pit, RIM);
  assert.ok(!p.ok);
  assert.match(p.error, PIT);
});

test("a Climber's Kit is read by its id: the case, the apostrophe, a count and a plural do not matter; the name as the SRD prints it still counts; other gear does not", () => {
  for (const g of ["Climber's Kit", "Climber’s Kit", "climbers kit", "CLIMBERS-KIT", "climbers_kit", "Climber's Kit (2)", "2 Climbers Kits", "Climber's Kit x3", "Climber's Kit, worn", "  Climber's Kit  "]) {
    assert.ok(climbingGear({ gear: ["Rope", g] }), g);
  }
  for (const g of ["Climber's Kitten", "Climbing Rope", "Healer's Kit", "Kit", "Climber"]) assert.ok(!climbingGear({ gear: [g] }), g);
  assert.ok(!climbingGear({}) && !climbingGear({ gear: [] }));
  assert.ok(climbingGear({ gear: [], sheet: { items: [{ item: "climbers-kit", id: "i1" }] } }), "a pack item of that id on a built sheet");
  assert.ok(!climbingGear({ gear: [], sheet: { items: [{ item: "bag-of-holding", id: "i1" }] } }));
  // A kit written some other way gets the fighter out of the pit, in play.
  const s = world({ gear: ["2 Climbers Kits"], inPit: true });
  ok(go(s, RIM));
  assert.deepEqual(s.entities.fighter.pos, RIM);
});

test("the setting off, a Climber's Kit climbs the pit's own wall to its rim and no taller face beside the bottom; with no kit and the place only a face reaches, the setting's words, not the pit's", () => {
  // A ledge 20 feet over the pit's bottom (10 over the rim) at 0,0 next to it: the rim of the pit is 10 feet up.
  const mk = (gear, climbing) => {
    const s = world({ gear, inPit: true, climbing });
    s.map.levels.push({ id: "tall", name: "Tall", z: 10, tiles: { "0,-1": { t: "stone" } } });
    delete s.map.levels[0].tiles["0,-1"];
    return s;
  };
  const tall = { q: 0, r: -1 };
  const kit = mk(["Climber's Kit"], "off");
  const r = go(kit, tall);
  assert.ok(!r.ok);
  assert.match(r.error, SETTING, "the kit holder is told the setting's words, not that it lacks gear");
  assert.doesNotMatch(r.error, PIT);
  assert.deepEqual(kit.entities.fighter.pos, BOTTOM);
  ok(go(kit, RIM));                                                // the rim itself is climbed
  assert.deepEqual(kit.entities.fighter.pos, RIM);
  // With the setting on the same kit climbs the tall face from the bottom.
  const on = mk(["Climber's Kit"], "on");
  ok(go(on, tall));
  assert.deepEqual(on.entities.fighter.pos, { ...tall, z: 10 });
});
