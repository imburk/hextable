// The other readers of "is it in the area" stop at a floor (#1438, DEBT T198; docs/specs/rules-expansion.md, "Build note: every reader of an area stops at a floor"). #1433 gave zones.js `holds` the floor
// test (space.js `floorBetween` from the area's settled point of origin); terrain.js `inside` (obscurement, magical Darkness, Silence, a spell's Difficult Terrain), zones.js `beside` (the band of a Wall of
// Fire's side), `inBody` (the space a zone is laid out from) and `areaCells` (Dispel Magic at a place and a spell's "overlaps") now make it too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { effectsOf, startEffect } from "../src/durations.js";
import { areaCells, bandOf, snapshot, wallWay } from "../src/zones.js";
import { darkAt, obscuredAt, silentAt } from "../src/terrain.js";
import { cutOff, settled } from "../src/space.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Grass at 0 ft over q -16..20, r -16..16; a stone loft `loft` feet up over q -4..14, r 4..12 (no tile at the columns in `holes`); `rise`: the ground of q 4..12, r -12..-6 stands 5 feet higher.
function field({ loft = 20, holes = [], rise = false } = {}) {
  const g = {}, up = {};
  for (let q = -16; q <= 20; q++) for (let r = -16; r <= 16; r++) g[`${q},${r}`] = rise && q >= 4 && q <= 12 && r >= -12 && r <= -6 ? { t: "grass", h: 5 } : { t: "grass" };
  for (let q = -4; q <= 14; q++) for (let r = 4; r <= 12; r++) if (!holes.includes(`${q},${r}`)) up[`${q},${r}`] = { t: "stone" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles: g }, { id: "loft", name: "Loft", z: loft, tiles: up }] });
}
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
function yard(opts) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric", "fighter", "rogue"].includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(opts) }, DM));
  s.settings.autoEngage = false;
  const slots = () => ({ slots: { 1: 9, 2: 9, 3: 9, 4: 9 }, slotsMax: { 1: 9, 2: 9, 3: 9, 4: 9 }, hp: 9000, maxHp: 9000 });
  Object.assign(s.entities.cleric, { pos: { q: -6, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.fighter, { pos: { q: -8, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.wizard, { pos: { q: -10, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.rogue, { pos: { q: -12, r: 14, z: 0 }, ...slots() });
  for (const id of ["cleric", "wizard"]) s.entities[id].spells.push("stinking-cloud", "darkness", "silence", "dispel-magic", "daylight");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 18, r: -14 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 16 }, DM));
  return s;
}
const SLOT = { "stinking-cloud": 3, darkness: 2, silence: 2, "dispel-magic": 3, daylight: 3 };
// The caster stands 8 hexes west of the point, at the point's own height (on the loft for a point on it).
function cast(s, spell, at, who = "cleric") {
  turnOf(s, who);
  s.entities[who].pos = { q: at.q - 8, r: at.r, z: at.z };
  const r = ok(apply(s, { type: "cast", actor: who, spell, slot: SLOT[spell], hex: at }, DM));
  return { r, fx: effectsOf(s).find((x) => x.spell === spell && x.source === who) };
}
const put = (s, id, pos) => { s.entities[id].pos = { ...pos }; return s.entities[id]; };

test("space.js: `settled` takes a height a step under its column's ground as on it; `cutOff` reads a place where it is and an origin settled", () => {
  const map = field({ rise: true });
  assert.equal(settled(map, { q: 8, r: -8, z: 0 }).z, 5, "a rise: on it");
  assert.equal(settled(map, { q: 8, r: 8, z: 0 }).z, 0, "on the ground already");
  assert.ok(cutOff(map, { q: 8, r: 8, z: 20 }, { q: 8, r: 8, z: 0 }), "the loft over an origin on the ground");
  assert.ok(!cutOff(map, { q: 8, r: -8, z: 5 }, { q: 8, r: -8, z: 0 }), "a rise is no floor");
  assert.ok(!cutOff(map, null, { q: 0, r: 0, z: 0 }) && !cutOff(map, { q: 0, r: 0, z: 0 }, null), "nothing to judge");
});

test("terrain.js `inside`: a Stinking Cloud's fog on the ground does not obscure the loft over it; open air and a hole in the loft do", () => {
  const s = yard({ holes: ["9,8"] });
  const { fx } = cast(s, "stinking-cloud", { q: 8, r: 8, z: 0 });
  assert.ok(fx.terrain.hexes.includes("8,8") && fx.terrain.obscured === "heavy");
  assert.equal(obscuredAt(s, { q: 8, r: 8, z: 0 }), "heavy", "in the fog");
  assert.equal(obscuredAt(s, { q: 8, r: 8, z: 20 }), null, "on the loft over it: within the Sphere's 20 feet, but a floor is between");
  assert.equal(obscuredAt(s, { q: 9, r: 8, z: 15 }), "heavy", "under a hole in the loft's floor, 15 feet up: no floor");
  const up = cast(s, "stinking-cloud", { q: 8, r: -4, z: 0 }, "wizard").fx;
  assert.ok(up.terrain.hexes.includes("8,-4"));
  assert.equal(obscuredAt(s, { q: 8, r: -4, z: 20 }), "heavy", "the same height over open ground");
});

test("terrain.js `inside`: Darkness on the loft leaves the ground under it lit and seen into; Silence on the ground does not hush the loft", () => {
  const s = yard();
  cast(s, "darkness", { q: 8, r: 8, z: 20 });
  assert.ok(darkAt(s, { q: 8, r: 8, z: 20 }), "on the loft, in the Darkness");
  assert.ok(!darkAt(s, { q: 8, r: 8, z: 0 }) && obscuredAt(s, { q: 8, r: 8, z: 0 }) === null, "on the ground under it: the floor is between");
  cast(s, "silence", { q: 2, r: 8, z: 0 }, "wizard");
  assert.ok(silentAt(s, { q: 2, r: 8, z: 0 }));
  assert.ok(!silentAt(s, { q: 2, r: 8, z: 20 }), "on the loft over the Sphere of Silence");
});

test("terrain.js `inside`: a rise is no floor", () => {
  const s = yard({ rise: true });
  cast(s, "stinking-cloud", { q: 8, r: -8, z: 0 });                               // centred at 0 ft over ground at 5
  assert.equal(obscuredAt(s, { q: 8, r: -8, z: 5 }), "heavy", "on the rise");
});

// A Wall of Fire laid by hand as the cast lays it (wall-of-fire-band.test.js), twelve spaces at q = 4 from r = 4 (under the loft: the floor is read in the lower position's own column, DEBT T199) running
// south, the band on its left (east), standing on the ground at 0.
function handWall(s, source = "cleric") {
  const sp = SPELLS["wall-of-fire"].def;
  const fx = startEffect(s, { name: "Wall of Fire", spell: "wall-of-fire", source, conc: true, duration: "1 minute", level: 4 });
  const hexes = Array.from({ length: 12 }, (_, i) => ({ q: 4, r: 4 + i })), at = { q: 4, r: 4, z: 0 };
  const { ring, ...area } = sp.target.area;
  fx.zone = { area: { ...area, side: "left", band: bandOf(s, hexes, sp.zone.side, "left", { at, dir: wallWay(s, at, at, { q: 4, r: 5 }) }) }, on: [...sp.zone.on], once: sp.zone.once, hexes: hexes.map((h) => `${h.q},${h.r}`),
    origin: at, spare: [], steps: structuredClone(sp.zone.effects), src: { name: "Wall of Fire", dc: 15 }, last: {} };
  return fx;
}
test("zones.js `beside`: a creature that ends its turn on a loft 10 feet up over the wall's hot side is not burnt; one on the ground under it is, and one on open ground past it", () => {
  const s = yard({ loft: 10 });
  const fx = handWall(s);
  assert.ok(fx.zone.area.band.includes("5,6") && fx.zone.area.band.includes("5,14") && !fx.zone.area.band.includes("3,6"), "premise: the band runs east of the wall");
  const burnt = (id, pos) => {
    turnOf(s, id);
    put(s, id, pos);
    fx.zone.last = {};
    const r = ok(apply(s, { type: "endTurn", actor: id }, DM));
    return r.events.some((e) => e.type === "save" && e.id === id) || r.events.some((e) => e.type === "damage" && e.target === id && e.dtype === "fire");
  };
  assert.ok(!burnt("fighter", { q: 5, r: 6, z: 10 }), "on the loft, within the wall's 20 feet of height, over the band: a floor is between it and the wall's origin");
  assert.ok(burnt("rogue", { q: 5, r: 6, z: 0 }), "on the ground under the loft, beside the wall: burnt");
  assert.ok(burnt("wizard", { q: 5, r: 14, z: 0 }), "on open ground beside the wall, past the loft: burnt");
});

test("zones.js `inBody`: a creature on a loft over the space a zone is laid out from is not in that space; one on the ground in it is", () => {
  const s = yard();
  const fx = startEffect(s, { name: "Conjure Elemental", spell: "conjure-elemental", source: "cleric", conc: true, duration: "1 minute", level: 5 });
  fx.zone = { area: { shape: "sphere", size: 5, space: "large" }, on: ["enter"], hexes: ["8,8", "8,9", "9,8", "7,8"], origin: { q: 8, r: 8, z: 0 }, body: ["8,8", "8,9", "9,8"], spare: [],
    steps: [{ save: "dex", condition: "restrained" }, { release: true }], src: { name: "Conjure Elemental", dc: 15 }, last: {} };
  put(s, "fighter", { q: 8, r: 8, z: 20 });
  put(s, "rogue", { q: 9, r: 8, z: 0 });
  const snap = snapshot(s);
  assert.ok(!snap.fighter.has(`${fx.id}/body`), "on the loft over the spirit's space");
  assert.ok(snap.rogue.has(`${fx.id}/body`), "in the spirit's space");
});

test("zones.js `areaCells` from a point: an area with a floor between it and the point covers none of its columns, and is still kept", () => {
  const s = yard();
  const { fx } = cast(s, "darkness", { q: 8, r: 8, z: 20 });
  assert.ok(areaCells(s, fx).has("8,8"), "with no point: the columns, as before");
  assert.ok(areaCells(s, fx, { q: 8, r: 8, z: 20 }).has("8,8"), "from the loft");
  const under = areaCells(s, fx, { q: 8, r: 8, z: 0 });
  assert.ok(under instanceof Set && under.size === 0, "from the ground under it: kept, but covering nothing");
});

test("Dispel Magic aimed at the ground under a loft leaves a Darkness on the loft; aimed at the loft, it ends it", () => {
  const s = yard();
  cast(s, "darkness", { q: 8, r: 8, z: 20 });
  const r = cast(s, "dispel-magic", { q: 8, r: 8, z: 0 }, "wizard").r;
  assert.ok(effectsOf(s).some((x) => x.spell === "darkness"), "the Darkness lasts: a floor is between it and the point");
  assert.ok(r.events.some((e) => e.type === "note" && /no spell ends/.test(e.text)));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  cast(s, "dispel-magic", { q: 8, r: 8, z: 20 }, "wizard");
  assert.ok(!effectsOf(s).some((x) => x.spell === "darkness"), "aimed at the loft: ended");
});

test("Daylight on the ground under a loft leaves a Darkness on the loft over it; one on open ground beside it ends one there", () => {
  const s = yard();
  cast(s, "darkness", { q: 8, r: 8, z: 20 });
  cast(s, "daylight", { q: 8, r: 8, z: 0 }, "wizard");
  assert.ok(effectsOf(s).some((x) => x.spell === "darkness" && x.source === "cleric"), "a floor between the two points of origin");
  const t = yard();
  cast(t, "darkness", { q: 8, r: -4, z: 0 });
  cast(t, "daylight", { q: 10, r: -4, z: 0 }, "wizard");
  assert.ok(!effectsOf(t).some((x) => x.spell === "darkness"), "no floor: dispelled as before");
});

test("a party caster's Dispel Magic reads the floor on the ground players are sent: under a loft in a room not revealed it ends the Darkness on the loft, and the DM alone is told", () => {
  const s = yard();
  cast(s, "darkness", { q: 8, r: 8, z: 20 });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(s.map.levels[1].tiles), revealed: false });
  const r = cast(s, "dispel-magic", { q: 8, r: 8, z: 0 }, "wizard").r;
  assert.ok(!effectsOf(s).some((x) => x.spell === "darkness"), "ended, as with no floor: the players are not sent the loft");
  const told = r.events.filter((e) => e.type === "manual" && /a floor of a level the party has not made out/.test(e.text));
  assert.equal(told.length, 1);
  assert.equal(told[0].actor, null, "no actor: the DM's alone");
});
