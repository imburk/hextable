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

test("a follower is judged where its creature is (under rooms: the loft is not revealed)", () => {
  const s = tower("rooms");
  const hexes = []; for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) hexes.push(`${q},${r}`);
  s.map.regions.push({ id: "gr", name: "Hall", level: "g", hexes, revealed: true }, { id: "ur", name: "Loft", level: "up", hexes, revealed: false });
  const fx = startEffect(s, { name: "Spirit Guardians", spell: "spirit-guardians", source: "wizard", conc: true, duration: "1 minute", level: 3 });
  fx.zone = { area: { shape: "emanation", size: 15 }, on: ["enter", "turnEnd"], follows: "gob", spare: [], steps: [], src: { name: "Spirit Guardians" }, last: {} };
  assert.ok(sentZone(s), "the goblin stands on the revealed floor");
  s.entities.gob.pos = { q: 3, r: 0, z: 10 };
  assert.equal(sentZone(s), undefined, "on the unrevealed loft its zone is not sent, though the columns below are revealed");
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
  zoneAt(s, 10);
  assert.equal(sentZone(s), undefined, "the loft is not revealed");
  s.map.regions.find((r) => r.id === "ur").revealed = true;
  assert.deepEqual(sentZone(s)?.hexes, HEXES, "revealed");
});

test("a pack's body is cut on the zone's level too", () => {
  const s = tower();
  const fx = zoneAt(s, 0, { body: [{ q: 3, r: 0 }] });
  assert.deepEqual(sentZone(s)?.body, [{ q: 3, r: 0 }]);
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
