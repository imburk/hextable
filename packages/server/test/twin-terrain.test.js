// #1946: the ground and air a lasting spell changes (`fx.terrain`: fog, Darkness, Grease; terrain.js) is sent to players by the rule a zone is sent by (vision.js `terrainSent`, view-zones.js `terrainRecord`):
// the cells the party may know of, its shape, and nothing of how it works or who laid it. Each twin below runs the same script in two worlds that differ in one hidden thing, and every player must be sent the same
// bytes in both (views, patches, events, message counts):
//  - a Darkness laid by a hidden caster: which creature it is, its id and where it stands (the cells are the same: they are what anyone looking would see, and the control shows the twin is not empty);
//  - a fog of Pat's wizard that reaches into a region the party has not been shown, with a creature the party does not know of standing in it (alive, dead) or nobody, or the region's ground changed;
//  - ground that follows a hidden creature (an Emanation): none of it is sent whichever creature it is and wherever it stands.
// The hidden caster's effect is put in as a cast leaves it (a hidden creature cannot cast in a fight without being told of).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { apply } from "../../rules/src/engine.js";
import { startEffect } from "../../rules/src/durations.js";
import { view } from "../../rules/src/view.js";
import { twin, twinRun } from "./twin.js";

const DM = { role: "dm", userId: "dm" };
const SLOTS = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4 };
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const FAR = { q: 8, r: -6 };
// What the hidden creature costs the world that has none: ids come from one counter (DEBT T11).
const burn = (w) => { const r = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: FAR, name: "Burnt" }, DM); assert.ok(r.ok, r.error); delete w.state.entities[byName(w, "Burnt").id]; };
const pat = (w) => view(w.state, { role: "player", userId: w.ids.Pat });

// A field of grass, the party west of it, a vault in the east that the party has not been shown (q 9 and over), Pat's wizard.
const field = (w, extra = {}) => {
  const s = w.state, lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "vault", name: "The vault", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) >= 9), revealed: false });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["wizard", -8, 0], ["fighter", -9, 1], ["rogue", -9, 2], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", level: 17, spells: [...s.entities.wizard.spells, "fog-cloud", "darkness", "grease"], slots: { ...SLOTS }, slotsMax: { ...SLOTS }, hp: 300, maxHp: 300 });
  return extra;
};

// ---- a cloud of a caster the party does not know of ----
// The effect as a cast leaves it: the hidden caster's concentration, its zone and the ground, round (5, 0), the same cells in both worlds. A foe's ground with no zone is not sent at all (below).
const darknessOf = (w, name, monster, at, zoned = true) => {
  const r = apply(w.state, { type: "spawn", monster, at, name, hidden: true }, DM);
  assert.ok(r.ok, r.error);
  const g = byName(w, name);
  const fx = startEffect(w.state, { name: "Darkness", spell: "darkness", source: g.id, conc: true, duration: "10 minutes", level: 2 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  const hexes = H.range({ q: 5, r: 0 }, 3).map(H.col), origin = { q: 5, r: 0, z: 0 };
  fx.terrain = { area: { shape: "sphere", size: 15 }, hexes: [...hexes], origin, obscured: "heavy", gas: true };
  if (zoned) fx.zone = { area: { shape: "sphere", size: 15 }, on: ["turnStart"], hexes: [...hexes], origin: { ...origin }, spare: [], steps: [], src: { name: "Darkness" }, last: {} };
  return g;
};
const darkScenario = () => ({
  players: ["Pat"],
  setup(w) { field(w); w.putIn(); },
  steps: [
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -8, r: 1 } }, allowError: true },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
  ],
});

test("terrain: a hidden caster's cloud (zone and ground) is sent as its cells alone, the same whichever hidden caster it is and wherever it stands", () => {
  const r = twin(darkScenario(), {
    hide: (w) => { darknessOf(w, "Ghost", "goblin-warrior", { q: 8, r: 4 }); },
    plain: (w) => { burn(w); darknessOf(w, "Other", "owl", { q: 7, r: -4 }); },
  });
  for (const world of [r.hidden, r.plain]) {
    const fx = pat(world.w).effects.find((x) => x.terrain);
    assert.ok(fx, "the Darkness is sent: the hidden case is a hidden caster, not a missing effect");
    assert.deepEqual([fx.id, fx.conc, fx.lasts, fx.until, fx.parts, fx.source], ["z1", false, null, null, [], undefined]);
    assert.deepEqual([fx.terrain.gas, fx.terrain.obscured], [true, "heavy"]);
    assert.equal(fx.terrain.hexes.length, 37);
  }
  const text = JSON.stringify(r.hidden.raw.Pat);
  for (const k of ["Ghost", "Other", "\"owl\""]) assert.ok(!text.includes(k), `nothing of whose it is: ${k}`);
});

test("terrain, control: the same cloud over other cells is told apart by the players (so the twin above is not empty)", () => {
  const r = twinRun(darkScenario(), {
    hide: (w) => { darknessOf(w, "Ghost", "goblin-warrior", { q: 8, r: 4 }); },
    plain: (w) => { burn(w); const g = darknessOf(w, "Other", "owl", { q: 7, r: -4 }); const fx = w.state.effects.find((x) => x.spell === "darkness"); fx.terrain.hexes = H.range({ q: 4, r: 0 }, 3).map(H.col); assert.ok(g); },
  });
  assert.ok(r.diffs.length > 0, "the worlds differ in the cells");
});

test("terrain: a hidden caster's ground with no zone is sent the same as no ground at all", () => {
  const r = twin(darkScenario(), {
    hide: (w) => { darknessOf(w, "Ghost", "goblin-warrior", { q: 8, r: 4 }, false); },
    plain: (w) => { burn(w); },
  });
  assert.ok(r.hidden.w.state.effects.some((x) => x.terrain), "the hidden case happened: the ground is in the state");
  assert.ok(!pat(r.hidden.w).effects.some((x) => x.terrain), "and none of it is sent");
});

// ---- a fog that reaches into a region the party has not been shown ----
// Pat's wizard casts Fog Cloud on (8, 0): its sphere reaches cells of the vault (q 9 and over), which are never sent. Hidden: what is under the fog there (a creature the party does not know of, alive or dead; a changed tile).
const fogScenario = () => ({
  players: ["Pat"],
  setup(w) { field(w); w.putIn(); },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "fog-cloud", slot: 1, hex: { q: 8, r: 0, z: 0 } } },
    (w) => {
      const fx = pat(w).effects.find((x) => x.terrain);
      assert.ok(fx, "the fog is sent");
      const held = w.state.effects.find((x) => x.spell === "fog-cloud").terrain.hexes;
      assert.ok(held.some((k) => Number(k.split(",")[0]) >= 9), "it reaches into the vault");
      assert.ok(fx.terrain.hexes.length && fx.terrain.hexes.length < held.length && fx.terrain.hexes.every((k) => Number(k.split(",")[0]) < 9), "and the party is sent only the cells outside it");
    },
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    { by: "dm", act: { type: "place", actor: "fighter", to: { q: -7, r: 1 } } },
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
  ],
});
for (const state of ["alive", "dead"]) {
  test(`terrain: a fog over an unrevealed vault with a hidden creature in it (${state}) is sent the same as one over an empty vault`, () => {
    const r = twin(fogScenario(), {
      hide: (w) => {
        const x = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: { q: 10, r: 0 }, name: "Ghost", hidden: true }, DM);
        assert.ok(x.ok, x.error);
        if (state === "dead") Object.assign(byName(w, "Ghost"), { hp: 0, dead: true });
      },
      plain: (w) => { burn(w); },
    });
    assert.ok(byName(r.hidden.w, "Ghost"), "the hidden case happened: the creature is in the vault");
    assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"));
  });
}
test("terrain: a fog over an unrevealed vault whose ground is changed is sent the same as one over the plain vault", () => {
  twin(fogScenario(), {
    hide: (w) => { for (const k of Object.keys(w.state.map.levels[0].tiles)) if (Number(k.split(",")[0]) >= 9) w.state.map.levels[0].tiles[k] = { t: "stone" }; },
    plain: () => {},
  });
});

// ---- ground that follows a creature the party does not know of ----
const emanationOf = (w, name, monster, at) => {
  const r = apply(w.state, { type: "spawn", monster, at, name, hidden: true }, DM);
  assert.ok(r.ok, r.error);
  const g = byName(w, name);
  const fx = startEffect(w.state, { name: "Aura", spell: "spirit-guardians", source: g.id, conc: true, duration: "10 minutes", level: 3 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  fx.zone = { area: { shape: "emanation", size: 15 }, on: ["enter"], hexes: [], origin: { ...at, z: 0 }, follows: g.id, spare: [], steps: [], src: { name: "Aura" }, last: {} };
  fx.terrain = { area: { shape: "emanation", size: 15 }, hexes: [], origin: { ...at, z: 0 }, difficult: "foes", follows: g.id };
  return g;
};
const followScenario = (to) => ({
  players: ["Pat"],
  setup(w) { field(w); w.putIn(); },
  steps: [
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    (w) => { const g = byName(w, "Ghost") ?? byName(w, "Other"); g.pos = { ...to, z: 0 }; },
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    { by: "dm", act: { type: "place", actor: "fighter", to: { q: -7, r: 1 } } },
  ],
});
test("terrain: ground that follows a hidden creature is not sent, whichever creature it is and wherever it walks", () => {
  const r = twin(followScenario({ q: -5, r: 1 }), {
    hide: (w) => { emanationOf(w, "Ghost", "goblin-warrior", { q: -6, r: 2 }); },
    plain: (w) => { burn(w); emanationOf(w, "Other", "owl", { q: -6, r: 3 }); },
  });
  for (const world of [r.hidden, r.plain]) {
    assert.ok(world.w.state.effects.some((x) => x.terrain?.follows), "the ground is in the state");
    assert.ok(!pat(world.w).effects.some((x) => x.terrain), "and none of it is sent");
  }
  const text = JSON.stringify(r.hidden.raw.Pat);
  for (const k of ["Ghost", "Other", "follows"]) assert.ok(!text.includes(k), k);
});
test("terrain, control: the same ground following a creature the party sees is sent as the cells round it, which differ with where it stands", () => {
  const seen = (name, monster, at) => (w) => { const g = emanationOf(w, name, monster, at); g.hidden = false; };
  const r = twinRun(followScenario({ q: -5, r: 1 }), { hide: seen("Ghost", "goblin-warrior", { q: -6, r: 2 }), plain: (w) => { burn(w); seen("Other", "owl", { q: -6, r: 4 })(w); } });
  assert.ok(r.diffs.length > 0);
});
