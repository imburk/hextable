// #2072 (KT52 finding 1): a map with a backdrop stands in the open, and players are sent the outside of every building on it as scenery (view-map.js `shellOf`, the outer shell): a column's own
// top (a tower over a roof, a roof over air), not only a building beside a tile they were sent. A lawn the party stands on, a gatehouse beside it, a yard nobody has been shown, and across the yard
// a keep with a tower whose only floors are above the ground. The same script runs in two worlds that differ only in what is inside the keep: the layout of its rooms, a door in its outer wall,
// a secret door, a creature. Every player must be sent the same bytes in both, and each is sent the keep's outside (the twin would otherwise prove nothing).
// Tried without its guard: taking the walls of every level of a column (not only its lowest at or above the ground) fails the room layout case (the windows of the storey under the roof), and a door
// not sent cut out of its wall (not joined into it as a piece of wall) fails the door and the secret door cases.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { HEX } from "../../rules/src/grid.js";
import { newMap } from "../../rules/src/map.js";
import { twin } from "./twin.js";

const block = (q0, q1, r0, r1) => { const o = []; for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) o.push({ q, r }); return o; };
const LAWN = block(-5, -1, 0, 3), GATE = block(0, 2, 1, 2), YARD = block(3, 6, 0, 3), KEEP = block(7, 11, 0, 3), TOWER = block(12, 12, 0, 1);
const tilesOf = (hs, t) => Object.fromEntries(hs.map((x) => [H.col(x), { t }]));
const SOUTH = HEX.DIRS.findIndex(([dq, dr]) => dq === 0 && dr === 1), EAST = HEX.DIRS.findIndex(([dq, dr]) => dq === 1 && dr === 0), WEST = HEX.DIRS.findIndex(([dq, dr]) => dq === -1 && dr === 0);
const outline = (hs, level) => {
  const keys = new Set(hs.map(H.col));
  return hs.flatMap((h) => HEX.DIRS.map((d, i) => [i, { q: h.q + d[0], r: h.r + d[1] }]).filter(([, n]) => !keys.has(H.col(n)))
    .map(([i]) => ({ id: `${level}-${H.col(h)}-${i}`, level, kind: "wall", a: HEX.edgeSegment(h, i)[0], b: HEX.edgeSegment(h, i)[1] })));
};
const BACKDROP = { land: { z: 0, kind: "grass" }, drop: { to: -60, face: "cliff" }, water: { z: -55, kind: "sea" }, sky: "day" };
const siteMap = () => newMap({ id: "site", name: "Headland", starts: [{ q: -3, r: 1 }], backdrop: BACKDROP,
  levels: [
    { id: "ground", name: "Ground", z: 0, tiles: { ...tilesOf(LAWN, "grass"), ...tilesOf(GATE, "stone"), ...tilesOf(YARD, "grass"), ...tilesOf(KEEP, "stone") } },
    { id: "gateroof", name: "Gate roof", z: 20, tiles: tilesOf(GATE, "stone") },
    { id: "t20", name: "Tower room", z: 20, tiles: tilesOf(TOWER, "stone") },
    { id: "roof", name: "Keep roof", z: 40, tiles: tilesOf(KEEP, "stone") },
    { id: "towertop", name: "Tower top", z: 60, tiles: tilesOf(TOWER, "stone") },
  ],
  walls: [...outline(GATE, "ground"), ...outline(KEEP, "ground"), ...outline(TOWER, "t20"),
    { id: "inner", level: "ground", kind: "wall", a: HEX.edgeSegment({ q: 9, r: 1 }, EAST)[0], b: HEX.edgeSegment({ q: 9, r: 1 }, EAST)[1] }],
  objects: [],
  regions: [{ id: "lawn", name: "The lawn", level: "ground", hexes: LAWN.map(H.col), revealed: true },
    { id: "gate", name: "The gate passage", level: "ground", hexes: GATE.map(H.col), revealed: false },
    { id: "yard", name: "The yard", level: "ground", hexes: YARD.map(H.col), revealed: false },
    { id: "west", name: "The barracks", level: "ground", hexes: KEEP.filter((h) => h.q < 9).map(H.col), revealed: false },
    { id: "east", name: "The armoury", level: "ground", hexes: KEEP.filter((h) => h.q >= 9).map(H.col), revealed: false },
    { id: "tower", name: "The tower room", level: "t20", hexes: TOWER.map(H.col), revealed: false },
    { id: "gateroof", name: "The gate roof", level: "gateroof", hexes: GATE.map(H.col), revealed: false }, { id: "roof", name: "The keep roof", level: "roof", hexes: KEEP.map(H.col), revealed: false },
    { id: "towertop", name: "The tower top", level: "towertop", hexes: TOWER.map(H.col), revealed: false }] });
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);

const scenario = {
  setup(w) {
    const s = w.state;
    for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) s.entities[id].owner = w.ids[n];
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    w.must({ type: "loadMap", map: siteMap() });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -3, 1], ["cleric", -4, 1], ["rogue", -3, 2], ["wizard", -4, 2]]) s.entities[id].pos = { q, r, z: 0 };
  },
  steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -2, r: 1 } } },
    { by: "Sam", act: { type: "move", actor: "cleric", to: { q: -3, r: 3 } } },
    { by: "Sam", act: { type: "say", as: "cleric", text: "The keep, over there." } },
    { by: "Pat", send: { t: "history", limit: 200 } },
  ],
};
const BAD = ["Warden", "Ogre", "ogre", "andit", "barracks", "armoury", "Tower room", "Keep roof", "Tower top", "secret", "door1", "inner", "yard", "Yard"];
// Each player was sent the keep's outside, across the yard from anything they were sent: its columns with their own tops, the tower's roof over air, its outer walls; and none of the names.
function check(r) {
  for (const n of ["Pat", "Sam"]) {
    const views = r.hidden.raw[n].filter((m) => m.state?.map?.shell);
    assert.ok(views.length >= 2, `${n} was sent views with the shell`);
    const map = views.at(-1).state.map, sh = map.shell, top = new Map(sh.tiles.map((t) => [t.k, t.top]));
    assert.ok(!map.levels.some((l) => KEEP.some((h) => l.tiles[H.col(h)])), "no tile of the keep is sent");
    assert.ok(KEEP.every((h) => top.get(H.col(h)) === 40), "every column of the keep, at the height of its roof");
    assert.ok(TOWER.every((h) => top.get(H.col(h)) === 60), "the tower, a roof over air, at its own height");
    assert.ok(GATE.every((h) => top.get(H.col(h)) === 20) && YARD.every((h) => !top.has(H.col(h))), "the gatehouse at its own; the yard is no part of it");
    assert.ok(sh.walls.some((w) => w.z1 === 40) && sh.walls.some((w) => w.z1 === 60), "the keep's and the tower's outer walls");
    const text = JSON.stringify(r.hidden.raw[n]);
    for (const b of BAD) { const i = text.indexOf(b); assert.ok(i < 0, `${n} was sent "${b}": ...${text.slice(Math.max(0, i - 80), i + 60)}`); }
  }
}
const edgeWall = (w, h, i) => { const m = w.state.map, id = `ground-${H.col(h)}-${i}`, k = m.walls.findIndex((x) => x.id === id); assert.ok(k >= 0, id); m.walls.splice(k, 1); };

test("the outer shell (twin): the layout of the keep's rooms changes nothing players are sent", () => {
  const layout = (w) => {
    const m = w.state.map, e = HEX.edgeSegment({ q: 8, r: 2 }, EAST), f = HEX.edgeSegment({ q: 10, r: 1 }, WEST), g = HEX.edgeSegment({ q: 12, r: 0 }, WEST);
    m.walls = m.walls.filter((x) => x.id !== "inner");
    m.walls.push({ id: "in2", level: "ground", kind: "wall", a: e[0], b: e[1] }, { id: "in3", level: "roof", kind: "wall", a: f[0], b: f[1] }, { id: "in4", level: "towertop", kind: "window", a: g[0], b: g[1] });
    // windows of the storey under the keep's roof along its outer edge: a wall of a level over the column's own lowest is no wall of the outside
    for (const q of [8, 9, 10]) { const s2 = HEX.edgeSegment({ q, r: 3 }, SOUTH); m.walls.push({ id: `up-${q}`, level: "roof", kind: "window", a: s2[0], b: s2[1] }); }
  };
  const r = twin(scenario, { hide: layout, at: 0, plain: () => {} });
  assert.ok(r.hidden.w.state.map.walls.some((x) => x.id === "in2") && !r.plain.w.state.map.walls.some((x) => x.id === "in2"), "the hidden case happened: the rooms are laid out otherwise in one world");
  check(r);
});

test("the outer shell (twin): a door in the keep's outer wall, shut or open, is told as the wall", () => {
  for (const st of ["closed", "open"]) {
    const door = (w) => { const h = { q: 7, r: 1 }; edgeWall(w, h, WEST); w.state.map.objects.push({ id: "door1", def: "door-wooden", level: "ground", at: h, edge: WEST, state: st }); };
    const r = twin(scenario, { hide: door, at: 0, plain: () => {} });
    assert.ok(r.hidden.w.state.map.objects.some((o) => o.id === "door1") && !r.plain.w.state.map.objects.some((o) => o.id === "door1"), `the hidden case happened: a door (${st}) in one world only`);
    check(r);
  }
});

test("the outer shell (twin): a secret door, in the outer wall or between the rooms, is not told", () => {
  for (const [name, h, i, inner] of [["in the outer wall", { q: 11, r: 2 }, EAST, false], ["between the rooms", { q: 9, r: 1 }, EAST, true]]) {
    const secret = (w) => {
      if (inner) w.state.map.walls = w.state.map.walls.filter((x) => x.id !== "inner"); else edgeWall(w, h, i);
      w.state.map.objects.push({ id: "secret1", def: "secret-door", level: "ground", at: h, edge: i, state: "secret" });
    };
    const r = twin(scenario, { hide: secret, at: 0, plain: () => {} });
    assert.ok(r.hidden.w.state.map.objects.some((o) => o.id === "secret1") && !r.plain.w.state.map.objects.some((o) => o.id === "secret1"), `the hidden case happened (${name}): a secret door in one world only`);
    check(r);
  }
});

test("the outer shell (twin): a creature in the keep, alive or dead, or in the tower room, is not told", () => {
  for (const [name, monster, at, dead] of [["alive in the armoury", "ogre", { q: 10, r: 2 }, false], ["dead in the barracks", "ogre", { q: 8, r: 1 }, true], ["in the tower room", "bandit", { q: 12, r: 0, z: 20 }, false]]) {
    const put = (w) => { w.must({ type: "spawn", monster, at, name: "The Warden", hidden: true }); if (dead) w.must({ type: "harm", actor: byName(w, "The Warden").id, amount: 500 }); };
    const r = twin(scenario, { hide: put, at: 0, plain: () => {} });
    assert.ok(byName(r.hidden.w, "The Warden") && !byName(r.plain.w, "The Warden"), `the hidden case happened (${name}): the creature is in one world only`);
    check(r);
  }
});
