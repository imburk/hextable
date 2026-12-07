// DEBT W101 (3), #1414: Flaming Sphere's roll for a player asks for ground the players are SENT (`tileSent`), not only ground in a revealed region.
// Under the `light` sight rule a tile of a revealed region that the party has never made out is not sent; naming it, or crossing it, was judged
// (a wall, a pit, a rise, water) and so told the player what is there. Now every such roll is refused in the same words, whatever the tile holds,
// and the game is byte-identical after the refusal. The DM is not held to it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const GRIDS = ["hex", "square"];
const along = (grid, k) => (grid === "hex" ? { q: k, r: 0 } : { q: k, r: k });
const NEUTRAL = "Pick a place the party has seen for Flaming Sphere.";

// A yard under the `light` rule: the party has made out the columns up to 1 (and the wizard's own), and nothing from column 2 east, though no region is hidden.
function yard(grid, { stripe = () => null, walls = [], seenTo = 1 } = {}) {
  const tiles = {};
  for (let q = -8; q <= 12; q++) for (let r = -8; r <= 12; r++) { const t = stripe(q); if (t !== undefined) tiles[`${q},${r}`] = t ?? { t: "grass" }; }
  for (let r = -8; r <= 12; r++) tiles[`-4,${r}`] = { t: "grass" };
  const map = newMap({ id: "yard", name: "Yard", grid, starts: [{ q: -4, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }], walls, objects: [] });
  const s = newGame(9);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: -4, r: 0, z: 0 }, slots: { 2: 4 }, slotsMax: { 2: 4 }, hp: 500, maxHp: 500, owner: "pat" });
  s.entities.wizard.spells.push("flaming-sphere");
  const far = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 6 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[far], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 0, r: 0 } }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
  // What the party has made out: every tile of the columns up to `seenTo`.
  s.map.seen = { tiles: { g: Object.keys(tiles).filter((k) => Number(k.split(",")[0]) <= seenTo) }, objects: {}, at: {} };
  return s;
}
const roll = (s, to, who) => apply(s, { type: "moveZone", actor: "wizard", to }, who);
const sphere = (s) => s.effects.find((fx) => fx.name === "Flaming Sphere").zone.origin;

for (const grid of GRIDS) {
  test(`${grid}: under the light rule a player's roll to a tile never made out, or across one, is refused in the same words whatever it holds; the DM's is judged`, () => {
    const rooms = {
      empty: {},
      wall: { walls: [{ id: "w", level: "g", a: [17.5, -80], b: [17.5, 80], kind: "wall" }] },
      pit: { stripe: (q) => (q >= 3 && q <= 5 ? { t: "grass", h: -10 } : null) },
      rise: { stripe: (q) => (q === 2 || q === 3 ? { t: "grass", h: 10 } : null) },
      water: { stripe: (q) => (q >= 3 && q <= 5 ? { t: "water", depth: 10 } : null) },
      hole: { stripe: (q) => (q === 2 ? undefined : null) },
    };
    const said = new Set();
    for (const [kind, room] of Object.entries(rooms)) {
      // The place named is itself never made out (2), or lies beyond ground that is not (5).
      for (const k of [2, 5]) {
        const s = yard(grid, room), before = JSON.stringify(s);
        const r = roll(s, along(grid, k), PAT);
        assert.ok(!r.ok, `${kind} to ${k}`);
        said.add(r.error);
        assert.equal(JSON.stringify(s), before, `${kind} to ${k}: nothing changed`);
      }
      // The place named is one the party has made out and only the way crosses the unmade-out ground.
      const s = yard(grid, room, { seenTo: 1 });
      for (const q of [4, 5]) for (let r = -8; r <= 12; r++) { const key = `${q},${r}`; if (s.map.levels[0].tiles[key] && !s.map.seen.tiles.g.includes(key)) s.map.seen.tiles.g.push(key); }
      const before = JSON.stringify(s);
      const r = roll(s, along(grid, 5), PAT);
      assert.ok(!r.ok, `${kind} across`);
      said.add(r.error);
      assert.equal(JSON.stringify(s), before, `${kind} across: nothing changed`);
    }
    assert.deepEqual([...said], [NEUTRAL], "one answer, whatever is there");
    // Ground the party has made out is judged as ever: the same player's roll goes, and a wall in the way is a wall.
    const g = yard(grid);
    ok(roll(g, along(grid, 1), PAT));
    assert.deepEqual(sphere(g), { ...along(grid, 1), z: 0 });
    // The DM is not held to what the party has made out; the ground binds the DM all the same.
    const d = yard(grid, rooms.wall);
    const refused = roll(d, along(grid, 5), DM);
    assert.ok(!refused.ok);
    assert.match(refused.error, /can't roll through a wall/);
    ok(roll(yard(grid, rooms.empty), along(grid, 5), DM));
  });
}

// Review of #1414: a column of two levels. The ground (`g`) of columns 2 and 3 is in a region not revealed, or (light) not made out; a balcony (`up`, 15 feet over) above it is sent. A player's roll reads
// the ground nearest the sphere's height, not the balcony, so it is refused in the neutral words whatever the ground there is (flat, a pit, a rise): the balcony being sent does not make the ground seen.
function twoLevels(kind, rule) {
  const g = {}, up = {};
  for (let q = -8; q <= 12; q++) for (let r = -8; r <= 12; r++) g[`${q},${r}`] = { t: "grass" };
  for (let q = 2; q <= 3; q++) for (let r = -8; r <= 12; r++) up[`${q},${r}`] = { t: "stone" };
  const gt = { ...g };
  if (kind === "pit") for (let r = -8; r <= 12; r++) gt[`2,${r}`] = { t: "grass", h: -10 };
  if (kind === "rise") for (let r = -8; r <= 12; r++) gt[`2,${r}`] = { t: "grass", h: 10 };
  const hidden = [];
  for (let q = 2; q <= 3; q++) for (let r = -8; r <= 12; r++) hidden.push(`${q},${r}`);
  const map = newMap({ id: "m", name: "M", grid: "hex", starts: [{ q: -4, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles: gt }, { id: "up", name: "U", z: 15, tiles: up }],
    regions: rule === "rooms" ? [{ id: "room", name: "Room", level: "g", hexes: hidden, revealed: false }] : [], walls: [], objects: [] });
  const s = newGame(9);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: -4, r: 0, z: 0 }, slots: { 2: 4 }, slotsMax: { 2: 4 }, hp: 500, maxHp: 500, owner: "pat" });
  s.entities.wizard.spells.push("flaming-sphere");
  const far = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 6 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[far], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 0, r: 0 } }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  if (rule === "light") {
    ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
    s.map.seen = { tiles: { g: Object.keys(g).filter((k) => Number(k.split(",")[0]) <= 1), up: Object.keys(up) }, objects: {}, at: {} };
  }
  return s;
}
for (const rule of ["rooms", "light"]) {
  test(`${rule}: a balcony the party can see does not make the ground under it seen: the roll is refused in the neutral words whatever the ground is`, () => {
    const said = new Set();
    for (const kind of ["flat", "pit", "rise"]) for (const to of [{ q: 2, r: 0 }, { q: 3, r: 0 }]) {
      const s = twoLevels(kind, rule), before = JSON.stringify(s);
      const r = roll(s, to, PAT);
      assert.ok(!r.ok, `${kind} to ${to.q}`);
      said.add(r.error);
      assert.equal(JSON.stringify(s), before, "nothing changed");
    }
    assert.deepEqual([...said], [NEUTRAL]);
    // The DM is judged by the ground.
    assert.match(roll(twoLevels("pit", rule), { q: 2, r: 0 }, DM).error, /can't stop over a pit/);
    assert.match(roll(twoLevels("rise", rule), { q: 2, r: 0 }, DM).error, /rise of 10 feet/);
  });
}

test("a player's roll across ground that is sent goes, whatever hangs over it", () => {
  const s = twoLevels("flat", "light");
  s.map.seen.tiles.g = Object.keys(s.map.levels[0].tiles);      // the party has made out all the ground
  ok(roll(s, { q: 2, r: 0 }, PAT));
  assert.deepEqual(sphere(s), { q: 2, r: 0, z: 0 });
});
