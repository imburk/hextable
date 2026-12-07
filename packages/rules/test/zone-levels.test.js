// A zone on stacked levels (#1306, DEBT T162 (3)): a zone's cells are sent only where they are seen on the zone's own level (its origin's, or its creature's for a follower).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { startEffect } from "../src/durations.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, ANA = { role: "player", userId: "ana" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Two floors over the same columns (ground z 0, loft z 10). The wizard stands on the ground floor under los: its cells are in view, the loft is not.
function tower(sight = "los") {
  const g = {}, u = {};
  for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) { g[`${q},${r}`] = { t: "stone" }; u[`${q},${r}`] = { t: "stone" }; }
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  const map = newMap({ id: "tower", name: "Tower", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "Ground", z: 0, tiles: g }, { id: "up", name: "Upper", z: 10, tiles: u }] });
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.sight = sight;
  s.entities.wizard.pos = { q: 0, r: 0, z: 0 };
  s.entities.gob = { id: "gob", name: "Goblin", side: "party", pos: { q: 3, r: 0, z: 0 }, hp: 7, hpMax: 7, speed: 30, ac: 13, size: "small", conditions: [], abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 } };
  return s;
}
const HEXES = ["3,0", "4,0", "3,1"];
function zoneAt(s, z, { hexes = HEXES, body } = {}) {
  const fx = startEffect(s, { name: "Moonbeam", spell: "moonbeam", source: "wizard", conc: true, duration: "1 minute", level: 2 });
  fx.zone = { area: { shape: "cylinder", size: 5, height: 40 }, on: ["enter", "turnEnd"], hexes: [...hexes], origin: { q: 3, r: 0, z }, spare: [], steps: [{ save: "dex", dc: 14, half: true, onFail: [{ damage: "2d10", type: "radiant" }] }], src: { name: "Moonbeam", dc: 14, range: 60 }, last: {}, ...(body ? { body } : {}) };
  return fx;
}
const sentZone = (s) => view(s, ANA).effects.find((e) => e.zone)?.zone;

test("premise: a zone on the loft over columns whose ground cells the party sees is not sent", () => {
  const s = tower();
  zoneAt(s, 10);
  assert.ok(view(s, ANA).sight.now.g.includes("3,0"), "the ground cell is in view");
  assert.equal(sentZone(s), undefined, "the loft zone is not sent");
});

test("a zone on the floor they see is sent, its cells whole", () => {
  const s = tower();
  zoneAt(s, 0);
  assert.deepEqual(sentZone(s)?.hexes, HEXES);
});

test("a zone whose origin has no height is judged by the column, as it was", () => {
  const s = tower();
  const fx = zoneAt(s, 10); delete fx.zone.origin.z;
  assert.deepEqual(sentZone(s)?.hexes, HEXES);
});

// #1441 (DEBT T202 (1)) changed the case on a level not revealed: the level is read on the tiles players are sent (space.js `sentUnder`), so the zone of a party caster whose creature stands on the loft
// not revealed is drawn on the revealed floor under it, as it is with the creature in the air there; a zone that is not the party's keeps the real map there and is not sent, as before.
test("a follower is judged where its creature is (under rooms: the loft is not revealed)", () => {
  const s = tower("rooms");
  const hexes = []; for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) hexes.push(`${q},${r}`);
  s.map.regions.push({ id: "gr", name: "Hall", level: "g", hexes, revealed: true }, { id: "ur", name: "Loft", level: "up", hexes, revealed: false });
  const fx = startEffect(s, { name: "Spirit Guardians", spell: "spirit-guardians", source: "wizard", conc: true, duration: "1 minute", level: 3 });
  fx.zone = { area: { shape: "emanation", size: 15 }, on: ["enter", "turnEnd"], follows: "gob", spare: [], steps: [], src: { name: "Spirit Guardians" }, last: {} };
  const ground = sentZone(s)?.hexes;
  assert.ok(ground?.length, "the goblin stands on the revealed floor");
  s.entities.gob.pos = { q: 3, r: 0, z: 10 };
  assert.deepEqual(sentZone(s)?.hexes, ground, "on the unrevealed loft its zone (the party's) is drawn on the revealed floor under it, as with the goblin flying there");
  s.entities.foe = { id: "foe", name: "Cultist", side: "foe", pos: { q: -2, r: 0, z: 0 }, hp: 9, hpMax: 9, speed: 30, ac: 12, size: "medium", conditions: [], abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
  fx.source = "foe";
  assert.equal(sentZone(s), undefined, "a zone not the party's, round a creature on the unrevealed loft, is not sent, though the columns below are revealed");
  s.entities.gob.pos = { q: 3, r: 0, z: 0 };
  assert.ok(sentZone(s), "on the revealed floor it is");
});

test("a zone across both floors keeps only the cells seen on its own level: the cells are those of its origin's floor", () => {
  const s = tower();
  const fx = zoneAt(s, 10); fx.zone.area.height = 40;
  assert.equal(sentZone(s), undefined, "an origin on the loft: nothing of it is sent, though a tall cylinder reaches the floor below");
  fx.zone.origin.z = 0;
  assert.deepEqual(sentZone(s)?.hexes, HEXES, "an origin on the floor they see: its cells");
});

test("under rooms only a revealed region on the zone's own level counts", () => {
  const s = tower("rooms");
  const hexes = []; for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) hexes.push(`${q},${r}`);
  s.map.regions.push({ id: "gr", name: "Hall", level: "g", hexes, revealed: true }, { id: "ur", name: "Loft", level: "up", hexes, revealed: false });
  const fx = zoneAt(s, 10);
  // #1441 (DEBT T202 (1)): a zone of the party's whose point is on the loft not revealed is drawn on the revealed floor under it (its level read on the tiles sent, space.js `sentUnder`), as at a point in
  // the air; one that is not the party's keeps the loft and is not sent, as before.
  assert.deepEqual(sentZone(s)?.hexes, HEXES, "the loft is not revealed: the party's zone is drawn on the floor under it");
  s.entities.foe = { id: "foe", name: "Cultist", side: "foe", pos: { q: -2, r: 0, z: 0 }, hp: 9, hpMax: 9, speed: 30, ac: 12, size: "medium", conditions: [], abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
  fx.source = "foe";
  assert.equal(sentZone(s), undefined, "the loft is not revealed: a foe's zone on it is not sent");
  s.map.regions.find((r) => r.id === "ur").revealed = true;
  assert.deepEqual(sentZone(s)?.hexes, HEXES, "revealed");
  fx.source = "wizard";
  assert.deepEqual(sentZone(s)?.hexes, HEXES, "revealed, the party's too");
});

test("a pack's body is cut on the zone's level too", () => {
  const s = tower();
  const fx = zoneAt(s, 0, { body: ["3,0"] });
  assert.deepEqual(sentZone(s)?.body, ["3,0"]);
  fx.zone.origin.z = 10;
  assert.equal(sentZone(s), undefined);
});

test("zoneMoved: the ends are judged on the zone's level", () => {
  const s = tower();
  const fx = zoneAt(s, 0);
  const ev = () => [{ type: "zoneMoved", fx: fx.id, name: "Moonbeam", by: "wizard", from: { q: 3, r: 0 }, to: { q: 4, r: 0 } }];
  const sent = () => viewEvents(ev(), s, ANA).filter((e) => e.type === "zoneMoved");
  assert.equal(sent().length, 1, "on the floor they see");
  fx.zone.origin.z = 10;
  assert.equal(sent().length, 0, "on the loft: nothing");
});

// #1441 (DEBT T202 (1)): view-events.js names a zone's level by its origin alone (`zoneLevel(state, pos)`); the zone is found by that record, so a moved zone's ends are judged as its cells are.
test("zoneMoved under rooms: the ends of a zone on a loft not revealed are judged as its cells (the party's on the floor under it; a foe's not at all)", () => {
  const s = tower("rooms");
  const hexes = []; for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) hexes.push(`${q},${r}`);
  s.map.regions.push({ id: "gr", name: "Hall", level: "g", hexes, revealed: true }, { id: "ur", name: "Loft", level: "up", hexes, revealed: false });
  const fx = zoneAt(s, 10);
  const sent = () => viewEvents([{ type: "zoneMoved", fx: fx.id, name: "Moonbeam", by: "wizard", from: { q: 3, r: 0 }, to: { q: 4, r: 0 } }], s, ANA).filter((e) => e.type === "zoneMoved");
  assert.deepEqual(sent().map((e) => [e.from, e.to]), [[{ q: 3, r: 0 }, { q: 4, r: 0 }]], "the party's: both ends, on the revealed floor");
  s.entities.foe = { id: "foe", name: "Cultist", side: "foe", pos: { q: -2, r: 0, z: 0 }, hp: 9, hpMax: 9, speed: 30, ac: 12, size: "medium", conditions: [], abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
  fx.source = "foe";
  assert.equal(sent().length, 0, "a foe's: not sent");
});
