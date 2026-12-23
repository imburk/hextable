// #2095 (rehearsal KT54, findings 2, 3 and 5): a step into a pit that is already open is not told as setting it off; a door forced open from a step to the side of its doorway shows what is behind it
// under the rooms rule; a thing that goes says how many are left.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { gridOf } from "../src/grid.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const of = (r, type) => r.events.filter((e) => e.type === type);
const tiles = () => Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
function world(map) {
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Keep", starts: [{ q: -4, r: 0 }], ...map }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  s.entities.fighter.hp = s.entities.fighter.maxHp = 400;
  return s;
}
const place = (s, id, q, r) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));

// ---------- 2: an open pit ----------
test("the step that springs a pit sets it off; a later step into the open pit is marked `open`, and players are sent the mark", () => {
  const s = world({ levels: [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }, { id: "cellar", name: "Cellars", z: -30, tiles: tiles() }],
    objects: [{ id: "pit", def: "hidden-pit", level: "ground", at: { q: 1, r: 0 }, state: "hidden", fall: 30 }] });
  place(s, "fighter", 0, 0);
  const first = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT));
  assert.equal(of(first, "triggered").length, 1);
  assert.equal(of(first, "triggered")[0].open, undefined, "a covered pit is set off");
  assert.equal(of(first, "fell")[0].feet, 30);
  assert.equal(s.map.objects[0].state, "open");
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0, z: 0 } }, DM));
  s.entities.fighter.cond = {};
  const again = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT));
  assert.equal(of(again, "triggered")[0].open, true);
  const sent = viewEvents(again.events, s, PAT).find((e) => e.type === "triggered");
  assert.equal(sent?.open, true);
  assert.equal(of(again, "fell")[0].feet, 30, "the fall is as before");
});

// ---------- 3: a door forced open ----------
// A walled cell of two hexes, its door on the side of (0,-1) that faces (0,0) on the landing. Every other side of the cell is wall.
function cell(state = "locked") {
  const cellHexes = [{ q: 0, r: -1 }, { q: 1, r: -1 }], keys = cellHexes.map(H.col), at = { q: 0, r: -1 };
  const edge = H.DIRS.findIndex((d) => d[0] === 0 && d[1] === 1);
  const walls = cellHexes.flatMap((h) => H.DIRS.flatMap((d, i) => {
    if (keys.includes(H.col({ q: h.q + d[0], r: h.r + d[1] })) || (H.col(h) === H.col(at) && i === edge)) return [];
    const [a, b] = gridOf({ grid: "hex" }).edgeSegment(h, i);
    return [{ id: `w-${H.col(h)}-${i}`, level: "ground", kind: "wall", a, b }];
  }));
  return world({ levels: [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }], walls,
    regions: [{ id: "cell", name: "Cell", level: "ground", hexes: keys }],
    objects: [{ id: "door", def: "door-wooden", level: "ground", at, edge, state }] });
}
const shownCell = (s) => !!s.map.regions[0].revealed;

test("rooms rule: a door that opens shows the room to one within 5 feet who sees a cell of the doorway, not only to one straight across it", () => {
  // (-1,0) has the cell's wall between it and (0,-1), and is beside (0,0), the doorway's other cell: within 5 ft of the door.
  const s = cell();
  place(s, "fighter", -1, 0);
  assert.equal(shownCell(s), false);
  const r = ok(apply(s, { type: "setObject", object: "door", state: "broken" }, DM));
  assert.equal(shownCell(s), true);
  assert.equal(of(r, "region").length, 1);
});

test("rooms rule: nobody at the door, nothing is shown; a shut door that only changes its lock shows nothing", () => {
  const far = cell();
  place(far, "fighter", -3, 0);
  ok(apply(far, { type: "setObject", object: "door", state: "broken" }, DM));
  assert.equal(shownCell(far), false);
  const shut = cell();
  place(shut, "fighter", -1, 0);
  ok(apply(shut, { type: "setObject", object: "door", state: "closed" }, DM));
  assert.equal(shownCell(shut), false);
});

// ---------- 5: one of two ----------
const sheet = (items) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 }, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, weapons: ["longbow"], items });
function drinker() {
  const s = newGame(7), sh = sheet([{ id: "i1", item: "potion-of-healing" }, { id: "i2", item: "potion-of-healing" }]);
  s.entities.hero = makeEntity(derive(sh).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "Pat" });
  s.entities.hero.sheet = structuredClone(sh);
  return s;
}
const gear = (r) => of(r, "gear")[0];

test("drinking one of two potions says one is left; the last says none", () => {
  const s = drinker();
  assert.equal(gear(ok(apply(s, { type: "use", actor: "hero", item: "i1" }, PAT))).left, 1);
  const last = gear(ok(apply(s, { type: "use", actor: "hero", item: "i2" }, PAT)));
  assert.equal(last.taken, true);
  assert.equal("left" in last, false);
});

test("the DM taking one of two, a sheet item or a name in the gear, says how many are left", () => {
  const s = drinker();
  assert.equal(gear(ok(apply(s, { type: "give", actor: "hero", item: "i1", take: true }, DM))).left, 1);
  ok(apply(s, { type: "give", actor: "hero", item: "Rope" }, DM));
  ok(apply(s, { type: "give", actor: "hero", item: "Rope" }, DM));
  assert.equal(gear(ok(apply(s, { type: "give", actor: "hero", item: "rope", take: true }, DM))).left, 1);
  assert.equal("left" in gear(ok(apply(s, { type: "give", actor: "hero", item: "rope", take: true }, DM))), false);
});

test("a use that spends one of a counted name says how many are left", () => {
  const s = world({ levels: [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }],
    objects: [{ id: "pit", def: "hidden-pit", level: "ground", at: { q: 1, r: 0 }, state: "found" }] });
  place(s, "fighter", 0, 0);
  s.entities.fighter.gear = ["Iron Spikes (10)"];
  assert.equal(gear(ok(apply(s, { type: "use", actor: "fighter", object: "pit", verb: "wedge" }, PAT))).left, 9);
});
