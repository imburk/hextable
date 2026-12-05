// Walls the caster shapes (#1105, docs/specs/rules-expansion.md, "Build notes: #1105, walls the caster shapes"): Wind Wall's `path` (cells named in order) and the `ring` of Wall of Thorns and Wall of Fire
// (the cells at the ring's radius round the space aimed at). An old cast with neither is the straight wall it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, aimArea } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { gridOf } from "../src/grid.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (r, re, why = "") => { assert.equal(r.ok, false, `${why} should be refused`); assert.match(r.error, re, why); return r; };
const key = (h) => `${h.q},${h.r}`;

function field(grid) {
  const tiles = {};
  for (let q = -6; q <= 14; q++) for (let r = -8; r <= 8; r++) tiles[`${q},${r}`] = { t: "grass" };
  tiles["9,0"] = { t: "grass", h: 30 };
  return newMap({ id: "field", name: "Field", ...(grid ? { grid } : {}), starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
function yard({ grid, foe } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(grid) }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 3: 3, 4: 3, 6: 3 }, slotsMax: { 3: 3, 4: 3, 6: 3 }, hp: 500, maxHp: 500, owner: "pat" });
  s.entities.wizard.spells.push("wind-wall", "wall-of-fire", "wall-of-thorns");
  const at = foe ?? { q: -5, r: 5 };
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  return { s, foe: id };
}
// Wall of Fire's cast names a side since #1353 (a cast without one is refused): these tests are of the wall's shape, so the helper names one that fits the shape asked for.
const cast = (s, spell, extra, who = DM) => apply(s, { type: "cast", actor: "wizard", spell, slot: SPELLS[spell].def.level, ...(spell === "wall-of-fire" ? { choice: extra?.ring === true ? "outside" : "left" } : {}), ...extra }, who);
const cells = (r) => r.events.find((e) => e.type === "cast").hexes.map(key).sort();
const line = (q0, r, n) => Array.from({ length: n }, (_, i) => ({ q: q0 + i, r }));

test("the entries: Wind Wall has a path, Wall of Thorns and Wall of Fire a ring of 20 feet and 20 high; they lint, read, and stay assist", () => {
  assert.equal(SPELLS["wind-wall"].def.target.area.path, true);
  assert.equal(SPELLS["wind-wall"].def.target.area.placed, true);
  assert.deepEqual(SPELLS["wall-of-fire"].def.target.area.ring, { size: 20, height: 20 });
  assert.deepEqual(SPELLS["wall-of-thorns"].def.target.area.ring, { size: 20, height: 20 });
  for (const id of ["wind-wall", "wall-of-fire", "wall-of-thorns"]) {
    assert.equal(SPELLS[id].def.tier, "assist", id);
    assert.deepEqual(lintEntry("spells", SPELLS[id].def).filter((x) => /path|ring/.test(String(x))), [], id);
    const r = readEntry("spells", { ...structuredClone(SPELLS[id].def), id: `hb-t-${id}`, name: `T ${id}`, source: "homebrew:t", checked: false }, { pack: "t" });
    assert.match(r.lines.join(" "), id === "wind-wall" ? /name the wall's cells in order/ : /ask for a ring: the cells 10 feet from the space picked, a circle 20 feet across, 20 feet high/, id);
  }
});

test("the linter: path and ring only on a placed line, not both, with sizes that make a ring", () => {
  const base = () => structuredClone(SPELLS["wall-of-fire"].def);
  const lint = (d) => lintEntry("spells", { ...d, id: "hb-t-x", name: "X", source: "homebrew:t", checked: false }, { strict: true, pack: "t" }).join("|");
  assert.equal(lint(base()), "");
  let d = base(); d.target.area.ring = { size: 15 }; assert.match(lint(d), /multiple of 10/);
  d = base(); d.target.area.ring = { size: 20, height: 7 }; assert.match(lint(d), /ring\.height/);
  d = base(); d.target.area.ring = { size: 20, depth: 3 }; assert.match(lint(d), /ring\.depth/);
  d = base(); d.target.area.path = true; assert.match(lint(d), /`path` or a `ring`, not both/);
  d = base(); delete d.target.area.placed; assert.match(lint(d), /`ring` is for a placed line/);
  d = structuredClone(SPELLS["wind-wall"].def); d.target.area.path = false; assert.match(lint(d), /`path` is true/);
  d = structuredClone(SPELLS["fireball"].def); d.target.area.path = true; assert.match(lint(d), /`path` is true/);
});

test("Wind Wall without a path is the straight wall it was; with a path the wall is those cells", () => {
  const a = yard();
  const straight = cells(ok(cast(a.s, "wind-wall", { hex: { q: 4, r: 0 }, toward: { q: 4, r: 1 } })));
  assert.equal(straight.length, 10);
  const b = yard();
  const bent = [{ q: 3, r: 0 }, { q: 4, r: 0 }, { q: 5, r: 0 }, { q: 5, r: -1 }, { q: 6, r: -1 }, { q: 7, r: -2 }];
  const r = ok(cast(b.s, "wind-wall", { path: bent }));
  assert.deepEqual(cells(r), bent.map(key).sort());
  assert.deepEqual(r.events.find((e) => e.type === "cast").hexes[0], { q: 3, r: 0 }, "in the order named");
});

test("a path is refused: empty, too long, a gap, a repeat, off the map, no ground, out of range, with a hex or toward, both shapes, a spell with no path; nothing changes", () => {
  const { s } = yard();
  const before = JSON.stringify(s);
  const go = (path, extra = {}, spell = "wind-wall") => cast(s, spell, { path, ...extra });
  bad(go([]), /at least one space/, "empty");
  bad(go(line(2, 0, 11)), /at most 10 spaces/, "eleven");
  bad(go([{ q: 3, r: 0 }, { q: 5, r: 0 }]), /next to the one before/, "a gap");
  bad(go([{ q: 3, r: 0 }, { q: 4, r: 0 }, { q: 3, r: 0 }]), /same space twice/, "a repeat");
  bad(go([{ q: 3, r: 0 }, { q: 3, r: 0 }]), /same space twice/, "a repeat in a row");
  bad(go([{ q: 13, r: 0 }, { q: 14, r: 0 }, { q: 15, r: 0 }]), /nothing there to stand on/, "off the map");
  bad(go([{ q: 14, r: 0 }, { q: 15, r: 0 }]), /nothing there to stand on|reaches 120/, "off the map past the edge");
  bad(go([{ q: 3.5, r: 0 }]), /list of \{ q, r \}/, "a half cell");
  bad(go("east"), /list of \{ q, r \}/, "not a list");
  bad(go(line(3, 0, 2), { hex: { q: 3, r: 0 } }), /not both/, "hex");
  bad(go(line(3, 0, 2), { toward: { q: 3, r: 1 } }), /leave out "toward"/, "toward");
  bad(go(line(3, 0, 2), { ring: true }), /not both/, "path and ring");
  bad(go(line(3, 0, 2), {}, "wall-of-fire"), /not shaped along a path/, "a spell without a path");
  bad(cast(s, "wind-wall", { hex: { q: 3, r: 0 }, ring: true }), /cannot be a ring/, "a ring of Wind Wall");
  bad(cast(s, "wall-of-fire", { hex: { q: 3, r: 0 }, ring: 1 }), /`ring` is true/, "ring: 1");
  assert.equal(JSON.stringify(s), before);
});

test("a path starts within range; a wall that wanders past the range is allowed after its first cell", () => {
  const { s } = yard({ foe: { q: -5, r: 5 } });
  s.entities.wizard.pos = { q: -6, r: -8, z: 0 };
  bad(cast(s, "wind-wall", { path: [{ q: 14, r: 8 }, { q: 13, r: 8 }] }), /reaches 120/, "first cell too far");
  ok(cast(s, "wind-wall", { path: [{ q: 10, r: 0 }, { q: 11, r: 0 }] }));
});

test("a wall along ground at different heights is held at each cell's own height", () => {
  const { s, foe } = yard({ foe: { q: 9, r: 0 } });
  const r = ok(cast(s, "wind-wall", { path: [{ q: 8, r: 0 }, { q: 9, r: 0 }] }));
  assert.ok(r.events.some((e) => e.type === "save" && e.actor === foe) || r.events.find((e) => e.type === "cast").targets.includes(foe), "the foe on the raised cell is in the wall");
});

test("Wall of Fire and Wall of Thorns as a ring: the cells 10 feet out, 12 of them, in a ring round the space; the wall's height is the ring's", () => {
  for (const [spell, who] of [["wall-of-fire", DM], ["wall-of-thorns", PAT]]) {
    const { s } = yard();
    const r = ok(cast(s, spell, { hex: { q: 5, r: 0 }, ring: true }, who));
    const G = gridOf(s.map), got = cells(r);
    assert.equal(got.length, 12, spell);
    assert.ok(got.every((k) => G.dist({ q: 5, r: 0 }, { q: +k.split(",")[0], r: +k.split(",")[1] }) === 2), spell);
    assert.ok(!got.includes("5,0"), "the middle is not in it");
    const fx = s.effects.find((x) => x.zone && x.name === SPELLS[spell].name);
    assert.equal(fx.zone.area.height, 20, `${spell}: the zone keeps the ring's height`);
    assert.equal(fx.terrain.area.height, 20, `${spell}: and so does the terrain`);
    assert.deepEqual([fx.zone.origin.q, fx.zone.origin.r], [5, 0], "its origin is the space aimed at");
  }
});

test("a ring catches a creature standing on it, not one in the middle; the saves are the spell's", () => {
  const ring = yard({ foe: { q: 7, r: 0 } });
  const r = ok(cast(ring.s, "wall-of-fire", { hex: { q: 5, r: 0 }, ring: true }));
  assert.ok(r.events.find((e) => e.type === "cast").targets.includes(ring.foe), "on the ring");
  const mid = yard({ foe: { q: 5, r: 0 } });
  const r2 = ok(cast(mid.s, "wall-of-fire", { hex: { q: 5, r: 0 }, ring: true }));
  assert.ok(!r2.events.find((e) => e.type === "cast").targets.includes(mid.foe), "in the middle");
});

test("the straight Wall of Fire is as it was when no ring is asked for", () => {
  const { s } = yard();
  const r = ok(cast(s, "wall-of-fire", { hex: { q: 5, r: 0 }, toward: { q: 5, r: 1 } }));
  assert.equal(cells(r).length, 12);
  const fx = s.effects.find((x) => x.zone);
  assert.equal(fx.zone.area.height, 20);
});

test("a player names only cells the party has seen, judged before the ground is; the DM may name any", () => {
  const { s } = yard();
  s.map.regions.push({ id: "r1", name: "Hid", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 10), revealed: false });
  const before = JSON.stringify(s);
  bad(cast(s, "wind-wall", { path: [{ q: 8, r: 0 }, { q: 9, r: 0 }, { q: 10, r: 0 }] }, PAT), /place the party has seen/, "a path into the dark");
  bad(cast(s, "wall-of-fire", { hex: { q: 9, r: 0 }, ring: true }, PAT), /place the party has seen/, "a ring reaching into it");
  assert.equal(JSON.stringify(s), before, "nothing changed");
  ok(cast(s, "wind-wall", { path: [{ q: 8, r: 0 }, { q: 9, r: 0 }, { q: 10, r: 0 }] }, DM));
  const t = yard();
  t.s.map.regions.push({ id: "r1", name: "Hid", level: t.s.map.levels[0].id, hexes: Object.keys(t.s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 10), revealed: false });
  ok(cast(t.s, "wind-wall", { path: [{ q: 6, r: 0 }, { q: 7, r: 0 }] }, PAT));
});

test("on a square grid a ring is the squares at the ring's distance and a path is squares each beside the last", () => {
  const { s } = yard({ grid: "square" });
  const G = gridOf(s.map);
  assert.equal(G.kind, "square");
  const r = ok(cast(s, "wall-of-fire", { hex: { q: 5, r: 0 }, ring: true }));
  const got = cells(r);
  assert.equal(got.length, 16);
  assert.ok(got.every((k) => G.dist({ q: 5, r: 0 }, { q: +k.split(",")[0], r: +k.split(",")[1] }) === 2));
  const t = yard({ grid: "square" });
  ok(cast(t.s, "wind-wall", { path: [{ q: 3, r: 0 }, { q: 4, r: 1 }, { q: 5, r: 1 }] }));
  const u = yard({ grid: "square" });
  bad(cast(u.s, "wind-wall", { path: [{ q: 3, r: 0 }, { q: 5, r: 1 }] }), /next to the one before/);
});

test("aimArea with no form (what the monster AI calls) is the straight wall, whatever the entry allows", () => {
  const { s } = yard();
  const e = s.entities.wizard, sp = SPELLS["wall-of-fire"];
  const old = aimArea(s, e, sp.name, sp.def.target.area, 120, { q: 5, r: 0 }, { q: 5, r: 1 });
  assert.equal(old.hexes.length, 12);
  assert.ok(old.hexes.some((h) => h.q === 5 && h.r === 0));
  const ring = aimArea(s, e, sp.name, sp.def.target.area, 120, { q: 5, r: 0 }, undefined, { ring: true });
  assert.equal(ring.hexes.length, 12);
  assert.ok(!ring.hexes.some((h) => h.q === 5 && h.r === 0));
});

// Review of #1106: a player's ring is refused the same whether its unseen cells have ground or not, so the refusal tells nothing of the unseen map.
test("a ring into unseen cells is refused alike with or without ground there", () => {
  const errs = [];
  for (const ground of [true, false]) {
    const { s } = yard();
    const lv = s.map.levels[0], far = Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) >= 10);
    s.map.regions.push({ id: "r1", name: "Hid", level: lv.id, hexes: far, revealed: false });
    if (!ground) for (const k of far) delete lv.tiles[k];
    const before = JSON.stringify(s);
    errs.push(bad(cast(s, "wall-of-thorns", { hex: { q: 8, r: 0 }, ring: true }, PAT), /place the party has seen/, `ground ${ground}`).error);
    assert.equal(JSON.stringify(s), before);
  }
  assert.equal(errs[0], errs[1], "the same words either way");
});

test("a path into unseen cells is refused alike with or without ground there", () => {
  const errs = [];
  for (const ground of [true, false]) {
    const { s } = yard();
    const lv = s.map.levels[0], far = Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) >= 10);
    s.map.regions.push({ id: "r1", name: "Hid", level: lv.id, hexes: far, revealed: false });
    if (!ground) for (const k of far) delete lv.tiles[k];
    errs.push(bad(cast(s, "wind-wall", { path: [{ q: 8, r: 0 }, { q: 9, r: 0 }, { q: 10, r: 0 }] }, PAT), /place the party has seen/, `ground ${ground}`).error);
  }
  assert.equal(errs[0], errs[1], "the same words either way");
});

// Narrow re-review of #1106: the ring's centre and the path's first space, near or out of range, are refused alike with or without ground.
test("an unseen centre or first space is refused alike with or without ground, in range or out of it", () => {
  for (const [spell, form] of [["wall-of-fire", (h) => ({ hex: h, ring: true })], ["wind-wall", (h) => ({ path: [h] })]]) {
    for (const q of [12, 30]) {
      const errs = [];
      for (const ground of [true, false]) {
        const { s } = yard();
        const lv = s.map.levels[0];
        for (let qq = 10; qq <= 40; qq++) for (let r = -3; r <= 3; r++) { if (ground) lv.tiles[`${qq},${r}`] = { t: "grass" }; else delete lv.tiles[`${qq},${r}`]; }
        const far = Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) >= 10);
        s.map.regions.push({ id: "r1", name: "Hid", level: lv.id, hexes: ground ? far : [], revealed: false });
        const r = cast(s, spell, form({ q, r: 0 }), PAT);
        assert.equal(r.ok, false, `${spell} at ${q}, ground ${ground}`);
        errs.push(r.error);
      }
      assert.equal(errs[0], errs[1], `${spell} at ${q}: the same words either way`);
    }
  }
});
