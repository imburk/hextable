// #1499 (DEBT W115). `nearestFree` reads the room over the spot it finds on the tiles players are sent, whatever the body, so a creature it puts aside (a summon, a corpse that rises, a creature that
// drops into a pit whose landing is taken) may stand under a floor of another level that players are not sent. Where it moved the creature the DM alone is told (`nearestFloorNote`, beside
// `lowFloorNote`); the creature goes where it went before, and nothing a player is sent changes. Every game test goes through apply(), but for the summon step (below).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { summonSpot } from "../src/engine/companionsteps.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import * as H from "../src/hex.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const dmOnly = (e) => e.type === "manual" && e.partial && e.actor === null;
const told = (events, who) => events.filter((e) => dmOnly(e) && who.test(e.text) && /a floor the party has not made out \(another level\) is less than its height over it/.test(e.text));
const sentOf = (events) => JSON.stringify(events.filter((e) => !dmOnly(e)));

// Open grass from -20 to 20 each way, the party on it, under the `light` sight rule with all the ground made out: the party has no darkvision, and a loft over it is dark.
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = {};
  for (let q = -20; q <= 20; q++) for (let r = -20; r <= 20; r++) tiles[`${q},${r}`] = { t: "grass" };
  const lv = s.map.levels[0];
  s.map = { ...s.map, levels: [{ id: lv.id, name: lv.name, z: 0, tiles }], walls: [], objects: [], regions: [], starts: [] };
  delete s.map.entries; delete s.map.areas;
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", -9, 0], ["fighter", -9, 2], ["rogue", -9, 4], ["cleric", -9, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; e.senses = {}; }
  ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
  s.map.seen = { tiles: { [lv.id]: Object.keys(tiles) }, objects: {}, at: {} };
  return s;
}
// A dark loft 3 feet over the cells that ring `at`, made out or not.
const ringLoft = (s, at, made = false) => {
  const cells = H.range(at, 1).filter((h) => H.dist(h, at) === 1), tiles = Object.fromEntries(cells.map((h) => [`${h.q},${h.r}`, { t: "stone" }]));
  s.map.levels.push({ id: "loft", name: "Loft", z: 3, light: "dark", tiles });
  if (made) s.map.seen.tiles.loft = Object.keys(tiles);
  return cells;
};

// ---------- the summon step ----------
// The cast refuses a space a creature its caster knows of stands in, so `summonSpot` is reached by apply() only when one arrives after the space is named (a big summon's footprint over the next one named): it is called here.
test("a summon put in the nearest space because a creature its caster knows of stands in the one named goes under a floor never made out as with no floor, and the DM alone is told; under a floor made out it does not go there", () => {
  const run = (loft) => {
    const s = field();
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Holder" }, DM));
    const want = { q: 5, r: 0, z: 0 };
    if (loft) ringLoft(s, want, loft === "made");
    const ev = [], at = summonSpot(s, s.entities.wizard, { name: "Conjure Test" }, { size: "medium" }, want, ev);
    return { at, ev };
  };
  const none = run(null), dark = run("dark"), made = run("made");
  assert.equal(H.dist(none.at, { q: 5, r: 0 }), 1, "beside the goblin");
  assert.deepEqual(dark.at, none.at, "the same space under a floor never made out");
  assert.equal(told(dark.ev, /The creature Conjure Test summoned/).length, 1, "the DM is told, once");
  assert.equal(told(none.ev, /./).length, 0, "and not with no floor");
  assert.equal(sentOf(dark.ev), sentOf(none.ev), "the events a player can be sent are those with no floor");
  assert.equal(H.dist(made.at, { q: 5, r: 0 }), 2, "a floor made out keeps it off the first ring");
  assert.equal(told(made.ev, /./).length, 0);
});

// ---------- a corpse that rises ----------
const ABIL = { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 };
test("a corpse that rises beside a goblin its caster sees goes under a floor never made out as with no floor, and the DM alone is told (Animate Dead)", () => {
  const run = (loft) => {
    const s = field();
    s.entities.nia = makeEntity(derive({ name: "Nia", class: "wizard", level: 17, abilities: ABIL, skills: [], spells: ["animate-dead"] }).record, { id: "nia", kind: "pc", side: "party", pos: { q: 0, r: 3, z: 0 } });
    ok(apply(s, { type: "spawn", monster: "bandit", at: { q: 2, r: 3 }, name: "Body" }, DM));
    const c = byName(s, "Body").id;
    ok(apply(s, { type: "setHp", actor: c, hp: 0 }, DM));
    assert.ok(s.entities[c].dead);
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 3 }, name: "Holder" }, DM));
    if (loft) ringLoft(s, { q: 2, r: 3 }, loft === "made");
    const r = ok(apply(s, { type: "cast", actor: "nia", spell: "animate-dead", slot: 3, summon: { ids: [c] } }, DM));
    const z = r.events.find((e) => e.type === "summoned").id;
    return { s, r, at: s.entities[z].pos };
  };
  const none = run(null), dark = run("dark"), made = run("made");
  assert.equal(H.dist(none.at, { q: 2, r: 3 }), 1, "in the nearest space beside the goblin");
  assert.deepEqual(dark.at, none.at, "the same space under a floor never made out");
  assert.equal(told(dark.r.events, /Zombie/).length, 1, "the DM is told, once");
  assert.equal(told(none.r.events, /./).length, 0);
  assert.equal(sentOf(dark.r.events), sentOf(none.r.events), "the events a player can be sent are those with no floor");
  assert.equal(H.dist(made.at, { q: 2, r: 3 }), 2, "a floor made out keeps it off the first ring");
  assert.equal(told(made.r.events, /./).length, 0);
});

// ---------- a creature that drops into a pit ----------
// A pit 60 feet deep at (1, 0) over a cellar; a goblin stands in the cellar under it, so the fighter who falls in is put in the nearest space, every one of which has a loft 3 feet over it in a room not revealed.
const tiles = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));
function pit(loft) {
  const s = newGame(8);
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles(6) }, { id: "cellar", name: "Cellar", z: -40, tiles: tiles(6) }];
  let ring = [];
  if (loft) {
    ring = H.range({ q: 1, r: 0 }, 1).filter((h) => H.dist(h, { q: 1, r: 0 }) === 1);
    levels.push({ id: "loft", name: "Loft", z: -37, light: "dark", tiles: Object.fromEntries(ring.map((h) => [H.col(h), { t: "stone" }])) });
  }
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, regions: [], objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "open", fall: 60 }] }) }, DM));
  ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
  s.map.seen = { tiles: { ground: Object.keys(tiles(6)), cellar: Object.keys(tiles(6)), ...(loft === "made" ? { loft: ring.map(H.col) } : {}) }, objects: {}, at: {} };
  for (const e of Object.values(s.entities)) e.senses = {};
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0, z: -40 }, name: "Holder" }, DM));
  assert.equal(byName(s, "Holder").pos.z, -40);
  return s;
}
test("a creature of the party that falls into a pit whose landing is taken is put in the nearest space under a floor never made out as with no floor, and the DM alone is told; under a floor made out it is put farther", () => {
  const run = (loft) => { const s = pit(loft), r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT)); return { s, r, at: s.entities.fighter.pos }; };
  const none = run(null), dark = run("dark"), made = run("made");
  assert.equal(none.at.z, -40);
  assert.equal(H.dist(none.at, { q: 1, r: 0 }), 1, "beside the goblin in the cellar");
  assert.deepEqual(dark.at, none.at, "the same space under a floor never made out");
  assert.deepEqual(dark.s.rng, none.s.rng, "the same dice");
  assert.equal(told(dark.r.events, /./).filter((e) => e.name === "Falling").length, 1, "the DM is told, once");
  assert.equal(told(none.r.events, /./).length, 0, "and not with no floor");
  assert.equal(sentOf(dark.r.events), sentOf(none.r.events), "the events a player can be sent are those with no floor");
  assert.equal(H.dist(made.at, { q: 1, r: 0 }), 2, "a floor made out keeps it off the first ring");
  assert.equal(told(made.r.events, /./).length, 0);
});
