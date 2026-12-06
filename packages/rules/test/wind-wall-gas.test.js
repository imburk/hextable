// Issue #1364: Wind Wall keeps gases at bay, and a push stops at the wall. SRD 5.2.1, Wind Wall: "The strong wind keeps fog, smoke, and other gases at bay. Small or smaller flying creatures or objects can't pass
// through the wall ... Creatures in gaseous form can't pass through it." Built to docs/specs/rules-expansion.md, "Build notes: gases kept at bay, pushes stop at the wall (#1364)". Every game test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { obscuredAt } from "../src/terrain.js";
import { canSee } from "../src/sight.js";
import { partyView } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
const PATH = Array.from({ length: 10 }, (_, i) => ({ q: 0, r: i - 5 }));       // the wall: ten spaces at q = 0, r from -5 to 4
const CLOUDS = ["fog-cloud", "stinking-cloud", "cloudkill", "incendiary-cloud"];

function field(grid) {
  const tiles = {};
  for (let q = -16; q <= 14; q++) for (let r = -8; r <= 8; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", ...(grid ? { grid } : {}), starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const put = (s, id, q, r, z = 0) => { s.entities[id].pos = { q, r, z }; };
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// Ends turns until it is `id`'s, handing back every event on the way (the zone's own, the saves, the damage).
function through(s, id) {
  const evs = [];
  for (let i = 0; i < 60; i++) { evs.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events); if (current(s) === id) break; }
  assert.equal(current(s), id);
  return evs;
}
// The party on open grass, a goblin far to the east (it keeps the fight going). The cleric holds Wind Wall; the wizard the clouds and Thunderwave. Nobody is hurt by anything here.
function yard({ grid, seed = 5, edit } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(grid) }, DM));
  s.settings.autoEngage = false;
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; }
  put(s, "cleric", -4, 6); put(s, "wizard", -5, -6); put(s, "rogue", -3, 6); put(s, "fighter", 3, 6);
  Object.assign(s.entities.cleric, { slots: { 3: 3 }, slotsMax: { 3: 3 } });
  Object.assign(s.entities.wizard, { slots: { 1: 4, 3: 3, 5: 2, 8: 2 }, slotsMax: { 1: 4, 3: 3, 5: 2, 8: 2 } });
  s.entities.cleric.spells.push("wind-wall");
  s.entities.wizard.spells.push("fog-cloud", "stinking-cloud", "cloudkill", "incendiary-cloud", "thunderwave", "gaseous-form");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 12, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
  edit?.(s);
  return { s, gid };
}
const wall = (s) => { turnOf(s, "cleric"); ok(apply(s, { type: "cast", actor: "cleric", spell: "wind-wall", slot: 3, path: PATH }, DM)); return s.effects.find((x) => x.name === "Wind Wall"); };
const cloud = (s, spell, at, slot, who = "wizard") => { turnOf(s, who); const r = ok(apply(s, { type: "cast", actor: who, spell, slot, hex: at }, DM)); return { r, fx: s.effects.find((x) => x.name === SPELLS[spell].name) }; };

test("the four clouds are marked gas in the data, and no other spell is: Darkness, Silence, Web, Spike Growth, Sleet Storm and the walls are not gases", () => {
  const gassy = Object.values(SPELLS).filter((sp) => sp.def.terrain?.gas).map((sp) => sp.id).sort();
  assert.deepEqual(gassy, [...CLOUDS].sort());
  for (const id of CLOUDS) {
    const def = SPELLS[id].def;
    assert.deepEqual(lint(def), [], id);
    assert.equal(def.terrain.obscured, "heavy");
    const text = readEntry("spells", def).lines.map((l) => l.text ?? l).join("\n");
    assert.match(text, /cloud of gas, fog or smoke: a Wind Wall keeps it at bay/, id);
    assert.deepEqual(readEntry("spells", def).problems, []);
  }
  for (const id of ["darkness", "silence", "web", "spike-growth", "sleet-storm", "wall-of-fire", "wall-of-thorns", "storm-of-vengeance", "insect-plague"]) assert.ok(!SPELLS[id]?.def.terrain?.gas, id);
});

test("the linter takes `terrain.gas` only as true, with `obscured`, not with `dark`, on a lasting sphere", () => {
  const base = SPELLS["stinking-cloud"].def;
  const no = (change, why) => { const d = structuredClone(base); change(d); assert.ok(lint(d).some((m) => /terrain\.gas/.test(m)), `${why}: ${JSON.stringify(lint(d))}`); };
  no((d) => { d.terrain.gas = "yes"; }, "not true");
  no((d) => { d.terrain.gas = false; }, "false");
  no((d) => { delete d.terrain.obscured; d.terrain.difficult = true; }, "no obscured");
  no((d) => { d.terrain.dark = true; }, "with dark");
  no((d) => { d.target.area = { shape: "cube", size: 20 }; }, "a cube");
  no((d) => { d.duration = "instant"; d.concentration = false; }, "instant");
  const d = structuredClone(base); d.terrain.glass = true;
  assert.ok(lint(d).some((m) => /terrain\.glass/.test(m)));
});

for (const grid of [undefined, "square"]) {
  const g = grid ?? "hex";

  test(`${g}: Fog Cloud over a wind wall: the wall's spaces are not obscured, the rest of the cloud is; wall first or cloud first it is the same; when the wall ends the fog is back`, () => {
    const seen = (s) => {
      const out = {};
      for (const [k, at] of Object.entries({ wallMid: { q: 0, r: 0 }, wallEdge: { q: 0, r: 2 }, beside: { q: 1, r: 0 }, west: { q: -2, r: 1 }, farBeyond: { q: 0, r: 5 } })) out[k] = [obscuredAt(s, { ...at, z: 0 }), obscuredAt(s, { ...at, z: 10 })];
      out.aboveWall = obscuredAt(s, { q: 0, r: 0, z: 20 });
      return out;
    };
    const want = { wallMid: [null, null], wallEdge: [null, null], beside: ["heavy", "heavy"], west: ["heavy", "heavy"], farBeyond: [null, null], aboveWall: "heavy" };      // (0,5) is outside the wall and outside the 4-space cloud
    for (const order of ["wall first", "cloud first"]) {
      const { s } = yard({ grid });
      let fx;
      if (order === "wall first") { fx = wall(s); cloud(s, "fog-cloud", { q: 0, r: 0 }, 1); } else { cloud(s, "fog-cloud", { q: 0, r: 0 }, 1); fx = wall(s); }
      assert.deepEqual(seen(s), want, order);
      // A creature in a wall space is seen; one beside it in the fog is not. Seen from the west, by a creature with no sense that sees through fog.
      put(s, "rogue", -2, 0); put(s, "fighter", 0, 0); put(s, "cleric", 1, 0);
      assert.equal(canSee(s, s.entities.rogue, s.entities.fighter), "yes", `${order}: in the wall`);
      assert.equal(canSee(s, s.entities.rogue, s.entities.cleric), "no", `${order}: in the fog off the wall`);
      // The wall ends: the fog is back in its spaces.
      ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
      assert.equal(obscuredAt(s, { q: 0, r: 0, z: 0 }), "heavy", `${order}: the wall has ended`);
      assert.equal(canSee(s, s.entities.rogue, s.entities.fighter), "no", `${order}: seen no more`);
    }
  });

  test(`${g}: Stinking Cloud: a creature standing in a wall space at the start of its turn makes no save; one a space off the wall does; the wall first or the cloud first`, () => {
    for (const order of ["wall first", "cloud first"]) {
      const { s } = yard({ grid });
      if (order === "wall first") { wall(s); cloud(s, "stinking-cloud", { q: 0, r: 0 }, 3); } else { cloud(s, "stinking-cloud", { q: 0, r: 0 }, 3); wall(s); }
      put(s, "fighter", 0, 1); put(s, "rogue", 1, 1);
      const evs = [...through(s, "fighter"), ...through(s, "rogue"), ...through(s, "wizard")];
      const goes = (id) => evs.filter((e) => e.type === "zone" && e.id === id).length;
      const saves = (id) => evs.filter((e) => e.type === "save" && e.id === id).length;
      assert.equal(goes("fighter"), 0, `${order}: in the wall, the cloud goes off on nobody`);
      assert.equal(saves("fighter"), 0, `${order}: no save in the wall`);
      assert.ok(goes("rogue") >= 1 && saves("rogue") >= 1, `${order}: one space off the wall, the cloud works as it does`);
    }
    // The control: no wall, the same two creatures both save.
    const { s } = yard({ grid });
    cloud(s, "stinking-cloud", { q: 0, r: 0 }, 3);
    put(s, "fighter", 0, 1); put(s, "rogue", 1, 1);
    const evs = [...through(s, "fighter"), ...through(s, "rogue")];
    assert.ok(evs.some((e) => e.type === "zone" && e.id === "fighter"), "with no wall the fighter saves");
  });

  test(`${g}: the wall ending gives the cloud back its effect in those spaces (Stinking Cloud's save at the next turn start)`, () => {
    const { s } = yard({ grid });
    const fx = wall(s); cloud(s, "stinking-cloud", { q: 0, r: 0 }, 3);
    put(s, "fighter", 0, 1);
    assert.equal(through(s, "fighter").filter((e) => e.type === "zone" && e.id === "fighter").length, 0);
    ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
    const evs = [...through(s, "rogue"), ...through(s, "fighter")];
    assert.ok(evs.some((e) => e.type === "zone" && e.id === "fighter"), "the cloud is back in the wall's spaces");
  });

  test(`${g}: Cloudkill cast over a wall catches nobody in the wall's spaces and everybody else in the cloud`, () => {
    for (const order of ["wall first", "cloud first"]) {
      const { s } = yard({ grid });
      put(s, "fighter", 0, 1); put(s, "rogue", 1, 1);
      let r;
      if (order === "wall first") { wall(s); ({ r } = cloud(s, "cloudkill", { q: 0, r: 0 }, 5)); } else { ({ r } = cloud(s, "cloudkill", { q: 0, r: 0 }, 5)); wall(s); }
      const saved = (id) => r.events.filter((e) => e.type === "save" && e.id === id).length;
      if (order === "wall first") {
        assert.equal(saved("fighter"), 0, "no save in the wall");
        assert.ok(saved("rogue") >= 1, "the rogue beside it saves");
      } else {
        assert.ok(saved("fighter") >= 1 && saved("rogue") >= 1, "cloud first: both caught as it appeared, before the wall stood");
      }
    }
  });

  test(`${g}: a Cloudkill that drifts into the wall harms nobody in the wall's spaces, and is not stopped or reshaped`, () => {
    const run = (withWall) => {
      const { s } = yard({ grid, edit: (s) => put(s, "wizard", -12, 2) });
      if (withWall) wall(s);
      put(s, "fighter", 0, 2); put(s, "rogue", 1, 2); put(s, "cleric", -10, 8);      // the cleric keeps clear: a hit would cost it the wall's Concentration
      const { fx } = cloud(s, "cloudkill", { q: -6, r: 2 }, 5);
      const hexes = fx.zone.hexes.length, evs = [];
      for (let i = 0; i < 3; i++) evs.push(...through(s, "wizard"));
      for (let i = 0; i < 2; i++) evs.push(...through(s, "rogue"), ...through(s, "fighter"));
      return { s, fx, evs, hexes };
    };
    const hit = (evs, id) => evs.filter((e) => (e.type === "zone" || e.type === "save" || e.type === "damage") && (e.id === id || e.target === id)).length;
    const walled = run(true), open = run(false);
    assert.ok(hit(open.evs, "fighter") > 0, "control: with no wall the cloud reaches the fighter");
    assert.equal(hit(walled.evs, "fighter"), 0, "in a wall space nothing of the cloud touches the fighter");
    assert.ok(hit(walled.evs, "rogue") > 0, "off the wall it reaches the rogue");
    assert.equal(walled.fx.zone.hexes.length, open.fx.zone.hexes.length, "the cloud keeps its shape");
    assert.deepEqual(walled.fx.zone.origin, open.fx.zone.origin, "and its way: the wall does not stop it");
    assert.ok(walled.fx.zone.origin.q > -6, "it drifted");
  });
}

test("Incendiary Cloud is a gas as well: no save at the cast in a wall space", () => {
  const { s } = yard();
  put(s, "fighter", 0, 1); put(s, "rogue", 1, 1);
  wall(s);
  const { r } = cloud(s, "incendiary-cloud", { q: 0, r: 0 }, 8);
  assert.equal(r.events.filter((e) => e.type === "save" && e.id === "fighter").length, 0);
  assert.ok(r.events.some((e) => e.type === "save" && e.id === "rogue"));
});

// Thunderwave from the wizard at (wq, 0) pushes everything in its 15-foot cube 10 feet east on a failed save: over many seeds, the first game where `who` failed it.
function pushed(who, { grid, wq = -3, at, prep } = {}) {
  for (let seed = 1; seed <= 80; seed++) {
    const y = yard({ grid, seed });
    const { s, gid } = y;
    const fly = who === "flyer";
    const id = fly ? gid : "fighter";
    if (fly) Object.assign(s.entities[gid], { size: "small", speed: 15, speeds: { fly: 15 }, hover: false, abil: { ...s.entities[gid].abil, con: 1 } });
    else s.entities.fighter.abil = { ...s.entities.fighter.abil, con: 1 };
    const fx = wall(s);
    put(s, "wizard", wq, 0); put(s, id, at.q, at.r);
    prep?.(s, id);
    turnOf(s, "wizard");
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: { q: wq + 1, r: 0 } }, DM));
    if (r.events.some((e) => e.type === "save" && e.id === id && !e.success)) return { s, r, id, fx };
  }
  throw new Error("no seed made it fail the save");
}

for (const grid of [undefined, "square"]) {
  const g = grid ?? "hex";

  test(`${g}: a Small flyer pushed toward the wall stops in the last space before it, and the event names the wall and nobody else`, () => {
    const { s, r, id } = pushed("flyer", { grid, wq: -3, at: { q: -2, r: 0 } });
    assert.deepEqual([s.entities[id].pos.q, s.entities[id].pos.r], [-1, 0], "it went one space, to the one before the wall");
    const moved = r.events.filter((e) => e.type === "moved" && e.id === id && e.forced);
    assert.equal(moved.length, 1);
    assert.deepEqual(moved[0].path.map((p) => [p.q, p.r]), [[-1, 0]]);
    const note = r.events.find((e) => e.type === "note" && e.id === id && /Wind Wall/.test(e.text));
    assert.equal(note?.text, `Wind Wall stops ${s.entities[id].name}: a Small or smaller flyer cannot be pushed through it.`);
    const all = JSON.stringify(r.events.filter((e) => e.type === "note"));
    assert.ok(!/Cleric|cleric/.test(note.text), "no caster named");
    assert.ok(all.includes("Wind Wall"));
  });

  test(`${g}: a Small flyer pushed at the wall from the very space before it does not move, and is told why`, () => {
    const { s, r, id } = pushed("flyer", { grid, wq: -2, at: { q: -1, r: 0 } });
    assert.deepEqual([s.entities[id].pos.q, s.entities[id].pos.r], [-1, 0]);
    assert.ok(!r.events.some((e) => e.type === "moved" && e.id === id));
    assert.match(r.events.find((e) => e.type === "note" && e.id === id && /Wind Wall/.test(e.text)).text, /^Wind Wall stops .*: a Small or smaller flyer cannot be pushed through it\.$/);
  });

  test(`${g}: a Medium walker is pushed through the wall as before, and a Small flyer already inside it is moved on`, () => {
    const { s, r, id } = pushed("walker", { grid, wq: -2, at: { q: -1, r: 0 } });
    assert.deepEqual([s.entities[id].pos.q, s.entities[id].pos.r], [1, 0], "through the wall to the far side");
    assert.ok(!r.events.some((e) => e.type === "note" && /Wind Wall/.test(e.text ?? "")));
    // A Small flyer standing in the wall's own space when the push comes is not held by the wall it is in.
    const inside = pushed("flyer", { grid, wq: -1, at: { q: 0, r: 0 } });
    assert.deepEqual([inside.s.entities[inside.id].pos.q, inside.s.entities[inside.id].pos.r], [2, 0]);
  });

  test(`${g}: a creature in gaseous form pushed at the wall stops before it`, () => {
    const { s, r, id } = pushed("walker", {
      grid, wq: -3, at: { q: -2, r: 0 },
      prep: (s2) => { put(s2, "cleric", -4, 6); },
    });
    // (The walker case above passes; this one makes the same fighter gaseous first, in a fresh game.)
    for (let seed = 1; seed <= 80; seed++) {
      const y = yard({ grid, seed });
      y.s.entities.fighter.abil = { ...y.s.entities.fighter.abil, con: 1 };
      wall(y.s);
      put(y.s, "wizard", -4, 0); put(y.s, "fighter", -3, 0);
      turnOf(y.s, "wizard");
      ok(apply(y.s, { type: "cast", actor: "wizard", spell: "gaseous-form", slot: 3, target: "fighter" }, DM));
      through(y.s, "wizard");
      put(y.s, "fighter", -2, 0);
      const r2 = ok(apply(y.s, { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: { q: -3, r: 0 } }, DM));
      if (!r2.events.some((e) => e.type === "save" && e.id === "fighter" && !e.success)) continue;
      assert.deepEqual([y.s.entities.fighter.pos.q, y.s.entities.fighter.pos.r], [-1, 0]);
      assert.match(r2.events.find((e) => e.type === "note" && e.id === "fighter" && /Wind Wall/.test(e.text)).text, /^Wind Wall stops .*: a creature in gaseous form cannot be pushed through it\.$/);
      return;
    }
    throw new Error("no seed made the gaseous fighter fail the save");
  });
}

test("a push the wall does not stop is as it was: with no wall the Small flyer is pushed the full 10 feet", () => {
  for (let seed = 1; seed <= 80; seed++) {
    const { s, gid } = yard({ seed });
    Object.assign(s.entities[gid], { size: "small", speed: 15, speeds: { fly: 15 }, hover: false, abil: { ...s.entities[gid].abil, con: 1 } });
    put(s, "wizard", -3, 0); put(s, gid, -2, 0);
    turnOf(s, "wizard");
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: { q: -2, r: 0 } }, DM));
    if (!r.events.some((e) => e.type === "save" && e.id === gid && !e.success)) continue;
    assert.deepEqual([s.entities[gid].pos.q, s.entities[gid].pos.r], [0, 0]);
    return;
  }
  throw new Error("no seed made it fail the save");
});

// What the party sees is cached on a signature of everything it depends on (vision.js `signature`): a wind wall that appears or ends changes the fog a party sees, so the signature holds each wall. Without it a foe in the fog on a wall space
// would stay "seen" (or unseen) from the answer taken before the wall came or went, and a hidden creature could reach players.
for (const grid of [undefined, "square"]) {
  test(`${grid ?? "hex"}: the party's view follows the wall: a foe in the fog on a wall space is unseen, then seen once the wall stands, then unseen once it ends (light rule, cached view)`, () => {
    const { s, gid } = yard({ grid });
    ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
    put(s, gid, 0, 0); put(s, "rogue", -6, 0);
    const seen = () => partyView(s).creatures.has(gid);
    assert.equal(seen(), true, "no cloud: seen");
    cloud(s, "fog-cloud", { q: 0, r: 0 }, 1);
    assert.equal(seen(), false, "in the fog");
    const fx = wall(s);
    assert.equal(seen(), true, "the wall keeps the fog from its space");
    ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
    assert.equal(seen(), false, "the wall has ended: the fog is back");
  });
}
