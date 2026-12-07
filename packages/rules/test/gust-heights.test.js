// A Gust of Wind's Line has a height when it disperses gas (#1420, DEBT T181 (1); docs/specs/rules-expansion.md, "Build notes: a Gust of Wind's Line has a height (#1420)"). Ruling (lead): the Line of
// strong wind is 10 feet wide and, as the engine has no height for a Line, 10 feet high, from its caster's feet at the cast (the surface it stands on, or its own height when it flies): the band [base, base + 10 ft],
// kept on the effect (`fx.line.band`) and set afresh each time the Line is laid out again. A gas cloud is dispersed when the band overlaps or touches the cloud's own heights (a Sphere: its radius above and below
// its centre and half a cell more, as zones.js `holds` measures it), so a cloud that holds the caster is always dispersed. A Line cast before the band (none kept) is judged by its columns, as before. Every test
// goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { effectsOf } from "../src/durations.js";
import { holds } from "../src/zones.js";
import { migrate } from "../src/migrate.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Grass everywhere at 0 ft; a loft at `loft` ft (stone) over the columns q -4..14, r 4..12, and a second one at `high` ft over q 2..14, r -6..-2 (`high` 0: none).
function field(loft, high) {
  const g = {}, up = {}, top = {};
  for (let q = -16; q <= 20; q++) for (let r = -16; r <= 16; r++) g[`${q},${r}`] = { t: "grass" };
  for (let q = -4; q <= 14; q++) for (let r = 4; r <= 12; r++) up[`${q},${r}`] = { t: "stone" };
  for (let q = 2; q <= 14; q++) for (let r = -6; r <= -2; r++) top[`${q},${r}`] = { t: "stone" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles: g }, { id: "loft", name: "Loft", z: loft, tiles: up }, ...(high ? [{ id: "top", name: "Top", z: high, tiles: top }] : [])] });
}
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// The wizard at (0,0) on the ground holds Gust of Wind; the cleric, the fighter and the rogue the clouds. A goblin far away keeps the fight going.
function yard({ loft = 40, high = 0 } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric", "fighter", "rogue"].includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(loft, high) }, DM));
  s.settings.autoEngage = false;
  const slots = () => ({ slots: { 1: 9, 2: 9, 3: 9 }, slotsMax: { 1: 9, 2: 9, 3: 9 }, hp: 9000, maxHp: 9000 });
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, ...slots() });
  Object.assign(s.entities.cleric, { pos: { q: -6, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.fighter, { pos: { q: -8, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.rogue, { pos: { q: -10, r: 14, z: 0 }, ...slots() });
  s.entities.wizard.spells.push("gust-of-wind");
  for (const id of ["cleric", "fighter", "rogue"]) (s.entities[id].spells ??= []).push("fog-cloud", "stinking-cloud");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 18, r: -14 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 16 }, DM));
  s.gid = gid;
  return s;
}
const SLOT = { "fog-cloud": 1, "stinking-cloud": 3 };
// `who` casts a cloud centred on `at` (with its height); hands back the effect.
function cloud(s, spell, at, who = "cleric") {
  turnOf(s, who);
  ok(apply(s, { type: "cast", actor: who, spell, slot: SLOT[spell], hex: at }, DM));
  const fx = effectsOf(s).find((x) => x.spell === spell && x.source === who);
  assert.ok(fx, `${spell} lasts`);
  assert.equal(fx.terrain.origin.z, at.z, "centred at the height named");
  return fx;
}
const gust = (s, hex = { q: 1, r: 0 }) => { turnOf(s, "wizard"); return ok(apply(s, { type: "cast", actor: "wizard", spell: "gust-of-wind", slot: 2, hex }, DM)); };
const line = (s) => effectsOf(s).find((x) => x.spell === "gust-of-wind");
const lasts = (s, fx) => effectsOf(s).includes(fx);
const columns = (s, fx) => fx.terrain.hexes.some((k) => line(s).zone.hexes.includes(k));
const ends = (events, fx) => events.filter((e) => e.type === "effectEnd" && e.fx === fx.id);

test("the same columns on another level: a cloud on a loft 40 feet up, over the Line, is not dispersed; one on the ground in those columns is", () => {
  const s = yard();
  const up = cloud(s, "fog-cloud", { q: 6, r: 0, z: 40 });      // a Sphere of 20 feet about 40 ft up: 17.5 to 62.5 ft (half a cell more, as `holds` rounds)
  const down = cloud(s, "stinking-cloud", { q: 8, r: 3, z: 0 }, "fighter");
  const r = gust(s);
  assert.deepEqual(line(s).line.band, { base: 0, height: 10 }, "the band: 10 feet up from the ground under the caster");
  assert.ok(columns(s, up) && columns(s, down), "both clouds share columns with the Line");
  assert.ok(lasts(s, up), "the cloud 17.5 to 62.5 feet up is above the band");
  assert.equal(ends(r.events, up).length, 0);
  assert.ok(!lasts(s, down), "the cloud on the ground is dispersed");
  assert.equal(ends(r.events, down)[0].why, "Gust of Wind dispersed it");
});

test("touching heights: a cloud centred 32.5 feet up reaches down to the band's top and is dispersed; one centred 35 feet up stops short of it and is not", () => {
  const s = yard({ loft: 32.5, high: 35 });
  const touch = cloud(s, "fog-cloud", { q: 8, r: 4, z: 32.5 });       // 10 to 55 ft: meets the band (0 to 10) at its top
  const clear = cloud(s, "stinking-cloud", { q: 8, r: -4, z: 35 }, "fighter");      // 12.5 to 57.5 ft
  const r = gust(s);
  assert.ok(columns(s, touch) && columns(s, clear));
  assert.ok(!lasts(s, touch), "a band that touches the cloud reaches it");
  assert.equal(ends(r.events, touch).length, 1);
  assert.ok(lasts(s, clear), "a band 2.5 feet short of it does not");
});

test("a Stinking Cloud that holds the caster is dispersed by the caster's Gust: the caster flying 20 or 22.5 feet above the cloud's centre, with no floor between", () => {
  for (const height of [20, 22.5]) {
    const s = yard();
    Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: height }, speeds: { ...s.entities.wizard.speeds, fly: 30 } });      // in the air over open ground: nothing under it
    s.entities.wizard.abil.con = 50;                      // it shrugs off the cloud's save at its turn's start, so it can cast
    const fx = cloud(s, "stinking-cloud", { q: 2, r: 0, z: 0 });      // on the ground below: up to 22.5 ft
    assert.ok(holds(s, fx, s.entities.wizard), `the cloud holds the caster ${height} ft above its centre`);
    const r = gust(s, { q: 1, r: 0, z: height });
    assert.deepEqual(line(s).line.band, { base: height, height: 10 });
    assert.ok(columns(s, fx));
    assert.ok(!lasts(s, fx), `dispersed (${height} ft)`);
    assert.equal(ends(r.events, fx)[0].why, "Gust of Wind dispersed it");
  }
});

// Changed by #1433 (DEBT T191): the same two heights with the caster standing on a loft over the cloud's centre. `holds` judges floors now, so the cloud on the ground under the loft does not hold the caster,
// and the Line (whose own floor test #1422 made) does not reach it: the old test asserted both through the floor.
test("a caster on a loft 20 or 22.5 feet above a cloud's centre is not in the cloud, and its Gust leaves it: the floor is between", () => {
  for (const loft of [20, 22.5]) {
    const s = yard({ loft });
    s.entities.wizard.pos = { q: 0, r: 6, z: loft };      // on the loft
    const fx = cloud(s, "stinking-cloud", { q: 2, r: 6, z: 0 });      // on the ground below: its Sphere reaches up to 22.5 ft
    assert.ok(!holds(s, fx, s.entities.wizard), `the cloud does not hold the caster ${loft} ft above its centre, over a floor`);
    const r = gust(s, { q: 1, r: 6, z: loft });
    assert.deepEqual(line(s).line.band, { base: loft, height: 10 });
    assert.ok(columns(s, fx));
    assert.ok(lasts(s, fx), `not dispersed (${loft} ft)`);
    assert.equal(ends(r.events, fx).length, 0);
  }
});

test("a flying caster's band goes up from its own height: a cloud on the ground under it is left, a cloud up at its height is dispersed", () => {
  const s = yard();
  const ground = cloud(s, "fog-cloud", { q: 8, r: 2, z: 0 });      // -22.5 to 22.5 ft
  const up = cloud(s, "stinking-cloud", { q: 8, r: 3, z: 40 }, "fighter");      // 17.5 to 62.5 ft
  turnOf(s, "wizard");
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 30 }, speeds: { ...s.entities.wizard.speeds, fly: 30 } });      // flying (a Fly Speed, as Fly gives), 30 ft over the ground
  const r = gust(s, { q: 1, r: 0, z: 30 });
  assert.equal(s.entities.wizard.pos.z, 30, "it stays up");
  assert.deepEqual(line(s).line.band, { base: 30, height: 10 }, "30 to 40 ft: the caster's own height");
  assert.ok(columns(s, ground) && columns(s, up));
  assert.ok(lasts(s, ground), "the cloud below the flyer is not reached");
  assert.ok(!lasts(s, up), "the cloud at the flyer's height is");
  assert.equal(ends(r.events, up).length, 1);
});

test("a Line laid out again after its caster climbs onto the loft: its band goes up from the loft, so it disperses the cloud there and not the one on the ground below", () => {
  const s = yard();
  const below = cloud(s, "fog-cloud", { q: 8, r: 10, z: 0 }, "fighter");      // on the ground under the loft
  const loft = cloud(s, "stinking-cloud", { q: 8, r: 7, z: 40 });            // on the loft
  gust(s);
  assert.ok(lasts(s, below) && lasts(s, loft) && !columns(s, below) && !columns(s, loft), "the Line along the wizard's row misses both");
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 8, z: 40 } }, DM));
  assert.deepEqual(s.entities.wizard.pos, { q: 0, r: 8, z: 40 }, "the wizard stands on the loft");
  assert.deepEqual(line(s).line.band, { base: 40, height: 10 }, "laid out again, from the loft");
  assert.ok(columns(s, loft), "the Line now runs through the loft's cloud");
  assert.ok(!lasts(s, loft), "the cloud on the loft is dispersed");
  assert.equal(ends(r.events, loft)[0].why, "Gust of Wind dispersed it");
  assert.ok(lasts(s, below), "the cloud 40 feet below it is not");
});

test("a hidden caster's Line keeps the band it was shown with: the caster climbs out of sight, the Line stays, and a cloud the Line from its new height would reach is the DM's", () => {
  const s = yard({ high: 40 });
  gust(s);
  const L = line(s), gh = s.entities[s.gid];
  // The Line is handed to the goblin, which is then hidden (as gust-disperses.test.js does).
  gh.pos = { q: 0, r: -3, z: 0 }; L.source = s.gid; L.line.at = { ...gh.pos }; L.line.dir = { q: 1, r: 0 };
  ok(apply(s, { type: "place", actor: s.gid, to: { q: 0, r: -4 } }, DM));
  ok(apply(s, { type: "place", actor: s.gid, to: { q: 0, r: -3 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -10, r: -10 } }, DM));
  gh.hidden = true;
  const shown = [...L.zone.hexes];
  assert.deepEqual(L.line.band, { base: 0, height: 10 });
  // It climbs onto the upper floor, 40 feet up: the Line is not laid out again, and keeps its band.
  ok(apply(s, { type: "place", actor: s.gid, to: { q: 2, r: -4, z: 40 } }, DM));
  assert.equal(gh.pos.z, 40);
  assert.ok(L.line.stale);
  assert.deepEqual(L.zone.hexes, shown);
  assert.deepEqual(L.line.band, { base: 0, height: 10 }, "the band the players were shown");
  // A cloud up there, in the shown Line's columns: the shown band (0 to 10 ft) does not reach it, so it lasts; the DM is told it may be theirs.
  turnOf(s, "cleric");
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "fog-cloud", slot: 1, hex: { q: 6, r: -4, z: 40 } }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "fog-cloud");
  assert.ok(fx && columns(s, fx), "it lasts, in the shown Line's columns");
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /The DM ends by hand/.test(e.text) && /Fog Cloud/.test(e.text)), "the DM is told");
});

test("an old Line (saved before the band) comes through migrate as it was and keeps judging by columns, also when laid out again", () => {
  const s = yard();
  gust(s);
  delete line(s).line.band;      // what a game saved before #1420 holds
  const old = migrate(JSON.parse(JSON.stringify(s)));
  assert.equal(line(old).line.band, undefined, "no band is made up for it");
  turnOf(old, "cleric");
  const r = ok(apply(old, { type: "cast", actor: "cleric", spell: "fog-cloud", slot: 1, hex: { q: 6, r: 0, z: 40 } }, DM));
  assert.ok(!effectsOf(old).some((x) => x.spell === "fog-cloud"), "a cloud cast into its columns, 40 feet up, is dispersed at once, as before");
  assert.equal(r.events.filter((e) => e.type === "effectEnd" && e.name === "Fog Cloud").length, 1);
  // Laid out again: still no band, still columns.
  const two = cloud(old, "stinking-cloud", { q: 8, r: 7, z: 40 }, "fighter");
  ok(apply(old, { type: "endTurn", actor: "fighter" }, DM));
  turnOf(old, "wizard");
  ok(apply(old, { type: "place", actor: "wizard", to: { q: 0, r: 8, z: 0 } }, DM));
  assert.equal(line(old).line.band, undefined);
  assert.ok(columns(old, two) && !lasts(old, two), "dispersed by columns from the ground");
  // Laid out again from the loft, 40 feet up: a cloud on the ground below in its new columns is still dispersed (a band from the loft would not reach it).
  const three = cloud(old, "fog-cloud", { q: 8, r: 15, z: 0 }, "rogue");
  assert.ok(!columns(old, three));
  ok(apply(old, { type: "endTurn", actor: "rogue" }, DM));
  turnOf(old, "wizard");
  ok(apply(old, { type: "place", actor: "wizard", to: { q: 0, r: 12, z: 40 } }, DM));
  assert.equal(line(old).line.band, undefined, "still no band");
  assert.ok(columns(old, three) && !lasts(old, three), "dispersed by columns from the loft");
  // The same game with the band the cast keeps: the cloud 40 feet up is left.
  const now = yard();
  gust(now);
  assert.ok(lasts(now, cloud(now, "fog-cloud", { q: 6, r: 0, z: 40 })));
});
