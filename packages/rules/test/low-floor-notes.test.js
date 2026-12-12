// #1447 (DEBT W109, W112). Every game test goes through apply().
//   W112: where the engine puts a party creature on ground under a floor of another level lower than it that players are not sent, it reads the room over that ground on the tiles they are sent
//   (`overFor`, #1444), so the place is the one it has with no such floor, and now the DM alone is told (`lowFloorNote`) at every such site: a wave's carry, a creature pushed aside by a wall,
//   Earthquake's edge and a flying move. `nearestFree` reads the room over the spot it finds.
//   W109: a party caster's cloud drifting on its own (Cloudkill) is read as players are sent the ground: its height, and who it comes to hold on ground they are not sent (spared, the DM told).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { startEffect } from "../src/durations.js";
import { col } from "../src/grid.js";
import * as H from "../src/hex.js";
import { nearestFree } from "../src/engine/world.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const bonus = (e, n) => { e.saveBonus = Object.fromEntries(ABIL.map((k) => [k, n])); };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);

// Open grass from -20 to 20 each way, the party alone on it, under the `light` sight rule with all the ground made out (`seen`): the party has no darkvision, and the loft below is dark.
function field(seed = 5, places = [["wizard", 0, 0], ["fighter", -3, 2], ["rogue", -4, 4], ["cleric", -1, 1]]) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = {};
  for (let q = -20; q <= 20; q++) for (let r = -20; r <= 20; r++) tiles[`${q},${r}`] = { t: "grass" };
  const lv = s.map.levels[0];
  s.map = { ...s.map, levels: [{ id: lv.id, name: lv.name, z: 0, tiles }], walls: [], objects: [], regions: [], starts: [] };
  delete s.map.entries; delete s.map.areas;
  s.settings.autoEngage = false;
  for (const [id, q, r] of places) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; e.senses = {}; }
  ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
  s.map.seen = { tiles: { [lv.id]: Object.keys(tiles) }, objects: {}, at: {} };
  return s;
}
// A loft 3 feet over `cells` (pairs), dark: never made out unless `made`.
const loft = (s, cells, made = false) => {
  const tiles = {};
  for (const [q, r] of cells) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: 3, light: "dark", tiles });
  if (made) s.map.seen.tiles.loft = Object.keys(tiles);
};
const band = (qs, rs) => qs.flatMap((q) => rs.map((r) => [q, r]));
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const dmOnly = (e) => e.type === "manual" && e.partial && e.actor === null;
const lowTold = (events, name) => events.filter((e) => dmOnly(e) && e.name === name && /a floor the party has not made out \(another level\) is less than its height over it/.test(e.text));
const sentOf = (events) => JSON.stringify(events.filter((e) => !dmOnly(e)));

// ---------- W112: a wave's carry ----------
// A foe's Tsunami (put in as a cast leaves it) carries the fighter west from (6, 1) at the start of its caster's turn, over ground under the loft.
const WAVE = [{ save: "str", onFail: [{ damage: "5d10", type: "bludgeoning" }] }];
test("a wave carrying a party creature onto ground under a floor never made out puts it where it goes with no floor, and the DM alone is told; under a floor made out it does not go there", () => {
  const run = (cells, made = false) => {
    const s = field(5, [["fighter", 6, 1], ["wizard", -12, 0], ["rogue", -12, 4], ["cleric", -12, 1]]);
    bonus(s.entities.fighter, -50);
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 10, r: 0 }, name: "Caster" }, DM));
    const g = byName(s, "Caster");
    g.hp = g.maxHp = 900;
    const fx = startEffect(s, { name: "Tsunami", spell: "tsunami", source: g.id, conc: true, duration: "6 rounds", level: 8 });
    const hexes = band(range(4, 8), range(-4, 4)).map(([q, r]) => col({ q, r }));
    fx.zone = { area: { shape: "line", size: 45, width: 25, height: 100, placed: true }, on: [], once: "round", drift: { feet: 50, carry: true }, wane: { height: 50, dice: 1 }, spare: [], hexes, origin: { q: 6, r: 0, z: 0 }, steps: structuredClone(WAVE), src: { name: "Tsunami", dc: 14, range: 5280 }, last: {} };
    if (cells) loft(s, cells, made);
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
    const events = [];
    for (let i = 0; i < 40 && current(s) !== g.id; i++) events.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events);
    return { s, events, at: s.entities.fighter.pos };
  };
  const none = run(null), under = band(range(-5, 5), [0, 1, 2]);
  assert.ok(none.at.q < 6, "the fighter was carried west");
  const got = run(under);
  assert.deepEqual(got.at, none.at, "to the same space under a floor never made out");
  assert.equal(lowTold(got.events, "Tsunami").length, 1, "the DM is told, once");
  assert.equal(lowTold(none.events, "Tsunami").length, 0, "and not with no floor");
  assert.equal(sentOf(got.events), sentOf(none.events), "the events a player can be sent are those with no floor");
  const seen = run(under, true);
  assert.notDeepEqual(seen.at, none.at, "a floor the party has made out keeps it from that ground");
  assert.equal(lowTold(seen.events, "Tsunami").length, 0);
});

// ---------- W112: a creature pushed aside by a wall ----------
test("a party creature a wall pushes aside onto ground under a floor never made out lands as with no floor, and the DM alone is told (Wall of Stone)", () => {
  const run = (cells, made = false) => {
    const s = field();
    s.entities.wizard.spells.push("wall-of-stone");
    Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
    ok(apply(s, { type: "place", actor: "fighter", to: { q: 4, r: 0 } }, DM));
    if (cells) loft(s, cells, made);
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } }, DM));
    return { s, events: r.events, at: s.entities.fighter.pos };
  };
  const none = run(null), under = band([2, 3], range(-4, 4));      // the near side, east of the wizard and west of the wall's line
  assert.ok(none.at.q < 4, `pushed to the caster's side: ${JSON.stringify(none.at)}`);
  const got = run(under);
  assert.deepEqual(got.at, none.at, "to the same space under a floor never made out");
  assert.equal(lowTold(got.events, "Wall of Stone").length, 1, "the DM is told");
  assert.equal(lowTold(none.events, "Wall of Stone").length, 0);
  assert.equal(sentOf(got.events), sentOf(none.events));
  assert.notDeepEqual(run(under, true).at, none.at, "a floor made out keeps it from that ground");
});

// W113: a creature not the party's that the party knows of is placed as a party creature is (its room read on the tiles players are sent, the DM told); one it does not know of keeps the real map.
test("a goblin the party sees, pushed aside by a wall onto ground under a floor never made out, lands as with no floor and the DM is told; one the DM hid is placed by the real map, and nothing is told", () => {
  const run = (cells, hidden = false) => {
    const s = field();
    s.entities.wizard.spells.push("wall-of-stone");
    Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Goblin", ...(hidden ? { hidden: true } : {}) }, DM));
    if (cells) loft(s, cells);
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } }, DM));
    return { events: r.events, at: byName(s, "Goblin").pos };
  };
  const under = band([2, 3], range(-4, 4)), none = run(null), got = run(under);
  assert.ok(none.at.q < 4, `pushed to the caster's side: ${JSON.stringify(none.at)}`);
  assert.deepEqual(got.at, none.at, "the goblin the party sees lands where it does with no floor");
  assert.equal(lowTold(got.events, "Wall of Stone").length, 1, "the DM is told");
  assert.equal(sentOf(got.events), sentOf(none.events));
  const hid = run(under, true), bare = run(null, true);
  assert.notDeepEqual(hid.at, bare.at, "the goblin the DM hid is kept from ground under the floor: the real map");
  assert.equal(lowTold(hid.events, "Wall of Stone").length, 0, "and nothing is told of a floor");
});

// ---------- W112: Earthquake's edge ----------
function seeded(run, want, seeds = 80) {
  for (let seed = 1; seed <= seeds; seed++) { const got = run(seed); if (want(got)) return got; }
  assert.fail("no seed gave the roll the test needs");
}
test("a party creature that keeps its feet as a fissure opens stands at the edge under a floor never made out as with no floor, and the DM alone is told (Earthquake)", () => {
  // The fight's field, the rogue on the fissure along r = 0 at (-5, 0): it saves and stands at (-6, 2) (earthquake-fissures.test.js), here under the loft in the hidden case.
  const run = (seed, cells) => {
    const s = field(seed, [["wizard", 0, -5], ["fighter", -8, 12], ["rogue", -5, 0], ["cleric", 19, 0]]);
    s.settings.strikeFirst = "all";
    Object.assign(s.entities.wizard, { slots: { 8: 2 }, slotsMax: { 8: 2 } });
    s.entities.wizard.spells.push("earthquake");
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: -12 }, name: "Bait" }, DM));
    for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; bonus(e, -50); }
    bonus(s.entities.wizard, 50);
    if (cells) loft(s, cells);
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 20 }, DM));
    turnOf(s, "wizard");
    ok(apply(s, { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [{ from: { q: -20, r: 0 }, to: { q: 20, r: 0 } }] }, DM));
    bonus(s.entities.rogue, 50);
    const r = ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
    return { s, events: r.events, at: s.entities.rogue.pos };
  };
  const under = band(range(-8, -4), [2, 3]);
  const opened = (x) => x.events.some((e) => e.type === "moved" && e.id === "rogue" && e.forced);
  const got = seeded((seed) => ({ seed, ...run(seed, under) }), opened);
  const none = run(got.seed, null);
  assert.deepEqual(none.at, { q: -6, r: 2, z: 0 }, "with no floor it stands at the edge");
  assert.deepEqual(got.at, none.at, "and there under a floor never made out");
  assert.equal(lowTold(got.events, "Earthquake").length, 1, "the DM is told");
  assert.equal(lowTold(none.events, "Earthquake").length, 0);
  assert.equal(sentOf(got.events), sentOf(none.events));
});

// ---------- W112: a flying move ----------
test("a party creature that flies onto ground under a floor never made out lands as with no floor, and the DM alone is told; a walker is told of by nothing", () => {
  const run = (cells, fly = true) => {
    const s = field();
    if (fly) s.entities.fighter.speeds = { ...(s.entities.fighter.speeds ?? {}), fly: 30 };
    if (cells) loft(s, cells);
    const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 4 } }, DM));
    return { events: r.events, at: s.entities.fighter.pos };
  };
  const under = band([0, 1, 2], [3, 4, 5]);
  const none = run(null), got = run(under);
  assert.deepEqual(none.at, { q: 1, r: 4, z: 0 });
  assert.deepEqual(got.at, none.at, "it lands where it does with no floor");
  assert.equal(lowTold(got.events, got.events.find(dmOnly)?.name).length, 1, "the DM is told, once");
  assert.equal(got.events.filter(dmOnly).length, 1, "and of nothing else");
  assert.equal(none.events.filter(dmOnly).length, 0);
  assert.equal(sentOf(got.events), sentOf(none.events));
  const walked = run(under, false);
  assert.deepEqual(walked.at, none.at, "a walker goes there too (walking reads no room over the ground, for anyone)");
  assert.equal(walked.events.filter(dmOnly).length, 0, "and the DM is not told: the real map would not have kept it out either");
});

// ---------- W112: `nearestFree` reads the room over the spot it finds ----------
test("nearestFree passes over a spot under a floor lower than the body that players are sent, whatever the body; one they are not sent is not read", () => {
  const s = field();
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Holder" }, DM));
  const at = { q: 5, r: 0, z: 0 }, ring = H.range(at, 1).filter((h) => H.dist(h, at) === 1);
  const goblin = byName(s, "Holder"), first = nearestFree(s, { size: "medium" }, at);
  assert.equal(H.dist(first, at), 1, "with no floor: the first cell of the ring");
  // A floor over every cell of the first ring: the spot is found on the second.
  const cells = ring.map((h) => [h.q, h.r]);
  const madeOut = structuredClone(s); loft(madeOut, cells, true);
  for (const body of [{ size: "medium" }, s.entities.fighter, goblin]) assert.equal(H.dist(nearestFree(madeOut, body, at), at), 2, `a floor made out keeps ${body.name ?? "a bare body"} off the first ring`);
  const dark = structuredClone(s); loft(dark, cells);
  // A floor never made out is not read for any body: where a visible foe lands, or a summon is put, never turns on a level players are not sent (the DM settles it: DEBT W115).
  for (const body of [{ size: "medium" }, s.entities.fighter, goblin]) assert.deepEqual(nearestFree(dark, body, at), first, `a floor never made out does not keep ${body.name ?? "a bare body"} off`);
});

// ---------- W109: a party caster's cloud drifting on its own ----------
// The party's Cloudkill, put in as a cast leaves it, centred on (0, 0); the wizard to the west, so at the start of its turn the cloud drifts 10 feet east, to (2, 0). Under the `rooms` sight rule columns
// 4 to 7 are a room the DM has not revealed (unless `made`), and a goblin stands at (5, 0), which the drift brings into the cloud. A foe's cloud: the caster at (-12, 0), on the same row, drifts it the same way.
const CLOUDKILL = [{ save: "con", dc: 14, half: true, onFail: [{ damage: "5d8", type: "poison" }] }];
const cloudkill = (s, source) => {
  const fx = startEffect(s, { name: "Cloudkill", spell: "cloudkill", source, conc: true, duration: "10 minutes", level: 5 });
  const hexes = H.range({ q: 0, r: 0 }, 4).map(H.col), origin = { q: 0, r: 0, z: 0 };
  fx.zone = { area: { shape: "sphere", size: 20 }, on: ["enter", "turnEnd"], once: "turn", drift: { feet: 10 }, spare: [], hexes, origin: { ...origin }, steps: structuredClone(CLOUDKILL), src: { name: "Cloudkill", dc: 14, range: 120 }, last: {} };
  fx.terrain = { area: { shape: "sphere", size: 20 }, hexes: [...hexes], origin: { ...origin }, obscured: "heavy" };
  return fx;
};
const driftField = (made) => {
  const s = field(5, [["wizard", -8, 0], ["fighter", -8, 1], ["rogue", -8, 2], ["cleric", -7, -1]]);
  ok(apply(s, { type: "setting", key: "sight", value: "rooms" }, DM));
  const lv = s.map.levels[0];
  s.map.regions.push({ id: "shut", name: "Shut", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => { const q = Number(k.split(",")[0]); return q >= 4 && q <= 7; }), revealed: made });
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Lurker" }, DM));
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Caster" }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; bonus(e, -50); }
  bonus(s.entities.wizard, 50);
  return s;
};
test("the party's Cloudkill drifting onto a creature on ground not made out spares it and tells the DM alone; on ground made out, or a foe's cloud, it is caught", () => {
  const run = (made, caster = "wizard") => {
    const s = driftField(made);
    const src = caster === "wizard" ? "wizard" : byName(s, "Caster").id;
    const was = s.map.regions.map((r) => r.revealed);
    ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 10 }, DM));
    s.map.regions.forEach((r, i) => { r.revealed = was[i]; });         // the DM's call shows the room of a foe it brings in (#1719); the drift is asked of a party that has not seen it
    turnOf(s, src);
    const fx = cloudkill(s, src);
    const events = [];
    events.push(...ok(apply(s, { type: "endTurn", actor: src }, DM)).events);
    for (let i = 0; i < 40 && current(s) !== src; i++) events.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events);
    return { s, fx, events, lurker: byName(s, "Lurker") };
  };
  const hidden = run(false);
  assert.deepEqual([hidden.fx.zone.origin.q, hidden.fx.zone.origin.r], [2, 0], "the cloud drifted to (2, 0)");
  assert.ok(hidden.fx.zone.spare.includes(hidden.lurker.id), "it spares the creature on ground not made out");
  assert.equal(hidden.lurker.hp, 900, "which made no save and took nothing");
  assert.ok(!hidden.events.some((e) => e.type === "save" && e.id === hidden.lurker.id));
  assert.equal(hidden.events.filter((e) => dmOnly(e) && /on ground the party has not made out/.test(e.text) && /spares it/.test(e.text)).length, 1, "the DM alone is told");
  const seen = run(true);
  assert.ok(!seen.fx.zone.spare.includes(seen.lurker.id) && seen.events.some((e) => e.type === "save" && e.id === seen.lurker.id), "on ground made out it is caught");
  const foes = run(false, "foe");
  assert.ok(!foes.fx.zone.spare.length && foes.events.some((e) => e.type === "save" && e.id === foes.lurker.id), "a foe's cloud is judged on the real map: it is caught");
});

test("the party's Cloudkill drifting over ground made out, under a floor never made out that is nearer its height, goes down as with no floor, and the DM alone is told; a foe's goes onto the floor", () => {
  const run = (lid, caster = "wizard") => {
    const s = field(5, [["wizard", -8, 0], ["fighter", -8, 1], ["rogue", -8, 2], ["cleric", -7, -1]]);
    for (const [k, t] of Object.entries(s.map.levels[0].tiles)) if (Number(k.split(",")[0]) >= 1) t.h = -10;
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Caster" }, DM));
    if (lid) { const tiles = {}; for (const [q, r] of band([1, 2], [-1, 0, 1])) tiles[`${q},${r}`] = { t: "stone" }; s.map.levels.push({ id: "lid", name: "Lid", z: 0, light: "dark", tiles }); }
    const src = caster === "wizard" ? "wizard" : byName(s, "Caster").id;
    ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 10 }, DM));
    turnOf(s, src);
    const fx = cloudkill(s, src);
    const events = [...ok(apply(s, { type: "endTurn", actor: src }, DM)).events];
    for (let i = 0; i < 40 && current(s) !== src; i++) events.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events);
    return { origin: fx.zone.origin, events };
  };
  const none = run(false), got = run(true);
  assert.deepEqual(none.origin, { q: 2, r: 0, z: -10 }, "with no floor the cloud goes down onto the sunk ground");
  assert.deepEqual(got.origin, none.origin, "and so under a floor never made out");
  assert.equal(got.events.filter((e) => dmOnly(e) && /a level the party has not made out is nearer the cloud's height/.test(e.text)).length, 1, "the DM alone is told");
  assert.equal(none.events.filter((e) => dmOnly(e) && /nearer the cloud's height/.test(e.text)).length, 0);
  assert.deepEqual(run(true, "foe").origin, { q: 2, r: 0, z: 0 }, "a foe's cloud is read on the real map: onto the floor");
});
