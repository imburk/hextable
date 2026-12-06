// #1403: Earthquake's fissures (`zone.fissures`). The caster names them on the cast (`fissures: [{ from, to }]`, each end a cell on the circle's edge); at the end of the turn of the cast (at once
// outside a fight) 1d6 is rolled and the first that many open: the ground of each band drops by its own 1d10 x 10 feet (a tile's `h`, map.js `trench`), and a creature on it makes a Dexterity save
// or falls in. Built to docs/specs/rules-expansion.md, "Build notes: #1403, Earthquake's fissures". Every game test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { gridOf, col, parse } from "../src/grid.js";
import { distToSegment } from "../src/walls.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { lintMap, trench } from "../src/map.js";
import { viewEvents, view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PLAYER = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const bonus = (e, n) => { e.saveBonus = Object.fromEntries(ABIL.map((k) => [k, n])); };
const SIZE = 30;      // the field reaches 30 cells from the middle: the circle (20 cells) is whole on it

// A flat field of grass with nothing on it, the caster north of the middle and off every fissure the tests name, the party's others where a test puts them (the cleric outside the circle), a foe
// inside the circle and off every fissure, so that a cast outside a fight lands and then starts one (the table rule `strikeFirst`). Everyone has 900 Hit Points and fails every save but the caster (+50, so its Concentration holds), unless a test says otherwise.
function field({ seed = 5, grid, where = {} } = {}) {
  const s = newGame(seed, grid ? { grid } : {});
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = {};
  for (let q = -SIZE; q <= SIZE; q++) for (let r = -SIZE; r <= SIZE; r++) if (grid === "square" || Math.abs(q + r) <= SIZE) tiles[`${q},${r}`] = { t: "grass" };
  const level = s.map.levels[0];
  s.map = { ...s.map, levels: [{ id: level.id, name: level.name, z: 0, tiles }], walls: [], objects: [], regions: [], starts: [] };
  delete s.map.entries; delete s.map.areas; delete s.map.seen;
  assert.deepEqual(lintMap(s.map), [], "the field is a map that can be played");
  s.settings.autoEngage = false; s.settings.strikeFirst = "all";
  for (const [id, [q, r]] of Object.entries({ wizard: [0, -5], fighter: [-8, 12], rogue: [-9, 12], cleric: [26, 0], ...where })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 8: 2 }, slotsMax: { 8: 2 } });
  s.entities.wizard.spells.push("earthquake");
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: -12 }, name: "Bait" }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; bonus(e, -50); }
  bonus(s.entities.wizard, 50);
  return s;
}
// A fight under way, on the caster's turn.
function fight(s) {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: SIZE }, DM));
  for (let i = 0; i < 20 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  return s;
}
const cast = (s, fissures, more = {}) => apply(s, { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, ...(fissures ? { fissures } : {}), ...more }, DM);
const endTurn = (s) => ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
const tile = (s, q, r) => s.map.levels[0].tiles[`${q},${r}`];
const lowered = (s) => Object.entries(s.map.levels[0].tiles).filter(([, t]) => (t.h ?? 0) < 0).map(([k]) => k);
const rolled = (events) => { const n = events.find((e) => e.type === "note" && /fissure/.test(e.text)); return n ? { count: +/rolled (\d)/.exec(n.text)[1], depths: [...n.text.matchAll(/(\d+) feet deep/g)].map((m) => +m[1]) } : null; };
const fxOf = (s) => s.effects.find((x) => x.spell === "earthquake");
// Three fissures across the circle on hexes: along r = 0, along r = 10 and along q = 10, every end 20 cells from the middle.
const WEST_EAST = { from: { q: -20, r: 0 }, to: { q: 20, r: 0 } };
const SOUTH = { from: { q: -20, r: 10 }, to: { q: 10, r: 10 } };
const EAST = { from: { q: 10, r: -20 }, to: { q: 10, r: 10 } };
// The cells of the circle whose centres lie within 5 feet of the line between the two ends (strictly; or exactly 5 feet, on one side): what "10 feet wide" is, measured without the engine's own band.
function near(s, f, feet = 5) {
  const G = gridOf(s.map), a = G.center(f.from), b = G.center(f.to), out = { inside: [], rim: [] };
  for (const h of G.range({ q: 0, r: 0 }, 20)) { const d = distToSegment(G.center(h), [a, b]); if (d < feet - 1e-6) out.inside.push(col(h)); else if (d <= feet + 1e-6) out.rim.push(col(h)); }
  return out;
}
// The first seed on which a run comes out as wanted (the dice are the game's own: a count is found, not forced).
function seeded(run, want, seeds = 80) {
  for (let seed = 1; seed <= seeds; seed++) { const got = run(seed); if (want(got)) return got; }
  assert.fail("no seed gave the roll the test needs");
}

test("the entry says `fissures`, is still assist, lints clean and reads back in plain words; the key is refused elsewhere", () => {
  const e = SPELLS.earthquake.def, lint = (def) => lintEntry("spells", def, { strict: false });
  assert.equal(e.zone.fissures, true); assert.equal(e.tier, "assist"); assert.deepEqual(lint(e), []);
  const read = readEntry("spells", e, {});
  assert.equal(read.problems?.length ?? 0, 0);
  assert.match(JSON.stringify(read), /name up to 6 fissures/);
  assert.match(e.effects.find((st) => st.manual).manual, /names none opens none/);
  assert.ok(lint({ ...e, zone: { ...e.zone, fissures: 2 } }).some((m) => /zone\.fissures/.test(m)), "only true");
  assert.ok(lint({ ...e, zone: { ...e.zone, on: ["turnEnd"] } }).some((m) => /zone\.fissures/.test(m)), "only on a zone of its caster's turn ends");
  assert.ok(lint({ ...e, target: { area: { shape: "sphere", size: 100 } } }).some((m) => /zone\.fissures/.test(m)), "only on a cylinder");
});

test("map.js trench: the tiles' own heights drop, water and ground over another floor are left and named, and the old map is not written to", () => {
  const map = { levels: [{ id: "g", z: 0, tiles: { "0,0": { t: "grass" }, "1,0": { t: "stone", h: 2.5 }, "2,0": { t: "water", depth: 10 }, "3,0": { t: "grass" }, "4,0": { t: "grass", h: 20 } } }, { id: "cellar", z: -20, tiles: { "3,0": { t: "stone" } } }] };
  const before = JSON.stringify(map);
  const r = trench(map, { depths: { "0,0": 30, "1,0": 30, "2,0": 30, "3,0": 30, "4,0": 30, "9,9": 30 }, lo: -2.5, hi: 5 });
  assert.equal(JSON.stringify(map), before);
  assert.deepEqual(r.map.levels[0].tiles["0,0"], { t: "grass", h: -30 });
  assert.deepEqual(r.map.levels[0].tiles["1,0"], { t: "stone", h: -27.5 });
  assert.deepEqual(r.cut, [{ level: "g", key: "0,0", from: 0, to: -30 }, { level: "g", key: "1,0", from: 2.5, to: -27.5 }]);
  assert.deepEqual(r.left, [{ level: "g", key: "2,0", why: "water" }, { level: "g", key: "3,0", why: "floor" }, { level: "g", key: "4,0", why: "height" }]);
  assert.deepEqual(r.map.levels[0].tiles["4,0"], { t: "grass", h: 20 }, "ground above the area's height is not the area's: it is left, and named");
  assert.equal(r.map.levels[1], map.levels[1], "a level nothing was cut on is the same record");
  assert.equal(trench(map, { depths: { "9,9": 30 }, lo: -2.5, hi: 5 }).map, map, "nothing cut: the same map");
});

test("map.js trench (#1404): a floor the party is not sent does not stop the cut and goes down with the ground above it; a floor it is sent still does", () => {
  const map = { levels: [{ id: "g", z: 0, tiles: { "0,0": { t: "grass" }, "1,0": { t: "grass" } } }, { id: "cellar", z: -20, tiles: { "0,0": { t: "stone" }, "1,0": { t: "stone" } } }] };
  const r = trench(map, { depths: { "0,0": 30, "1,0": 30 }, lo: -2.5, hi: 5, sent: (level, k) => !(level === "cellar" && k === "0,0") });
  assert.deepEqual(r.map.levels[0].tiles["0,0"], { t: "grass", h: -30 }, "the ground over the floor nobody sent is cut");
  assert.deepEqual(r.map.levels[1].tiles["0,0"], { t: "stone", h: -30 }, "and the floor went down with it");
  assert.deepEqual(r.cut, [{ level: "g", key: "0,0", from: 0, to: -30 }, { level: "cellar", key: "0,0", from: -20, to: -50, under: true }]);
  assert.deepEqual(r.left, [{ level: "g", key: "1,0", why: "floor" }], "a floor that is sent still stops it");
  assert.equal(r.map.levels[0].tiles["1,0"], map.levels[0].tiles["1,0"]);
  assert.equal(JSON.stringify(map).includes("-30"), false, "the old map is not written to");
  const gone = trench(map, { depths: { "0,0": 30 }, lo: -2.5, hi: 5, sent: () => false });
  assert.equal(gone.cut.length, 2); assert.deepEqual(gone.left, []);
});

test("in a fight: three fissures named and a 1d6 of 2 opens the first two, at the end of the turn of the cast and not before; each is its own 1d10 x 10 feet deep and 10 feet wide", () => {
  const { s, r } = seeded((seed) => {
    const s = fight(field({ seed }));
    const c = ok(cast(s, [WEST_EAST, SOUTH, EAST]));
    assert.equal(rolled(c.events), null, "nothing is rolled on the cast");
    assert.deepEqual(lowered(s), [], "and no ground has dropped yet");
    assert.equal(fxOf(s).fissures.list.length, 3, "the named fissures wait on the effect");
    return { s, r: endTurn(s) };
  }, ({ r }) => { const x = rolled(r.events); return x?.count === 2 && x.depths[0] !== x.depths[1]; });
  const { count, depths } = rolled(r.events);
  assert.equal(count, 2); assert.equal(depths.length, 2);
  for (const d of depths) assert.ok(d >= 10 && d <= 100 && d % 10 === 0, `a depth of ${d} feet is 1d10 x 10`);
  assert.equal(fxOf(s).fissures, undefined, "nothing waits any more");
  // The first two, each at its own depth; where they do not cross, a cell is as deep as its own fissure. The third did not open.
  assert.equal(tile(s, 0, 0).h, -depths[0]); assert.equal(tile(s, -18, 0).h, -depths[0]); assert.equal(tile(s, 18, 0).h, -depths[0]);
  assert.equal(tile(s, 0, 10).h, -depths[1]); assert.equal(tile(s, -15, 10).h, -depths[1]);
  assert.equal(tile(s, 10, -10).h, undefined, "the third fissure stayed shut");
  // Ten feet wide: every cell whose centre is within 5 feet of a fissure's line dropped, none whose centre is further did, and the two bands are all that dropped.
  const a = near(s, WEST_EAST), b = near(s, SOUTH), got = new Set(lowered(s));
  for (const k of [...a.inside, ...b.inside]) assert.ok(got.has(k), `${k} lies in a fissure and dropped`);
  for (const k of got) assert.ok([...a.inside, ...a.rim, ...b.inside, ...b.rim].includes(k), `${k} dropped and lies within 5 feet of a fissure's line`);
  assert.deepEqual([-2, -1, 0, 1, 2].map((r0) => (tile(s, 0, r0).h ?? 0) < 0), [false, true, true, true, false], "across the first fissure: the rows of hexes whose centres are within 5 feet of its line");
  assert.deepEqual(lintMap(s.map), [], "the map is still one that can be played");
  // The fissures stay when the spell ends.
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: fxOf(s).id }, DM));
  assert.equal(fxOf(s), undefined);
  assert.equal(tile(s, 0, 0).h, -depths[0], "the ground stays open after the spell");
});

test("a 1d6 above the number named opens only those named", () => {
  const { s, r } = seeded((seed) => { const s = fight(field({ seed })); ok(cast(s, [WEST_EAST])); return { s, r: endTurn(s) }; }, ({ r }) => rolled(r.events)?.count >= 3);
  assert.equal(rolled(r.events).depths.length, 1);
  assert.ok(tile(s, 0, 0).h < 0);
});

test("a creature on a fissure that fails falls in (damage by the depth, Prone); one that saves stands at the nearest free space beside it, on the side away from the caster", () => {
  const { s, r, depth } = seeded((seed) => {
    const s = fight(field({ seed, where: { fighter: [5, 0], rogue: [-5, 0] } }));
    ok(cast(s, [WEST_EAST]));
    bonus(s.entities.rogue, 50);      // it keeps its feet from here on
    s.entities.fighter.hp = 900;
    const r = endTurn(s), x = rolled(r.events);
    return { s, r, depth: x?.depths[0] };
  }, ({ s, r }) => rolled(r.events)?.count >= 1 && current(s) !== "fighter");      // (a creature whose turn comes next stands up at its start: not the fighter's)
  const f = s.entities.fighter, g = s.entities.rogue;
  assert.deepEqual(f.pos, { q: 5, r: 0, z: -depth }, "the fighter is at the bottom");
  const fell = r.events.find((e) => e.type === "fell" && e.id === "fighter");
  assert.equal(fell.feet, depth);
  const hurt = r.events.filter((e) => e.type === "damage" && e.target === "fighter");
  assert.equal(hurt.length, 1); assert.equal(hurt[0].dtype, "bludgeoning");
  assert.equal(hurt[0].dice.length, depth / 10, "1d6 for every 10 feet");
  assert.equal(f.hp, 900 - hurt[0].amount);
  assert.ok(f.cond.prone, "and it lies Prone (the tremor had it Prone already: the fall is the engine's own, which leaves a creature it hurt Prone)");
  const save = r.events.filter((e) => e.type === "save" && e.id === "fighter");
  assert.equal(save.length, 2, "the tremor's save and the fissure's");
  assert.equal(save[1].against, "Earthquake"); assert.equal(save[1].dc, save[0].dc, "against the spell's own DC");
  assert.ok(save.every((e) => e.abil === "dex" && e.success === false));
  // The rogue stood on the middle row; the two nearest free spaces are two rows off on either side, and the caster stands to the north (r < 0): it goes south.
  assert.deepEqual(g.pos, { q: -6, r: 2, z: 0 });
  assert.equal(tile(s, -6, 2).h, undefined, "it stands on ground that did not drop");
  assert.ok(r.events.some((e) => e.type === "moved" && e.id === "rogue" && e.forced === true));
  assert.ok(!r.events.some((e) => e.type === "fell" && e.id === "rogue"));
  assert.equal(s.entities.cleric.pos.z, 0, "a creature outside the circle is untouched");
  assert.ok(!r.events.some((e) => e.type === "save" && e.id === "cleric"));
});

test("the caster in a fissure saves like anyone: it stands at the edge, or falls in", () => {
  const stood = seeded((seed) => { const s = fight(field({ seed, where: { wizard: [0, 0] } })); ok(cast(s, [WEST_EAST])); return { s, r: endTurn(s) }; }, ({ r }) => rolled(r.events)?.count >= 1);
  assert.equal(stood.s.entities.wizard.pos.z, 0);
  assert.equal(tile(stood.s, stood.s.entities.wizard.pos.q, stood.s.entities.wizard.pos.r).h, undefined, "the caster stands beside its fissure");
  assert.ok(Math.abs(stood.s.entities.wizard.pos.r) === 2, "two rows off the middle row it stood on");
  // A caster that fails: its Concentration is safe from the tremor (it is made to pass that one) and it fails the fissure's save.
  const fell = seeded((seed) => {
    const s = fight(field({ seed, where: { wizard: [0, 0] } }));
    ok(cast(s, [WEST_EAST]));
    // The end of the turn runs the tremor first, then the fissures: a caster that failed the tremor would lose the spell, and the fissures open all the same (the two happen together).
    bonus(s.entities.wizard, -50);
    return { s, r: endTurn(s) };
  }, ({ r }) => rolled(r.events)?.count >= 1);
  const depth = rolled(fell.r.events).depths[0];
  assert.equal(fell.s.entities.wizard.pos.z, -depth, "the caster fell into its own fissure");
  assert.ok(fell.r.events.some((e) => e.type === "fell" && e.id === "wizard" && e.feet === depth));
  assert.equal(fxOf(fell.s), undefined, "the tremor of that turn's end broke its Concentration, and the fissures opened with it");
  assert.ok(tile(fell.s, 0, 0).h < 0);
});

test("a caster whose Concentration breaks before the end of the turn opens no fissure", () => {
  const s = fight(field({ where: { wizard: [0, 0] } }));
  bonus(s.entities.wizard, -50);
  const c = ok(cast(s, [WEST_EAST]));
  assert.equal(fxOf(s), undefined, "it failed its own save at the cast: the spell is over");
  const r = endTurn(s);
  assert.equal(rolled(c.events), null); assert.equal(rolled(r.events), null);
  assert.deepEqual(lowered(s), []);
});

test("a cast that names no fissure opens none, rolls nothing for them, and the DM is told they are the DM's to cut", () => {
  const a = fight(field()), b = fight(field());
  const ca = ok(cast(a)), cb = ok(cast(b, []));
  assert.match(ca.events.find((e) => e.type === "manual" && !e.partial).text, /A cast that names none opens none.*the DM may cut them by hand/);
  const ra = endTurn(a), rb = endTurn(b);
  for (const [s, r] of [[a, ra], [b, rb]]) { assert.deepEqual(lowered(s), []); assert.equal(rolled(r.events), null); assert.equal(fxOf(s).fissures, undefined); }
  assert.equal(JSON.stringify(a), JSON.stringify(b), "an empty list is no fissures: the dice and the state are the same");
  void cb;
});

test("an invalid fissure is refused before anything changes: the state is byte-identical", () => {
  const s = fight(field());
  const before = JSON.stringify(s);
  const bad = [
    [[{ from: { q: -20, r: 0 }, to: { q: 3, r: 0 } }], /edge/],                                      // an end inside the circle
    [[{ from: { q: -25, r: 0 }, to: { q: 20, r: 0 } }], /edge/],                                     // an end outside it
    [[WEST_EAST, { from: { q: 20, r: 0 }, to: { q: 20, r: 0 } }], /Fissure 2.*same/],                 // no length
    [[WEST_EAST, WEST_EAST, WEST_EAST, WEST_EAST, WEST_EAST, WEST_EAST, WEST_EAST], /up to 6/],      // seven
    [[{ from: { q: -20, r: 0 } }], /up to 6/],                                                       // no end
    [[{ from: { q: -20.5, r: 0 }, to: { q: 20, r: 0 } }], /up to 6/],
    ["all", /up to 6/],
  ];
  for (const [fissures, why] of bad) {
    const r = cast(s, fissures);
    assert.equal(r.ok, false); assert.match(r.error, why);
    assert.equal(JSON.stringify(s), before);
  }
  // A spell with no fissures takes none.
  s.entities.wizard.spells.push("fireball"); s.entities.wizard.slots[3] = 1;
  const mark0 = JSON.stringify(s);
  const r = apply(s, { type: "cast", actor: "wizard", spell: "fireball", slot: 3, hex: { q: 0, r: 0 }, fissures: [WEST_EAST] }, DM);
  assert.equal(r.ok, false); assert.match(r.error, /opens no fissures/);
  assert.equal(JSON.stringify(s), mark0);
});

test("on squares: a fissure along a row is two squares wide, a creature on it falls and one that saves stands beside it", () => {
  const row = { from: { q: -20, r: 0 }, to: { q: 20, r: 0 } };
  const { s, r } = seeded((seed) => {
    const s = fight(field({ seed, grid: "square", where: { fighter: [5, 0], rogue: [-5, 0] } }));
    assert.equal(gridOf(s.map).kind, "square");
    ok(cast(s, [row]));
    bonus(s.entities.rogue, 50);
    return { s, r: endTurn(s) };
  }, ({ r }) => rolled(r.events)?.count >= 1);
  const depth = rolled(r.events).depths[0];
  const rows = [-2, -1, 0, 1, 2].filter((r0) => (tile(s, 0, r0).h ?? 0) < 0);
  assert.equal(rows.length, 2, "two squares across: 10 feet");
  assert.ok(rows.includes(0));
  for (const k of lowered(s)) assert.ok(rows.includes(parse(k).r), `${k} is in one of the two rows`);
  assert.equal(tile(s, 0, 0).h, -depth);
  assert.equal(s.entities.fighter.pos.z, -depth);
  assert.ok(r.events.some((e) => e.type === "fell" && e.id === "fighter" && e.feet === depth));
  const g = s.entities.rogue.pos;
  assert.equal(g.z, 0); assert.equal(tile(s, g.q, g.r).h, undefined);
  assert.ok(!rows.includes(g.r) && Math.abs(g.r) <= 2, "the rogue stands just beside the fissure");
  // A slanted fissure on squares is refused or opened by the same rule: both ends on the circle's edge.
  assert.deepEqual(lintMap(s.map), []);
});

test("outside a fight the fissures open at once after the cast, and one undo takes the whole cast back, fissures and falls included", () => {
  const { s, h, start, r } = seeded((seed) => {
    const s = field({ seed, where: { fighter: [5, 0] } }), h = createHistory(), start = JSON.stringify(s), before = mark(s);
    const r = ok(cast(s, [WEST_EAST, SOUTH]));
    h.record(before, s, describeStep({ type: "cast" }, r.events, before, s));
    return { s, h, start, r };
  }, ({ r }) => rolled(r.events)?.count >= 2);
  const { depths } = rolled(r.events);
  assert.equal(tile(s, 0, 0).h, -depths[0]); assert.equal(tile(s, 0, 10).h, -depths[1]);
  assert.equal(s.entities.fighter.pos.z, -depths[0]);
  assert.ok(r.events.some((e) => e.type === "encounterStart"), "the cast landed and then the fight started (the table's strikeFirst rule)");
  assert.ok(r.events.findIndex((e) => e.type === "fell" && e.id === "fighter") < r.events.findIndex((e) => e.type === "encounterStart"), "the fissures opened before it did");
  assert.equal(fxOf(s).fissures, undefined);
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), start, "undo: the ground is whole again, the fighter stands on it, the dice are where they were");
  assert.ok(h.redo(s));
  assert.equal(tile(s, 0, 0).h, -depths[0]);
});

test("where two fissures cross, the ground is as deep as the deeper of them", () => {
  const cross = { from: { q: 0, r: -20 }, to: { q: 0, r: 20 } };
  const { s, r } = seeded((seed) => { const s = field({ seed }); return { s, r: ok(cast(s, [WEST_EAST, cross])) }; }, ({ r }) => { const x = rolled(r.events); return x?.count >= 2 && x.depths[0] !== x.depths[1]; });
  const { depths } = rolled(r.events);
  assert.equal(tile(s, 0, 0).h, -Math.max(...depths));
  assert.equal(tile(s, 15, 0).h, -depths[0]); assert.equal(tile(s, 0, 15).h, -depths[1]);
});

test("a monster's cast names no fissures and opens none; the DM, casting for it, may name them", () => {
  const make = (seed) => {
    const s = field({ seed });
    const m = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 6 }, name: "Shaman" }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[m], { spells: ["earthquake"], slots: { 8: 1 }, slotsMax: { 8: 1 }, hp: 900, maxHp: 900 });
    bonus(s.entities[m], 50);
    return { s, m };
  };
  const { s, m } = make(5);
  const r = ok(apply(s, { type: "cast", actor: m, spell: "earthquake", slot: 8, hex: { q: 0, r: 0 } }, DM));
  assert.deepEqual(lowered(s), []); assert.equal(rolled(r.events), null);
  assert.match(r.events.find((e) => e.type === "manual" && !e.partial).text, /a monster's cast names none/);
  const named = seeded((seed) => { const g = make(seed); return { ...g, r: ok(apply(g.s, { type: "cast", actor: g.m, spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [WEST_EAST] }, DM)) }; }, ({ r: x }) => rolled(x.events)?.count >= 1);
  assert.ok(tile(named.s, 0, 0).h < 0);
});

test("an object or a wall over a fissure: the fissure opens and the DM is told what stands over it, by name", () => {
  const { r } = seeded((seed) => {
    const s = field({ seed });
    ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "crate1", def: "crate", level: s.map.levels[0].id, at: { q: 3, r: 0 }, name: "Old Crate" } }, { op: "wall", wall: { id: "wOld", level: s.map.levels[0].id, a: [-40, -20], b: [-40, 20] } }] }, DM));
    return { s, r: ok(cast(s, [WEST_EAST])) };
  }, ({ r: x }) => rolled(x.events)?.count >= 1);
  const told = r.events.find((e) => e.type === "manual" && e.partial && /can't open under a structure/.test(e.text));
  assert.ok(told, "the DM is told");
  assert.match(told.text, /Old Crate \(crate1\)/); assert.match(told.text, /wOld/);
});

// A creature the party does not know of, on a fissure: two games alike but for where a DM-hidden foe stands inside the circle when the turn of the cast ends (on the fissure, or 8 cells off it;
// put there after the cast, since a cast reveals whom it catches). It saves and falls in one and not in the other, and a player is sent the same events and the same view. Its dice come after
// everybody else's. (The server's `twin()` in packages/server/test/twin-worlds.test.js is the stronger check.)
test("a hidden creature on a fissure is told to no player: its save, its fall and where it lands are in nothing they are sent", () => {
  const world = (onIt) => seeded((seed) => {
    const s = field({ seed, where: { fighter: [5, 0], rogue: [-5, 0] } });
    for (const id of ["fighter", "rogue", "cleric", "wizard"]) s.entities[id].owner = PLAYER.userId;
    const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 27, r: 0 }, name: "Ghost" }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[gid], { hp: 900, maxHp: 900, hidden: true }); bonus(s.entities[gid], -50);
    // The hidden creature comes first among the game's creatures, before everyone the party knows of: it must still save last, or its dice would shift theirs.
    { const { [gid]: ghost, ...rest } = s.entities; s.entities = { [gid]: ghost, ...rest }; }
    assert.equal(Object.keys(s.entities)[0], gid);
    fight(s);
    ok(cast(s, [WEST_EAST]));
    s.entities[gid].hidden = true;      // (the start of a fight shows whoever is in its arena)
    s.entities[gid].pos = onIt ? { q: 9, r: 0, z: 0 } : { q: 9, r: 8, z: 0 };      // inside the circle in both worlds, so the tremor's dice are the same
    const r = endTurn(s);
    return { s, r, gid, sent: viewEvents(r.events, s, PLAYER).map((e) => JSON.stringify(e)), seen: JSON.stringify(view(s, PLAYER)) };
  }, ({ r }) => rolled(r.events)?.count >= 1, 20);
  const a = world(false), b = world(true);
  assert.equal(b.s.entities[b.gid].hidden, true);
  assert.equal(b.s.entities[b.gid].pos.z, -rolled(b.r.events).depths[0], "the hidden creature fell in (the case happened)");
  assert.equal(a.s.entities[a.gid].pos.z, 0, "and in the other world it did not");
  assert.ok(b.r.events.some((e) => e.type === "fell" && e.id === b.gid), "the DM is told of the fall");
  assert.deepEqual(b.sent, a.sent, "the party is sent the same events in both");
  assert.equal(b.seen, a.seen, "and the same view");
  assert.ok(!b.sent.join("").includes(`"${b.gid}"`) && !b.seen.includes(`"${b.gid}"`), "the hidden creature is named in nothing the party is sent");
  assert.ok(b.sent.some((e) => /"fell"/.test(e) && /"fighter"/.test(e)), "the party's own fall is told");
});

// The guard of the landing: a creature the party knows of lands blind to one it does not. A hidden creature stands on the very space the rogue steps back to; the rogue lands there all the same
// (where it lands must not say the space is taken), the DM alone is told, and a player is sent the same events as in a world where the hidden creature stands elsewhere in the circle.
test("a creature that saves lands blind to a hidden creature on its landing space: the same place, the same events to a player, and the DM is told", () => {
  const world = (onSpot) => seeded((seed) => {
    const s = field({ seed, where: { rogue: [-5, 0] } });
    for (const id of ["fighter", "rogue", "cleric", "wizard"]) s.entities[id].owner = PLAYER.userId;
    const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 27, r: 0 }, name: "Ghost" }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[gid], { hp: 900, maxHp: 900 }); bonus(s.entities[gid], -50);
    fight(s);
    ok(cast(s, [WEST_EAST]));
    bonus(s.entities.rogue, 50);
    s.entities[gid].hidden = true;
    s.entities[gid].pos = onSpot ? { q: -6, r: 2, z: 0 } : { q: 9, r: 8, z: 0 };      // inside the circle and off the fissure in both worlds: the same dice
    const r = endTurn(s);
    return { s, r, gid, sent: viewEvents(r.events, s, PLAYER).map((e) => JSON.stringify(e)) };
  }, ({ r }) => rolled(r.events)?.count >= 1, 20);
  const a = world(false), b = world(true);
  assert.deepEqual(a.s.entities.rogue.pos, { q: -6, r: 2, z: 0 });
  assert.deepEqual(b.s.entities.rogue.pos, { q: -6, r: 2, z: 0 }, "the rogue lands where it would have with nobody there");
  assert.deepEqual(b.s.entities[b.gid].pos, { q: -6, r: 2, z: 0 }, "the hidden creature is on that space (the case happened)");
  assert.deepEqual(b.sent, a.sent, "the party is sent the same events in both");
  const told = b.r.events.filter((e) => e.type === "manual" && e.partial && /into the space where Ghost stands/.test(e.text));
  assert.equal(told.length, 1, "the DM is told the two share a space");
  assert.ok(!a.r.events.some((e) => e.type === "manual" && /into the space where/.test(e.text ?? "")));
});

// What a player is sent of the opening: the ground (the map's tiles), and what befell the creatures it knows of. The roll, how many of the named fissures opened and their depths are the DM's.
test("the roll, the count and the depths are told to the DM alone; a player is sent no event that carries them", () => {
  const { s, r } = seeded((seed) => {
    const s = fight(field({ seed }));
    for (const id of ["fighter", "rogue", "cleric", "wizard"]) s.entities[id].owner = PLAYER.userId;
    ok(cast(s, [WEST_EAST, SOUTH, EAST]));
    return { s, r: endTurn(s) };
  }, ({ r }) => { const x = rolled(r.events); return x && x.count < 3; });
  const note = r.events.find((e) => e.type === "note" && /fissure/.test(e.text));
  assert.equal(note.hush, true); assert.equal(note.id, "wizard");
  const sent = JSON.stringify(viewEvents(r.events, s, PLAYER));
  assert.ok(!/fissure/i.test(sent), "nothing a player is sent says 'fissure'");
  assert.ok(!/feet deep/.test(sent) && !/rolled \d/.test(sent));
  assert.ok(JSON.stringify(view(s, PLAYER)).includes(`"h":${tile(s, 0, 0).h}`), "the ground that dropped is in the player's view, as tiles");
});

// A player's ends are on ground the party has explored, and to a player the area ends where explored ground does: nothing a player is refused or allowed hangs on ground it is not sent.
test("a player names ends on ground the party has explored: an end on unexplored ground is refused (byte-identical); an explored end beside unexplored ground is an edge to a player", () => {
  const make = () => {
    const s = field({ where: { cleric: [-26, 0] } });
    s.entities.wizard.owner = PLAYER.userId;
    s.map.regions = [{ id: "far", name: "The far side", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => parse(k).q >= 10), revealed: false }];
    assert.deepEqual(lintMap(s.map), []);
    return fight(s);
  };
  const across = [WEST_EAST], toFrontier = [{ from: { q: -20, r: 0 }, to: { q: 9, r: 0 } }];
  const s = make(), before = JSON.stringify(s);
  const refused = apply(s, { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: across }, PLAYER);
  assert.equal(refused.ok, false); assert.match(refused.error, /Pick places the party has explored for the ends of Earthquake's fissures/);
  assert.equal(JSON.stringify(s), before, "a refused cast changes nothing");
  // The same refusal whatever is there: an unexplored cell inside the circle that is no edge, and one with no ground at all.
  for (const to of [{ q: 12, r: 0 }, { q: 40, r: 0 }]) { const r = apply(s, { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [{ from: { q: -20, r: 0 }, to }] }, PLAYER); assert.equal(r.error, refused.error); assert.equal(JSON.stringify(s), before); }
  // The DM names the real edge, explored or not; and to the DM the frontier of explored ground is no edge.
  ok(apply(structuredClone(s), { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: across }, DM));
  assert.match(apply(structuredClone(s), { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: toFrontier }, DM).error, /edge/);
  // To a player the last explored cell before unexplored ground is an edge: the cast is taken, and the fissure runs between the two ends named and no further.
  const got = seeded(() => { const g = make(); ok(apply(g, { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: toFrontier }, PLAYER)); return { s: g, r: endTurn(g) }; }, ({ r }) => rolled(r.events)?.count >= 1, 1);
  assert.ok(tile(got.s, 0, 0).h < 0 && tile(got.s, 9, 0).h < 0);
  assert.equal(tile(got.s, 12, 0).h, undefined, "no further than the end named");
  // An explored cell with explored ground all round it is no edge to a player either.
  assert.match(apply(make(), { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [{ from: { q: -20, r: 0 }, to: { q: 3, r: 0 } }] }, PLAYER).error, /edge/);
});

test("ground in a fissure's path that lies outside the circle's 5-foot height is left, and the DM is told (not passed over silently)", () => {
  const { s, r } = seeded((seed) => {
    const s = field({ seed });
    for (const q of [12, 13, 14]) s.map.levels[0].tiles[`${q},0`] = { t: "grass", h: 15 };      // a rise on the fissure's line
    return { s, r: ok(cast(s, [WEST_EAST])) };
  }, ({ r }) => rolled(r.events)?.count >= 1);
  assert.equal(tile(s, 13, 0).h, 15, "the rise is not cut");
  assert.ok(tile(s, 0, 0).h < 0);
  const told = r.events.find((e) => e.type === "manual" && e.partial && /left as/.test(e.text));
  assert.match(told.text, /3 hexes whose ground lies more than 5 feet above or 2\.5 feet below/);
});

// The reviewer's map (#1403, re-review): the party knows the ground at an end (2.5 feet up), and a second level, in a region nobody has explored, has a tile in the same column at the height
// the spell is aimed at. Whether the end is explored is asked of the tiles the players are sent only: the cast is taken with the hidden tile there and without it.
test("a tile of an unexplored level in the column of a player's end neither hides the end nor shows it: the cast is taken either way", () => {
  const make = (hiddenTile) => {
    const s = field();
    s.entities.wizard.owner = PLAYER.userId;
    s.map.levels[0].tiles["-20,0"] = { t: "grass", h: 2.5 };
    if (hiddenTile) {
      s.map = { ...s.map, levels: [...s.map.levels, { id: "vault", name: "Vault", z: 0, tiles: { "-20,0": { t: "stone" } } }], regions: [{ id: "v", name: "v", level: "vault", hexes: ["-20,0"], revealed: false }] };
      assert.deepEqual(lintMap(s.map), []);
    }
    return fight(s);
  };
  const got = [false, true].map((h) => apply(make(h), { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [WEST_EAST] }, PLAYER));
  assert.deepEqual(got.map((r) => [r.ok, r.error]), [[true, undefined], [true, undefined]]);
});
