// The readers of an area that still judged no floor or no height (#1445, DEBT T201; docs/specs/rules-expansion.md, "Build note: Globe, Shell, the space of a zone and two areas at a floor's edge"):
// terrain.js `inGlobe` and `inShell` stop at a floor between a creature and where the area is laid out from, read as players are sent the ground (space.js `areaCut`, #1440); zones.js `inBody` judges the
// height of the space; `areaCells` from a point keeps the columns that both the point and the area's origin reach past a floor's edge. The twins are in packages/server/test/twin-area-floors.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { effectsOf, startEffect } from "../src/durations.js";
import { areaCells, snapshot, unsentFloors } from "../src/zones.js";
import { inGlobe, inShell } from "../src/terrain.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Grass at 0 ft over q -16..20, r -16..16; a stone loft 10 feet up over q -4..14, r 4..12, in a room (`loftroom`) not revealed unless `revealed`.
function field(revealed) {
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
  const more = () => ({ slots: { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9 }, slotsMax: { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9 }, hp: 9000, maxHp: 9000 });
  Object.assign(s.entities.cleric, { pos: { q: -6, r: 8, z: 0 }, ...more() });
  Object.assign(s.entities.wizard, { pos: { q: 2, r: 8, z: 0 }, ...more() });      // under the loft
  Object.assign(s.entities.fighter, { pos: { q: 3, r: 8, z: 0 }, ...more() });
  Object.assign(s.entities.rogue, { pos: { q: -12, r: 14, z: 0 }, ...more() });
  s.entities.wizard.spells.push("globe-of-invulnerability", "antilife-shell", "stinking-cloud", "dispel-magic", "daylight");
  s.entities.cleric.spells.push("stinking-cloud", "dispel-magic", "daylight");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 18, r: -14 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 16 }, DM));
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, revealed);
  return { s, gid };
}
const SLOT = { "globe-of-invulnerability": 6, "antilife-shell": 5, "stinking-cloud": 3, "dispel-magic": 3, daylight: 3 };
function cast(s, who, spell, extra = {}) {
  turnOf(s, who);
  if (extra.hex) s.entities[who].pos = { q: extra.hex.q - 8, r: extra.hex.r, z: extra.hex.z };      // eight hexes west of the point, at its height
  const r = ok(apply(s, { type: "cast", actor: who, spell, slot: SLOT[spell], ...extra }, DM));
  return { r, fx: effectsOf(s).find((x) => x.spell === spell && x.source === who) };
}
const put = (s, id, pos) => { s.entities[id].pos = { ...pos }; return s.entities[id]; };
const dmOnly = (events, re) => events.filter((e) => e.type === "manual" && e.partial === true && e.actor === null && re.test(e.text));
const reveal = (s) => { s.map.regions.find((x) => x.id === "loftroom").revealed = true; };

// A party creature in the air over the loft, within the Emanation's 10 feet of height of a caster on the ground under it: the loft is a floor between them on the real map and no floor players are sent.
const OVER = { q: 3, r: 8, z: 12.5 };

for (const [spell, area, inArea] of [["globe-of-invulnerability", "Globe of Invulnerability", inGlobe], ["antilife-shell", "Antilife Shell", inShell]]) {
  test(`${area}: a party creature in the air over a loft not revealed is in a party caster's area under it; a foe on the loft is not; with the room revealed the loft is a floor to both`, () => {
    const { s, gid } = yard();
    const { r, fx } = cast(s, "wizard", spell);
    assert.ok(fx.terrain, "the area is laid");
    assert.equal(inArea(s, fx, put(s, "fighter", { q: 3, r: 8, z: 0 })), true, "a creature beside the caster under the loft");
    assert.equal(inArea(s, fx, put(s, "fighter", OVER)), true, "over the loft: no floor players are sent lies between it and the caster");
    assert.equal(inArea(s, fx, put(s, gid, { q: 3, r: 8, z: 10 })), false, "a foe standing on the loft, in a room not revealed: the real map, its own floor is between");
    assert.equal(inArea(s, fx, put(s, gid, { ...OVER, q: 4 })), true, "a foe in the air over the loft: the loft is no floor players are sent");
    assert.equal(dmOnly(r.events, new RegExp(`^${area}: part of its area lies under or over ground the party has not made out \\(Loft\\)`)).length, 1, "the DM alone is told at the cast");
    assert.deepEqual(unsentFloors(s, fx), ["Loft"]);
    reveal(s);
    assert.equal(inArea(s, fx, put(s, "fighter", OVER)), false, "the room revealed: the loft is a floor, as #1438 rules");
    assert.equal(inArea(s, fx, put(s, gid, { ...OVER, q: 4 })), false);
    assert.equal(inArea(s, fx, put(s, "fighter", { q: 3, r: 8, z: 0 })), true, "beside the caster, no floor between");
    assert.deepEqual(unsentFloors(s, fx), []);
  });

  test(`${area}: with every tile sent a creature over a loft is cut off from the caster under it; with no loft it is in`, () => {
    const { s } = yard(true);
    const { r, fx } = cast(s, "wizard", spell);
    assert.equal(inArea(s, fx, put(s, "fighter", OVER)), false, "the loft is a floor");
    assert.equal(dmOnly(r.events, /has not made out/).length, 0, "nothing to tell: every tile is sent");
    s.map.levels = s.map.levels.filter((l) => l.id !== "loft");
    s.map.regions = [];
    assert.equal(inArea(s, fx, put(s, "fighter", OVER)), true, "no loft: in the air within the area");
  });

  test(`${area}: a foe's area laid by a caster on a loft not revealed stops at the loft's floor (the real map)`, () => {
    const { s, gid } = yard();
    const fx = startEffect(s, { name: area, spell, source: gid, conc: true, duration: "1 minute", level: 6 });
    put(s, gid, { q: 3, r: 8, z: 10 });      // on the loft, in the room not revealed
    fx.terrain = { area: { shape: "emanation", size: 10 }, hexes: spell === "antilife-shell" ? [] : ["3,8", "2,8", "4,8", "3,7", "3,9", "2,9", "4,7"], origin: { q: 3, r: 8, z: 10 }, ...(spell === "antilife-shell" ? { shell: true, follows: gid } : { globe: true }) };
    assert.equal(inArea(s, fx, put(s, "fighter", { q: 2, r: 8, z: 0 })), false, "a party creature on the ground under the foe's loft: not in it");
    assert.equal(inArea(s, fx, put(s, "rogue", { q: 2, r: 8, z: 10 })), true, "a creature on the loft beside it is");
  });
}

test("zones.js `inBody`: the space stands from its origin up the height of its size: a creature flying above it, or under it, is not in it", () => {
  const { s } = yard(true);
  const fx = startEffect(s, { name: "Conjure Elemental", spell: "conjure-elemental", source: "cleric", conc: true, duration: "1 minute", level: 5 });
  fx.zone = { area: { shape: "sphere", size: 5, space: "large" }, on: ["enter"], hexes: ["8,0", "8,1", "9,0", "7,0"], origin: { q: 8, r: 0, z: 20 }, body: ["8,0", "8,1", "9,0"], spare: [],
    steps: [{ save: "dex", condition: "restrained" }, { release: true }], src: { name: "Conjure Elemental", dc: 15 }, last: {} };      // a spirit hanging in the air, 20 feet up
  const held = (z, size = "medium") => { put(s, "fighter", { q: 9, r: 0, z }).size = size; return snapshot(s).fighter.has(`${fx.id}/body`); };
  assert.equal(held(20), true, "a flyer in it");
  assert.equal(held(29), true, "a flyer 9 feet up: the spirit is 10 feet high, from 20 to 30");
  assert.equal(held(30), false, "a flyer 10 feet up stands over it");
  assert.equal(held(80), false, "a flyer 60 feet over the space it is laid out from is not in that space");
  assert.equal(held(15), false, "a Medium flyer whose head (5 feet) reaches only the spirit's feet is under it");
  assert.equal(held(10), false, "and one 10 feet under it");
  assert.equal(held(15, "large"), true, "a Large creature 5 feet under it: its 10 feet of height reach into the space");
  assert.equal(held(10, "large"), false, "a Large creature 10 feet under it reaches only its feet");
});

// ---- areaCells at a floor's edge ----
// A Stinking Cloud laid out on the ground at 13,8 under the loft's east edge (the loft runs to q 14): its 20-foot Sphere spreads past the edge. Darkness (15 feet) on the loft at the same column: where the two meet.
test("zones.js `areaCells` from a point: a floor between the two origins keeps the columns past the floor's edge that both reach", () => {
  const { s } = yard(true);
  const cloud = cast(s, "cleric", "stinking-cloud", { hex: { q: 13, r: 8, z: 0 } }).fx;
  const east = ["15,8", "16,8", "17,8"], under = ["13,8", "12,8", "11,8"];
  for (const k of [...east, ...under]) assert.ok(areaCells(s, cloud).has(k), `premise: the cloud covers ${k}`);
  const full = areaCells(s, cloud, { q: 13, r: 8, z: 0 });
  assert.ok(under.every((k) => full.has(k)) && east.every((k) => full.has(k)), "from a point on the ground beside it: every column");
  const from = { q: 13, r: 8, z: 10 };      // on the loft over the cloud's centre: the loft is between the two points of origin
  const cells = areaCells(s, cloud, from);
  assert.ok(cells instanceof Set && cells.size > 0, "kept, and not every column cut");
  for (const k of ["15,8", "16,8"]) assert.ok(cells.has(k), `${k}: past the loft's edge, both reach it with no floor between`);
  for (const k of under) assert.ok(!cells.has(k), `${k}: under the loft, where the floor is between the point and the cloud`);
  assert.ok(!cells.has("14,8"), "14,8 is the loft's last column: a floor over it");
});

test("zones.js `areaCells` from a point: two areas whose origins a floor parts meet past its edge; not under it", () => {
  const { s } = yard(true);
  const cloud = cast(s, "cleric", "stinking-cloud", { hex: { q: 13, r: 8, z: 0 } }).fx;
  // Daylight laid on the loft over the cloud's centre: its Sphere (60 feet) covers every column of the cloud, but the loft parts their origins.
  const day = cast(s, "wizard", "daylight", { hex: { q: 13, r: 8, z: 10 } });
  const cells = areaCells(s, cloud, day.fx?.terrain?.origin ?? day.fx?.zone?.origin ?? { q: 13, r: 8, z: 10 });
  assert.ok(cells.size > 0 && cells.has("16,8") && !cells.has("13,8"), "judged to overlap past the edge, not under the loft");
  assert.ok(areaCells(s, day.fx, cloud.terrain.origin).size > 0, "and the other way: the Daylight's Sphere meets the cloud's side of the edge");
});
