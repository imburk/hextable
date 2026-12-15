// #1819 (4): a fight is filed under the revealed region in which most of its party members stand, not the one its centre falls in (a fight in the yard was filed under the barracks beside it).
// The centre's region only on a tie or when none stands in one. Party members' places are known to every player, so the name tells nothing hidden.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { fightPlace } from "../src/engine/world.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const hex = (q, r) => `${q},${r}`;

// The yard is the strip q -12..-5, the barracks the strip q 5..12 (rows -3..3); the party stands where `at` says, a goblin at m1's place.
function field(at, { yard = true, barracks = true, centre = { q: 6, r: 0 } } = {}) {
  const s = newGame(6), lv = s.map.levels[0].id;
  s.settings.autoEngage = false;
  const strip = (q0, q1) => { const out = []; for (let q = q0; q <= q1; q++) for (let r = -3; r <= 3; r++) out.push(hex(q, r)); return out; };
  s.map.regions.push({ id: "yard", name: "The yard", level: lv, hexes: strip(-12, -5), revealed: true }, { id: "barracks", name: "The barracks", level: lv, hexes: strip(5, 12), revealed: true });
  for (const id of PARTY) ok(apply(s, { type: "place", actor: id, to: at[id] }, DM));      // a party member placed in a region reveals it
  s.map.regions[0].revealed = yard; s.map.regions[1].revealed = barracks;
  ok(apply(s, { type: "place", actor: "m1", to: { q: 7, r: 1 } }, DM));
  return { s, centre };
}
const begin = ({ s, centre }) => ok(apply(s, { type: "startEncounter", center: { ...centre, z: 0 }, radius: 30 }, DM));
const where = (f) => begin(f).events.find((e) => e.type === "encounterStart").where;
const Y = (n) => ({ q: -8 + n, r: 0 }), B = (n) => ({ q: 7 + n, r: 0 });

test("a fight whose centre falls in the barracks but whose party stands mostly in the yard is filed under the yard", () => {
  const f = field({ wizard: Y(0), fighter: Y(1), rogue: Y(2), cleric: B(0) });
  const s = f.s;
  assert.equal(where(f), "The yard");
  assert.equal(s.encounter.where, "The yard");
});

test("the other way round: most of the party in the barracks, the centre in the yard", () => {
  const f = field({ wizard: B(0), fighter: B(1), rogue: B(2), cleric: Y(0) }, { centre: { q: -6, r: 0 } });
  assert.equal(where(f), "The barracks");
});

test("a tie goes to the region holding the centre", () => {
  const f = field({ wizard: Y(0), fighter: Y(1), rogue: B(1), cleric: B(2) }, { centre: { q: 6, r: 0 } });
  assert.equal(where(f), "The barracks");
  const g = field({ wizard: Y(0), fighter: Y(1), rogue: B(1), cleric: B(2) }, { centre: { q: -6, r: 0 } });
  assert.equal(where(g), "The yard");
});

test("a region not revealed is not counted; with none of the party in a revealed region, the centre's region, else the map", () => {
  const f = field({ wizard: Y(0), fighter: Y(1), rogue: Y(2), cleric: B(0) }, { yard: false });
  assert.equal(where(f), "The barracks", "the yard is not shown, so the one revealed region the party stands in is the barracks");
  const g = field({ wizard: Y(0), fighter: Y(1), rogue: Y(2), cleric: Y(3) }, { yard: false, barracks: false });
  assert.equal(where(g), g.s.map.name);
  const h = field({ wizard: { q: 0, r: 0 }, fighter: { q: 1, r: 0 }, rogue: { q: 0, r: 1 }, cleric: { q: 1, r: 1 } }, { centre: { q: 6, r: 0 } });
  assert.equal(where(h), "The barracks", "no party member in a region: the centre's");
});

test("what players are sent is the same name, and the pure function agrees", () => {
  const f = field({ wizard: Y(0), fighter: Y(1), rogue: Y(2), cleric: B(0) });
  const start = begin(f).events.find((e) => e.type === "encounterStart");
  assert.equal(viewEvents([start], f.s, PAT)[0].where, "The yard");
  assert.equal(fightPlace(f.s, { q: 6, r: 0, z: 0 }, []), "The barracks", "with no members it is the centre's, as before");
});
