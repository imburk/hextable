// #1658 (DEBT T352): `targetsFor(s, e, { feature, mode })` lists who a class feature may be aimed at, by the same checks the `feature` action makes of its target
// (engine/world.js `aimFeature` and `poolAim`, which the handler in engine/features.js calls). A tap on the table (client `foeUnderTap`) uses it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity, targetsFor } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const PLAYER = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 16 };
const cleric = { name: "San", class: "cleric", level: 14, subclass: "life", abilities: A, skills: ["insight", "medicine"], choices: { "divine-order": "protector", "blessed-strikes": "divine-strike" }, armour: "chain-mail", shield: true, weapons: ["warhammer"], spells: ["sacred-flame"] };
const paladin = { name: "Ka", class: "paladin", level: 5, abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
// A feature made for the test: one creature within 5 feet of reach (the Antilife Shell stops a reach of 5 or less), which harms it.
const ZAP = { id: "zap", name: "Zap", text: "A test strike.", action: { time: "free", target: { creature: { reach: 5 } }, effects: [{ damage: "1d4", type: "bludgeoning" }] } };

const spawn = (s, at, name) => { const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at, name }, DM)).events[0].id; Object.assign(s.entities[id], { hp: 300, maxHp: 300 }); return id; };
// The holder at the centre of a grass field, the rogue (an ally) beside it, goblins at 5, 10, 15 and 20 feet, and a dead one beside it.
function field(sheet, extra = []) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "rogue") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  s.entities.hero.feats.push(...extra);
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -1, r: 0 } }, DM));
  s.g1 = spawn(s, { q: 1, r: 0 }, "Gob"); s.g2 = spawn(s, { q: 2, r: 0 }, "Bo"); s.g3 = spawn(s, { q: 3, r: 0 }, "Cy"); s.g4 = spawn(s, { q: 4, r: 0 }, "Di");
  s.dead = spawn(s, { q: 0, r: -1 }, "Ed");
  Object.assign(s.entities[s.dead], { hp: 0, dead: true });
  for (const e of Object.values(s.entities)) if (e.kind === "pc") e.hp = e.maxHp = 100;
  return s;
}
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// What the `feature` action does at each creature of the scene, on a copy: it must be refused for who `targetsFor` leaves out and accepted for who it lists.
function agrees(s, feature, mode, more = {}) {
  const ids = targetsFor(s, s.entities.hero, { feature, mode });
  for (const x of Object.keys(s.entities)) {
    const r = apply(structuredClone(s), { type: "feature", actor: "hero", feature, target: x, ...(mode ? { mode } : {}), ...more }, DM);
    assert.equal(ids.includes(x), r.ok, `${x}: ${ids.includes(x) ? "listed" : "left out"}, and the action says ${r.ok ? "yes" : r.error}`);
  }
  return ids;
}

test("a reach feature lists who is within reach, and leaves out the dead", () => {
  const s = field(paladin, [ZAP]);
  assert.deepEqual(targetsFor(s, s.entities.hero, { feature: "zap" }).sort(), ["rogue", s.g1].sort(), "the ally and the goblin beside it; not the goblin 10 feet off");
  assert.equal(targetsFor(s, s.entities.hero, { feature: "zap" }).includes(s.dead), false);
  agrees(s, "zap");
});

test("a feature with a range lists who is within it, and the same in a fight", () => {
  const s = field(cleric);
  const ids = agrees(s, "divine-spark", "heal");
  assert.ok(ids.includes("rogue") && ids.includes(s.g1) && ids.includes(s.g4), "30 feet is six hexes");
  assert.equal(ids.includes("hero"), false, "needs another target");
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "hero");
  agrees(s, "divine-spark", "necrotic");
  agrees(s, "divine-spark", "radiant");
});

test("a mode that is not the feature's, or a feature that is not one's, lists no one", () => {
  const s = field(cleric);
  assert.deepEqual(targetsFor(s, s.entities.hero, { feature: "divine-spark", mode: "sparkle" }), []);
  assert.deepEqual(targetsFor(s, s.entities.hero, { feature: "nothing-like-it" }), []);
  assert.deepEqual(targetsFor(s, s.entities.hero, { feature: "channel-divinity" }), [], "a feature that is aimed at no creature");
});

test("a pool of healing (Lay On Hands) is for a creature in reach, the holder too, and not the dead", () => {
  const s = field(paladin);
  const ids = agrees(s, "lay-on-hands", undefined, { amount: 1 });
  assert.deepEqual(ids.sort(), ["hero", "rogue", s.g1].sort());
});

// A stone floor cut in two by a wall just east of 0,0 with a door that is shut (walls.test.js): total cover between a creature and what stands beyond.
function hall() {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 5).map((h) => [H.col(h), { t: "stone" }]));
  return newMap({ id: "hall", name: "The divided hall", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
    walls: [{ id: "north", level: "ground", a: [1.25, -100], b: [1.25, -1.5], kind: "wall" }, { id: "south", level: "ground", a: [1.25, 1.5], b: [1.25, 100], kind: "wall" }],
    objects: [{ id: "door", def: "door-wooden", level: "ground", at: { q: 0, r: 0 }, seg: { a: [1.25, -1.5], b: [1.25, 1.5] }, state: "closed" }] });
}
test("a foe behind total cover (a shut door in a wall) is left out, as the action refuses it", () => {
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: hall() }, DM));
  for (const id of Object.keys(s.entities)) if (id !== "rogue") delete s.entities[id];
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(paladin).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  s.entities.hero.feats.push(ZAP);
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 1 } }, DM));
  const behind = spawn(s, { q: 1, r: 0 }, "Gob"), here = spawn(s, { q: -1, r: 1 }, "Bo");
  assert.deepEqual(targetsFor(s, s.entities.hero, { feature: "zap" }), [here]);
  const r = apply(structuredClone(s), { type: "feature", actor: "hero", feature: "zap", target: behind }, DM);
  assert.match(r.error, /There is a closed wooden door between/);
  agrees(s, "zap");
});

test("a creature across an Antilife Shell is out of reach for a feature of 5 feet, as the action says; with a longer range it is not", () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -8, 0], ["rogue", -4, 4], ["cleric", -8, 2]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 5: 2 }, slotsMax: { 5: 2 } });
  s.entities.wizard.spells.push("antilife-shell");
  s.entities.fighter.feats = [...(s.entities.fighter.feats ?? []), ZAP, { ...ZAP, id: "bolt", name: "Bolt", action: { ...ZAP.action, target: { creature: { range: [30, 30] } } } }];
  ok(apply(s, { type: "cast", actor: "wizard", spell: "antilife-shell" }, DM));
  assert.ok(s.effects.some((fx) => fx.terrain?.shell), "the shell stands");
  const inside = spawn(s, { q: 2, r: 0 }, "Gob"), out = spawn(s, { q: 4, r: 0 }, "Bo");
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 0 } }, DM));          // just outside the shell, between the goblins; the shell stands 10 feet round the wizard
  const f = s.entities.fighter;
  assert.deepEqual(targetsFor(s, f, { feature: "zap" }), [out]);
  assert.ok(targetsFor(s, f, { feature: "bolt" }).includes(inside), "a range of 30 is not stopped by it");
  for (const [feature, x] of [["zap", inside], ["zap", out], ["bolt", inside]]) {
    const r = apply(structuredClone(s), { type: "feature", actor: "fighter", feature, target: x }, DM);
    assert.equal(r.ok, targetsFor(s, f, { feature }).includes(x), `${feature} at ${x}: ${r.error ?? "ok"}`);
  }
  assert.match(apply(structuredClone(s), { type: "feature", actor: "fighter", feature: "zap", target: inside }, DM).error, /Antilife Shell/);
});

test("a creature the party does not know of is not listed on a player's view, and the view's list is the real list less what the view leaves out", () => {
  const s = field(cleric, [ZAP]);
  ok(apply(s, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, PLAYER));
  const hidden = spawn(s, { q: -1, r: 1 }, "Lurker");
  s.entities[hidden].hidden = true;
  const v = view(s, PLAYER);
  assert.equal(hidden in v.entities, false);
  for (const [feature, mode] of [["zap"], ["divine-spark", "heal"], ["divine-spark", "radiant"]]) {
    const real = targetsFor(s, s.entities.hero, { feature, mode }), seen = targetsFor(v, v.entities.hero, { feature, mode });
    assert.equal(seen.includes(hidden), false);
    assert.deepEqual(seen, real.filter((x) => x !== hidden), `${feature} ${mode ?? ""}`);
  }
  // the creature the party does not know of changes nothing of what a tap on the others picks
  const without = structuredClone(s); delete without.entities[hidden];
  assert.deepEqual(targetsFor(v, v.entities.hero, { feature: "zap" }), targetsFor(view(without, PLAYER), view(without, PLAYER).entities.hero, { feature: "zap" }));
});
