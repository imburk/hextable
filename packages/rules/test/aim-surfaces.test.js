// DEBT W103 (1) and (3), left by #1416: what a player's aim may name, read at every surface that matters and not at one.
// (1) A player's area (a later action's own at a point, a moved zone's) was judged at the surface of each column nearest its point's height, so a burst pointed at ground the party has made out caught a
//     creature on a balcony over the next cell that the party had never made out (its save was rolled), and the reverse (the point on a balcony made out, the ground under it not) went too. The guard now asks
//     every surface of each column that the area reaches at its heights, and refused in the neutral words if any was not sent (#1424); under `rooms` a level in a room not revealed is one.
//     Since #1432 (DEBT W104) the refusal itself is gone, since it told a level was there: the area is taken, and a creature standing on a surface players are not sent is left out of it, the DM alone told.
//     A cast's own area at a point (Fireball) is held to no seen ground, by design, and is not asked.
// (3) A player's teleport gives a companion a space only among those whose tiles players are sent; with none it goes without the companion and tells the DM alone (never a refusal). A shaped wall's first
//     space and cells are held to the tile players are sent too, not to the region alone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SLOTS = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4 };
// A burst at a point within 60 feet, a sphere of 10 feet (two cells), as a later action of the cast's own (#1021: no SRD spell has one; a table's homebrew can).
const PACK = { format: "hextable-pack", v: 1, pack: { id: "aimsurf", name: "The surface pack", version: 1, license: "CC0, by the author", attribution: "Written for a test." },
  spells: [{ id: "hb-aimsurf-orb", name: "Storm Mantle", source: "homebrew:aimsurf", level: 2, school: "transmutation", classes: ["wizard"], time: "action", range: "self", components: ["v", "s"],
    duration: "10 minutes", concentration: true, ritual: false, target: { self: true }, effects: [{ modifier: { on: "ac", op: "add", value: 1 } }],
    again: { time: "action", range: 60, target: { area: { shape: "sphere", size: 10 } }, effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "lightning" }] }] },
    tier: "auto", checked: false, text: "A mantle of storm: a burst of lightning at a point as an action." }] };
const withPack = (fn) => () => { const loaded = loadPack(PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };
const WORDS = "Pick a place the party has seen for Storm Mantle: part of its area would lie where the party has not been.";

// A level of stone over the columns `cols` (every row), `z` feet up.
const up = (id, z, cols) => { const tiles = {}; for (const q of cols) for (let r = -8; r <= 12; r++) tiles[`${q},${r}`] = { t: "stone" }; return { id, name: id, z, tiles }; };
// A yard: ground (level g) from column -8 to 12, the wizard (and the companions in `keep`) on the party's side, a goblin far to the south. Under `light` the party has made out the ground up to column `seenTo` and
// the keys of `seen` for other levels; under `rooms` (the default sight rule) what is sent is what the regions say. `prep(s, foe)` runs before the rule is set (the DM casts what the test needs).
function field({ stripe = () => undefined, extra = [], regions = [], seenTo = 1, seen = {}, rule = "light", keep = [], fight = true, prep = () => {} } = {}) {
  const tiles = {};
  for (let q = -8; q <= 12; q++) for (let r = -8; r <= 12; r++) { const t = stripe(q, r); if (t !== null) tiles[`${q},${r}`] = t ?? { t: "grass" }; }
  const map = newMap({ id: "yard", name: "Yard", grid: "hex", starts: [{ q: -4, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }, ...extra], regions, walls: [], objects: [] });
  const s = newGame(9);
  for (const id of Object.keys(s.entities)) if (id !== "wizard" && !keep.includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: -4, r: 0, z: 0 }, slots: { ...SLOTS }, slotsMax: { ...SLOTS }, hp: 500, maxHp: 500, owner: "pat", level: 17 });
  s.entities.wizard.spells.push("hb-aimsurf-orb", "moonbeam", "dimension-door", "wind-wall", "wall-of-fire", "fireball");
  for (const id of keep) Object.assign(s.entities[id], { owner: "pat", hp: 500, maxHp: 500 });
  const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 6 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[foe], { hp: 5000, maxHp: 5000 });
  if (fight) { ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 14 }, DM)); turnOf(s); }
  prep(s, foe);
  if (rule === "light") {
    ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
    s.map.seen = { tiles: { g: Object.keys(tiles).filter((k) => Number(k.split(",")[0]) <= seenTo), ...seen }, objects: {}, at: {} };
  }
  return { s, foe };
}
function turnOf(s) { for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); }
function later(s) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s); }
const fxOf = (s, spell) => s.effects.find((x) => x.spell === spell);
const keys = (level) => Object.keys(level.tiles);
const burst = (s, hex) => ({ type: "again", actor: "wizard", effect: fxOf(s, "hb-aimsurf-orb").id, hex });
const mantle = (s) => { ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-aimsurf-orb", slot: 2 }, DM)); later(s); };
const saved = (r, id) => r.events.some((e) => e.type === "save" && e.id === id);

// ---------- (1) the balcony, both ways ----------
// A balcony 5 feet up over column 2, which the party has never made out; the ground of columns up to 3 it has. A burst of 10 feet pointed at column 1 reaches column 2 at the balcony's height.
// The events a player's burst sends, the DM's `manual` that it left a creature out apart (view.js sends no partial `manual`).
const told = (r) => JSON.stringify(r.events.filter((e) => !(e.type === "manual" && e.partial && e.actor === null)));
const leftOut = (r) => r.events.filter((e) => e.type === "manual" && e.partial && e.actor === null && /left (it|them) out/.test(e.text));
// Since #1432 (DEBT W104): the burst is taken; a creature on the balcony (alive or dead) is left out of it, its save not rolled, and the DM alone is told; the events and the dice are those of a burst with
// nobody there, and of one with no balcony at all.
test("light: a burst at ground made out that reaches a balcony never made out is taken, leaves whoever stands there out, and tells the DM alone", withPack(() => {
  const said = new Set();
  for (const kind of ["alive", "dead", "none", "no balcony"]) {
    const { s, foe } = field({ seenTo: 3, extra: kind === "no balcony" ? [] : [up("up", 5, [2])], prep: mantle });
    if (kind === "alive" || kind === "dead") s.entities[foe].pos = { q: 2, r: 0, z: 5 };
    if (kind === "dead") Object.assign(s.entities[foe], { hp: 0, dead: true });
    const hp = s.entities[foe].hp, r = ok(apply(s, burst(s, { q: 1, r: 0 }), PAT));
    assert.ok(!saved(r, foe), `${kind}: no save rolled for it`);
    assert.equal(s.entities[foe].hp, hp, `${kind}: untouched`);
    assert.equal(leftOut(r).length, kind === "alive" ? 1 : 0, `${kind}: the DM is told of a living creature left out`);
    if (kind !== "dead") said.add(told(r));      // (the dead goblin is the field's only foe: the fight ends at the burst wherever it lies)
  }
  assert.equal(said.size, 1, "the same events, whoever is on the balcony and whether it is there");
}));

test("light: the same burst goes once the balcony is made out (and catches who stands on it), with no balcony at all, and for the DM", withPack(() => {
  const mk = (opts) => field({ seenTo: 3, prep: mantle, ...opts });
  // Made out: the creature on it is caught, and its save is rolled.
  { const { s, foe } = mk({ extra: [up("up", 5, [2])] }); s.map.seen.tiles.up = keys(s.map.levels[1]); s.entities[foe].pos = { q: 2, r: 0, z: 5 };
    assert.ok(saved(ok(apply(s, burst(s, { q: 1, r: 0 }), PAT)), foe), "the creature on the balcony is caught"); }
  // No balcony: the burst goes, and catches nobody on it.
  { const { s, foe } = mk({}); assert.ok(!saved(ok(apply(s, burst(s, { q: 1, r: 0 }), PAT)), foe)); }
  // The DM is not held to what the party has made out: the creature on a balcony never made out is caught.
  { const { s, foe } = mk({ extra: [up("up", 5, [2])] }); s.entities[foe].pos = { q: 2, r: 0, z: 5 };
    assert.ok(saved(ok(apply(s, burst(s, { q: 1, r: 0 }), DM)), foe), "the DM's burst catches it"); }
  // A balcony out of the burst's reach (its floor 30 feet up, the burst is 10 feet) is not asked.
  { const { s } = mk({ extra: [up("up", 30, [2])] }); ok(apply(s, burst(s, { q: 1, r: 0 }), PAT)); }
}));

// The reverse: the point on a balcony the party has made out (named by its height), and under it ground it has not. The burst is taken; a creature on that ground is left out.
test("light: a burst on a balcony made out that reaches ground under it never made out is taken and leaves whoever stands there out", withPack(() => {
  const said = new Set();
  for (const kind of ["alive", "dead", "none"]) {
    const { s, foe } = field({ seenTo: 1, extra: [up("up", 5, [2, 3, 4])], prep: mantle });
    s.map.seen.tiles.up = keys(s.map.levels[1]);
    if (kind !== "none") s.entities[foe].pos = { q: 3, r: 0, z: 0 };
    if (kind === "dead") Object.assign(s.entities[foe], { hp: 0, dead: true });
    const hp = s.entities[foe].hp, r = ok(apply(s, burst(s, { q: 2, r: 0, z: 5 }), PAT));
    assert.ok(!saved(r, foe), `${kind}: no save rolled for it`);
    assert.equal(s.entities[foe].hp, hp, `${kind}: untouched`);
    // Under the balcony the creature is behind its floor from the point: the burst does not reach it at all (`clear`), so it is neither caught nor left out, and the DM is told nothing.
    assert.equal(leftOut(r).length, 0, `${kind}: the floor between keeps it from the burst`);
    if (kind !== "dead") said.add(told(r));
  }
  assert.equal(said.size, 1);
  // With the ground made out as well it goes; and the DM's goes without.
  const g = field({ seenTo: 4, extra: [up("up", 5, [2, 3, 4])], prep: mantle });
  g.s.map.seen.tiles.up = keys(g.s.map.levels[1]);
  ok(apply(g.s, burst(g.s, { q: 2, r: 0, z: 5 }), PAT));
  const d = field({ seenTo: 1, extra: [up("up", 5, [2, 3, 4])], prep: mantle });
  ok(apply(d.s, burst(d.s, { q: 2, r: 0, z: 5 }), DM));
}));

// ---------- a moved zone's area ----------
// Moonbeam is a cylinder 5 feet in radius and 40 feet high: a balcony 15 feet over column 1, which the party has not made out, is in the columns of a zone moved to column 0.
test("light: a zone moved to ground made out whose area reaches a balcony never made out is moved, does not go off on whoever stands there, and goes off once it is made out", withPack(() => {
  const move = (s) => ({ type: "again", actor: "wizard", effect: fxOf(s, "moonbeam").id, hex: { q: 0, r: 0 } });
  const prep = (s) => { ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", slot: 2, hex: { q: -1, r: 0 } }, DM)); later(s); };
  const said = new Set();
  for (const kind of ["alive", "none", "no balcony"]) {
    const { s, foe } = field({ seenTo: 1, extra: kind === "no balcony" ? [] : [up("up", 15, [1])], prep });
    if (kind === "alive") s.entities[foe].pos = { q: 1, r: 0, z: 15 };
    const r = ok(apply(s, move(s), PAT));
    assert.ok(!saved(r, foe), `${kind}: the beam did not go off on it`);
    assert.equal(leftOut(r).length, kind === "alive" ? 1 : 0, `${kind}: the DM is told`);
    assert.deepEqual(fxOf(s, "moonbeam").zone.origin, { q: 0, r: 0, z: 0 }, `${kind}: moved`);
    assert.equal(fxOf(s, "moonbeam").zone.spare.includes(foe), kind === "alive", `${kind}: the beam spares it from now on (its turns too)`);
    said.add(told(r));
  }
  assert.equal(said.size, 1, "the same events, whoever is on the balcony and whether it is there");
  const seen = field({ seenTo: 1, extra: [up("up", 15, [1])], prep }); seen.s.map.seen.tiles.up = keys(seen.s.map.levels[1]); seen.s.entities[seen.foe].pos = { q: 1, r: 0, z: 15 };
  assert.ok(saved(ok(apply(seen.s, move(seen.s), PAT)), seen.foe), "made out: it goes off on it");
  const dm = field({ seenTo: 1, extra: [up("up", 15, [1])], prep }); dm.s.entities[dm.foe].pos = { q: 1, r: 0, z: 15 };
  assert.ok(saved(ok(apply(dm.s, move(dm.s), DM)), dm.foe), "the DM's goes off on it");
}));

// ---------- under rooms: a level in a room not revealed ----------
test("rooms: a burst whose area reaches a level in a room not revealed is taken and leaves whoever stands there out, and catches it once the room is revealed", withPack(() => {
  const room = (hexes) => [{ id: "loft", name: "Loft", level: "up", hexes, revealed: false }];
  const level = up("up", 5, [2]);
  const said = new Set();
  for (const kind of ["alive", "none"]) {
    const { s, foe } = field({ rule: "rooms", extra: [level], regions: room(keys(level)), prep: mantle });
    if (kind === "alive") s.entities[foe].pos = { q: 2, r: 0, z: 5 };
    const r = ok(apply(s, burst(s, { q: 1, r: 0 }), PAT));
    assert.ok(!saved(r, foe), `${kind}: not caught`);
    said.add(told(r));
  }
  assert.equal(said.size, 1);
  const { s, foe } = field({ rule: "rooms", extra: [level], regions: room(keys(level)), prep: mantle });
  s.entities[foe].pos = { q: 2, r: 0, z: 5 };
  ok(apply(s, { type: "revealRegion", region: "loft", revealed: true }, DM));
  assert.ok(saved(ok(apply(s, burst(s, { q: 1, r: 0 }), PAT)), foe), "revealed: it goes, and catches the creature on the level");
  const d = field({ rule: "rooms", extra: [level], regions: room(keys(level)), prep: mantle });
  d.s.entities[d.foe].pos = { q: 2, r: 0, z: 5 };
  assert.ok(saved(ok(apply(d.s, burst(d.s, { q: 1, r: 0 }), DM)), d.foe));
}));

// A cast's own area at a point (Fireball) is held to no seen ground, by design, under any rule: the balcony never made out changes nothing.
test("light: a cast's own area at a point is not held to the surfaces it reaches (Fireball goes)", () => {
  const { s, foe } = field({ seenTo: 3, extra: [up("up", 5, [2])] });
  s.entities[foe].pos = { q: 2, r: 0, z: 5 };
  ok(apply(s, { type: "cast", actor: "wizard", spell: "fireball", slot: 3, hex: { q: 1, r: 0 } }, PAT));
});

// ---------- (3) a teleport's companion ----------
// Dimension Door to column 1 with the fighter within 5 feet of the wizard. The six spaces round the destination: (0,0), (0,1), (1,-1), (1,1) are ground the party has made out, and (2,-1) and (2,0) are not.
// The ground made out round it is a pit (10 feet down: no one steps down to it), so the only spaces that fit the companion are on ground never made out.
const PITS = new Set(["0,0", "0,1", "1,-1", "1,1"]);
const ring = (east) => ({ stripe: (q, r) => (PITS.has(`${q},${r}`) ? { t: "grass", h: -10 } : q === 2 && (r === 0 || r === -1) ? east : undefined) });
const EAST = { floor: undefined, hole: null, pit: { t: "grass", h: -10 }, water: { t: "water", depth: 10 }, wall: { t: "grass", h: 10 } };
const door = (extra = {}) => ({ type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 1, r: 0 }, targets: ["fighter"], ...extra });
// (The fighter is placed before the sight rule is set: a step of the DM's after it would let the party make out what it can see.)
const dd = (opts) => field({ keep: ["fighter"], fight: false, ...opts, prep: (s) => ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM)) });
const left = (r) => r.events.filter((e) => e.type === "manual" && e.partial && e.actor === null && /could not be placed beside the destination/.test(e.text));
test("light: a companion with no space round the destination that players are sent stays behind, the DM alone is told, whatever the ground never made out holds", () => {
  const told = new Set();
  for (const [kind, tile] of Object.entries(EAST)) {
    const { s } = dd(ring(tile));
    const r = ok(apply(s, door(), PAT));
    assert.deepEqual([s.entities.wizard.pos.q, s.entities.wizard.pos.r], [1, 0], `${kind}: the wizard arrived`);
    assert.deepEqual([s.entities.fighter.pos.q, s.entities.fighter.pos.r], [-3, 0], `${kind}: the companion was left`);
    assert.equal(left(r).length, 1, `${kind}: the DM is told, once`);
    assert.ok(left(r)[0].text.includes(s.entities.fighter.name), `${kind}: it names the companion`);
    told.add(JSON.stringify(r.events));
  }
  assert.equal(told.size, 1, "the events are the same whatever the ground never made out holds");
  // The DM's own cast takes the companion to the ground never made out when it fits; and refuses where nothing fits.
  const d = dd(ring(EAST.floor));
  ok(apply(d.s, door(), DM));
  assert.equal(d.s.entities.fighter.pos.q, 2, "the DM's cast is not held to what the party has made out");
  const n = dd(ring(EAST.pit));
  assert.match(apply(n.s, door(), DM).error, /There is no room beside the destination for/);
});

test("light: a companion goes to a space players are sent when one fits, whatever the ground never made out holds", () => {
  const at = new Set();
  for (const tile of Object.values(EAST)) {
    const { s } = dd({ stripe: (q, r) => (q === 2 && (r === 0 || r === -1) ? tile : q === 1 && r === 1 ? { t: "grass" } : PITS.has(`${q},${r}`) ? { t: "grass", h: -10 } : undefined) });
    ok(apply(s, door(), PAT));
    at.add(`${s.entities.fighter.pos.q},${s.entities.fighter.pos.r}`);
  }
  assert.deepEqual([...at], ["1,1"], "the one space players are sent that fits, whatever is east of it");
});

test("rooms: a companion's space in a room not revealed is not asked; with none beside it the companion stays and the DM is told", () => {
  const region = (hexes) => [{ id: "east", name: "East", level: "g", hexes, revealed: false }];
  const stripe = (q, r) => (PITS.has(`${q},${r}`) ? { t: "grass", h: -10 } : undefined);
  const { s } = dd({ rule: "rooms", stripe, regions: region(["2,0", "2,-1"]) });
  const r = ok(apply(s, door(), PAT));
  assert.deepEqual([s.entities.fighter.pos.q, s.entities.fighter.pos.r], [-3, 0]);
  assert.equal(left(r).length, 1);
  const again = dd({ rule: "rooms", stripe, regions: region(["2,0", "2,-1"]) });
  ok(apply(again.s, { type: "revealRegion", region: "east", revealed: true }, DM));
  ok(apply(again.s, door(), PAT));
  assert.equal(again.s.entities.fighter.pos.q, 2, "once the room is revealed the companion lands there");
});

// ---------- (3) a shaped wall ----------
// Under `light` a wall's first space and cells are held to the tile players are sent: ground never made out is refused in one answer whatever it holds, and nothing changes.
test("light: a wall shaped by a path or a ring over ground never made out is refused in the neutral words whatever it holds, and goes on ground made out", () => {
  const said = new Set();
  for (const tile of Object.values(EAST)) {
    const east = { stripe: (q) => (q >= 2 && q <= 6 ? tile : undefined) };
    const wind = field(east), fire = field(east), centre = field(east);
    for (const [s, a] of [
      [wind.s, { type: "cast", actor: "wizard", spell: "wind-wall", slot: 3, path: [{ q: 1, r: 0 }, { q: 2, r: 0 }, { q: 3, r: 0 }] }],
      [wind.s, { type: "cast", actor: "wizard", spell: "wind-wall", slot: 3, path: [{ q: 3, r: 0 }, { q: 4, r: 0 }] }],
      [fire.s, { type: "cast", actor: "wizard", spell: "wall-of-fire", slot: 4, ring: true, choice: "outside", hex: { q: 0, r: 0 } }],
      [centre.s, { type: "cast", actor: "wizard", spell: "wall-of-fire", slot: 4, ring: true, choice: "outside", hex: { q: 4, r: 0 } }],
    ]) {
      const before = JSON.stringify(s), r = apply(s, a, PAT);
      assert.ok(!r.ok, `${a.spell}: refused`);
      said.add(r.error.replace(/ for .*?([.:])/, " for it$1"));
      assert.equal(JSON.stringify(s), before, "nothing changed");
    }
  }
  assert.deepEqual([...said].sort(), ["Pick a place the party has seen for it.", "Pick a place the party has seen for it: part of its ring would lie where the party has not been."]);
  // The same walls on ground made out go; and the DM's go on ground never made out.
  const g = field({ seenTo: 6 });
  ok(apply(g.s, { type: "cast", actor: "wizard", spell: "wind-wall", slot: 3, path: [{ q: 1, r: 0 }, { q: 2, r: 0 }] }, PAT));
  const f = field({ seenTo: 6 });
  ok(apply(f.s, { type: "cast", actor: "wizard", spell: "wall-of-fire", slot: 4, ring: true, choice: "outside", hex: { q: 3, r: 0 } }, PAT));
  const d = field({});
  ok(apply(d.s, { type: "cast", actor: "wizard", spell: "wind-wall", slot: 3, path: [{ q: 3, r: 0 }, { q: 4, r: 0 }] }, DM));
});
