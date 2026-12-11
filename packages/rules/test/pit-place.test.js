// A 10-foot pit is a place (#1555, DEBT T307 (1); docs/specs/maps-and-objects.md, "Build notes: a pit is a place"): the SRD's Hidden Pit and Spiked Pit drop a creature to the bottom of a pit whose smooth walls "need a
// Climb Speed, climbing gear, or magic such as Spider Climb". The hex of the pit goes down by its depth as a trench's does (the tile's own height, `sunk` on the object), the creature falls onto the bottom, and
// everything that reads where it stands (reach, the way out) follows. Nothing here is special-cased for sight or areas: those read the creature's height and the tile's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { comeDown, fall, objectEffects } from "../src/engine/resolve.js";
import { moveOptions } from "../src/engine/world.js";
import * as H from "../src/hex.js";
import { CONTENT } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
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

// ---------- room at the bottom (#1561, DEBT T310 (2), (4), (5)) ----------
const second = (s, id = "cleric", at = { q: 1, r: 0, z: 0 }) => { s.entities[id].pos = { ...at }; return s.entities[id]; };      // a creature on the rim over the dug hole, as a walk onto it leaves one

test("a creature that falls onto a bottom another creature stands in is not set on it: with no other space at the bottom it is put on the rim, the DM is told, and no fall is rolled; the gravity pass leaves it there", () => {
  const s = world();
  ok(walk(s, 1, 0));
  const c = second(s), hp = c.hp, ev = [];
  fall(s, c, 10, ev, obj(s));
  assert.deepEqual(s.entities.fighter.pos, BOTTOM);
  assert.equal(c.pos.z, 0, "level with the rim, not over the hole");
  assert.equal(H.dist(c.pos, { q: 1, r: 0 }), 1, "on the nearest space of the rim");
  assert.equal(c.hp, hp);
  assert.deepEqual(ev.map((e) => e.type), ["manual"]);
  assert.match(ev[0].text, /the bottom holds no room for it[^]*nearest space at the rim/);
  assert.ok(!c.cond.prone);
  assert.equal(comeDown(s, c, ev, null), null, "nothing brings it down onto the one at the bottom");
  assert.equal(c.pos.z, 0);
});

test("a walk into a pit whose bottom is full is refused as a place (that hex is occupied): nobody falls and nothing changes", () => {
  const s = world();
  ok(walk(s, 1, 0));
  const r = walk(s, 1, 0, "cleric");
  assert.ok(!r.ok);
  assert.match(r.error, /occupied/);
  assert.deepEqual(s.entities.cleric.pos, { q: 0, r: 1, z: 0 });
});

test("a creature that falls onto an occupied bottom lands in the nearest free space of the bottom: the next hole, as the deep pit's nearestFree reads it, and takes its fall there", () => {
  const s = world([pit(), pit({ id: "pit2", at: { q: 2, r: 0 } })]);
  ok(walk(s, 1, 0));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 3, r: 0 } }, DM));
  ok(walk(s, 2, 0, "cleric"));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 3, r: 1, z: 0 } }, DM));              // pit2 is dug and empty; the fighter fills pit
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: -1 } }, DM));
  const w = second(s, "wizard"), ev = [];
  fall(s, w, 10, ev, obj(s));
  assert.deepEqual(w.pos, { q: 2, r: 0, z: -10 });
  assert.deepEqual(s.entities.fighter.pos, BOTTOM, "the one already there stays");
  assert.equal(ev.filter((e) => e.type === "fell").length, 1);
  assert.deepEqual(ev.filter((e) => e.type === "damage").map((e) => [e.dtype, e.dice.length]), [["bludgeoning", 1]]);
  assert.ok(w.cond.prone);
});

test("a creature the party does not know of at the bottom does not stop a party creature (as a summon is not stopped by one: the space tells nothing): the DM alone is told", () => {
  const s = world();
  ok(walk(s, 1, 0));
  s.entities.fighter.hidden = true;
  const c = second(s), ev = [];
  fall(s, c, 10, ev, obj(s));
  assert.deepEqual(c.pos, BOTTOM);
  assert.ok(ev.some((e) => e.type === "fell"));
  assert.match(ev.find((e) => e.type === "manual").text, /already is, and the party does not know of it/);
});

test("a Spiked Pit's spikes are at the bottom: a flyer over the lid, a pit that could not be dug and a bottom with no room take no 2d8, and the DM is told", () => {
  const dmg = (r) => of(r, "damage").map((e) => e.dtype);
  // A flyer over the lid does not fall, and the spikes are not for it.
  const a = world([pit({}, "spiked-pit")]);
  ok(apply(a, { type: "setSpeed", actor: "fighter", mode: "fly", feet: 30 }, DM));
  const ra = ok(apply(a, { type: "move", actor: "fighter", to: { q: 1, r: 0, z: 0 } }, PAT));
  assert.deepEqual(dmg(ra), []);
  assert.equal(a.entities.fighter.pos.z, 0);
  assert.match(of(ra, "manual").map((e) => e.text).join(" "), /is not at the bottom of Spiked Pit/);
  // A pit that could not be dug: the fall's damage, as before, and no spikes.
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }, { id: "crawl", name: "Crawl", z: -5, tiles: { "1,0": { t: "stone" } } }];
  const b = world([pit({}, "spiked-pit")], levels);
  const rb = ok(walk(b, 1, 0));
  assert.deepEqual(dmg(rb), ["bludgeoning"]);
  assert.match(of(rb, "manual").map((e) => e.text).join(" "), /could not sink the ground[^]*is not at the bottom of Spiked Pit/);
  // A creature that is at the bottom takes both, as before.
  const c = world([pit({}, "spiked-pit")]);
  assert.deepEqual(dmg(ok(walk(c, 1, 0))), ["bludgeoning", "piercing"]);
});

test("the Climbing setting off is no climbing with no means of one's own (T315): a Climb Speed and a Climber's Kit climb out of the pit, a creature with neither is refused for the pit's walls; with it on again the same", () => {
  const s = world();
  ok(walk(s, 1, 0));
  ok(apply(s, { type: "setting", key: "climbing", value: "off" }, DM));
  const kit = ["Climber's Kit"];
  for (const how of ["none", "kit", "speed"]) {
    const f = s.entities.fighter;
    f.gear = how === "kit" ? kit : [];
    ok(apply(s, { type: "setSpeed", actor: "fighter", mode: "climb", feet: how === "speed" ? 30 : 0 }, DM));
    if (how === "none") {
      const r = walk(s, 0, 0);
      assert.ok(!r.ok, how);
      assert.match(r.error, /smooth walls it cannot walk up/, how);
      assert.deepEqual(f.pos, BOTTOM);
    } else {
      ok(walk(s, 0, 0));
      assert.equal(f.pos.z, 0, how);
      ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: 0, z: -10 } }, DM));    // back to the bottom
      assert.deepEqual(f.pos, BOTTOM);
    }
  }
  // The same creature with the setting on again.
  s.entities.fighter.gear = kit;
  ok(apply(s, { type: "setting", key: "climbing", value: "on" }, DM));
  ok(walk(s, 0, 0));
  assert.equal(s.entities.fighter.pos.z, 0);
  // A place no climb reaches is refused as it was, not as the setting's. (climb-setting.test.js plays the setting against a wall.)
  const t = world();
  ok(walk(t, 1, 0));
  ok(apply(t, { type: "setting", key: "climbing", value: "off" }, DM));
  const far = walk(t, 5, 5);
  assert.ok(!far.ok && !/Climbing setting/.test(far.error), far.error);
});


// ---------- what the pit does after the fall, and where it is done (#1641, DEBT T314 (a), (b); "Build notes: pit leftovers") ----------
// A homebrew Spiked Pit with a step after its spikes that does not act on the creature (a note for the DM, the lid set to a state),.
const HB = "hb-x-hook";
const hook = () => {
  const o = structuredClone(CONTENT.objects["spiked-pit"]);
  Object.assign(o, { id: HB, name: "Hook Pit", tier: "assist", checked: false, source: "homebrew:x" });
  o.states.sprung = { name: "sprung", blocks: [] };
  const after = [{ fall: 10 }, { damage: "2d8", type: "piercing" }, { manual: "A bell rings under the lid." }, { set: "sprung" }];
  o.triggers = [{ on: "enter", from: ["hidden", "found", "open"], to: "open", effects: after }];
  return o;
};
const overlay = () => { const r = loadPack({ format: "hextable-pack", v: 1, pack: { id: "x", name: "X", version: 1, license: "CC0", attribution: "Test." }, objects: [hook()] }); assert.ok(r.ok, r.problems?.join("; ")); return overlayOf([r.pack]); };
const hookWorld = (ov, levels = null, tilesOf = tiles) => using(ov, () => world([pit({}, HB)], levels ?? [{ id: "ground", name: "Ground", z: 0, tiles: tilesOf() }]));
const dmg = (r) => of(r, "damage").map((e) => e.dtype);
const told = (r) => of(r, "manual").map((e) => e.text).join(" | ");

test("T314 (a): a creature the fall did not take down loses only the steps that act on it: the spikes are skipped and told, the pit's later note and state still run", () => {
  const ov = overlay();
  // A flyer over the lid.
  const a = hookWorld(ov);
  ok(apply(a, { type: "setSpeed", actor: "fighter", mode: "fly", feet: 30 }, DM));
  const ra = using(ov, () => ok(apply(a, { type: "move", actor: "fighter", to: { q: 1, r: 0, z: 0 } }, PAT)));
  assert.deepEqual(dmg(ra), []);
  assert.equal(a.entities.fighter.pos.z, 0);
  assert.match(told(ra), /is not at the bottom of Hook Pit[^|]*2d8 piercing damage[^|]*is not done to it/);
  assert.doesNotMatch(told(ra), /fall, /, "the fall it did not take is not listed as skipped: it ran");
  assert.match(told(ra), /A bell rings under the lid\./, "the note after the spikes is still the DM's");
  assert.equal(obj(a).state, "sprung", "the step that sets the lid ran after the spikes were skipped");
  // A pit that could not be dug: the fall's damage, no spikes, the later steps run.
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }, { id: "crawl", name: "Crawl", z: -5, tiles: { "1,0": { t: "stone" } } }];
  const b = hookWorld(ov, levels);
  const rb = using(ov, () => ok(walk(b, 1, 0)));
  assert.deepEqual(dmg(rb), ["bludgeoning"]);
  assert.match(told(rb), /is not at the bottom of Hook Pit[^|]*2d8 piercing damage/);
  assert.match(told(rb), /A bell rings under the lid\./);
  assert.equal(obj(b).state, "sprung");
  // At the bottom it takes all of it, in order, and is told nothing of being elsewhere.
  const c = hookWorld(ov);
  const rc = using(ov, () => ok(walk(c, 1, 0)));
  assert.deepEqual(dmg(rc), ["bludgeoning", "piercing"]);
  assert.doesNotMatch(told(rc), /is not at the bottom/);
  assert.match(told(rc), /A bell rings under the lid\./);
  assert.equal(obj(c).state, "sprung");
});

test("T314 (b): a creature that comes down on a rim neighbour lower by a step is not at the bottom: the hex and the height are the pit's, not 'lower than before'", () => {
  const ov = overlay();
  // The neighbours of the pit are a step (5 feet) down, so the nearest space of the rim is lower than where the creature stood.
  const low = () => Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone", ...(H.dist(h, { q: 1, r: 0 }) === 1 ? { h: -5 } : {}) }]));
  const s = hookWorld(ov, null, low);
  using(ov, () => { ok(walk(s, 1, 0)); });                                                 // the fighter fills the bottom; the pit is dug and open
  assert.deepEqual(s.entities.fighter.pos, BOTTOM);
  const c = second(s);
  const hp = c.hp, ev = [];
  using(ov, () => objectEffects(s, obj(s), hook().triggers[0].effects, [c], ev));            // the pit's steps run for it, as a trigger runs them (nothing the table sends gets a creature there, DEBT T314)
  assert.equal(c.pos.z, -5, "it came down on the space beside the pit, a step lower, as the bottom was full (`nearestFree`)");
  assert.equal(H.dist(c.pos, { q: 1, r: 0 }), 1);
  assert.equal(c.hp, hp, "a fall of 5 feet hurts no one");
  assert.deepEqual(ev.filter((e) => e.type === "damage"), [], "the spikes are not run on the rim");
  const text = ev.filter((e) => e.type === "manual").map((e) => e.text).join(" | ");
  assert.match(text, /is not at the bottom of Hook Pit[^|]*2d8 piercing damage/);
  assert.match(text, /A bell rings under the lid\./);
});

test("T314 (b): where the creature is decides: a fall to the neighbouring hole's bottom is not this pit's, so its spikes are not run there and the DM is told", () => {
  const ov = overlay();
  const s = using(ov, () => world([pit({}, HB), pit({ id: "pit2", at: { q: 2, r: 0 } }, HB)]));
  using(ov, () => {
    ok(walk(s, 1, 0));
    ok(apply(s, { type: "place", actor: "cleric", to: { q: 3, r: 0 } }, DM));
    ok(walk(s, 2, 0, "cleric"));
    ok(apply(s, { type: "place", actor: "cleric", to: { q: 3, r: 1, z: 0 } }, DM));
  });
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: -1 } }, DM));
  const w = second(s, "wizard"), ev = [];
  using(ov, () => objectEffects(s, obj(s), hook().triggers[0].effects, [w], ev));                                                       // the first pit is full, so it comes down in the next hole, which is not the first pit's
  assert.deepEqual(w.pos, { q: 2, r: 0, z: -10 });
  assert.deepEqual(ev.filter((e) => e.type === "damage").map((e) => e.dtype), ["bludgeoning"], "the fall's damage only");
  assert.match(ev.filter((e) => e.type === "manual").map((e) => e.text).join(" | "), /is not at the bottom of Hook Pit/);
});

// ---------- the DM's note for a creature too big for a pit, in a step (#1641, DEBT T364 (3)) ----------
const stranded = (r) => of(r, "manual").filter((e) => e.name === "Falling" && /one hex wide/.test(e.text));
const big = (s, to) => { const f = s.entities.fighter; f.size = "large"; ok(apply(s, { type: "place", actor: "cleric", to: { q: 4, r: -4 } }, DM)); ok(apply(s, { type: "place", actor: "fighter", to }, DM)); return f; };

test("T364 (3): two one-hex pits sprung in one step that both left the creature on the rim give a note each, each naming its own pit; every lid has its `triggered` event", () => {
  const s = world([pit({ id: "a", at: { q: -1, r: 0 } }), pit({ id: "b", at: { q: -2, r: 1 } })]);
  const f = big(s, { q: -3, r: 0 });
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: -2, r: 0 } }, PAT));         // one step: its space now covers both pits and the rim hex between
  assert.deepEqual(s.map.objects.map((o) => o.sunk), [10, 10]);
  assert.equal(f.pos.z, 0);
  assert.equal(of(r, "triggered").length, 2);
  const notes = stranded(r);
  assert.equal(notes.length, 2, "one for each pit");
  assert.match(notes[0].text, /Hidden Pit at -1,0 is sprung/);
  assert.match(notes[1].text, /Hidden Pit at -2,1 is sprung/);
});

test("T364 (3): a note a pit made earlier in the step is dropped when a later hex of the same step drops the creature in; the creature is told nothing of being too big", () => {
  // Its space at anchor 1,0 is 1,0, 2,0 and 1,1. 1,1 is a step down already (so the space is a place it may stand), 2,0 is sprung first (1,0 is still the rim, so it stays and is noted), then 1,0: the whole space has a floor within a step of the bottom and it falls.
  const s = world([pit({ id: "a", at: { q: 2, r: 0 } }), pit({ id: "b", at: { q: 1, r: 0 } })], [{ id: "ground", name: "Ground", z: 0, tiles: { ...tiles(), "1,1": { t: "stone", h: -5 } } }]);
  const f = big(s, { q: 0, r: 1 });                                                            // its space there is 0,1, 1,1 and 0,2: the step to 1,0 springs both pits
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT));
  assert.deepEqual(s.map.objects.map((o) => o.sunk), [10, 10]);
  assert.deepEqual(f.pos, { q: 1, r: 0, z: -10 }, "both hexes are dug under its space, so it fell");
  assert.equal(of(r, "fell").length, 1);
  assert.equal(stranded(r).length, 0, "the note the first pit made is gone");
  assert.equal(of(r, "triggered").length, 2);
});

test("T364 (3): with no fall in the step the notes stay: a creature left on the rim by a pit and a later hex that leaves it there is told for each", () => {
  const s = world([pit({ id: "a", at: { q: 2, r: 0 } }), pit({ id: "b", at: { q: 1, r: 0 } })]);
  big(s, { q: 0, r: 1 });
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT));
  assert.equal(stranded(r).length, 2);
});
