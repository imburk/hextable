// #2034: players are sent the outside of a building they can be outside of (its shell: roof and outer walls, `map.shell`), never what is inside it. A keep of a ground floor of rooms the party has not been shown,
// an upper storey and a roof stands beside a lawn the party is on. The same script runs in two worlds that differ only in what is inside the unexplored keep (a creature alive, a creature dead, an object, the
// names of its rooms and levels) and every player must be sent the same bytes in both: the full views, the patches that follow when a hero walks along the keep, the record. Each player is also sent
// the shell (the twin would otherwise prove nothing), and none of the names.
// Tried without its guard: a shell tile that carried the name of its room, and one that counted the creatures in its column, each fail the twin below at the first view (the room's name; the foe).
// Second review of #2034: a keep whose own floor is raised over the lawn, with a cellar or a pit hidden under it; a column of a roof only; an attic with windows on other ends; a keep the party has all the ground of, with a tower beside it. The cases fail on the second version.
// Review of #2034: a hidden level under the ground (below the lawn or the keep), an attic between the floors and the shape of the walls inside are each varied too; the cases fail on the first version (a level of the map no one was sent made a building).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { HEX } from "../../rules/src/grid.js";
import { newMap } from "../../rules/src/map.js";
import { twin } from "./twin.js";

const block = (q0, q1, r0, r1) => { const o = []; for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) o.push({ q, r }); return o; };
const KEEP = block(0, 5, 0, 3), keepKeys = new Set(KEEP.map(H.col)), LAWN = block(-5, -1, 0, 3);
const tilesOf = (hs, t, h = 0) => Object.fromEntries(hs.map((x) => [H.col(x), h ? { t, h } : { t }]));
const WEST = HEX.DIRS.findIndex(([dq, dr]) => dq === -1 && dr === 0);
const outline = (level) => KEEP.flatMap((h) => HEX.DIRS.map((_, i) => [h, i]).filter(([, i]) => !keepKeys.has(H.col({ q: h.q + HEX.DIRS[i][0], r: h.r + HEX.DIRS[i][1] })))
  .map(([h2, i]) => ({ id: `${level}-${H.col(h2)}-${i}`, level, kind: "wall", a: HEX.edgeSegment(h2, i)[0], b: HEX.edgeSegment(h2, i)[1] })));
const keepMap = ({ rooms = ["The barracks", "The armoury"], levels = ["Ground", "Upper"], raise = 0, revealed = false, roofOnly = false, explored = false } = {}) => {
  const walls = [...outline("ground"), ...outline("upper")];
  const cross = HEX.edgeSegment({ q: 2, r: 1 }, 0);
  walls.splice(walls.findIndex((w) => w.id === `ground-${H.col({ q: 0, r: 1 })}-${WEST}`), 1);
  walls.push({ id: "inner", level: "ground", kind: "wall", a: cross[0], b: cross[1] });
  // `explored`: a cellar the party has been shown beside the keep (under the lawn, 10 ft down), and a yard south of the keep that nobody has.
  const known = explored === "big" ? block(-10, -1, 0, 3) : block(-1, -1, 0, 3), yard = block(0, 5, 4, 5);
  const extra = explored ? { levels: [{ id: "known", name: "Known cellar", z: -10, tiles: tilesOf(known, "stone") }], tiles: tilesOf(yard, "grass"),
    regions: [{ id: "known", name: "Known cellar", level: "known", hexes: known.map(H.col), revealed: true }, { id: "yard", name: "The yard", level: "ground", hexes: yard.map(H.col), revealed: false }] } : { levels: [], tiles: {}, regions: [] };
  return newMap({ id: "keep", name: "Keep", starts: [{ q: -3, r: 1 }],
    levels: [{ id: "ground", name: levels[0], z: 0, tiles: { ...tilesOf(LAWN, "grass"), ...extra.tiles, ...tilesOf(KEEP.filter((h) => !roofOnly || h.q < 5), "stone", raise) } }, ...extra.levels, { id: "upper", name: levels[1], z: 10, tiles: tilesOf(KEEP.filter((h) => !roofOnly || h.q < 5), "stone") }, { id: "roof", name: "Roof", z: 20, tiles: tilesOf(KEEP, "stone") }],
    walls, objects: [{ id: "gate", def: "door-wooden", level: "ground", at: { q: 0, r: 1 }, edge: WEST, state: "closed" }],
    regions: [{ id: "lawn", name: "The lawn", level: "ground", hexes: LAWN.map(H.col), revealed: true }, ...extra.regions,
      { id: "west", name: rooms[0], level: "ground", hexes: KEEP.filter((h) => h.q < 3).map(H.col), revealed }, { id: "east", name: rooms[1], level: "ground", hexes: KEEP.filter((h) => h.q >= 3 && (!roofOnly || h.q < 5)).map(H.col), revealed },
      { id: "up", name: "Upstairs", level: "upper", hexes: KEEP.filter((h) => !roofOnly || h.q < 5).map(H.col), revealed: false }, { id: "top", name: "Roof", level: "roof", hexes: KEEP.map(H.col), revealed: false }] });
};
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);

const scenarioOf = (mapOpts = {}) => ({
  setup(w) {
    const s = w.state;
    for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) s.entities[id].owner = w.ids[n];
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    w.must({ type: "loadMap", map: keepMap(mapOpts) });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -3, 1], ["cleric", -4, 1], ["rogue", -3, 2], ["wizard", -4, 2]]) s.entities[id].pos = { q, r, z: 0 };
  },
  steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -2, r: 1 } } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -1, r: 2 } } },     // (opening the gate would show the room behind it: the engine reveals it, by design)
    { by: "Sam", act: { type: "say", as: "cleric", text: "A keep." } },
    { by: "Pat", send: { t: "history", limit: 200 } },
  ],
});
const scenario = scenarioOf();
const BAD = ["Warden", "Ogre", "ogre", "barracks", "armoury", "Dungeon", "Chapel", "Crypt", "Upstairs", "chest", "Chest", "inner"];
// What each player was sent: the keep's shell, in the last full view; and none of the names.
function check(r, bad = BAD) {
  for (const n of ["Pat", "Sam"]) {
    const views = r.hidden.raw[n].filter((m) => m.state?.map?.shell);
    assert.ok(views.length >= 2, `${n} was sent views with the shell`);
    const sh = views.at(-1).state.map.shell;
    assert.equal(sh.tiles.length, 24, "the footprint: 24 columns");
    assert.ok(sh.walls.length > 10 && sh.tiles.every((t) => t.top === 20), "its walls and the roof");
    const text = JSON.stringify(r.hidden.raw[n]);
    for (const b of bad) { const i = text.indexOf(b); assert.ok(i < 0, `${n} was sent "${b}": ...${text.slice(Math.max(0, i - 80), i + 60)}`); }
  }
}

test("a keep seen from outside (twin): a creature alive in an unexplored room changes nothing players are sent", () => {
  const put = (w) => w.must({ type: "spawn", monster: "ogre", at: { q: 4, r: 1 }, name: "The Warden", hidden: true });
  const r = twin(scenario, { hide: put, at: 0, plain: () => {} });
  assert.ok(byName(r.hidden.w, "The Warden") && !byName(r.plain.w, "The Warden"), "the hidden case happened: the creature is in the keep in one world only");
  check(r);
});

test("a keep seen from outside (twin): a dead creature and its drop, up the stair, are not told either", () => {
  const put = (w) => { w.must({ type: "spawn", monster: "ogre", at: { q: 4, r: 2, z: 10 }, name: "The Warden", hidden: true }); w.must({ type: "harm", actor: byName(w, "The Warden").id, amount: 500 }); };
  const r = twin(scenario, { hide: put, at: 0, plain: () => {} });
  assert.ok(byName(r.hidden.w, "The Warden")?.dead || byName(r.hidden.w, "The Warden")?.hp === 0, "the hidden case happened: it lies dead on the upper floor");
  check(r);
});

test("a keep seen from outside (twin): an object in an unexplored room, and the names of its rooms and levels", () => {
  const object = (w) => w.state.map.objects.push({ id: "chest1", def: "chest", level: "ground", at: { q: 4, r: 2 }, state: "closed", name: "The Warden's chest" });
  const r = twin(scenario, { hide: object, at: 0, plain: () => {} });
  assert.ok(r.hidden.w.state.map.objects.some((o) => o.id === "chest1") && !r.plain.w.state.map.objects.some((o) => o.id === "chest1"), "the hidden case happened: the chest is in the keep in one world only");
  check(r);
  const names = (w) => { const m = w.state.map; m.regions.find((x) => x.id === "west").name = "Dungeon of Doom"; m.regions.find((x) => x.id === "east").name = "Crypt of the Warden"; m.levels[1].name = "Chapel"; };
  const r2 = twin(scenario, { hide: names, at: 0, plain: () => {} });
  assert.equal(r2.hidden.w.state.map.regions[1].name, "Dungeon of Doom", "the hidden case happened: the rooms are named otherwise in one world");
  check(r2, ["Warden", "Dungeon", "Crypt", "Chapel", "barracks", "armoury", "Upstairs"]);
});

// #2034 review: what is under, over and between the floors, and what stands on an edge, of a keep nobody has been in. Each hides a thing the map holds and the players are not told, and none may move a byte.
const level = (w, id, z, hs, name, walls = false, h = 0) => {
  const m = w.state.map;
  m.levels.push({ id, name, z, tiles: tilesOf(hs, "stone", h) });
  m.regions.push({ id, name, level: id, hexes: hs.map(H.col), revealed: false });
  if (walls) for (const h of hs) HEX.DIRS.forEach((_, i) => { if (!hs.some((x) => H.col(x) === H.col({ q: h.q + HEX.DIRS[i][0], r: h.r + HEX.DIRS[i][1] }))) m.walls.push({ id: `${id}-${H.col(h)}-${i}`, level: id, kind: walls === true ? "wall" : walls, a: HEX.edgeSegment(h, i)[0], b: HEX.edgeSegment(h, i)[1] }); });
};
const UNDER_LAWN = [{ q: -4, r: 1 }, { q: -3, r: 1 }, { q: -2, r: 1 }, { q: -4, r: 2 }, { q: -3, r: 2 }, { q: -2, r: 2 }];
const BAD2 = [...BAD, "Vault", "Cellar", "Attic", "Lair", "edge-chest", "edge-door"];
test("a keep seen from outside (twin): a hidden level under the ground, under open ground or under the keep, is not told", () => {
  for (const [name, put] of [
    ["under the lawn", (w) => level(w, "vault", -20, UNDER_LAWN, "Vault", true)],
    ["under the keep", (w) => level(w, "vault", -20, KEEP, "Vault", true)],
    ["a shallow cellar under both", (w) => level(w, "vault", -6, [...KEEP, ...UNDER_LAWN], "Cellar", true)],
  ]) {
    const r = twin(scenario, { hide: put, at: 0, plain: () => {} });
    assert.ok(r.hidden.w.state.map.levels.some((l) => l.id === "vault") && !r.plain.w.state.map.levels.some((l) => l.id === "vault"), `the hidden case happened (${name}): the level is in one world only`);
    check(r, BAD2);
  }
});
test("a keep seen from outside (twin): an attic between the floors, with its own wall, is not told", () => {
  const put = (w) => level(w, "attic", 16, KEEP.filter((h) => h.q < 3), "Attic", true);
  const r = twin(scenario, { hide: put, at: 0, plain: () => {} });
  assert.ok(r.hidden.w.state.map.levels.some((l) => l.id === "attic") && !r.plain.w.state.map.levels.some((l) => l.id === "attic"), "the hidden case happened: the attic is in one world only");
  check(r, BAD2);
});
test("a keep seen from outside (twin): walls inside the footprint, and an object or a door on an outer edge, are not told", () => {
  const inside = (w) => {
    const m = w.state.map, e = HEX.edgeSegment({ q: 3, r: 2 }, 0), f = HEX.edgeSegment({ q: 1, r: 1 }, 1);
    m.walls = m.walls.filter((x) => x.id !== "inner");
    m.walls.push({ id: "in2", level: "ground", kind: "wall", a: e[0], b: e[1] }, { id: "in3", level: "upper", kind: "wall", a: f[0], b: f[1] });
  };
  const r = twin(scenario, { hide: inside, at: 0, plain: () => {} });
  assert.ok(r.hidden.w.state.map.walls.some((x) => x.id === "in2") && !r.plain.w.state.map.walls.some((x) => x.id === "in2"), "the hidden case happened: the inner walls are otherwise in one world");
  check(r, BAD2);
  const edge = (w) => { const m = w.state.map; m.objects.push({ id: "edge-chest", def: "chest", level: "ground", at: { q: 5, r: 2 }, edge: 0, state: "closed" }, { id: "edge-door", def: "door-iron", level: "ground", at: { q: 5, r: 3 }, edge: 0, state: "closed" }); };
  const r2 = twin(scenario, { hide: edge, at: 0, plain: () => {} });
  assert.ok(r2.hidden.w.state.map.objects.some((o) => o.id === "edge-chest") && !r2.plain.w.state.map.objects.some((o) => o.id === "edge-chest"), "the hidden case happened: the objects are on the edge in one world only");
  check(r2, BAD2);
});

// #2034 second review. Each is a probe that moved a byte of what players were sent.
const hiddenCase = (r, id) => assert.ok(r.hidden.w.state.map.levels.some((l) => l.id === id) && !r.plain.w.state.map.levels.some((l) => l.id === id), `the hidden case happened: level ${id} is in one world only`);
test("a keep seen from outside (twin): a keep with its floor 3 ft over the lawn, with a cellar under it or a pit in a column, is told the same", () => {
  const raised = scenarioOf({ raise: 3 });
  for (const [name, id, put] of [
    ["a cellar at -6", "vault", (w) => level(w, "vault", -6, KEEP, "Cellar", true)],
    ["a cellar at -20", "vault", (w) => level(w, "vault", -20, KEEP, "Cellar", true)],
    ["a pit tile at -10", "pit", (w) => level(w, "pit", 0, [{ q: 2, r: 1 }], "Pit", false, -10)],
  ]) {
    const r = twin(raised, { hide: put, at: 0, plain: () => {} });
    hiddenCase(r, id);
    check(r, BAD2);
    assert.ok(r.hidden.raw.Pat.some((m) => m.state?.map?.shell?.tiles.every((t) => t.base === 0)), `${name}: the building stands on the known ground`);
  }
});
test("a keep seen from outside (twin): a column that has only a roof is not roofed by a floor hidden under the ground", () => {
  const r = twin(scenarioOf({ roofOnly: true }), { hide: (w) => level(w, "under", -3, KEEP.filter((h) => h.q === 5), "Under"), at: 0, plain: () => {} });
  hiddenCase(r, "under");
  for (const n of ["Pat", "Sam"]) assert.equal(r.hidden.raw[n].filter((m) => m.state?.map?.shell).at(-1).state.map.shell.tiles.length, 20, "the column with only a roof is not in the footprint");
});
test("a keep seen from outside (twin): an attic with windows on other ends, at any height, is not told", () => {
  for (const [z, ends] of [[14, KEEP.filter((h) => h.q < 3)], [14, [{ q: 1, r: 1 }, { q: 2, r: 1 }, { q: 1, r: 2 }]], [18, KEEP.filter((h) => h.q > 2)]]) {
    const r = twin(scenario, { hide: (w) => level(w, "attic", z, ends, "Attic", "window"), at: 0, plain: () => {} });
    hiddenCase(r, "attic");
    check(r, BAD2);
    for (const n of ["Pat", "Sam"]) assert.ok(r.hidden.raw[n].filter((m) => m.state?.map?.shell).every((m) => m.state.map.shell.walls.every((x) => x.kind === "wall")), "no window piece");
  }
});
test("a keep seen from outside (twin): a keep all of whose ground is sent, its hidden floors, and a hidden tower beside it", () => {
  const seen = scenarioOf({ revealed: true });
  const tower = (w) => { level(w, "towerfoot", 0, [{ q: 6, r: 1 }], "Foot"); level(w, "tower", 30, [{ q: 6, r: 1 }], "Tower"); };
  const heights = (roof) => (w) => { tower(w); w.state.map.levels.find((l) => l.id === "roof").z = roof; w.state.map.levels.find((l) => l.id === "upper").z = roof / 2; };
  const r = twin(seen, { hide: heights(26), at: 0, plain: heights(20) });
  assert.notEqual(r.hidden.w.state.map.levels.find((l) => l.id === "roof").z, r.plain.w.state.map.levels.find((l) => l.id === "roof").z, "the hidden case happened: the keep's roof is at another height in one world");
  for (const n of ["Pat", "Sam"]) {
    const sh = r.hidden.raw[n].filter((m) => m.state?.map?.shell).at(-1)?.state.map.shell;
    assert.ok(sh, `${n} was sent the shell of the tower`);
    assert.deepEqual(sh.tiles.map((t) => t.k), ["6,1"], "only the column nothing was sent of");
    assert.ok(sh.tiles.every((t) => t.top === 30));
  }
});

// #2034 review 3: the party has been sent a cellar beside the keep (10 ft down). A hidden level at -6 or -3 under a keep column, or under a yard column nobody has been shown, is not ground and not a floor: no byte moves.
test("a keep seen from outside (twin): with a cellar the party has explored beside it, a hidden level at -6 or -3 under the keep or the yard is not told", () => {
  const seen = scenarioOf({ explored: true });
  for (const z of [-6, -3]) for (const [name, hs] of [["a column of the keep", [{ q: 2, r: 1 }]], ["the keep", KEEP], ["a column of the yard", [{ q: 2, r: 4 }]], ["the yard", block(0, 5, 4, 5)]]) {
    const r = twin(seen, { hide: (w) => level(w, "vault", z, hs, "Vault", true), at: 0, plain: () => {} });
    hiddenCase(r, "vault");
    assert.ok(r.hidden.raw.Pat.some((m) => m.state?.map?.levels?.some((l) => l.id === "known")), `the explored cellar is sent (${name} at ${z})`);
    check(r, BAD2);
    for (const n of ["Pat", "Sam"]) {
      const sh = r.hidden.raw[n].filter((m) => m.state?.map?.shell).at(-1).state.map.shell;
      assert.ok(sh.tiles.every((t) => t.base === 0) && sh.walls.some((w) => w.z0 === 0), `${name} at ${z}: the keep stands on the lawn with its ground-floor walls`);
    }
  }
});

// #2043: the cellar the party explored is larger than the lawn over it (36 columns to the lawn's 20), so it was the "ground" of the columns it lies under, and a hidden level at -6 under the yard roofed the yard in one world only.
test("a keep seen from outside (twin): an explored cellar larger than the ground over it is no ground: a hidden level at -6 or -3 under the yard or the keep is not told", () => {
  const seen = scenarioOf({ explored: "big" });
  for (const z of [-6, -3]) for (const [name, hs] of [["a column of the yard", [{ q: 2, r: 4 }]], ["the yard", block(0, 5, 4, 5)], ["the keep", KEEP]]) {
    const r = twin(seen, { hide: (w) => level(w, "vault", z, hs, "Vault", true), at: 0, plain: () => {} });
    hiddenCase(r, "vault");
    assert.ok(r.hidden.raw.Pat.some((m) => m.state?.map?.levels?.some((l) => l.id === "known" && Object.keys(l.tiles).length > 20)), `the explored cellar, larger than the lawn, is sent (${name} at ${z})`);
    check(r, BAD2);
    for (const n of ["Pat", "Sam"]) {
      const sh = r.hidden.raw[n].filter((m) => m.state?.map?.shell).at(-1).state.map.shell;
      assert.ok(sh.tiles.length === 24 && sh.tiles.every((t) => t.base === 0) && sh.walls.some((w) => w.z0 === 0), `${name} at ${z}: the keep alone stands on the lawn, the yard is no part of it`);
    }
  }
});
