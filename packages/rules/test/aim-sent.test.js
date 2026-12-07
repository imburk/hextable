// DEBT T188, #1416: what a player's aim may name and have judged. The aimed handlers of casting.js other than Flaming Sphere's roll (#1414) guarded a player's aim with `unseenAt`
// (regions) alone, so under the `light` sight rule a tile of a revealed region that the party has never made out could be named and was judged: the refusal ("Nothing can stand
// there.", "can't see that place from here", "There's nothing there to stand on.") or the cast going through told the player what the tile holds. Each now asks for a tile players
// are SENT (`tileSent`) before anything there is judged: one refusal in the same neutral words whatever the tile holds (open floor, a wall, a pit, a rise, water, no ground at all),
// and the game is byte-identical after it. The DM is not held to it; ground the party has made out is judged as ever.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { tidy } from "../src/todo.js";
import { gridOf } from "../src/grid.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const band = (lo, hi, tile) => (q) => (q >= lo && q <= hi ? tile : null);
// What the ground east of column 1 holds. `hole` is no tile at all there; `wall` is a wall across the ground between columns 1 and 2.
const ROOMS = {
  floor: {},
  wall: { walls: [{ id: "w", level: "g", a: [7.5, -80], b: [7.5, 80], kind: "wall" }] },
  pit: { stripe: band(2, 6, { t: "grass", h: -10 }) },
  rise: { stripe: band(2, 6, { t: "grass", h: 10 }) },
  water: { stripe: band(2, 6, { t: "water", depth: 10 }) },
  hole: { stripe: band(2, 6, undefined) },
};
const SPELLS = ["find-familiar", "dispel-magic", "misty-step", "dimension-door", "telekinesis", "moonbeam", "incendiary-cloud", "spiritual-weapon", "hb-aimsent-orb"];
// No SRD spell has a later action with an area of its own at a point (`again: { time, target, range, effects }`, #1021); a table's homebrew can. This one is invented for the test (as again-steps.test.js does).
const PACK = { format: "hextable-pack", v: 1, pack: { id: "aimsent", name: "The aim pack", version: 1, license: "CC0, by the author", attribution: "Written for a test." },
  spells: [{ id: "hb-aimsent-orb", name: "Storm Mantle", source: "homebrew:aimsent", level: 2, school: "transmutation", classes: ["wizard"], time: "action", range: "self", components: ["v", "s"],
    duration: "10 minutes", concentration: true, ritual: false, target: { self: true }, effects: [{ modifier: { on: "ac", op: "add", value: 1 } }],
    again: { time: "action", range: 60, target: { area: { shape: "sphere", size: 5 } }, effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "lightning" }] }] },
    tier: "auto", checked: false, text: "A mantle of storm: a burst of lightning at a point as an action." }] };
const withPack = (fn) => () => { const loaded = loadPack(PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };
const SLOTS = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4 };

// A yard under the `light` rule, on the wizard's turn in a fight: the party has made out the columns up to `seenTo` (default 1) and nothing east of it, though no region is hidden.
// `prep(s, foe)` runs before the rule is set (the DM casts what the test needs; `foe` is a goblin far to the south). `rule: "rooms"` leaves the sight rule alone.
function yard({ stripe = () => null, walls = [] } = {}, prep = () => {}, { seenTo = 1, rule = "light", regions = () => [], fight = true } = {}) {
  const tiles = {};
  for (let q = -8; q <= 12; q++) for (let r = -8; r <= 12; r++) { const t = stripe(q); if (t !== undefined) tiles[`${q},${r}`] = t ?? { t: "grass" }; }
  const map = newMap({ id: "yard", name: "Yard", grid: "hex", starts: [{ q: -4, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }], regions: regions(tiles), walls, objects: [] });
  const s = newGame(9);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: -4, r: 0, z: 0 }, slots: { ...SLOTS }, slotsMax: { ...SLOTS }, hp: 500, maxHp: 500, owner: "pat", level: 17 });
  s.entities.wizard.spells.push(...SPELLS);
  const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 6 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[foe], { hp: 5000, maxHp: 5000 });
  if (fight) { ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 14 }, DM)); turnOf(s); }
  prep(s, foe);
  if (rule === "light") {
    ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
    s.map.seen = { tiles: { g: Object.keys(tiles).filter((k) => Number(k.split(",")[0]) <= seenTo) }, objects: {}, at: {} };
  }
  return { s, foe };
}
function turnOf(s) { for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); }
function later(s) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s); }
const fxOf = (s, spell) => s.effects.find((x) => x.spell === spell);

// Each changed site: what the DM sets up, the player's aim at ground never made out (`aim`), and the same aim at ground the party has made out (`seen`, which must go).
const SITES = {
  "the place Dispel Magic is aimed at (aimPoint)": {
    name: "Dispel Magic",
    aim: (s) => ({ type: "cast", actor: "wizard", spell: "dispel-magic", slot: 3, hex: { q: 3, r: 0 } }),
    seen: (s) => ({ type: "cast", actor: "wizard", spell: "dispel-magic", slot: 3, hex: { q: 1, r: 0 } }),
  },
  "a teleport's destination that must be seen (teleportSpot, Misty Step)": {
    name: "Misty Step",
    aim: (s) => ({ type: "cast", actor: "wizard", spell: "misty-step", slot: 2, hex: { q: 2, r: 0 } }),
    seen: (s) => ({ type: "cast", actor: "wizard", spell: "misty-step", slot: 2, hex: { q: 1, r: 0 } }),
  },
  "a teleport's destination that need not be seen (teleportSpot, Dimension Door)": {
    name: "Dimension Door",
    aim: (s) => ({ type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 3, r: 0 } }),
    seen: (s) => ({ type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 1, r: 0 } }),
  },
  "the space Telekinesis moves a creature to (chosenSpot)": {
    name: "Telekinesis",
    prep: (s, foe) => { ok(apply(s, { type: "place", actor: foe, to: { q: 0, r: 0 } }, DM)); },
    aim: (s, foe) => ({ type: "cast", actor: "wizard", spell: "telekinesis", slot: 5, target: foe, hex: { q: 2, r: 0 } }),
    seen: (s, foe) => ({ type: "cast", actor: "wizard", spell: "telekinesis", slot: 5, target: foe, hex: { q: 1, r: 0 } }),
  },
  "the space a summoned creature appears in (Spiritual Weapon)": {
    name: "Spiritual Weapon",
    aim: (s) => ({ type: "cast", actor: "wizard", spell: "spiritual-weapon", slot: 2, summon: { at: [{ q: 3, r: 0 }] } }),
    seen: (s) => ({ type: "cast", actor: "wizard", spell: "spiritual-weapon", slot: 2, summon: { at: [{ q: 1, r: 0 }] } }),
  },
  "the point of a later action's own area (again, a homebrew mantle)": {
    name: "Storm Mantle",
    prep: (s) => { ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-aimsent-orb", slot: 2 }, DM)); later(s); },
    aim: (s) => ({ type: "again", actor: "wizard", effect: fxOf(s, "hb-aimsent-orb").id, hex: { q: 4, r: 0 } }),
    seen: (s) => ({ type: "again", actor: "wizard", effect: fxOf(s, "hb-aimsent-orb").id, hex: { q: -1, r: 0 } }),
  },
  "where a zone is moved to (again with move, Moonbeam)": {
    name: "Moonbeam",
    prep: (s) => { ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", slot: 2, hex: { q: -1, r: 0 } }, DM)); later(s); },
    aim: (s) => ({ type: "again", actor: "wizard", effect: fxOf(s, "moonbeam").id, hex: { q: 4, r: 0 } }),
    seen: (s) => ({ type: "again", actor: "wizard", effect: fxOf(s, "moonbeam").id, hex: { q: 0, r: 0 } }),
  },
  "where a cloud drifts to (moveZone with drift, Incendiary Cloud)": {
    name: "Incendiary Cloud",
    seenTo: 1,
    prep: (s) => { s.entities.wizard.pos = { q: -8, r: 0, z: 0 }; ok(apply(s, { type: "cast", actor: "wizard", spell: "incendiary-cloud", slot: 8, hex: { q: 0, r: 0 } }, DM)); later(s); },
    aim: () => ({ type: "moveZone", actor: "wizard", drift: true, to: { q: 2, r: 0 } }),
    seen: () => ({ type: "moveZone", actor: "wizard", drift: true, to: { q: 1, r: 1 } }),
  },
};

for (const [site, T] of Object.entries(SITES)) {
  test(`light: ${site}: ground never made out is refused in the same words whatever it holds, and nothing changes`, withPack(() => {
    const said = new Set();
    for (const [kind, room] of Object.entries(ROOMS)) {
      const { s, foe } = yard(room, T.prep), before = JSON.stringify(s);
      const r = apply(s, T.aim(s, foe), PAT);
      assert.ok(!r.ok, `${kind}: refused`);
      said.add(r.error);
      assert.equal(JSON.stringify(s), before, `${kind}: nothing changed`);
    }
    assert.deepEqual([...said], [`Pick a place the party has seen for ${T.name}.`], "one answer, whatever is there");
    // Ground the party has made out is judged as ever: the same player's aim there goes.
    const g = yard(ROOMS.floor, T.prep);
    ok(apply(g.s, T.seen(g.s, g.foe), PAT));
    // The DM is not held to what the party has made out.
    const d = yard(ROOMS.floor, T.prep);
    ok(apply(d.s, T.aim(d.s, d.foe), DM));
  }));
}

// The cells of an area, not only its point: the point is ground the party has made out and the area would reach over ground it has not.
test("light: an area whose point is made out but whose cells reach ground never made out is refused, whatever that ground holds (again's area and a moved zone's)", withPack(() => {
  const CASES = {
    "hb-aimsent-orb": { cast: { spell: "hb-aimsent-orb", slot: 2 }, hex: { q: 1, r: 0 }, name: "Storm Mantle" },      // a 5-foot sphere at column 1 reaches column 2
    moonbeam: { cast: { spell: "moonbeam", slot: 2, hex: { q: -1, r: 0 } }, hex: { q: 1, r: 0 }, name: "Moonbeam" },
  };
  for (const [spell, c] of Object.entries(CASES)) {
    const said = new Set();
    for (const [kind, room] of Object.entries(ROOMS)) {
      if (kind === "hole") continue;      // a cell with no tile is no part of an area (as before): only its point is held to having ground
      const { s } = yard(room, (g) => { ok(apply(g, { type: "cast", actor: "wizard", ...c.cast }, DM)); later(g); }), before = JSON.stringify(s);
      const r = apply(s, { type: "again", actor: "wizard", effect: fxOf(s, spell).id, hex: c.hex }, PAT);
      assert.ok(!r.ok, `${spell} ${kind}: refused`);
      said.add(r.error);
      assert.equal(JSON.stringify(s), before, `${spell} ${kind}: nothing changed`);
    }
    assert.deepEqual([...said], [`Pick a place the party has seen for ${c.name}: part of its area would lie where the party has not been.`], spell);
  }
}));

// The cell a cloud passes through on its way: the place named (column 2) is made out, the cell between it and the cloud (column 1) is not.
test("light: a cloud's drift to ground made out, through a cell never made out, is refused whatever that cell holds", () => {
  const said = new Set(), prep = SITES["where a cloud drifts to (moveZone with drift, Incendiary Cloud)"].prep;
  const between = { floor: {}, pit: { stripe: band(1, 1, { t: "grass", h: -10 }) }, rise: { stripe: band(1, 1, { t: "grass", h: 10 }) }, water: { stripe: band(1, 1, { t: "water", depth: 10 }) } };
  for (const [kind, room] of Object.entries(between)) {
    const { s } = yard(room, prep);
    s.map.seen.tiles.g = Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) !== 1);
    const before = JSON.stringify(s);
    const r = apply(s, { type: "moveZone", actor: "wizard", drift: true, to: { q: 2, r: 0 } }, PAT);
    assert.ok(!r.ok, `${kind}: refused`);
    said.add(r.error);
    assert.equal(JSON.stringify(s), before, `${kind}: nothing changed`);
  }
  assert.deepEqual([...said], ["Pick a place the party has seen for Incendiary Cloud."]);
  // With the cell between made out too, it goes.
  const { s } = yard(ROOMS.floor, prep);
  s.map.seen.tiles.g = Object.keys(s.map.levels[0].tiles);
  ok(apply(s, { type: "moveZone", actor: "wizard", drift: true, to: { q: 2, r: 0 } }, PAT));
});

// A creature of more than one cell: the place named is made out, a cell its body would fill beside it is not.
test("light: a Large creature's teleport to ground made out, with a cell of its body on ground never made out, is refused whatever that cell holds", () => {
  const said = new Set();
  for (const kind of ["floor", "pit", "rise", "water", "hole"]) {
    const { s } = yard(ROOMS[kind]);
    s.entities.wizard.size = "large";
    const before = JSON.stringify(s);
    const r = apply(s, { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 1, r: 0 } }, PAT);      // a Large body anchored at column 1 fills a cell of column 2
    assert.ok(!r.ok, `${kind}: refused`);
    said.add(r.error);
    assert.equal(JSON.stringify(s), before, `${kind}: nothing changed`);
  }
  assert.deepEqual([...said], ["Pick a place the party has seen for Dimension Door."]);
  const { s } = yard(ROOMS.floor);
  s.entities.wizard.size = "large";
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 0, r: 0 } }, PAT));      // every cell made out: it goes
});

// Never weaker under the default rule: a room the DM has not revealed. The words for a tile there and for no ground at all are the same, and the height asked of Telekinesis is not answered.
test("rooms: an aim into a room not revealed is refused in the same words whatever it holds, a place with no ground included", withPack(() => {
  const east = (tiles) => [{ id: "room", name: "Room", level: "g", hexes: Object.keys(tiles).filter((k) => Number(k.split(",")[0]) >= 2), revealed: false }];
  for (const [site, T] of Object.entries(SITES)) {
    const said = new Set();
    for (const [kind, r0] of Object.entries(ROOMS)) {
      const { s, foe } = yard(r0, T.prep, { rule: "rooms", regions: east }), before = JSON.stringify(s);
      const r = apply(s, T.aim(s, foe), PAT);
      assert.ok(!r.ok, `${site} ${kind}: refused`);
      said.add(r.error);
      assert.equal(JSON.stringify(s), before, `${site} ${kind}: nothing changed`);
    }
    assert.deepEqual([...said], [`Pick a place the party has seen for ${T.name}.`], site);
  }
  // Telekinesis with a height named: the ground's height in the room is not compared with it for a player.
  const T = SITES["the space Telekinesis moves a creature to (chosenSpot)"], said = new Set();
  for (const kind of ["floor", "pit", "rise"]) {
    const { s, foe } = yard(ROOMS[kind], T.prep, { rule: "rooms", regions: east });
    said.add(apply(s, { ...T.aim(s, foe), hex: { q: 2, r: 0, z: 0 } }, PAT).error);
  }
  assert.deepEqual([...said], ["Pick a place the party has seen for Telekinesis."]);
}));

// A column of two levels (the review of #1414): a balcony the party has made out, 15 feet over ground it has not. The aim reads the ground (the surface nearest the caster's height), so it is refused.
// Since #1432 (DEBT W104, W103 (4), (5)) a tap with no height is read at the surface nearest the caster among those players are sent: here the balcony, the only one. The ground under it is never read,
// so the answer is the same whatever it holds; a door lands on the balcony.
test("light: a balcony the party has made out does not make the ground under it made out", () => {
  const up = {};
  for (let q = 2; q <= 3; q++) for (let r = -8; r <= 12; r++) up[`${q},${r}`] = { t: "stone" };
  const said = new Map();
  for (const kind of ["floor", "pit", "water"]) {
    for (const a of [
      { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 2, r: 0 } },
      { type: "cast", actor: "wizard", spell: "dispel-magic", slot: 3, hex: { q: 3, r: 0 } },
      { type: "cast", actor: "wizard", spell: "spiritual-weapon", slot: 2, summon: { at: [{ q: 2, r: 0 }] } },
    ]) {
      const { s } = yard(ROOMS[kind]);
      s.map.levels.push({ id: "up", name: "Up", z: 15, tiles: up });
      s.map.seen.tiles.up = Object.keys(up);
      const r = apply(s, a, PAT);
      const got = JSON.stringify(r.ok ? r.events.filter((e) => !(e.type === "manual" && e.partial && e.actor === null)) : r.error);
      if (said.has(a.spell)) assert.equal(got, said.get(a.spell), `${kind} ${a.spell}: as over any other ground`); else said.set(a.spell, got);
      if (a.spell === "dimension-door") assert.equal(s.entities.wizard.pos.z, 15, `${kind}: the door is onto the balcony`);
    }
  }
  // The balcony itself, named by its height, is a place the party has made out; the ground under it, named by its height, is not.
  const { s } = yard(ROOMS.floor);
  s.map.levels.push({ id: "up", name: "Up", z: 15, tiles: up });
  s.map.seen.tiles.up = Object.keys(up);
  assert.equal(apply(s, { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 2, r: 0, z: 0 } }, PAT).error, "Pick a place the party has seen for Dimension Door.");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 2, r: 0, z: 15 } }, PAT));
});

// ---------- the review of #1416 ----------
// The reverse of the balcony above: ground the party has made out, and over it a floor of another level that it has not. The fit of a creature reads every surface in its own space (`airspace`), so a door
// named 5 feet up, under a floor 8 feet up that players are not sent, was answered "Nothing can stand there.": the answer told of the floor. It is refused in the neutral words, as a door named onto that
// floor is. A floor at the height of its head or over it is read by nothing, and the door goes.
const over = (s, z, cols = [1]) => {
  const up = {};
  for (const q of cols) for (let r = -8; r <= 12; r++) up[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "up", name: "Up", z, tiles: up });      // never made out: `s.map.seen` has no tile of it
};
// Since #1432 (DEBT W103 (5)) such a floor is no refusal, since with no floor there the door goes: the creature arrives as named, and the DM alone is told (a `manual`, partial, with no actor). One
// left in the air on what players are sent falls to the ground they are sent, through such a floor at the height named or under it, so what players are sent is what they are sent with no floor there.
const dmOnly = (e) => e.type === "manual" && e.partial && e.actor === null;
const unsentTold = (r) => r.events.filter((e) => dmOnly(e) && /something the party has not made out/.test(e.text));
test("light: a floor never made out, inside the space named over ground that is, is no refusal: the creature arrives as with no floor there, and the DM alone is told (a teleport, a summon in the air, the ground under it)", () => {
  const door = (z) => ({ type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 1, r: 0, ...(z === undefined ? {} : { z }) } });
  const weapon = (z) => ({ type: "cast", actor: "wizard", spell: "spiritual-weapon", slot: 2, summon: { at: [{ q: 1, r: 0, z }] } });
  const run = (z, a) => { const { s } = yard(ROOMS.floor); if (z !== null) over(s, z); const r = ok(apply(s, a, PAT)); return { s, r, sent: JSON.stringify(r.events.filter((e) => !dmOnly(e))) }; };
  // The floor 8, 6 and 5 feet up (the last at the very height named), a door or a flying summon named 5 feet up; a floor 3 feet up, a door named onto the ground under it; and a door named 10 feet up over
  // a floor 3 feet up (below its space: it falls 10 feet to the ground, as with no floor).
  for (const [z, a] of [[8, door(5)], [6, door(5)], [5, door(5)], [8, weapon(5)], [6, weapon(5)], [3, door()], [3, weapon(0)], [3, door(10)]]) {
    const got = run(z, a), none = run(null, a);
    assert.equal(unsentTold(got.r).length, 1, `floor at ${z}, ${a.spell}: the DM is told`);
    assert.equal(unsentTold(none.r).length, 0, `no floor, ${a.spell}: nothing to tell`);
    assert.equal(got.sent, none.sent, `floor at ${z}, ${a.spell}: the events the players can be sent are those with no floor there`);
  }
  // The floor at the very height named: the wizard is dropped to the ground under it, as with no floor.
  { const got = run(5, door(5)); assert.equal(got.s.entities.wizard.pos.z, 0); }
  // A floor at the height of the creature's head or over it (10 and 12 feet up for one 5 feet tall named 5 feet up) is not in its space: the door goes, and nothing is told.
  for (const z of [10, 12]) assert.equal(unsentTold(run(z, door(5)).r).length, 0);
  // The same floor once the party has made it out is judged: the player is told there is no room.
  const { s } = yard(ROOMS.floor);
  over(s, 8);
  s.map.seen.tiles.up = Object.keys(s.map.levels[1].tiles);
  assert.match(apply(s, door(5), PAT).error, /Nothing can stand there/);
  // The DM is judged by the floor whether or not the party has made it out.
  const d = yard(ROOMS.floor);
  over(d.s, 8);
  assert.match(apply(d.s, door(5), DM).error, /Nothing can stand there/);
});

// A Large creature (10 feet tall, three cells) on a column of two levels: every cell it would fill is ground the party has made out, and a floor it has not is in the creature's space over one of them.
test("light: a Large creature's teleport to ground made out, under a floor never made out that is in its space over one of its cells, is no refusal: it arrives, and the DM alone is told", () => {
  const run = (z, cols) => {
    const { s } = yard(ROOMS.floor);
    s.entities.wizard.size = "large";
    if (z !== null) over(s, z, cols);      // over a cell of its body beside the anchor, or over all of it
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 0, r: 0 } }, PAT));
    return { s, r, sent: JSON.stringify(r.events.filter((e) => !dmOnly(e))) };
  };
  const none = run(null);
  for (const z of [3, 8]) for (const cols of [[1], [0, 1]]) {
    const got = run(z, cols);
    assert.equal(unsentTold(got.r).length, 1, `floor at ${z} over ${cols}: the DM is told`);
    assert.equal(got.sent, none.sent, `floor at ${z} over ${cols}: as with no floor`);
  }
  // A floor at the height of its head (10 feet) is not in its space: nothing is told.
  assert.equal(unsentTold(run(10, [0, 1]).r).length, 0);
});

// ---------- #1432: refusals that told of what players are not sent (DEBT W103 (4), (5) and W104) ----------
// W103 (4): Dispel Magic at a place the party has made out, 50 feet away, with the line to it over ground it has not (columns 2 to 4). A short wall across the line there, on that ground, blocked it, and the
// player was told "can't see that place from here", where with no wall the cast went. Now the line is judged on what players are sent (`sentMap` with its walls): the cast goes and is paid for, the players
// are told no spell ends (true: the engine ends nothing, the line being blocked), and the DM alone is told why. A wall the party has made out is refused as before, and so is the DM's cast.
const across = (s, q) => {
  const G = gridOf(s.map), a = G.center({ q, r: 0 }), b = G.center({ q: q + 1, r: 0 }), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], p = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
  s.map.walls.push({ id: "across", level: "g", kind: "wall", a: [m[0] - 6 * p[0], m[1] - 6 * p[1]], b: [m[0] + 6 * p[0], m[1] + 6 * p[1]] });
};
const madeOut = (s, test) => { s.map.seen.tiles.g = Object.keys(s.map.levels[0].tiles).filter((k) => test(Number(k.split(",")[0]))); };
test("light: Dispel Magic at a place made out, past a wall on ground never made out, goes and ends nothing; the players are told as with no wall, the DM why", () => {
  const dispel = { type: "cast", actor: "wizard", spell: "dispel-magic", slot: 3, hex: { q: 6, r: 0 } };
  const run = (wall, moon) => {
    const { s } = yard(ROOMS.floor, moon ? (s) => { ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", slot: 2, hex: { q: 6, r: 0 } }, DM)); later(s); } : () => {});
    if (wall) across(s, 3);
    madeOut(s, (q) => q <= 1 || q >= 5);
    const r = ok(apply(s, dispel, PAT));
    return { s, r, sent: JSON.stringify(r.events.filter((e) => !dmOnly(e))) };
  };
  const got = run(true), none = run(false);
  assert.equal(got.sent, none.sent, "the players are sent the same events");
  assert.ok(got.r.events.some((e) => e.type === "note" && e.text === "Dispel Magic: no spell ends"));
  assert.equal(got.s.entities.wizard.slots[3], SLOTS[3] - 1, "paid for");
  assert.equal(got.r.events.filter((e) => dmOnly(e) && /blocks the line/.test(e.text)).length, 1, "the DM is told why");
  assert.equal(none.r.events.filter((e) => dmOnly(e) && /blocks the line/.test(e.text)).length, 0);
  // A Moonbeam at that place: with no wall the dispel ends it; past the wall it is left (the line is blocked), and the DM settles it.
  assert.ok(!fxOf(run(false, true).s, "moonbeam"), "no wall: the Moonbeam ends");
  assert.ok(fxOf(run(true, true).s, "moonbeam"), "past the wall: nothing is ended");
  // The wall made out: the line is blocked by what players are sent, refused in the words of any blocked line.
  { const { s } = yard(ROOMS.floor); across(s, 3); madeOut(s, (q) => q <= 6); assert.equal(apply(s, dispel, PAT).error, `${s.entities.wizard.name} can't see that place from here.`); }
  // The DM is judged by the wall whether or not the party has made it out.
  { const { s } = yard(ROOMS.floor); across(s, 3); madeOut(s, (q) => q <= 1 || q >= 5); assert.match(apply(s, dispel, DM).error, /can't see that place from here/); }
});

// A tap with no height is read at the surface nearest the caster among those players are sent (`sentLanding`, `landing` on the sent tiles). The wizard stands on a platform 10 feet up; over column 2, whose
// ground the party has made out, a balcony 10 feet up that it has not. The real surface nearest the wizard's height there is the balcony, so a door or a burst tapped there was refused in the neutral words,
// where with no balcony it went to the ground: the refusal told the balcony was there. Now both read the ground the party has made out, the same with the balcony or without it.
test("light: a tap with no height is read at the surface players are sent nearest the caster, never at a balcony they are not sent (a door, a burst)", withPack(() => {
  const run = (balcony, a) => {
    const { s } = yard(ROOMS.floor, (s) => { ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-aimsent-orb", slot: 2 }, DM)); later(s); }, { seenTo: 3 });
    s.map.levels.push({ id: "plat", name: "Plat", z: 10, tiles: { "-4,0": { t: "stone" } } });
    s.map.seen.tiles.plat = ["-4,0"];
    s.entities.wizard.pos = { q: -4, r: 0, z: 10 };
    if (balcony) over(s, 10, [2]);
    const r = ok(apply(s, a(s), PAT));
    return { s, sent: JSON.stringify(r.events.filter((e) => !dmOnly(e))) };
  };
  const door = () => ({ type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 2, r: 0 } });
  const burst = (s) => ({ type: "again", actor: "wizard", effect: fxOf(s, "hb-aimsent-orb").id, hex: { q: 2, r: 0 } });
  for (const a of [door, burst]) {
    const got = run(true, a), none = run(false, a);
    assert.equal(got.sent, none.sent, "the same with the balcony as without it");
  }
  assert.equal(run(true, door).s.entities.wizard.pos.z, 0, "the door is to the ground the party has made out");
}));

// companions.js `recall`: the place a familiar is called back to, named by its master's player, is held as a summon's is.
test("light: a familiar called back from its pocket to ground never made out is refused in the same words whatever the ground holds, and nothing changes", () => {
  const pocketed = (s) => {
    const id = ok(apply(s, { type: "cast", actor: "wizard", spell: "find-familiar", slot: 1, summon: { form: "owl", type: "fey", at: [{ q: -4, r: 1 }] } }, DM)).events.find((e) => e.type === "summoned").id;
    ok(apply(s, { type: "dismiss", actor: "wizard", id }, DM));
    s.owl = id;
  };
  const said = new Set();
  for (const [kind, room] of Object.entries(ROOMS)) for (const at of [{ q: 2, r: 0 }, { q: 2, r: 0, z: 5 }]) {
    const { s } = yard(room, pocketed, { fight: false }), before = JSON.stringify(s);
    const r = apply(s, { type: "recall", actor: "wizard", id: s.owl, at }, PAT);
    assert.ok(!r.ok, `${kind}: refused`);
    said.add(r.error);
    assert.equal(JSON.stringify(s), before, `${kind}: nothing changed`);
  }
  assert.equal(said.size, 1, "one answer, whatever is there");
  assert.match([...said][0], /^Pick a place the party has seen for .*\.$/);
  // Ground made out: it comes back; and under a floor never made out that is in its space, it is refused in the same words.
  const g = yard(ROOMS.floor, pocketed, { fight: false });
  ok(apply(g.s, { type: "recall", actor: "wizard", id: g.s.owl, at: { q: 1, r: 0 } }, PAT));
  const b = yard(ROOMS.floor, pocketed, { fight: false });
  over(b.s, 8);
  assert.equal(apply(b.s, { type: "recall", actor: "wizard", id: b.s.owl, at: { q: 1, r: 0, z: 5 } }, PAT).error, [...said][0]);
  // The DM is not held to it.
  const d = yard(ROOMS.floor, pocketed, { fight: false });
  ok(apply(d.s, { type: "recall", actor: "wizard", id: d.s.owl, at: { q: 2, r: 0 } }, DM));
});

// A cloud's way for a player is found without asking whether a cell players are not sent has a tile: with no tile between the cloud and the place named, the drift is refused as with a tile not sent there
// (it went round before).
test("light: a cloud's drift through a cell never made out is refused the same whether that cell has a tile or none", () => {
  const prep = SITES["where a cloud drifts to (moveZone with drift, Incendiary Cloud)"].prep, said = new Set();
  for (const room of [{}, { stripe: band(1, 1, undefined) }]) {
    const { s } = yard(room, prep);
    s.map.seen.tiles.g = Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) !== 1);
    const before = JSON.stringify(s), r = apply(s, { type: "moveZone", actor: "wizard", drift: true, to: { q: 2, r: 0 } }, PAT);
    assert.ok(!r.ok);
    said.add(r.error);
    assert.equal(JSON.stringify(s), before, "nothing changed");
  }
  assert.deepEqual([...said], ["Pick a place the party has seen for Incendiary Cloud."]);
});

// The way of a drift always ends (review of #1416). It went round a cell with no tile by any neighbour that had one, nearer the place named or not, so with such cells barring the way (a whole column of
// them between the cloud and the place named) the walk never ended and `apply` did not return: the table hung. Every step now brings the cloud nearer; with no nearer cell that has a tile the DM's drift is
// refused in words and nothing changes, and the drift stays due (the DM names another place).
test("a drift whose way is barred by cells with no tile is refused in words, and the call returns (it never did)", { timeout: 20000 }, () => {
  const prep = SITES["where a cloud drifts to (moveZone with drift, Incendiary Cloud)"].prep;
  const drift = (s, to, who = DM) => apply(s, { type: "moveZone", actor: "wizard", drift: true, to }, who);
  for (const rule of ["rooms", "light"]) {
    // A whole column with no tile between the cloud (at column 0) and the place named (column 2): this is the call that did not return.
    const { s } = yard({ stripe: band(1, 1, undefined) }, prep, { rule });
    if (rule === "light") s.map.seen.tiles.g = Object.keys(s.map.levels[0].tiles);
    const before = JSON.stringify(s), r = drift(s, { q: 2, r: 0 });
    assert.equal(r.ok, false, rule);
    assert.equal(r.error, "Incendiary Cloud can't move there: there is nothing between for it to move over.");
    assert.equal(JSON.stringify(s), before, "nothing changed, and the drift is still due");
    // The player's is refused too (a cell with no tile is not one players are sent), and returns.
    assert.equal(drift(s, { q: 2, r: 0 }, PAT).error, "Pick a place the party has seen for Incendiary Cloud.");
    assert.equal(JSON.stringify(s), before);
  }
  // One cell with no tile straight between: refused the same (the way is as long as the drift, never round).
  const one = yard({}, prep, { rule: "rooms" }).s;
  delete one.map.levels[0].tiles["1,0"];
  assert.match(drift(one, { q: 2, r: 0 }).error, /nothing between for it to move over/);
  // A place named that two cells lead to, one of them with no tile: the way takes the other, and the cloud arrives.
  ok(drift(one, { q: 1, r: 1 }));
  assert.deepEqual([fxOf(one, "incendiary-cloud").zone.origin.q, fxOf(one, "incendiary-cloud").zone.origin.r], [1, 1]);
  // With every cell there, the way is the straight one, as before.
  const flat = yard({}, prep, { rule: "rooms" }).s;
  const r = ok(drift(flat, { q: 2, r: 0 }));
  assert.deepEqual(r.events.find((e) => e.type === "zoneMoved").to, { q: 2, r: 0 });
});

// todo.js `tidy` (T187 left it): a card or a `ran` entry whose id is an inherited name (`constructor`) belongs to no creature.
test("todo tidy: a 'You run' card and a `ran` entry under an inherited name are no creature's, and are cleared", () => {
  const s = newGame(5);
  const id = Object.keys(s.entities)[0];
  s.todo = { n: 3, cards: [{ n: 1, up: 1, t: 0, kind: "run", actor: "constructor", name: "x", runs: [], why: "added" }, { n: 2, up: 2, t: 0, kind: "run", actor: "toString", name: "y", runs: [], why: "added" }, { n: 3, up: 3, t: 0, kind: "run", actor: id, name: "z", runs: [], why: "added" }], ran: { constructor: 1, toString: 2, [id]: 1 } };
  tidy(s);
  assert.deepEqual(s.todo.cards.map((c) => c.actor), [id], "only the card of a creature the game holds is kept");
  assert.deepEqual(Object.keys(s.todo.ran), [id]);
});
