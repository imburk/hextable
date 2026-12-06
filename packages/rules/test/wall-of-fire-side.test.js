// Issue #1353: Wall of Fire's hot side. The caster chooses a side of the wall when casting it (`choice: { of: "side" }`), and a creature that ends its turn within
// 10 feet of that side (`zone.side`) takes the wall's damage, as one that ends its turn in the wall does. Built to docs/specs/rules-expansion.md, "Build notes:
// Wall of Fire's hot side (#1353)". Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, areaHexes, current } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { squareRoom } from "./fixtures/square-room.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
const key = (h) => `${h.q},${h.r}`;
// Open grass, the wizard at the origin with slots for the wall, the rest of the party out of the way to the south-west.
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -6, 6], ["rogue", -7, 6], ["cleric", -6, 7]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 4: 3, 5: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("wall-of-fire");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 900;
  return s;
}
const spawn = (s, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 900; e.abil.dex = 1; return e; };
const fight = (s, center = { q: 0, r: 0 }) => ok(apply(s, { type: "startEncounter", center, radius: 14 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const burns = (events, id) => events.filter((e) => e.type === "damage" && e.target === id && e.dtype === "fire");
const wall = (s) => s.effects.find((x) => x.name === "Wall of Fire");
const cast = (s, more) => apply(s, { type: "cast", actor: "wizard", spell: "wall-of-fire", slot: 4, ...more }, DM);
// Every creature in `who` ends one turn of its own where it stands: how many times the fire burnt each as its turn ended.
function ends(s, who) {
  const out = {};
  for (const g of who) {
    turnOf(s, g.id);
    const r = ok(apply(s, { type: "endTurn", actor: g.id }, DM));
    out[key(g.pos)] = burns(r.events, g.id).length;
    assert.equal(r.events.filter((e) => e.type === "save" && e.id === g.id).length, 0, "no save");
  }
  return out;
}

test("the entry: a side chosen at the cast, 10 feet of it, still assist; the linter holds `zone.side` to a wall with that choice; the reader says it", () => {
  const def = SPELLS["wall-of-fire"].def;
  assert.deepEqual([def.choice, def.zone.side, def.tier], [{ of: "side" }, 10, "assist"]);
  assert.deepEqual(lint(def), []);
  const no = (change, re) => { const d = structuredClone(def); change(d); assert.ok(lint(d).some((m) => re.test(m)), JSON.stringify(lint(d))); };
  no((d) => { delete d.choice; }, /zone\.side/);
  no((d) => { delete d.zone.side; }, /a choice that no step uses/);
  no((d) => { d.zone.side = 12; }, /zone\.side/);
  no((d) => { d.zone.on = ["enter"]; }, /zone\.side/);
  no((d) => { delete d.target.area.placed; delete d.target.area.ring; }, /zone\.side/);
  no((d) => { d.choice.from = ["left", "right"]; }, /zone\.side/);
  const read = readEntry("spells", def);
  assert.deepEqual(read.problems, []);
  const text = read.lines.map((l) => l.text ?? l).join("\n");
  assert.match(text, /chooses which side of the wall works on creatures near it \(left or right of a straight wall/);
  assert.match(text, /ends its turn within 10 feet of the side of the wall the caster chose/);
});

test("a cast without a valid side is refused in plain words, and nothing is spent", () => {
  const s = field();
  spawn(s, 9, 0);
  fight(s); turnOf(s, "wizard");
  const before = JSON.stringify(s);
  const at = { hex: { q: 5, r: 0 } };
  for (const more of [at, { ...at, choice: "inside" }, { ...at, choice: "outside" }, { ...at, choice: "up" }, { ...at, choice: ["left"] }, { ...at, ring: true }, { ...at, ring: true, choice: "left" }, { ...at, ring: true, choice: "right" }, { ...at, toward: { q: 6, r: 0 }, choice: "inside" }]) {
    const r = cast(s, more);
    assert.match(r.error ?? "", /^Choose the side of Wall of Fire that burns: "left" or "right" of a straight wall .*"inside" or "outside" of a ring\.$/, JSON.stringify(more));
    assert.equal(JSON.stringify(s), before, "a refused cast changes nothing");
  }
  ok(cast(s, { ...at, choice: "left" }));
});

// The wizard at the origin casts the wall at (5, 0) with no direction: it runs across the line east from the caster, so its left (looking the way it runs, to the caster's right) is the far side, east.
for (const [side, hot] of [["left", "east"], ["right", "west"]]) {
  test(`a straight wall, ${side}: the ${hot} side burns a creature that ends its turn within 10 feet of it; the other side and 15 feet away do not; the wall itself is as before`, () => {
    const s = field();
    const inWall = spawn(s, 5, 0), e1 = spawn(s, 6, 0), e2 = spawn(s, 7, 0), e3 = spawn(s, 8, 0), w1 = spawn(s, 4, 0), w2 = spawn(s, 3, 0), w3 = spawn(s, 2, 0), walker = spawn(s, 9, -1);
    fight(s); turnOf(s, "wizard");
    const r = ok(cast(s, { hex: { q: 5, r: 0 }, choice: side }));
    const fx = wall(s), G = gridOf(s.map), cells = fx.zone.hexes.map((k) => { const [q, r_] = k.split(",").map(Number); return { q, r: r_ }; }), band = fx.zone.area.band;
    assert.equal(fx.zone.area.side, side);
    assert.deepEqual(burns(r.events, e1.id).length + burns(r.events, w1.id).length, 0, "nothing beside the wall as it appears");
    assert.equal(burns(r.events, inWall.id).length, 1, "the one in it saves as it appears, as before");
    // The band: no cell of the wall, every cell within two of a wall cell, all on the hot side (east of the wall is q + r/2 > 5 in feet across).
    const east = (k) => { const [q, r_] = k.split(",").map(Number); return q + r_ / 2 - 5; };
    assert.ok(band.length > 0 && band.every((k) => !fx.zone.hexes.includes(k)), "no cell of the wall");
    assert.ok(band.every((k) => { const [q, r_] = k.split(",").map(Number); return cells.some((c) => G.dist(c, { q, r: r_ }) <= 2); }), "within 10 feet of the wall");
    assert.ok(band.every((k) => (hot === "east" ? east(k) > 0 : east(k) < 0)), "only the chosen side");
    assert.equal(new Set(band).size, band.length);
    const got = ends(s, [inWall, e1, e2, e3, w1, w2, w3]);
    assert.deepEqual(got, hot === "east" ? { "5,0": 1, "6,0": 1, "7,0": 1, "8,0": 0, "4,0": 0, "3,0": 0, "2,0": 0 } : { "5,0": 1, "6,0": 0, "7,0": 0, "8,0": 0, "4,0": 1, "3,0": 1, "2,0": 0 });
    // Entering the band does nothing; ending the turn there does. (The walker comes in from the east, 15 feet from the wall, and stops 10 feet from it.)
    assert.equal(band.includes("9,-1"), false);
    assert.equal(band.includes("8,-1"), hot === "east");
    turnOf(s, walker.id);
    const into = ok(apply(s, { type: "move", actor: walker.id, to: { q: 8, r: -1 } }, DM));
    assert.equal(burns(into.events, walker.id).length, 0, "entering the band costs nothing");
    const end = ok(apply(s, { type: "endTurn", actor: walker.id }, DM));
    assert.equal(burns(end.events, walker.id).length, hot === "east" ? 1 : 0);
    if (hot === "east") {
      const d = burns(end.events, walker.id)[0];
      assert.ok(d.dice.length === 5 && d.dice.every((x) => x.sides === 8), "5d8");
      assert.ok(end.events.some((e) => e.type === "zone" && e.fx === fx.id && e.id === walker.id && e.why === "turnEnd"), "told as the wall's own turn end is");
    }
  });
}

// A wall cast with no direction is laid toward a cell (engine/world.js `across`: the cell nearest a point to the right of the caster's line), and on hexes that cell is seldom square to the
// caster's line. The side is judged against the line the wall was laid on, not against the true perpendicular: for some direction that lays exactly these cells, the band is every cell
// within two of the wall that lies strictly on the chosen side of that line, and no other.
test("a straight wall with no direction: the band is judged against the line the wall was laid on, on hexes and on squares, whatever the aim", () => {
  const judge = (s, aim, side, label) => {
    const G = gridOf(s.map), fx = wall(s), laid = [...fx.zone.hexes].sort(), own = new Set(laid), band = [...fx.zone.area.band].sort();
    const at = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
    const near = new Set();
    for (const k of laid) for (const c of G.range(at(k), 2)) if (!own.has(key(c)) && s.map.levels[0].tiles[key(c)]) near.add(key(c));
    // Every cell 5 to 8 steps from the aim that the engine lays these very cells toward.
    const ways = G.range(aim, 8).filter((d) => G.dist(aim, d) >= 5 && JSON.stringify(areaHexes(s, s.entities.wizard, SPELLS["wall-of-fire"], aim, d).map(key).sort()) === JSON.stringify(laid));
    assert.ok(ways.length > 0, `${label}: a direction that lays this wall`);
    const [ax, ay] = G.center(aim);
    const fits = ways.some((d) => {
      const [tx, ty] = G.center(d), len = Math.hypot(tx - ax, ty - ay), dx = (tx - ax) / len, dy = (ty - ay) / len;
      const off = (k) => { const [x, y] = G.center(at(k)); return dx * (y - ay) - dy * (x - ax); };
      const want = [...near].filter((k) => (side === "right" ? off(k) > 0.1 : off(k) < -0.1)).sort();
      return JSON.stringify(want) === JSON.stringify(band);
    });
    assert.ok(fits, `${label}: every cell of the band strictly on the ${side} of the line the wall was laid on, and every such cell in it (${band.join(" ")})`);
  };
  for (const aim of [{ q: 5, r: 0 }, { q: 4, r: 1 }, { q: 4, r: 2 }, { q: 3, r: 3 }, { q: 2, r: 4 }, { q: 1, r: 4 }, { q: 0, r: 5 }, { q: -2, r: 5 }, { q: 5, r: -1 }, { q: 5, r: -2 }, { q: 4, r: -3 }, { q: 3, r: -4 }, { q: 1, r: -5 }, { q: -3, r: -2 }]) for (const side of ["left", "right"]) {
    const s = field();
    spawn(s, 9, 0);
    fight(s); turnOf(s, "wizard");
    ok(cast(s, { hex: aim, choice: side }));
    judge(s, aim, side, `hexes ${key(aim)} ${side}`);
  }
  for (const aim of [{ q: 8, r: 7 }, { q: 7, r: 5 }, { q: 6, r: 3 }, { q: 4, r: 3 }, { q: 8, r: 9 }]) for (const side of ["left", "right"]) {
    const s = newGame(14);
    ok(apply(s, { type: "loadMap", map: squareRoom() }, DM));
    ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
    for (const [id, q, r] of [["fighter", 0, 14], ["rogue", 1, 14], ["cleric", 2, 14], ["wizard", 3, 7]]) s.entities[id].pos = { q, r, z: 0 };
    Object.assign(s.entities.wizard, { slots: { 4: 2 }, slotsMax: { 4: 2 } });
    s.entities.wizard.spells.push("wall-of-fire");
    for (const e of Object.values(s.entities)) e.hp = e.maxHp = 900;
    spawn(s, 14, 14);
    fight(s, { q: 8, r: 7 }); turnOf(s, "wizard");
    ok(cast(s, { hex: aim, choice: side }));
    judge(s, aim, side, `squares ${key(aim)} ${side}`);
  }
});

test("a straight wall with a direction: left and right are judged looking from the space aimed at toward the space it runs toward", () => {
  // The wall is laid on the row r = 4, clear of the caster. Looking east along it, south (a greater r) is on the right; looking west, on the left.
  for (const [toward, side, hotSouth] of [[{ q: 5, r: 4 }, "right", true], [{ q: 5, r: 4 }, "left", false], [{ q: 3, r: 4 }, "right", false], [{ q: 3, r: 4 }, "left", true]]) {
    const s = field();
    const south = spawn(s, 4, 6), north = spawn(s, 4, 2), far = spawn(s, 4, 7), farNorth = spawn(s, 4, 1);
    fight(s); turnOf(s, "wizard");
    ok(cast(s, { hex: { q: 4, r: 4 }, toward, choice: side }));
    const fx = wall(s), rows = [...new Set(fx.zone.area.band.map((k) => Number(k.split(",")[1])))].sort((x, y) => x - y);
    assert.ok(fx.zone.hexes.length >= 10 && fx.zone.hexes.every((k) => k.endsWith(",4")), "the wall runs east and west");
    assert.deepEqual(rows, hotSouth ? [5, 6] : [2, 3], "two rows on one side; a cell on the wall's own line past its ends is on neither side");
    assert.deepEqual(ends(s, [south, north, far, farNorth]), { "4,6": hotSouth ? 1 : 0, "4,2": hotSouth ? 0 : 1, "4,7": 0, "4,1": 0 }, `${JSON.stringify(toward)} ${side}`);
  }
});

for (const side of ["inside", "outside"]) {
  test(`a ringed wall, ${side}: a creature that ends its turn within 10 feet of the ring on that side burns; the other side does not; the ring itself is as before`, () => {
    const s = field();
    const centre = spawn(s, 6, 0), in1 = spawn(s, 7, 0), onRing = spawn(s, 8, 0), out1 = spawn(s, 9, 0), out2 = spawn(s, 10, 0), out3 = spawn(s, 11, 0);
    fight(s); turnOf(s, "wizard");
    ok(cast(s, { hex: { q: 6, r: 0 }, ring: true, choice: side }));
    const fx = wall(s), G = gridOf(s.map), at = { q: 6, r: 0 };
    assert.equal(fx.zone.hexes.length, 12, "the ring of twelve hexes, 20 feet across");
    const band = fx.zone.area.band.map((k) => { const [q, r] = k.split(",").map(Number); return G.dist(at, { q, r }); });
    assert.deepEqual([...new Set(band)].sort(), side === "inside" ? [0, 1] : [3, 4]);
    assert.equal(band.length, side === "inside" ? 7 : 18 + 24);
    const got = ends(s, [centre, in1, onRing, out1, out2, out3]);
    assert.deepEqual(got, side === "inside" ? { "6,0": 1, "7,0": 1, "8,0": 1, "9,0": 0, "10,0": 0, "11,0": 0 } : { "6,0": 0, "7,0": 0, "8,0": 1, "9,0": 1, "10,0": 1, "11,0": 0 });
  });
}

test("the band grows with the slot as the wall does; the DM's cast event says the side, a player is sent the band's cells (#1360) and not the side; it ends with the spell", () => {
  const s = field();
  const g = spawn(s, 7, 0);
  s.entities.wizard.owner = "pat";
  fight(s); turnOf(s, "wizard");
  const done = ok(apply(s, { type: "cast", actor: "wizard", spell: "wall-of-fire", slot: 5, hex: { q: 5, r: 0 }, choice: "left" }, DM));
  const fx = wall(s);
  assert.ok(fx.zone.area.band.includes("7,0") && fx.zone.area.band.includes("6,1"));
  const sent = view(s, { role: "player", userId: "pat" }).effects.find((x) => x.zone);
  assert.ok(sent && sent.zone.hexes.length === fx.zone.hexes.length, "the wall itself is sent");
  assert.deepEqual([sent.zone.area.band, sent.zone.area.side], [undefined, undefined], "the area is sent as its shape alone: no side, no band");
  // Since #1360 the band's cells are sent as a zone field of their own, cut to the cells sent of the map (wall-of-fire-band.test.js); here the party sees them all.
  assert.deepEqual(sent.zone.band, fx.zone.area.band, "the band's cells are sent, as a field of the zone");
  assert.ok(!JSON.stringify(sent).includes('"left"'), "the side's word is not");
  // The engine's `cast` event carries the side, as it carries any cast's choice: the DM and the history have it. A player is sent a cast without its choice (view.js), the caster's own player too.
  assert.equal(done.events.find((e) => e.type === "cast").choice, "left");
  for (const who of ["pat", "sam"]) {
    const got = viewEvents(done.events, s, { role: "player", userId: who });
    assert.ok(got.some((e) => e.type === "cast" && e.spell === "wall-of-fire"), "the cast itself is sent");
    assert.ok(!JSON.stringify(got).includes('"left"'), `${who} is not sent the side`);
  }
  turnOf(s, g.id);
  const end = ok(apply(s, { type: "endTurn", actor: g.id }, DM));
  assert.equal(burns(end.events, g.id)[0].dice.length, 6, "6d8 with a level 5 slot");
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: fx.id }, DM));
  assert.equal(wall(s), undefined);
  turnOf(s, g.id);
  assert.equal(burns(ok(apply(s, { type: "endTurn", actor: g.id }, DM)).events, g.id).length, 0, "no wall, no band");
});

test("on squares: the band is the squares within two of the wall on the chosen side, and a ring has an inside and an outside", () => {
  const room = (side, more = {}) => {
    const s = newGame(14);
    ok(apply(s, { type: "loadMap", map: squareRoom() }, DM));
    ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
    for (const [id, q, r] of [["fighter", 0, 14], ["rogue", 1, 14], ["cleric", 2, 14], ["wizard", 3, 7]]) s.entities[id].pos = { q, r, z: 0 };
    Object.assign(s.entities.wizard, { slots: { 4: 2 }, slotsMax: { 4: 2 } });
    s.entities.wizard.spells.push("wall-of-fire");
    for (const e of Object.values(s.entities)) e.hp = e.maxHp = 900;
    const who = [[8, 7], [9, 7], [10, 7], [11, 7], [7, 7], [6, 7], [5, 7]].map(([q, r]) => spawn(s, q, r));
    fight(s, { q: 8, r: 7 }); turnOf(s, "wizard");
    ok(cast(s, { hex: { q: 8, r: 7 }, choice: side, ...more }));
    return { s, who, fx: wall(s) };
  };
  // A straight wall: a column of twelve squares at q = 8, across the line east from the caster. Left is east of it.
  for (const [side, sign] of [["left", 1], ["right", -1]]) {
    const { s, who, fx } = room(side);
    assert.ok(fx.zone.hexes.length === 12 && fx.zone.hexes.every((k) => k.startsWith("8,")));
    const qs = [...new Set(fx.zone.area.band.map((k) => Number(k.split(",")[0])))].sort((a, b) => a - b);
    assert.deepEqual(qs, sign > 0 ? [9, 10] : [6, 7], "two columns of squares on the chosen side");
    assert.deepEqual(ends(s, who), sign > 0 ? { "8,7": 1, "9,7": 1, "10,7": 1, "11,7": 0, "7,7": 0, "6,7": 0, "5,7": 0 } : { "8,7": 1, "9,7": 0, "10,7": 0, "11,7": 0, "7,7": 1, "6,7": 1, "5,7": 0 });
  }
  // A ring round (8, 7): the squares two steps from it. Inside is the nine squares within it; outside the two rings of squares round it.
  for (const side of ["inside", "outside"]) {
    const { s, who, fx } = room(side, { ring: true });
    const G = gridOf(s.map), at = { q: 8, r: 7 }, far = (k) => { const [q, r] = k.split(",").map(Number); return G.dist(at, { q, r }); };
    assert.ok(fx.zone.hexes.every((k) => far(k) === 2));
    assert.deepEqual([...new Set(fx.zone.area.band.map(far))].sort(), side === "inside" ? [0, 1] : [3, 4]);
    //                                   centre     1 in        the ring     1 out        the ring (west)  1 in (west)  1 out (west)
    assert.deepEqual(ends(s, who), side === "inside" ? { "8,7": 1, "9,7": 1, "10,7": 1, "11,7": 0, "7,7": 1, "6,7": 1, "5,7": 0 } : { "8,7": 0, "9,7": 0, "10,7": 1, "11,7": 1, "7,7": 0, "6,7": 1, "5,7": 1 });
  }
});
