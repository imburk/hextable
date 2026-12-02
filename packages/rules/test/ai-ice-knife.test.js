// The casting AI casts Ice Knife (docs/specs/ai-casting.md, Decision 9; DEBT T151, #1167): a ranged attack on one creature, then a burst
// that makes the target and every creature within 5 feet of it save. It counts the foes the burst also catches, and never casts it where
// the caster or a creature not hostile to it would be caught. A creature the party does not know of is not counted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiCastable, aiStep } from "../src/ai.js";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import { apart } from "../src/space.js";
import { view } from "../src/view.js";
import { DM, GRIDS, U1, U2, U3, fits, json, ok, put, ring, scene, spawn, standIn, table } from "./ai-casting-kit.js";

const WIZARD = "wizard", FIGHTER = "fighter";
const PLAYERS = [U1, U2, U3];
// The wizard knows Ice Knife alone, so what it does is Ice Knife or nothing of its spells.
const knife = (s) => { const w = s.entities[WIZARD]; w.spells = ["ice-knife"]; w.slots = { 1: 4 }; };
// Free cells beside `h` (within 5 feet by the engine's own count) that are 2 or more from the wizard, in a fixed order.
const beside = (s, h, from = WIZARD) => gridOf(s.map).range(h, 2).filter((c) => (c.q !== h.q || c.r !== h.r) && fits(s, "goblin-warrior", c) && apart(s, { pos: { ...c, z: 0 } }, { pos: { ...h, z: 0 } }) <= 1 && apart(s, { pos: { ...c, z: 0 } }, s.entities[from]) >= 2).sort((a, b) => a.q - b.q || a.r - b.r);

test("Ice Knife is one of the spells the casting AI casts", () => {
  assert.equal(aiCastable(SPELLS["ice-knife"]), "damage");
});

for (const grid of GRIDS) {
  test(`${grid}: two foes side by side are worth the slot, a lone one is not: it aims at the pair and casts Ice Knife`, () => {
    const s = scene(grid, (s) => {
      knife(s);
      spawn(s, "goblin-warrior", ring(s, WIZARD, 2).find((h) => fits(s, "goblin-warrior", h)), { name: "Near" });
      const far = ring(s, WIZARD, 5).find((h) => fits(s, "goblin-warrior", h));
      spawn(s, "goblin-warrior", far, { name: "Pair A" });
      spawn(s, "goblin-warrior", beside(s, far)[0], { name: "Pair B" });
    }, WIZARD);
    standIn(s, WIZARD);
    const a = aiStep(s, WIZARD);
    assert.equal(a.type, "cast", json(a));
    assert.equal(a.spell, "ice-knife");
    const t = s.entities[a.target];
    assert.match(t.name, /^Pair/, "aimed at one of the pair, not the nearer lone goblin");
    const r = ok(apply(s, a, DM));
    // The burst catches both (a target the attack killed is not caught, so it counts as the one that did not save).
    assert.equal(r.events.filter((e) => e.type === "save").length + (s.entities[a.target].dead ? 1 : 0), 2, "both of the pair are in the burst");
  });

  test(`${grid}: a lone foe alone does not get the slot spent on it`, () => {
    const s = scene(grid, (s) => { knife(s); spawn(s, "goblin-warrior", ring(s, WIZARD, 4).find((h) => fits(s, "goblin-warrior", h))); }, WIZARD);
    standIn(s, WIZARD);
    const a = aiStep(s, WIZARD);
    assert.ok(a.type !== "cast", json(a));
  });

  test(`${grid}: an ally within 5 feet of the best target: it does not cast at that target`, () => {
    const s = scene(grid, (s) => {
      knife(s);
      const p = ring(s, WIZARD, 5).find((h) => fits(s, "goblin-warrior", h));
      spawn(s, "goblin-warrior", p, { name: "Pair A" });
      const b = beside(s, p);
      spawn(s, "goblin-warrior", b[0], { name: "Pair B" });
      const ally = b.find((h) => (h.q !== b[0].q || h.r !== b[0].r) && apart(s, { pos: { ...h, z: 0 } }, { pos: { ...b[0], z: 0 } }) <= 1);   // within 5 feet of both, so either aim catches it
      assert.ok(ally, "room for the fighter beside the pair");
      put(s, FIGHTER, ally);
    }, WIZARD);
    standIn(s, WIZARD);
    const a = aiStep(s, WIZARD);
    assert.ok(a.type !== "cast" || !/^Pair/.test(s.entities[a.target]?.name ?? ""), `no Ice Knife at the pair beside Brenna: ${json(a)}`);
  });

  test(`${grid}: an ally beside the best target, another target clear of it: it picks the clear pair`, () => {
    const s = scene(grid, (s) => {
      knife(s);
      const p = ring(s, WIZARD, 5).find((h) => fits(s, "goblin-warrior", h));
      spawn(s, "goblin-warrior", p, { name: "Spoiled" });
      const b = beside(s, p);
      put(s, FIGHTER, b[0]);
      const q = ring(s, WIZARD, 6).find((h) => fits(s, "goblin-warrior", h) && apart(s, { pos: { ...h, z: 0 } }, s.entities[FIGHTER]) >= 3);
      spawn(s, "goblin-warrior", q, { name: "Clear A" });
      spawn(s, "goblin-warrior", beside(s, q).find((h) => apart(s, { pos: { ...h, z: 0 } }, s.entities[FIGHTER]) >= 3), { name: "Clear B" });
    }, WIZARD);
    standIn(s, WIZARD);
    const a = aiStep(s, WIZARD);
    assert.equal(a.type, "cast", json(a));
    assert.match(s.entities[a.target].name, /^Clear/);
  });

  test(`${grid}: the caster itself within 5 feet of a target: not cast at that target`, () => {
    const s = scene(grid, (s) => {
      knife(s);
      const w = s.entities[WIZARD], G = gridOf(s.map);
      const p = G.range(w.pos, 1).find((h) => (h.q !== w.pos.q || h.r !== w.pos.r) && fits(s, "goblin-warrior", h));
      spawn(s, "goblin-warrior", p, { name: "Close A" });
      spawn(s, "goblin-warrior", G.range(p, 1).find((h) => (h.q !== p.q || h.r !== p.r) && (h.q !== w.pos.q || h.r !== w.pos.r) && fits(s, "goblin-warrior", h)), { name: "Close B" });
    }, WIZARD);
    standIn(s, WIZARD);
    const a = aiStep(s, WIZARD);
    assert.ok(a.type !== "cast" || s.entities[a.target].name !== "Close A", `the burst at Close A would catch the wizard: ${json(a)}`);
  });

  test(`${grid}: hidden information: a goblin the party does not know of beside a lone target changes nothing the AI chooses or any player sees`, () => {
    const make = (beneath) => {
      const s = table(grid);
      ok(apply(s, { type: "setting", key: "unseenTurns", value: "quiet" }, DM));
      knife(s);
      const A = ring(s, WIZARD, 4).find((h) => fits(s, "goblin-warrior", h));
      spawn(s, "goblin-warrior", A, { name: "Lone" });
      const spot = beneath ? beside(s, A)[0] : ring(s, WIZARD, 10).find((h) => fits(s, "goblin-warrior", h));
      const lurker = spawn(s, "goblin-warrior", spot, { name: "Lurker" });
      s.entities[lurker].hiding = { dc: 30 };
      ok(apply(s, { type: "startEncounter", center: s.entities[WIZARD].pos, radius: 24 }, DM));
      for (let i = 0; i < 80 && current(s) !== WIZARD; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
      assert.equal(current(s), WIZARD);
      standIn(s, WIZARD);
      return { s, lurker };
    };
    const A = make(true), B = make(false);
    assert.ok(A.s.entities[A.lurker].hiding && B.s.entities[B.lurker].hiding, "the lurker is hiding in both worlds");
    const a = aiStep(A.s, WIZARD), b = aiStep(B.s, WIZARD);
    assert.deepEqual(a, b, "the same action in both worlds");
    assert.ok(a.type !== "cast" || a.spell !== "ice-knife", "the hidden goblin does not make a lone target worth a slot");
    assert.deepEqual(PLAYERS.map((u) => json(view(A.s, u))), PLAYERS.map((u) => json(view(B.s, u))));
  });
}

test("a homebrew burst spell that repeats or targets several creatures is not cast by the AI", () => {
  const base = SPELLS["ice-knife"];
  for (const [name, patch] of [["repeat", { repeat: 2 }], ["count", { def: { ...base.def, target: { creature: { count: 2 } } } }]]) {
    assert.equal(aiCastable({ ...base, ...patch }), null, name);
  }
});
