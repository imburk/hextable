// The map document's entries (docs/specs/travel.md, Decision 3): what lintMap checks of them and of a
// start's `entry` and `level`, and the `entries` change of mapEdit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import * as H from "../src/hex.js";
import { EDITS, ENTRY_KINDS, lintMap, mapWarnings, migrateMap, newMap } from "../src/map.js";
import { migrate } from "../src/migrate.js";
import { view } from "../src/view.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// A small field with a loft above part of it, and a chest to stand for a circle.
const field = (over = {}) => {
  const tiles = {}, loft = {};
  for (const h of H.range({ q: 0, r: 0 }, 5)) tiles[H.key(h)] = { t: "grass" };
  for (const h of H.range({ q: 0, r: 0 }, 1)) loft[H.key(h)] = { t: "stone" };
  return newMap({
    id: "field", name: "Field",
    levels: [{ id: "ground", name: "Ground", z: 0, tiles }, { id: "loft", name: "Loft", z: 10, tiles: loft }],
    objects: [{ id: "o1", def: "chest", level: "ground", at: { q: 3, r: 0 }, state: "closed" }],
    entries: [{ id: "gate", name: "The gate", kind: "gate" }, { id: "loft", name: "The loft", kind: "landing" }],
    starts: [{ q: -4, r: 0 }, { q: 4, r: 0, entry: "gate" }, { level: "loft", q: 0, r: 0, entry: "loft" }],
    ...over,
  });
};

test("a map with entries, starts that name them and a start on a level is clean", () => {
  assert.deepEqual(lintMap(field()), []);
  assert.deepEqual(ENTRY_KINDS, ["gate", "dock", "circle", "landing", "near", "far", "other"]);
  // A map without entries is as clean as it was: the field is optional.
  const { entries, ...plain } = field({ starts: [{ q: -4, r: 0 }] });
  assert.deepEqual(lintMap(plain), []);
});

test("lintMap refuses entries that do not hang together", () => {
  const bad = (over, words) => {
    const p = lintMap(field(over));
    assert.ok(p.some((x) => x.includes(words)), `${JSON.stringify(over)}: ${p.join(" | ") || "clean"}`);
  };
  const starts = field().starts;
  bad({ entries: "gate" }, '"entries" must be a list');
  bad({ entries: [{ id: "gate", name: "A", kind: "gate" }, { id: "gate", name: "B", kind: "gate" }, { id: "loft", name: "L", kind: "landing" }] }, 'Entry id "gate" is used twice');
  bad({ entries: [{ name: "The back door", kind: "gate" }, ...field().entries] }, 'The entry "The back door" has no id.');
  bad({ entries: [{ kind: "gate" }, ...field().entries] }, "An entry has no id.");
  assert.ok(!lintMap(field({ entries: [{ kind: "gate" }, ...field().entries] })).some((x) => x.includes("undefined")), "no message says undefined");
  bad({ entries: ["gate", ...field().entries] }, "An entry is not a record.");
  bad({ entries: [null, ...field().entries] }, "An entry is not a record.");
  bad({ entries: Array.from({ length: 101 }, (_, i) => ({ id: `e${i}`, name: `E${i}`, kind: "other" })) }, "It has more than 100 entries.");
  bad({ starts: [...starts, { q: 1, r: 1, entry: 5 }] }, 'belongs to an entry that does not exist: "5"');
  bad({ entries: [{ id: "gate", kind: "gate" }, { id: "loft", name: "L", kind: "landing" }] }, 'Entry "gate" has no name');
  bad({ entries: [{ id: "gate", name: "G", kind: "door" }, { id: "loft", name: "L", kind: "landing" }] }, 'Entry "gate" has kind "door"');
  bad({ entries: [...field().entries, { id: "well", name: "The well", kind: "other" }] }, 'Entry "well" has no start');
  bad({ starts: [...starts, { q: 1, r: 1, entry: "dock" }] }, 'belongs to an entry that does not exist: "dock"');
  // A circle names its object, which must be on the map; nothing else names one.
  const circle = (en) => ({ entries: [...field().entries, en], starts: [...starts, { q: 2, r: 0, entry: "c" }] });
  bad(circle({ id: "c", name: "The circle", kind: "circle" }), 'Entry "c" is a circle and names no object');
  bad(circle({ id: "c", name: "The circle", kind: "circle", object: "o9" }), 'Entry "c" is a circle and names no object');
  assert.deepEqual(lintMap(field(circle({ id: "c", name: "The circle", kind: "circle", object: "o1" }))), []);
  bad(circle({ id: "c", name: "The circle", kind: "gate", object: "o1" }), "only a circle does");
  // A start on a level: the level must exist and have a tile there.
  bad({ starts: [...starts, { level: "attic", q: 0, r: 0 }] }, 'on a level that does not exist: "attic"');
  bad({ starts: [...starts, { level: "loft", q: 3, r: 0 }] }, "The start at 3,0 has nothing to stand on");
});

test("mapEdit sets entries beside starts, checks them whole, and a bad change leaves the map as it was", () => {
  const s = newGame(5);
  const at = Object.values(s.entities).find((e) => e.side === "party").pos;
  const before = structuredClone(s.map);
  // An entry with no start is refused, and nothing changes.
  const r = apply(s, { type: "mapEdit", ops: [{ op: "entries", entries: [{ id: "gate", name: "The gate", kind: "gate" }] }] }, DM);
  assert.ok(!r.ok);
  assert.match(r.error, /Entry "gate" has no start/);
  assert.deepEqual(s.map, before);
  // Given with a start, it is kept.
  ok(apply(s, { type: "mapEdit", ops: [
    { op: "entries", entries: [{ id: "gate", name: "The gate", kind: "gate" }] },
    { op: "starts", starts: [...s.map.starts, { q: at.q, r: at.r, entry: "gate" }] },
  ] }, DM));
  assert.deepEqual(s.map.entries, [{ id: "gate", name: "The gate", kind: "gate" }]);
  assert.equal(s.map.starts.at(-1).entry, "gate");
  // Taking the entries away while a start still names one is refused; taking both is not, and leaves no field.
  assert.ok(!apply(s, { type: "mapEdit", ops: [{ op: "entries", entries: [] }] }, DM).ok);
  ok(apply(s, { type: "mapEdit", ops: [{ op: "entries", entries: null }, { op: "starts", starts: before.starts }] }, DM));
  assert.ok(!("entries" in s.map));
  assert.deepEqual(s.map, before);
});

test("removing a level takes the starts placed on it", () => {
  const m = field();
  // The loft entry loses its only start: the edit alone leaves a map the linter refuses.
  assert.equal(EDITS.unlevel(m, { id: "loft" }), undefined);
  assert.ok(!m.starts.some((st) => st.level === "loft"));
  assert.ok(lintMap(m).some((x) => x.includes('Entry "loft" has no start')));
  EDITS.entries(m, { entries: m.entries.filter((en) => en.id !== "loft") });
  assert.deepEqual(lintMap(m), []);
});

test("unlevel through mapEdit: refused while an entry would be left with no start, and done with the entries in the same change", () => {
  const s = newGame(5);
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  const before = structuredClone(s);
  const r = apply(s, { type: "mapEdit", ops: [{ op: "unlevel", id: "loft" }] }, DM);
  assert.ok(!r.ok);
  assert.match(r.error, /Entry "loft" has no start/);
  assert.deepEqual(s, before, "nothing changed");
  ok(apply(s, { type: "mapEdit", ops: [{ op: "unlevel", id: "loft" }, { op: "entries", entries: field().entries.filter((en) => en.id !== "loft") }] }, DM));
  assert.deepEqual(s.map.levels.map((l) => l.id), ["ground"]);
  assert.deepEqual(s.map.starts, [{ q: -4, r: 0 }, { q: 4, r: 0, entry: "gate" }]);
  assert.deepEqual(s.map.entries.map((en) => en.id), ["gate"]);
});

test("a start whose level is gone is read by its cell: such a map loads, and a saved table with one still loads", () => {
  // A level removed before unlevel took its starts with it.
  const stale = () => field({ entries: undefined, starts: [{ level: "attic", q: -4, r: 0 }, { q: 4, r: 0 }] });
  assert.deepEqual(migrateMap(stale()).starts, [{ q: -4, r: 0 }, { q: 4, r: 0 }]);
  const s = newGame(5);
  ok(apply(s, { type: "loadMap", map: stale() }, DM));
  assert.deepEqual(Object.values(s.entities).find((e) => e.side === "party").pos, { q: -4, r: 0, z: 0 });
  // The same start in a saved table's map: the load drops the stale level, and the map can be edited.
  const saved = structuredClone(s);
  saved.map.starts[0].level = "attic";
  const back = migrate(saved);
  assert.deepEqual(back.map.starts[0], { q: -4, r: 0 });
  assert.deepEqual(lintMap(back.map), []);
  ok(apply(back, { type: "mapEdit", ops: [{ op: "tile", level: "ground", at: { q: 5, r: -5 }, tile: { t: "grass" } }] }, DM));
});

test("a player is sent no entries and no start's entry (canary)", () => {
  const s = newGame(5);
  const m = field();
  m.entries = m.entries.map((en) => ({ ...en, name: `CANARY-${en.id}` }));
  ok(apply(s, { type: "loadMap", map: m, entry: "gate" }, DM));
  const v = view(s, { role: "player", userId: "pat" });
  assert.ok(!("entries" in v.map), "no entries");
  for (const st of v.map.starts ?? []) assert.ok(!("entry" in st), "no start names an entry");
  const sent = JSON.stringify(v);
  assert.ok(!sent.includes("CANARY"), "no entry name");
  assert.ok(!/"entr(y|ies)"/.test(sent), "no entry field anywhere");
});

// ---------- a wall a spell made (#943, Wall of Stone; docs/specs/maps-and-objects.md, "Amendment: a wall a spell made") ----------
test("a wall may carry from, hp, maxHp and ac; lintMap checks them, and the DM's wall edit drops `from`", () => {
  const w = { id: "w1", level: "ground", kind: "wall", a: [0, 0], b: [10, 0] };
  const map = (extra) => field({ walls: [{ ...w, ...extra }] });
  assert.deepEqual(lintMap(map({})), [], "a map without them reads as before");
  assert.deepEqual(lintMap(map({ from: "fx3", hp: 180, maxHp: 180, ac: 15 })), []);
  for (const bad of [{ from: "" }, { from: 4 }, { hp: 0 }, { hp: 1.5 }, { maxHp: -1 }, { ac: "15" }, { hp: 200, maxHp: 180 }]) assert.ok(lintMap(map(bad)).length > 0, JSON.stringify(bad));
  const m = field();
  assert.equal(EDITS.wall(m, { wall: { ...w, from: "fx3", hp: 90, maxHp: 90, ac: 15 } }), undefined);
  assert.ok(!("from" in m.walls[0]), "a wall the DM draws never claims an effect");
  assert.deepEqual([m.walls[0].hp, m.walls[0].maxHp, m.walls[0].ac], [90, 90, 15], "its Hit Points stay");
});

// ---------- deltas (docs/specs/adventure-module.md, Decision 11; stage A2) ----------
import { applyMapDelta, diffMap, mapDeltaShape } from "../src/map.js";
import { STOCK_MAPS } from "../src/content/maps/index.js";
import { objectDef } from "../src/walls.js";

const roundTrip = (m, p) => {
  const d = diffMap(m, p), back = applyMapDelta(m, d);
  assert.deepEqual(back, p);
  assert.equal(JSON.stringify(back), JSON.stringify(p), "the same JSON, keys in the same order");
  assert.equal(mapDeltaShape(JSON.parse(JSON.stringify(d))), null);
  assert.deepEqual(applyMapDelta(m, JSON.parse(JSON.stringify(d))), p, "a delta read back from JSON gives the same map");
  return d;
};

test("a map unchanged has an empty delta, and applying it gives a copy", () => {
  const m = field();
  assert.deepEqual(diffMap(m, structuredClone(m)), { ops: [] });
  const back = applyMapDelta(m, { ops: [] });
  assert.deepEqual(back, m);
  assert.notEqual(back, m);
});

test("applyMapDelta(m, diffMap(m, p)) is p for every stock map after scripted play and editing", () => {
  for (const { id, map } of STOCK_MAPS) {
    const s = newGame(5, map.grid === "square" ? { grid: "square" } : {});
    ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
    ok(apply(s, { type: "loadMap", map }, DM));
    const prepared = migrateMap(structuredClone(map));
    // Play: every region revealed, every door opened that can be, the party walking about (what it sees is remembered).
    for (const r of s.map.regions) if (!r.revealed) ok(apply(s, { type: "revealRegion", region: r.id }, DM));
    for (const o of s.map.objects) {
      const def = objectDef(o);
      if (def.kind !== "door") continue;
      const open = Object.keys(def.states).find((k) => k !== o.state && !def.states[k].blocks.length && !def.states[k].hidden);
      if (open) ok(apply(s, { type: "setObject", object: o.id, state: open }, DM));
    }
    const hero = Object.values(s.entities).find((e) => e.side === "party");
    for (const st of s.map.starts.slice(0, 3)) apply(s, { type: "place", actor: hero.id, to: { q: st.q, r: st.r } }, DM);
    // Editing: a tile painted, a tile taken away and painted back (its key moves to the end), a wall drawn, a region dropped,
    // an object added, a level renamed and lit.
    const L = s.map.levels[0], keys = Object.keys(L.tiles), [k0, k1] = [keys[0], keys[Math.floor(keys.length / 2)]];
    const at = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
    ok(apply(s, { type: "mapEdit", ops: [
      { op: "tile", level: L.id, at: at(k1), tile: { t: "stone", h: 2 } },
      { op: "level", level: { id: L.id, name: `${L.name} (flooded)`, light: "dim" } },
      { op: "wall", wall: { level: L.id, a: [0, 0], b: [5, 0] } },
      { op: "object", object: { def: "chest", level: L.id, at: at(k1) } },
    ] }, DM));
    const r0 = s.map.regions.at(-1);
    if (r0 && !Object.values(s.entities).some((e) => e.side === "party" && r0.hexes.includes(`${e.pos.q},${e.pos.r}`))) ok(apply(s, { type: "mapEdit", ops: [{ op: "unregion", id: r0.id }] }, DM));
    const t0 = structuredClone(L.tiles[k0]);
    if (!Object.values(s.entities).some((e) => `${e.pos.q},${e.pos.r}` === k0)) apply(s, { type: "mapEdit", ops: [{ op: "tile", level: L.id, at: at(k0) }, { op: "tile", level: L.id, at: at(k0), tile: t0 }] }, DM);
    const d = roundTrip(prepared, s.map);
    assert.ok(d.ops.length > 0, `${id}: play changed the map`);
    assert.ok(d.ops.some((o) => o.path[0] === "regions"), `${id}: the regions revealed are in the delta`);
  }
});

test("a delta names elements by id, and orders what moved", () => {
  const m = field();
  const p = structuredClone(m);
  p.objects.push({ id: "o2", def: "chest", level: "ground", at: { q: 1, r: 0 }, state: "closed" });
  p.objects.reverse();
  p.objects.find((o) => o.id === "o1").state = "open";
  p.levels[1].name = "Hayloft";
  delete p.levels[0].tiles["2,0"];
  p.levels[0].tiles["2,0"] = { t: "grass" };                         // the same tile, now last
  p.seen = { tiles: { ground: ["0,0"] } };
  const d = roundTrip(m, p);
  assert.ok(d.ops.some((o) => o.op === "set" && JSON.stringify(o.path) === JSON.stringify(["objects", { id: "o1" }, "state"])));
  assert.ok(d.ops.some((o) => o.op === "put" && o.value.id === "o2"));
  assert.ok(d.ops.some((o) => o.op === "order" && o.ids?.join() === "o2,o1"));
  assert.ok(d.ops.some((o) => o.op === "order" && o.path.at(-1) === "tiles"));
  // Taken away, and a whole level gone.
  const q = structuredClone(m);
  q.levels.pop(); q.starts = q.starts.filter((st) => st.level !== "loft"); q.objects = [];
  roundTrip(m, q);
  roundTrip(q, m);
});

test("a delta that names what the map lacks, or is not a delta, is refused whole", () => {
  const m = field();
  assert.throws(() => applyMapDelta(m, { ops: [{ op: "set", path: ["regions", { id: "nope" }, "revealed"], value: true }] }), /names regions\/#nope\/revealed, which this map does not have/);
  assert.throws(() => applyMapDelta(m, { ops: [{ op: "drop", path: ["walls"], id: "w9" }] }), /does not have/);
  assert.throws(() => applyMapDelta(m, { ops: [{ op: "put", path: ["objects"], value: { id: "o1" } }] }), /has it already/);
  assert.throws(() => applyMapDelta(m, { ops: [{ op: "eval", path: [] }] }), /not one a delta holds/);
  assert.throws(() => applyMapDelta(m, { ops: [{ op: "set", path: [["x"]], value: 1 }] }), /not one a delta holds/);
  assert.throws(() => applyMapDelta(m, "ops"), /a list of changes/);
  const before = JSON.stringify(m);
  assert.throws(() => applyMapDelta(m, { ops: [{ op: "set", path: ["name"], value: "X" }, { op: "del", path: ["nothing"] }] }));
  assert.equal(JSON.stringify(m), before, "the prepared map is never changed");
  // A key `__proto__` is a field like any other: it never reaches a prototype.
  const out = applyMapDelta(m, { ops: [{ op: "set", path: ["__proto__"], value: { polluted: true } }] });
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.hasOwn(out, "__proto__"), true);
});

// ---------- advice: a door with no floor beside it (#2067; docs/specs/buildings-look.md, Decision 4) ----------
const NO_FLOOR = "A door opens onto no floor on its level; wall the far side or give it a floor.";
const door = (over) => ({ id: "d1", def: "door-wooden", level: "ground", at: { q: 0, r: 0 }, state: "closed", edge: 0, ...over });

test("mapWarnings tells of a door that opens onto no floor on its level, on a side or a traced line", () => {
  const warn = (o) => mapWarnings(field({ objects: [o] }));
  // Floor on both sides.
  assert.deepEqual(warn(door()), []);
  // The loft is a disc of radius 1: a door on its rim opens onto air, though the ground is under it.
  const rim = door({ level: "loft", at: { q: 1, r: 0 } });
  assert.deepEqual(warn(rim), [`${NO_FLOOR} (Object "d1".)`]);
  assert.deepEqual(lintMap(field({ objects: [rim] })), [], "advice, not a problem: the map still loads");
  // A traced door on the same side, and one in the middle of the floor.
  const seg = ([a, b]) => ({ a, b });
  const { edge, ...traced } = door({ level: "loft", at: { q: 1, r: 0 } });
  assert.equal(warn({ ...traced, seg: seg(gridOf({}).edgeSegment({ q: 1, r: 0 }, edge)) }).length, 1);
  assert.deepEqual(warn({ ...traced, at: { q: 0, r: 0 }, seg: seg(gridOf({}).edgeSegment({ q: 0, r: 0 }, edge)) }), []);
  // Not a door, or a door that stands on no line: nothing to say.
  assert.deepEqual(warn({ id: "c", def: "chest", level: "loft", at: { q: 1, r: 0 }, state: "closed" }), []);
  assert.deepEqual(warn(traced), []);
});

test("mapWarnings tells of a door on a map with no entries, and reads a broken document without throwing", () => {
  const { entries, ...plain } = field({ starts: [{ q: -4, r: 0 }], objects: [door({ at: { q: 5, r: 0 } })] });
  assert.equal(mapWarnings(plain).length, 1);
  for (const o of [null, door({ edge: 9 }), door({ at: null }), door({ edge: undefined, seg: { a: 1 } }), door({ level: "none" }), door({ def: "toString" })])
    assert.deepEqual(mapWarnings({ ...plain, objects: [o] }), []);
  assert.deepEqual(mapWarnings({ objects: [door()] }), []);
});

// B2 (docs/specs/buildings-look.md, Decision 1; #2068): the map tool "Straighten walls". A zigzag along a row becomes one wall, every step is blocked as before,
// the document given is not changed, one level can be done alone, and the cover count is said.
test("straightenMap makes a zigzag along a row one wall, keeps every step's barrier, and counts the pairs whose cover changed", async () => {
  const { straightenMap, lintMap: lint, newMap: fresh } = await import("../src/map.js");
  const { edgeSegment } = await import("../src/walls.js");
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.key(h), { t: "stone" }]));
  const walls = [];
  for (let q = -3; q <= 3; q++) for (const [dq, dr] of [[0, 1], [-1, 1]]) {        // the sides between row 0 and row 1
    const at = { q, r: 0 }, edge = H.DIRS.findIndex(([a, b]) => a === dq && b === dr), [a, b] = edgeSegment(at, edge);
    for (const level of ["ground", "up"]) walls.push({ id: `w${walls.length + 1}`, level, a, b, kind: "wall" });
  }
  const doc = fresh({ levels: [{ id: "ground", name: "Ground", z: 0, tiles }, { id: "up", name: "Up", z: 10, tiles }], walls, starts: [{ q: 0, r: -3, z: 0 }] });
  const copy = structuredClone(doc);
  const r = straightenMap(doc);
  assert.deepEqual(doc, copy);
  assert.equal(r.same, true);
  assert.equal(r.before, 28);
  assert.ok(r.after < 10, `${r.after} walls`);
  assert.ok(r.merged.length >= 24);
  assert.ok(r.pairs > 0 && r.changed >= 0 && r.changed <= r.pairs);
  assert.deepEqual(lint(r.map), []);
  const one = straightenMap(doc, { level: "up" });
  assert.equal(one.map.walls.filter((w) => w.level === "ground").length, 14);
  assert.ok(one.map.walls.filter((w) => w.level === "up").length < 5);
  assert.equal(straightenMap(r.map).merged.length, 0);
  const sq = fresh({ grid: "square", levels: [{ id: "ground", name: "Ground", z: 0, tiles: { "0,0": { t: "stone" } } }] });
  assert.equal(straightenMap(sq).map, sq);
});
