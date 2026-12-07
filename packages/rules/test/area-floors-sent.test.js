// A level players are not sent is no floor to what players are sent (#1440, DEBT T200; docs/specs/rules-expansion.md, "Build note: a level not sent is no floor to what players are sent").
// #1433 and #1438 read the floor between a place and a lasting area's point of origin on the real map; a loft in a room not revealed was then a floor to a party creature under it, and players were sent the
// difference. space.js `areaCut` reads the floor on the tiles players are sent (and the tile the place stands on) for every reader of "is it in the area", keeps the real map where nothing a player is sent
// can turn on it, and the DM alone is told where the two differ. The twins are in packages/server/test/twin-area-floors.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { effectsOf, startEffect } from "../src/durations.js";
import { bandOf, holds, snapshot, unsentFloors, wallWay } from "../src/zones.js";
import { darkAt, difficultAt, obscuredAt, silentAt } from "../src/terrain.js";
import { allSent, areaCut, cutOff, sentTile } from "../src/space.js";
import { tileSent } from "../src/vision.js";
import { parse } from "../src/grid.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Grass at 0 ft over q -16..20, r -16..16; a stone loft 10 feet up over q -4..14, r 4..12, in a room (`loftroom`) that is not revealed unless `revealed`.
function field(revealed = false) {
  const g = {}, up = {};
  for (let q = -16; q <= 20; q++) for (let r = -16; r <= 16; r++) g[`${q},${r}`] = { t: "grass" };
  for (let q = -4; q <= 14; q++) for (let r = 4; r <= 12; r++) up[`${q},${r}`] = { t: "stone" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles: g }, { id: "loft", name: "Loft", z: 10, tiles: up }],
    regions: [{ id: "loftroom", name: "Loft room", level: "loft", hexes: Object.keys(up), revealed }] });
}
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
function yard(revealed = false) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric", "fighter", "rogue"].includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(revealed) }, DM));
  s.settings.autoEngage = false;
  const more = () => ({ slots: { 1: 9, 2: 9, 3: 9, 4: 9 }, slotsMax: { 1: 9, 2: 9, 3: 9, 4: 9 }, hp: 9000, maxHp: 9000 });
  Object.assign(s.entities.cleric, { pos: { q: -6, r: 8, z: 0 }, ...more() });       // on open ground west of the loft, 40 feet from the point
  Object.assign(s.entities.wizard, { pos: { q: -7, r: 8, z: 0 }, ...more() });
  Object.assign(s.entities.fighter, { pos: { q: -8, r: 14, z: 0 }, ...more() });
  Object.assign(s.entities.rogue, { pos: { q: -12, r: 14, z: 0 }, ...more() });
  for (const id of ["cleric", "wizard"]) s.entities[id].spells.push("stinking-cloud", "darkness", "silence", "spike-growth", "moonbeam");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 18, r: -14 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 16 }, DM));
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, revealed, "nothing has revealed the room");
  return { s, gid };
}
const SLOT = { "stinking-cloud": 3, darkness: 2, silence: 2, "spike-growth": 2, moonbeam: 2 };
function cast(s, spell, at, who = "cleric") {
  turnOf(s, who);
  const r = ok(apply(s, { type: "cast", actor: who, spell, slot: SLOT[spell], hex: at }, DM));
  return { r, fx: effectsOf(s).find((x) => x.spell === spell && x.source === who) };
}
const put = (s, id, pos) => { s.entities[id].pos = { ...pos }; return s.entities[id]; };
const POINT = { q: 2, r: 8, z: 10 }, UNDER = { q: 2, r: 8, z: 0 };      // on the loft, and the ground under it
const dmOnly = (events, re) => events.filter((e) => e.type === "manual" && e.partial === true && e.actor === null && re.test(e.text));

test("space.js `sentTile` gives vision.js `tileSent`'s answer for every tile, under each sight rule", () => {
  const { s } = yard();
  s.map.regions.push({ id: "west", name: "West", level: "g", hexes: ["-10,0", "-10,1", "-9,0"], revealed: true }, { id: "east", name: "East", level: "g", hexes: ["10,0", "10,1", "9,0"], revealed: false });
  s.map.seen = { tiles: { g: ["0,0", "1,0", "10,0", "-10,0"], loft: ["2,8"] }, objects: {}, at: {} };
  for (const rule of ["rooms", "los", "light"]) {
    s.settings.sight = rule;
    let sent = 0, kept = 0;
    for (const l of s.map.levels) for (const k of Object.keys(l.tiles)) {
      const a = sentTile(s, l.id, parse(k));
      assert.equal(a, tileSent(s, l.id, parse(k)), `${rule}: ${l.id} ${k}`);
      if (a) sent++; else kept++;
    }
    assert.ok(sent > 0 && kept > 0, `${rule}: some tiles are sent and some are not`);
    assert.equal(allSent(s), false);
  }
  s.map.seen.tiles.g.push("5,5");
  assert.equal(sentTile(s, "g", { q: 5, r: 5 }), true, "a tile made out since the last ask (the memory grew)");
  assert.equal(tileSent(s, "g", { q: 5, r: 5 }), true);      // (asked here too: vision.js keeps its sets by the count of tiles made out, and the next lines take one list away, DEBT T203 (4))
  // A level the party has made out no tile of (no list for it in `seen.tiles`), and no memory at all: nothing of it is sent under `light`.
  delete s.map.seen.tiles.loft;
  for (const l of s.map.levels) for (const k of Object.keys(l.tiles)) assert.equal(sentTile(s, l.id, parse(k)), tileSent(s, l.id, parse(k)), `light, no list for the loft: ${l.id} ${k}`);
  assert.equal(sentTile(s, "loft", { q: 2, r: 8 }), false, "the loft's room is revealed here or not: with no tile of the level made out, none is sent");
  delete s.map.seen;
  for (const l of s.map.levels) for (const k of Object.keys(l.tiles)) assert.equal(sentTile(s, l.id, parse(k)), tileSent(s, l.id, parse(k)), `light, no memory: ${l.id} ${k}`);
  assert.equal(sentTile(s, "g", { q: 0, r: 0 }), false);
  s.settings.sight = "rooms";
  for (const r of s.map.regions) r.revealed = true;
  assert.equal(allSent(s), true, "every region revealed under rooms: the ground players are sent is the map");
});

test("space.js `areaCut`: with every tile sent it is `cutOff`; a loft in a room not revealed is no floor to a place players are sent, for the party's area", () => {
  const { s } = yard(true);
  assert.equal(areaCut(s, UNDER, POINT, true), true, "the room is revealed: the loft is a floor, as #1438 rules");
  assert.equal(areaCut(s, UNDER, POINT, true), cutOff(s.map, UNDER, POINT));
  const { s: h, gid } = yard();
  assert.equal(cutOff(h.map, UNDER, POINT), true, "the real map: a floor between");
  assert.equal(areaCut(h, UNDER, POINT, true), false, "the party's area, a place on ground players are sent: no floor they are sent lies between");
  assert.equal(areaCut(h, UNDER, POINT, true, h.entities.fighter), false, "and a party creature there");
  assert.equal(areaCut(h, UNDER, POINT, false), true, "an area that is not the party's, its point on a tile players are not sent: the real map (a foe's Darkness in the loft does not reach the hall under it)");
  // The other way up: an area on the ground players are sent, whoever laid it.
  for (const ours of [true, false]) {
    assert.equal(areaCut(h, { q: 2, r: 8, z: 30 }, UNDER, ours), false, "a place in the air over the loft: the loft is not sent, so it is no floor");
    assert.equal(areaCut(h, POINT, UNDER, ours), true, "a place on the loft itself, in the room not revealed: the real map (a creature there is not caught through its own floor)");
    assert.equal(areaCut(h, POINT, UNDER, ours, h.entities[gid]), true, "a foe standing there");
    assert.equal(areaCut(h, POINT, UNDER, ours, h.entities.fighter), true, "a party creature standing there: the tile it stands on is a floor to it");
  }
  assert.equal(areaCut(h, null, UNDER, true), false);
  assert.equal(areaCut(h, UNDER, null, true), false);
});

test("space.js `areaCut` under the light rule: ground never made out is no floor, the tile a place stands on is, and ground made out is", () => {
  const { s } = yard(true);
  s.settings.sight = "light";
  s.map.seen = { tiles: { g: Object.keys(s.map.levels[0].tiles) }, objects: {}, at: {} };      // the ground is made out, the loft never
  assert.equal(areaCut(s, UNDER, POINT, true), false, "the loft has not been made out: no floor to the ground under it");
  assert.equal(areaCut(s, UNDER, POINT, false), true, "a foe's area laid on the loft never made out keeps the real map");
  assert.equal(areaCut(s, POINT, UNDER, true), true, "a place on the loft over the origin: its own tile is a floor (the room is revealed, so it is not the real map that says so)");
  s.map.seen.tiles.loft = ["2,8"];
  assert.equal(areaCut(s, UNDER, POINT, true), true, "the loft tile over the place is made out: a floor");
  assert.equal(areaCut(s, UNDER, POINT, false), true);
});

test("terrain.js: a party caster's Darkness, Silence and Spike Growth at a point on a loft not revealed fill the ground under it, and the DM alone is told at the cast", () => {
  for (const [spell, read] of [["darkness", (s) => darkAt(s, UNDER) && obscuredAt(s, UNDER) === "heavy"], ["silence", (s) => silentAt(s, UNDER)], ["spike-growth", (s) => difficultAt(s, UNDER, s.entities.fighter)]]) {
    const { s } = yard();
    const { r, fx } = cast(s, spell, POINT);
    assert.equal(read(s), true, `${spell}: the ground under the point is in it, as under a point in the air`);
    assert.deepEqual(unsentFloors(s, fx), ["Loft"]);
    assert.equal(dmOnly(r.events, new RegExp(`^${fx.name}: part of its area lies under or over ground the party has not made out \\(Loft\\)`)).length, 1, `${spell}: the DM alone is told, once`);
    // Once the room is revealed the loft is a floor players are sent: the ruling of #1438 holds again.
    s.map.regions.find((x) => x.id === "loftroom").revealed = true;
    assert.equal(read(s), false, `${spell}: with the room revealed the loft is a floor`);
    assert.deepEqual(unsentFloors(s, fx), []);
    // The same cast with the room revealed from the start tells the DM nothing.
    const { s: open } = yard(true);
    const again = cast(open, spell, POINT);
    assert.equal(read(open), false);
    assert.equal(dmOnly(again.r.events, /has not made out/).length, 0, `${spell}: nothing to tell where every tile is sent`);
  }
});

test("terrain.js: a foe's Darkness laid on a loft not revealed does not darken the ground under it (the real map), and one laid on the ground does not fill the room over it", () => {
  const { s, gid } = yard();
  const fx = startEffect(s, { name: "Darkness", spell: "darkness", source: gid, conc: false, duration: "10 minutes", level: 2 });
  const cols = []; for (let q = -1; q <= 5; q++) for (let r = 5; r <= 11; r++) cols.push(`${q},${r}`);
  fx.terrain = { area: { shape: "sphere", size: 15 }, hexes: cols, origin: { ...POINT }, obscured: "heavy", dark: true };
  assert.equal(darkAt(s, POINT), true, "the loft is dark");
  assert.equal(darkAt(s, UNDER), false, "the hall under it is not");
  assert.deepEqual(unsentFloors(s, fx), [], "the real map is kept: nothing for the DM to settle");
  fx.terrain.origin = { ...UNDER };
  assert.equal(darkAt(s, UNDER), true);
  assert.equal(darkAt(s, POINT), false, "a place in the room not revealed is judged on the real map: the floor keeps the Darkness out");
});

test("zones.js `holds`: a party creature under a loft not revealed saves against a party caster's Stinking Cloud laid at a point on it, and the DM alone is told; with the room revealed it does not", () => {
  const { s, gid } = yard();
  const { fx } = cast(s, "stinking-cloud", POINT);
  const f = put(s, "fighter", UNDER), g = put(s, gid, { q: 3, r: 8, z: 10 });
  assert.equal(holds(s, fx, f), true, "held, as under a point in the air");
  assert.equal(holds(s, fx, g), true, "a foe on the loft beside the point is held (the real map: no floor between)");
  let turn = [];      // the events of the action that starts the fighter's turn
  for (let i = 0; i < 60 && (i === 0 || current(s) !== "fighter"); i++) turn = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events;
  assert.equal(current(s), "fighter");
  assert.ok(turn.some((e) => e.type === "save" && e.id === "fighter" && e.abil === "con"), "the fighter saves at the start of its turn");
  const told = dmOnly(turn, /^Stinking Cloud: a floor of a level the party has not made out lies between .* and the point Stinking Cloud extends from/);
  assert.equal(told.length, 1, "the DM alone is told the floor should have kept it out");
  // The room revealed: the floor counts, as #1433 rules.
  s.map.regions.find((x) => x.id === "loftroom").revealed = true;
  assert.equal(holds(s, fx, f), false);
});

test("zones.js `holds`: a foe on a loft not revealed is not held by a cloud on the ground under it, and a party creature flying over that loft is (the loft is no floor players are sent)", () => {
  const { s, gid } = yard();
  const { fx } = cast(s, "stinking-cloud", UNDER);
  assert.equal(holds(s, fx, put(s, gid, { ...POINT })), false, "the foe in the room not revealed: the real map, its floor keeps the cloud out");
  assert.equal(holds(s, fx, put(s, "fighter", { q: 2, r: 8, z: 12.5 })), true, "a party creature in the air just over the loft, within the Sphere: no floor players are sent");
  assert.equal(cutOff(s.map, s.entities.fighter.pos, UNDER), true, "which the real map has");
});

test("a moved zone: the DM alone is told when the area comes under ground the party has not made out, once", () => {
  const { s } = yard();
  const { r, fx } = cast(s, "moonbeam", { q: -6, r: 0, z: 0 });
  assert.equal(dmOnly(r.events, /has not made out/).length, 0, "open ground: nothing to tell");
  const move = (to) => { turnOf(s, "rogue"); turnOf(s, "cleric"); return ok(apply(s, { type: "again", actor: "cleric", effect: fx.id, hex: to }, DM)); };
  s.entities.cleric.pos = { q: -6, r: 6, z: 0 };
  const under = move({ q: -3, r: 6, z: 0 });
  assert.deepEqual(fx.zone.origin, { q: -3, r: 6, z: 0 }, "the beam was moved under the loft's edge");
  assert.equal(dmOnly(under.events, /^Moonbeam: part of its area lies under or over ground the party has not made out \(Loft\)/).length, 1);
  const on = move({ q: -2, r: 6, z: 0 });
  assert.equal(dmOnly(on.events, /part of its area lies under or over/).length, 0, "moved again under the same loft: not told again");
});

// ---- `beside` and `inBody` (review of #1440): each fails when its reader asks `cutOff` on the real map again ----
// A Wall of Fire laid by hand as the cast lays it (area-floors.test.js `handWall`): twelve spaces at q = 4 from r = 4 running south, the band on its left (east), standing at `z`.
function handWall(s, z, source = "cleric") {
  const sp = SPELLS["wall-of-fire"].def;
  const fx = startEffect(s, { name: "Wall of Fire", spell: "wall-of-fire", source, conc: true, duration: "1 minute", level: 4 });
  const hexes = Array.from({ length: 12 }, (_, i) => ({ q: 4, r: 4 + i })), at = { q: 4, r: 4, z };
  const { ring, ...area } = sp.target.area;
  fx.zone = { area: { ...area, side: "left", band: bandOf(s, hexes, sp.zone.side, "left", { at, dir: wallWay(s, at, at, { q: 4, r: 5 }) }) }, on: [...sp.zone.on], once: sp.zone.once, hexes: hexes.map((h) => `${h.q},${h.r}`),
    origin: at, spare: [], steps: structuredClone(sp.zone.effects), src: { name: "Wall of Fire", dc: 15 }, last: {} };
  return fx;
}
// Ends `id`'s turn at `pos` and says what the wall did to it there.
function turnEndAt(s, fx, id, pos) {
  turnOf(s, id);
  put(s, id, pos);
  fx.zone.last = {};
  const ev = ok(apply(s, { type: "endTurn", actor: id }, DM)).events;
  return { burnt: ev.some((e) => e.type === "save" && e.id === id) || ev.some((e) => e.type === "damage" && e.target === id && e.dtype === "fire"),
    told: dmOnly(ev, /^Wall of Fire: a floor of a level the party has not made out lies between /).length };
}

test("zones.js `beside`: a party creature under a loft not revealed is burnt at its turn's end by the band of a party caster's Wall of Fire that stands at a point on the loft, and the DM alone is told", () => {
  const { s, gid } = yard();
  const fx = handWall(s, 10);      // its origin 10 feet up: on the loft, which no player is sent
  assert.ok(fx.zone.area.band.includes("6,6") && !fx.zone.hexes.includes("6,6"), "premise: 6,6 is in the band, east of the wall");
  // The band's heights start at the wall's origin, so only a creature whose head reaches them from the ground is beside it: a Huge one (15 feet), its space clear of the wall's own cells.
  s.entities.fighter.size = "huge";
  assert.equal(holds(s, fx, put(s, "fighter", { q: 6, r: 6, z: 0 })), false, "premise: it is not in the wall itself, so only `beside` can burn it");
  const under = turnEndAt(s, fx, "fighter", { q: 6, r: 6, z: 0 });
  assert.ok(under.burnt, "burnt, as beside a wall that stands at a point in the air: the loft is no floor players are sent");
  assert.equal(under.told, 1, "the DM alone is told the floor should have kept it out");
  // A foe on the loft itself, beside the wall there: the real map (it stands in the room not revealed), no floor between, burnt, and nothing to tell.
  const on = turnEndAt(s, fx, gid, { q: 5, r: 6, z: 10 });
  assert.ok(on.burnt && on.told === 0, "a foe on the loft beside the wall is burnt by the rules");
  // The room revealed: the loft is a floor, as #1438 rules.
  s.map.regions.find((x) => x.id === "loftroom").revealed = true;
  const open = turnEndAt(s, fx, "fighter", { q: 6, r: 6, z: 0 });
  assert.ok(!open.burnt && open.told === 0, "with the room revealed the creature under the loft is not beside the wall");
});

test("zones.js `beside`: a party creature in the air over a loft not revealed is burnt by the band of a wall on the ground under it; a foe standing on that loft is not", () => {
  const { s, gid } = yard();
  const fx = handWall(s, 0);       // on the ground under the loft, 20 feet high
  const over = turnEndAt(s, fx, "fighter", { q: 5, r: 6, z: 12.5 });
  assert.ok(over.burnt, "a party creature just over the loft, within the wall's height, over the band: the loft is no floor players are sent");
  assert.equal(over.told, 1, "the DM alone is told");
  const on = turnEndAt(s, fx, gid, { q: 5, r: 6, z: 10 });
  assert.ok(!on.burnt && on.told === 0, "a foe on the loft, in the room not revealed: the real map, its floor keeps the fire out");
  s.map.regions.find((x) => x.id === "loftroom").revealed = true;
  const open = turnEndAt(s, fx, "fighter", { q: 5, r: 6, z: 12.5 });
  assert.ok(!open.burnt && open.told === 0, "with the room revealed the loft is a floor");
});

test("zones.js `inBody`: a party creature under a loft not revealed is in the space of a party caster's zone laid out from a point on the loft; a foe on a loft over a space on the ground is not", () => {
  const body = (s, z, source = "cleric", space = "large") => {
    const fx = startEffect(s, { name: "Conjure Elemental", spell: "conjure-elemental", source, conc: true, duration: "1 minute", level: 5 });
    fx.zone = { area: { shape: "sphere", size: 5, space }, on: ["enter"], hexes: ["8,8", "8,9", "9,8", "7,8"], origin: { q: 8, r: 8, z }, body: ["8,8", "8,9", "9,8"], spare: [],
      steps: [{ save: "dex", condition: "restrained" }, { release: true }], src: { name: "Conjure Elemental", dc: 15 }, last: {} };
    return fx;
  };
  // The space is laid out from a point 10 feet up, in fact on the loft; the space stands from there up (DEBT T201: `inBody` judges height), so the party creature under the loft is a Huge one whose head (15 feet) reaches it.
  const { s, gid } = yard();
  const fx = body(s, 10);
  put(s, "fighter", { q: 9, r: 8, z: 0 }).size = "huge";
  put(s, gid, { q: 8, r: 9, z: 10 });
  let snap = snapshot(s);
  assert.ok(snap.fighter.has(`${fx.id}/body`), "under the loft: in the space, as under a point in the air");
  assert.ok(snap[gid].has(`${fx.id}/body`), "a foe on the loft in the space: the real map, no floor between");
  s.map.regions.find((x) => x.id === "loftroom").revealed = true;
  assert.ok(!snapshot(s).fighter.has(`${fx.id}/body`), "with the room revealed the loft is a floor");
  // The other way up: the space on the ground, a party creature in the air over the loft and a foe standing on it. The loft is 10 feet up, as high as a Large space stands, so the space is a Huge one (15 feet) here.
  const { s: t, gid: foe } = yard();
  const fy = body(t, 0, "cleric", "huge");
  put(t, "fighter", { q: 9, r: 8, z: 12.5 });
  put(t, foe, { q: 8, r: 9, z: 10 });
  snap = snapshot(t);
  assert.ok(snap.fighter.has(`${fy.id}/body`), "a party creature over the loft: the loft is no floor players are sent");
  assert.ok(!snap[foe].has(`${fy.id}/body`), "the foe in the room not revealed: the real map, its floor keeps it out of the space");
  // A foe's space laid out from the loft keeps the real map for the party creature under it.
  const { s: u, gid: caster } = yard();
  const fz = body(u, 10, caster);
  put(u, "fighter", { q: 9, r: 8, z: 0 }).size = "huge";
  assert.ok(!snapshot(u).fighter.has(`${fz.id}/body`), "a foe's zone laid on a tile players are not sent stops at that floor");
});
