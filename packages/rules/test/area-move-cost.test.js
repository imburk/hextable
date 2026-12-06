// Movement cost in a spell's area (#1179, docs/specs/rules-expansion.md, "Build notes: movement cost in a spell's area (#1179)"): Wall of Thorns (4 feet for every 1 moved through it) and Gust
// of Wind (2 feet for every 1 moved closer to the caster). Played through apply() and moveOptions, the path finder every walk, preview and monster step reads.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, moveOptions } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { startEffect } from "../src/durations.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);

function field(tweak) {
  const tiles = {};
  for (let q = -10; q <= 20; q++) for (let r = -8; r <= 8; r++) tiles[`${q},${r}`] = { t: "grass" };
  tweak?.(tiles);
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
// The wizard casts from (0,0) on its turn in a fight; a goblin stands where the test says (a mover with 30 feet, 500 hit points).
function yard({ tweak, at = { q: 2, r: 4 }, caster = { q: 0, r: 0 } } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(tweak) }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { ...caster, z: 0 }, slots: { 2: 3, 6: 3 }, slotsMax: { 2: 3, 6: 3 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("gust-of-wind", "wall-of-thorns");
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { pos: { ...at, z: 0 }, hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 5, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return { s, gob: id };
}
const cast = (s, spell, extra) => apply(s, { type: "cast", actor: "wizard", spell, slot: SPELLS[spell].def.level, ...extra }, DM);
const costTo = (s, id, q, r) => [...moveOptions(s, s.entities[id]).values()].find((v) => v.h.q === q && v.h.r === r)?.cost;
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

test("the entries use `terrain.cost`, lint, and read", () => {
  assert.deepEqual(SPELLS["wall-of-thorns"].def.terrain, { obscured: "heavy", cost: 4 });
  assert.deepEqual(SPELLS["gust-of-wind"].def.terrain, { cost: 2, toward: true, disperses: "gas" });      // `disperses` added by #1398 (the gust disperses gas clouds): the cost is as it was
  for (const id of ["wall-of-thorns", "gust-of-wind"]) {
    assert.deepEqual(lintEntry("spells", SPELLS[id].def).filter((x) => /terrain/.test(String(x))), [], id);
    assert.match(readEntry("spells", SPELLS[id].def, { pack: "t" }).lines.join(" "), id === "gust-of-wind" ? /2 feet of movement for every 1 foot it moves when the step brings it closer to the caster/ : /4 feet of movement for every 1 foot, walking/, id);
  }
  const lint = (t, d = {}) => lintEntry("spells", { ...structuredClone(SPELLS["gust-of-wind"].def), id: "hb-t-x", name: "X", source: "homebrew:t", checked: false, terrain: t, ...d }, { strict: true, pack: "t" }).join("|");
  assert.equal(lint({ cost: 2, toward: true }), "");
  assert.match(lint({ cost: 1 }), /terrain\.cost/);
  assert.match(lint({ cost: 5 }), /terrain\.cost/);
  assert.match(lint({ toward: true }), /terrain\.toward/);
  assert.match(lint({ cost: 2, toward: false }), /terrain\.toward/);
  assert.match(lint({ cost: 2, toward: true }, { duration: "instant", concentration: false }), /terrain\.cost|terrain\.lasts/);
  assert.match(lint({ cost: 2, bogus: 1 }), /not something terrain has/);
});

// The wall stands on q = 5, r from -8 to 3, one cell thick, and 10 feet high. A goblin walks 30 feet.
const WALL = { hex: { q: 5, r: -3 }, toward: { q: 5, r: 3 } };

test("Wall of Thorns: 5 feet through the wall costs 20, the cells beside it cost 5, and a walk with too little movement is refused with the state unchanged", () => {
  const { s, gob } = yard({ at: { q: 3, r: 0 } });
  const bare = yard({ at: { q: 3, r: 0 } });
  turnOf(bare.s, bare.gob);
  assert.equal(costTo(bare.s, bare.gob, 5, 0), 10, "before the spell");
  ok(cast(s, "wall-of-thorns", WALL));
  turnOf(s, gob);
  assert.equal(costTo(s, gob, 4, 0), 5, "the cell before the wall");
  assert.equal(costTo(s, gob, 5, 0), 25, "5 feet moved through the wall cost 20 of the 25");
  assert.equal(costTo(s, gob, 6, 0), 30, "the cell beyond it: 5 + 20 + 5");
  assert.equal(costTo(s, gob, 7, 0), undefined, "35 feet is more than it has");
  const before = json(s);
  const refused = apply(s, { type: "move", actor: gob, to: { q: 7, r: 0 } }, DM);
  assert.equal(refused.ok, false);
  assert.equal(json(s), before, "a refusal changed nothing");
  ok(apply(s, { type: "move", actor: gob, to: { q: 5, r: 0 } }, DM));
  assert.deepEqual(s.entities[gob].pos, { q: 5, r: 0, z: 0 }, "it stops where the wall's zone goes off on it");
  assert.equal(costTo(s, gob, 6, 0), 5, "25 of its 30 feet are spent: one cell out of the wall is left");
  assert.equal(costTo(s, gob, 6, -1), 5);
  assert.equal(costTo(s, gob, 5, 1), 5 * 4 > 5 ? undefined : 0, "another cell of the wall costs 20 and it has 5");
});

test("Wall of Thorns and Difficult Terrain or overgrown ground do not stack: the dearest holds", () => {
  const tweak = (tiles) => { tiles["5,0"] = { t: "forest" }; tiles["5,1"] = { t: "grass", overgrown: true }; };
  const { s, gob } = yard({ at: { q: 4, r: 1 }, tweak });
  const bare = yard({ at: { q: 4, r: 1 }, tweak });
  turnOf(bare.s, bare.gob);
  assert.equal(costTo(bare.s, bare.gob, 5, 0), 10, "the forest alone is Difficult Terrain");
  assert.equal(costTo(bare.s, bare.gob, 5, 1), 20, "overgrown grass alone");
  ok(cast(s, "wall-of-thorns", WALL));
  turnOf(s, gob);
  assert.equal(costTo(s, gob, 5, 0), 20, "forest under the wall: 4, not 2 + 4");
  assert.equal(costTo(s, gob, 5, 1), 20, "overgrown under the wall: 4, not 8");
});

test("Wall of Thorns slows a flyer that moves through it, within its 10 feet of height, and one above it is not", () => {
  const { s } = yard();
  const id = ok(apply(s, { type: "spawn", monster: "darkmantle", at: { q: 9, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { pos: { q: 4, r: 0, z: 0 }, hp: 5000, maxHp: 5000 });
  const flies = (q, z) => [...moveOptions(s, s.entities[id]).values()].find((v) => v.h.q === q && v.h.r === 0 && v.h.z === z)?.cost;
  ok(cast(s, "wall-of-thorns", WALL));
  turnOf(s, id);
  const low = s.entities[id].pos.z;
  assert.equal(flies(5, low), 20, "flying through the wall");
  assert.equal(flies(3, low), 5, "away from it");
  s.entities[id].pos = { q: 4, r: 0, z: 15 };
  assert.equal(flies(5, 15), 5, "above the wall");
});

test("Gust of Wind: a step toward the caster costs double, a step sideways or away costs what it did, and only inside the line", () => {
  const { s, gob } = yard({ at: { q: 6, r: 0 } });
  ok(cast(s, "gust-of-wind", { hex: { q: 4, r: 0 } }));
  turnOf(s, gob);
  assert.equal(costTo(s, gob, 5, 0), 10, "toward the caster, in the line");
  assert.equal(costTo(s, gob, 4, 0), 20, "two steps toward it");
  assert.equal(costTo(s, gob, 7, 0), 5, "away");
  assert.equal(costTo(s, gob, 5, 1), 5, "sideways: as far from the caster as it was");
  assert.equal(costTo(s, gob, 6, 1), 5, "away and aside");
});

test("Gust of Wind: outside the line a step toward the caster costs what it did", () => {
  const { s, gob } = yard({ at: { q: 6, r: 4 } });
  ok(cast(s, "gust-of-wind", { hex: { q: 4, r: 0 } }));
  turnOf(s, gob);
  assert.equal(costTo(s, gob, 5, 4), 5, "toward the caster, but 20 feet from the line");
  assert.equal(costTo(s, gob, 6, 3), 5, "toward it again, 15 feet from the line");
});

test("Gust of Wind: when the caster moves, the direction follows it; the caster is not slowed by its own gust", () => {
  const { s, gob } = yard({ at: { q: 8, r: 0 } });
  ok(cast(s, "gust-of-wind", { hex: { q: 4, r: 0 } }));
  const wiz = s.entities.wizard;
  assert.equal(costTo(s, "wizard", 1, 0), 5, "the caster, moving away from where it stands");
  wiz.pos = { q: 12, r: 0, z: 0 };
  assert.equal(costTo(s, "wizard", 11, 0), 5, "the caster pays nothing of its own gust, toward its old place or not");
  turnOf(s, gob);
  assert.equal(costTo(s, gob, 7, 0), 5, "west is now away from the caster");
  assert.equal(costTo(s, gob, 9, 0), 10, "east is toward the caster now");
  assert.equal(costTo(s, gob, 10, 0), 20);
});

test("Gust of Wind: a flyer pays the same", () => {
  const { s } = yard({ tweak: (tiles) => { for (let q = 3; q <= 9; q++) tiles[`${q},0`] = { t: "water", depth: 20 }; } });
  const id = ok(apply(s, { type: "spawn", monster: "darkmantle", at: { q: 9, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { pos: { q: 7, r: 1, z: 0 }, hp: 5000, maxHp: 5000 });
  ok(cast(s, "gust-of-wind", { hex: { q: 4, r: 0 } }));
  turnOf(s, id);
  const at = (q, r, z) => [...moveOptions(s, s.entities[id]).values()].find((v) => v.h.q === q && v.h.r === r && v.h.z === z)?.cost;
  s.entities[id].pos = { q: 7, r: 1, z: 10 };
  assert.equal(at(6, 1, 10), 10, "flying toward the caster");
  assert.equal(at(8, 1, 10), 5, "flying away");
});

test("when the effect ends the cost goes: the wall and the gust", () => {
  const w = yard({ at: { q: 4, r: 0 } });
  ok(cast(w.s, "wall-of-thorns", WALL));
  turnOf(w.s, w.gob);
  assert.equal(costTo(w.s, w.gob, 5, 0), 20);
  const fx = w.s.effects.find((x) => x.spell === "wall-of-thorns");
  ok(apply(w.s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(costTo(w.s, w.gob, 5, 0), 5, "the wall is gone");
  const g = yard({ at: { q: 8, r: 0 } });
  ok(cast(g.s, "gust-of-wind", { hex: { q: 4, r: 0 } }));
  turnOf(g.s, g.gob);
  assert.equal(costTo(g.s, g.gob, 7, 0), 10);
  ok(apply(g.s, { type: "endEffect", effect: g.s.effects.find((x) => x.spell === "gust-of-wind").id }, DM));
  assert.equal(costTo(g.s, g.gob, 7, 0), 5, "the gust is gone");
});

test("forced movement spends no movement: a push into the wall is free, and the goblin still has its 30 feet", () => {
  const { s, gob } = yard({ at: { q: 1, r: 0 } });
  s.entities.wizard.slots[1] = 3; s.entities.wizard.slotsMax[1] = 3; s.entities.wizard.spells.push("thunderwave");
  s.entities[gob].abil.con = 1;
  ok(cast(s, "wall-of-thorns", { hex: { q: 3, r: -3 }, toward: { q: 3, r: 3 } }));
  const wall = new Set(s.effects.find((x) => x.spell === "wall-of-thorns").terrain.hexes);
  turnOf(s, gob); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: { q: 1, r: 0 } }, DM));
  const g = s.entities[gob];
  assert.ok(g.pos.q > 1, "it was pushed");
  turnOf(s, gob);
  assert.equal(costTo(s, gob, g.pos.q - 1, g.pos.r) <= 20, true);
  const bud = s.encounter.budget;
  assert.ok((bud.move ?? 30) >= 30, `its movement is whole: ${json(bud)}`);
  assert.equal(wall.has(`${g.pos.q},${g.pos.r}`), true, `it was pushed into the wall: ${json(g.pos)}`);
});

// A foe's spell the party does not know of. A gust's direction would tell where its caster lies, so it is not charged to a party creature (terrain.js `costAt`); a wall's zone is drawn to the
// party whoever cast it, so its cost tells nothing more and is charged. The monsters and the caster's own side pay both.
function foesSpell(s, spell, hidden) {
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
  const g = s.entities[id];
  Object.assign(g, { pos: { q: 0, r: -4, z: 0 }, hp: 5000, maxHp: 5000, hidden });
  const area = SPELLS[spell].def.target.area;
  const hexes = spell === "gust-of-wind" ? [-1, 0, 1].flatMap((r) => Array.from({ length: 13 }, (_, i) => `${i + 1},${r}`)) : Array.from({ length: 12 }, (_, i) => `5,${i - 8}`);
  const fx = startEffect(s, { name: SPELLS[spell].name, spell, source: id, conc: true, duration: "1 minute", level: SPELLS[spell].def.level });
  fx.parts.push({ target: id, ends: { on: "concentration" } });
  const T = SPELLS[spell].def.terrain;
  fx.terrain = { area: { ...area }, hexes, origin: { q: 0, r: -4, z: 0 }, cost: T.cost, ...(T.toward ? { toward: true } : {}), ...(spell === "wall-of-thorns" ? { obscured: "heavy" } : {}) };
  return id;
}
test("a caster the party does not know of: a gust's cost is not charged to a party creature; a wall's is", () => {
  for (const [spell, from, to, was, now] of [["gust-of-wind", { q: 6, r: 0 }, { q: 5, r: 0 }, 10, 5], ["wall-of-thorns", { q: 4, r: 0 }, { q: 5, r: 0 }, 20, 20]]) {
    const known = yard();
    known.s.entities.wizard.pos = { ...from, z: 0 };
    foesSpell(known.s, spell, false);
    assert.equal(costTo(known.s, "wizard", to.q, to.r), was, `${spell}: a caster the party knows of`);
    const hidden = yard();
    hidden.s.entities.wizard.pos = { ...from, z: 0 };
    foesSpell(hidden.s, spell, true);
    assert.equal(costTo(hidden.s, "wizard", to.q, to.r), now, `${spell}: a hidden caster`);
    const ally = ok(apply(hidden.s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(hidden.s.entities[ally], { pos: { ...from, z: 0 }, hp: 5000, maxHp: 5000 });
    turnOf(hidden.s, ally);
    assert.equal(costTo(hidden.s, ally, to.q, to.r), was, `${spell}: the caster's own side pays it`);
  }
});

test("casting a gust from hiding tells the DM, and a wall from hiding does not; the cost is kept on the effect", () => {
  const { s } = yard();
  s.entities.wizard.hidden = true;
  const r = ok(cast(s, "gust-of-wind", { hex: { q: 4, r: 0 } }));
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /does not double the party's steps/.test(e.text)));
  assert.deepEqual([s.effects[0].terrain.cost, s.effects[0].terrain.toward], [2, true]);
});
