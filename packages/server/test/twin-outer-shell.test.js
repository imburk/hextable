// #2072 (KT52 finding 1): a map with a backdrop stands in the open, and players are sent the outside of every building on it as scenery (view-map.js `shellOf`, the outer shell): a column's own
// top (a tower over a roof, a roof over air), not only a building beside a tile they were sent. A lawn the party stands on, a gatehouse beside it, a yard nobody has been shown, and across the yard
// a keep with a tower whose only floors are above the ground. The same script runs in two worlds that differ only in what is inside the keep: the layout of its rooms, a door in its outer wall,
// a secret door, a creature. Every player must be sent the same bytes in both, and each is sent the keep's outside (the twin would otherwise prove nothing).
// Tried without its guard: taking the walls of every level of a column (not only its lowest at or above the ground) fails the room layout case (the windows of the storey under the roof), and a door
// not sent cut out of its wall (not joined into it as a piece of wall) fails the door and the secret door cases. Review of #2072: letting a column's ground go under the backdrop's land, or a level under the
// ground give a stretch its wall, fails the cellar case; taking the wall from the level of the column's lowest floor fails the pit and the sunken floor cases; not joining the pieces of a wall along
// their line (`joinLines`) fails the straightened wall's case.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { HEX } from "../../rules/src/grid.js";
import { newMap, straightenMap } from "../../rules/src/map.js";
import { straightRuns } from "../../rules/src/walls.js";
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

// Review of #2072: below the ground and along the outer edge. Each edit is made on a copy of the map put in its place, so the view's cache (kept by the map) is not
// read for a map that has changed under it (a tile's `h` is not in its signature).
const remap = (w, edit) => { const m = structuredClone(w.state.map); edit(m); w.state.map = m; };
// A cellar under the keep (30 ft down) whose walls the DM straightened: its south wall is one straight piece where the ground floor's is a zigzag of hex sides, so a
// shell that took its walls from the cellar would be told of it.
const keepCellar = (m) => {
  m.levels.push({ id: "kcellar", name: "Undercroft", z: -30, tiles: tilesOf(KEEP, "stone") });
  m.walls.push(...straightRuns(outline(KEEP, "kcellar")).walls);
  m.regions.push({ id: "kcellar", name: "The undercroft", level: "kcellar", hexes: KEEP.map(H.col), revealed: false });
};
// A cellar under the yard the party knows of (a hero fell into it): columns sent only as a cellar, 30 ft under the land.
const yardCellar = (m) => {
  m.levels.push({ id: "ycellar", name: "Cellar", z: -30, tiles: tilesOf(YARD, "stone") });
  m.regions.push({ id: "ycellar", name: "The cellar", level: "ycellar", hexes: YARD.map(H.col), revealed: true });
};
// The shell stands on the land: no building's ground is under the backdrop's land, and no wall starts below it.
function onLand(r) {
  for (const n of ["Pat", "Sam"]) {
    const sh = r.hidden.raw[n].filter((m) => m.state?.map?.shell).at(-1).state.map.shell;
    assert.ok(sh.tiles.every((t) => t.base === 0) && sh.walls.every((w) => w.z0 >= 0), `${n}: the shell stands on the land, not in the cellar`);
  }
}

test("the outer shell (twin): a cellar under the keep is not told, whether or not the party knows a cellar beside it", () => {
  for (const known of [false, true]) {
    const both = (w) => remap(w, (m) => { if (known) yardCellar(m); });
    const r = twin(scenario, { hide: (w) => remap(w, (m) => { if (known) yardCellar(m); keepCellar(m); }), plain: both, at: 0 });
    assert.ok(r.hidden.w.state.map.levels.some((l) => l.id === "kcellar") && !r.plain.w.state.map.levels.some((l) => l.id === "kcellar"), "the hidden case happened: a cellar under the keep in one world only");
    if (known) assert.ok(r.hidden.raw.Pat.at(-1) && r.hidden.raw.Pat.some((m) => m.state?.map?.levels?.some((l) => l.id === "ycellar")), "the party was sent the cellar under the yard");
    check(r);
    onLand(r);
  }
});

test("the outer shell (twin): a pit just inside the keep's outer wall is not told", () => {
  const r = twin(scenario, { hide: (w) => remap(w, (m) => { delete m.levels.find((l) => l.id === "ground").tiles[H.col({ q: 7, r: 2 })]; }), plain: (w) => remap(w, () => {}), at: 0 });
  assert.ok(!r.hidden.w.state.map.levels[0].tiles["7,2"] && r.plain.w.state.map.levels[0].tiles["7,2"], "the hidden case happened: the ground at the keep's west wall is a pit in one world only");
  check(r);
});

test("the outer shell (twin): a sunken floor along the keep's outer wall is not told", () => {
  const r = twin(scenario, { hide: (w) => remap(w, (m) => { m.levels.find((l) => l.id === "ground").tiles[H.col({ q: 8, r: 3 })].h = -2; }), plain: (w) => remap(w, () => {}), at: 0 });
  assert.ok(r.hidden.w.state.map.levels[0].tiles["8,3"].h === -2 && !r.plain.w.state.map.levels[0].tiles["8,3"].h, "the hidden case happened: a floor along the keep's south wall is sunk 2 ft in one world only");
  check(r);
});

test("the outer shell (twin): a secret door in a straightened outer wall of the keep is not told by the pieces of the wall", () => {
  // The keep's south wall straightened in both worlds; in one a side of it is a secret door, which straightening lays along the wall (`seg`). The shell joins the pieces along their line (`joinLines`).
  const h = { q: 9, r: 3 }, side = HEX.DIRS.findIndex(([dq, dr]) => dq === 0 && dr === 1);
  const straight = (secret) => (w) => remap(w, (m) => {
    if (secret) { edgeWall({ state: { map: m } }, h, side); m.objects.push({ id: "secret1", def: "secret-door", level: "ground", at: h, edge: side, state: "secret" }); }
    const s = straightenMap(m, { level: "ground" });
    assert.ok(s.merged.length && s.same, "the ground floor's walls are straightened, blocking as before");
    m.walls = s.map.walls; m.objects = s.map.objects;
  });
  const r = twin(scenario, { hide: straight(true), plain: straight(false), at: 0 });
  assert.ok(r.hidden.w.state.map.objects.find((o) => o.id === "secret1")?.seg && !r.plain.w.state.map.objects.some((o) => o.id === "secret1"), "the hidden case happened: a secret door lies along the straight wall in one world only");
  check(r);
});

// #2082 (DEBT T419 c): the yard between the gatehouse and the keep has a curtain wall on the ground level along every side that no building stands on. Players arriving are sent its outside as pieces of the
// shell with no building (`bld: null`, from the land to 10 ft), and nothing behind it: here, in one world only, a secret door in it, a door in it (shut or open), a pen walled off inside the yard against it,
// or a creature in the yard beside it.
// Tried without its guard: sending every wall on the land with no building on either side (not only one between the outside and the yard: `out.has(k1) !== out.has(k2)`) fails the pen case; a flood that
// does not stop at a door not sent (`fence` from the map's walls alone) fails the secret door and the door cases.
const GK = new Set([...GATE, ...KEEP].map(H.col)), YK = new Set(YARD.map(H.col));
const curtainSides = () => YARD.flatMap((h) => HEX.DIRS.map((d, i) => [h, i, { q: h.q + d[0], r: h.r + d[1] }]).filter(([, , n]) => !YK.has(H.col(n)) && !GK.has(H.col(n))));
const curtain = (m) => { for (const [h, i] of curtainSides()) { const e = HEX.edgeSegment(h, i); m.walls.push({ id: `cw-${H.col(h)}-${i}`, level: "ground", kind: "wall", a: e[0], b: e[1] }); } };
const curtainAt = (m, h, i) => { const id = `cw-${H.col(h)}-${i}`, k = m.walls.findIndex((x) => x.id === id); assert.ok(k >= 0, id); m.walls.splice(k, 1); };
function curtainSent(r) {
  for (const n of ["Pat", "Sam"]) {
    const sh = r.hidden.raw[n].filter((m) => m.state?.map?.shell).at(-1).state.map.shell, cur = sh.walls.filter((w) => w.bld === null);
    assert.ok(cur.length >= curtainSides().length && cur.every((w) => w.z0 === 0 && w.z1 === 10), `${n} was sent the yard's curtain wall`);
  }
}
const NORTH = HEX.DIRS.findIndex(([dq, dr]) => dq === 0 && dr === -1);

test("the outer shell (twin): a yard's curtain wall is sent, and a secret door or a door in it, a pen against it or a creature behind it is not told", () => {
  const cases = [
    ["a secret door in the curtain", (w, m) => { curtainAt(m, { q: 5, r: 3 }, SOUTH); m.objects.push({ id: "secret1", def: "secret-door", level: "ground", at: { q: 5, r: 3 }, edge: SOUTH, state: "secret" }); }, (w) => w.state.map.objects.some((o) => o.id === "secret1")],
    ["a shut door in the curtain", (w, m) => { curtainAt(m, { q: 4, r: 0 }, NORTH); m.objects.push({ id: "door1", def: "door-wooden", level: "ground", at: { q: 4, r: 0 }, edge: NORTH, state: "closed" }); }, (w) => w.state.map.objects.some((o) => o.id === "door1")],
    ["an open door in the curtain", (w, m) => { curtainAt(m, { q: 4, r: 0 }, NORTH); m.objects.push({ id: "door1", def: "door-wooden", level: "ground", at: { q: 4, r: 0 }, edge: NORTH, state: "open" }); }, (w) => w.state.map.objects.some((o) => o.id === "door1")],
    ["a pen walled off in the yard against the curtain", (w, m) => { for (const r of [2, 3]) { const e = HEX.edgeSegment({ q: 4, r }, EAST); m.walls.push({ id: `pen-${r}`, level: "ground", kind: "window", a: e[0], b: e[1] }); } const e = HEX.edgeSegment({ q: 4, r: 2 }, NORTH); m.walls.push({ id: "pen-n", level: "ground", kind: "wall", a: e[0], b: e[1] }); }, (w) => w.state.map.walls.some((x) => x.id === "pen-n")],
  ];
  for (const [name, edit, happened] of cases) {
    const r = twin(scenario, { hide: (w) => remap(w, (m) => { curtain(m); edit(w, m); }), plain: (w) => remap(w, curtain), at: 0 });
    assert.ok(happened(r.hidden.w) && !happened(r.plain.w), `the hidden case happened: ${name} in one world only`);
    check(r);
    curtainSent(r);
  }
  const walled = { ...scenario, setup(w) { scenario.setup(w); remap(w, curtain); } };
  const put = (w) => w.must({ type: "spawn", monster: "bandit", at: { q: 6, r: 3 }, name: "The Warden", hidden: true });
  const r = twin(walled, { hide: put, at: 0, plain: () => {} });
  assert.ok(byName(r.hidden.w, "The Warden") && !byName(r.plain.w, "The Warden"), "the hidden case happened: a creature in the yard by the curtain in one world only");
  check(r);
  curtainSent(r);
});

// Review of #2082: a level nobody was sent a tile of, with a wall across a gap in the curtain, would shut the yard and switch the curtain on in one world only. The curtain reads only levels the party was
// sent a tile of (`fence`). Tried without it (the fence from every level on the land): fails.
test("the outer shell (twin): a hidden level's wall across a gap in the yard's curtain changes nothing players are sent", () => {
  const gap = (m) => { curtain(m); curtainAt(m, { q: 5, r: 3 }, SOUTH); };
  const hidden = (m) => {
    gap(m);
    const e = HEX.edgeSegment({ q: 5, r: 3 }, SOUTH);
    m.levels.push({ id: "pal", name: "Palisade", z: 3, tiles: tilesOf([{ q: 5, r: 3 }], "stone") });
    m.regions.push({ id: "pal", name: "The palisade", level: "pal", hexes: ["5,3"], revealed: false });
    m.walls.push({ id: "pal-gap", level: "pal", kind: "wall", a: e[0], b: e[1] });
  };
  const r = twin(scenario, { hide: (w) => remap(w, hidden), plain: (w) => remap(w, gap), at: 0 });
  assert.ok(r.hidden.w.state.map.walls.some((x) => x.id === "pal-gap") && !r.plain.w.state.map.walls.some((x) => x.id === "pal-gap"), "the hidden case happened: the hidden level's wall in one world only");
  check(r);
});

// Review 2 of #2082: a hidden level at the land's own height with a window along the curtain would add its window to the curtain in one world only; only a level the party was sent a tile of gives a piece
// of the curtain (`fenceIds.has(level)`). Tried without it: fails.
test("the outer shell (twin): a hidden level at the land's height with a window along the curtain changes nothing players are sent", () => {
  const hidden = (m) => {
    curtain(m);
    const e = HEX.edgeSegment({ q: 5, r: 3 }, SOUTH);
    m.levels.push({ id: "hz", name: "Hidden yard", z: 0, tiles: tilesOf([{ q: 5, r: 3 }], "stone") });
    m.regions.push({ id: "hz", name: "The hidden yard", level: "hz", hexes: ["5,3"], revealed: false });
    m.walls.push({ id: "hz-win", level: "hz", kind: "window", a: e[0], b: e[1] });
  };
  const r = twin(scenario, { hide: (w) => remap(w, hidden), plain: (w) => remap(w, curtain), at: 0 });
  assert.ok(r.hidden.w.state.map.walls.some((x) => x.id === "hz-win") && !r.plain.w.state.map.walls.some((x) => x.id === "hz-win"), "the hidden case happened: the hidden level's window in one world only");
  check(r);
  curtainSent(r);
});
