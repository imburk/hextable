// #1657 (DEBT T354): a monster shakes a sleeping ally awake (`{ type: 'use', actor, shake }`, #1612). ai.js `shakeStep`: an ally within 5 feet that a shake would wake (a part of Sleep, Hypnotic Pattern and the like that says
// `shake: true`; a sleep the DM laid by hand has none), or one it can walk to and still act, is worth `SHAKE_TURNS` of the ally's turns against the monster's own attack (one turn of damage if a foe is in its reach, `KILL_TURNS` if it would finish the foe).
// docs/specs/ai-casting.md, "Build notes: shaking an ally awake". Both grids; the sleeper is put to sleep by the party's Sleep, as in a fight.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { shakeParts } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { unknown } from "../src/vision.js";
import { apart } from "../src/space.js";
import { DM, GRIDS, ok, spawn, table, turnOf } from "./c7-brain-kit.js";
import { fits, ring } from "./ai-casting-kit.js";

// The party's wizard alone (the rest of the party removed), goblins that only have a scimitar (the Shortbow reaches the whole map), the sleeper 10 cells from the wizard, put to sleep by the wizard's Sleep.
// The shaker (a third goblin's worth of room away from the Sleep) is then put `d` cells from the sleeper, on the side away from the wizard; the wizard goes `foeAt` cells from it if that is given, else stays out of its reach.
// `hp`: the wizard's Hit Points; `hand`: the sleeper is Unconscious by the DM's hand, not by the Sleep.
function field(grid, { d = 1, foeAt = null, hp = 500, hand = false } = {}) {
  const s = table(grid);
  for (const id of ["fighter", "rogue", "cleric"]) ok(apply(s, { type: "remove", actor: id }, DM));
  const w = s.entities.wizard;
  Object.assign(w, { slots: { 1: 4 }, slotsMax: { 1: 4 }, hp, maxHp: 500 });
  w.spells.push("sleep");
  w.abil.int = 30;
  const goblin = (h) => { const id = spawn(s, "goblin-warrior", h); s.entities[id].actions = s.entities[id].actions.filter((a) => a.id === "scimitar"); return id; };
  const spots = ring(s, "wizard", 10).filter((h) => fits(s, "goblin-warrior", h));
  assert.ok(spots.length, "room for a sleeper");
  const sleeper = goblin(spots[0]);
  s.entities[sleeper].abil.wis = -100;
  const shaker = goblin(ring(s, "wizard", 5).filter((h) => fits(s, "goblin-warrior", h))[0]);      // out of the Sleep's sphere; moved beside the sleeper after the cast
  ok(apply(s, { type: "startEncounter", center: w.pos, radius: 30 }, DM));
  turnOf(s, "wizard");
  if (hand) ok(apply(s, { type: "condition", actor: sleeper, condition: "unconscious", on: true }, DM));
  else ok(apply(s, { type: "cast", actor: "wizard", spell: "sleep", slot: 1, hex: { ...s.entities[sleeper].pos } }, DM));
  // The shaker stands `d` cells from the sleeper, on the side away from the wizard.
  const away = (cells) => cells.filter((h) => fits(s, "goblin-warrior", h)).sort((a, b) => dist(s, b) - dist(s, a))[0];
  const dist = (st, h) => Math.hypot(h.q - w.pos.q, h.r - w.pos.r);
  s.entities[shaker].pos = { ...away(ring(s, sleeper, d)), z: 0 };
  if (foeAt !== null) s.entities.wizard.pos = { ...ring(s, shaker, foeAt).filter((h) => fits(s, "goblin-warrior", h))[0], z: 0 };
  turnOf(s, shaker);
  return { s, sleeper, shaker, w };
}
const asleep = (s, id) => shakeParts(s, id).length > 0;
const cellsApart = (s, a, b) => apart(s, s.entities[a], s.entities[b]);

// The DM's auto-play of one turn; every step accepted. Returns the steps.
function turn(s, id) {
  const steps = [];
  for (let n = 0; n < 12 && s.encounter && current(s) === id; n++) {
    const a = aiStep(s, id);
    assert.ok(a, "the AI has a step");
    ok(apply(s, a, DM));
    steps.push(a);
  }
  return steps;
}

for (const grid of GRIDS) {
  test(`${grid}: a goblin beside a sleeping goblin, with no foe in reach, shakes it awake`, () => {
    const { s, sleeper, shaker } = field(grid);
    assert.ok(asleep(s, sleeper) && s.entities[sleeper].cond.incapacitated, "the Sleep took");
    assert.equal(cellsApart(s, shaker, sleeper), 1);
    assert.ok(cellsApart(s, shaker, "wizard") * 5 > 40, "the wizard is out of its reach");
    const a = aiStep(s, shaker);
    assert.deepEqual(a, { type: "use", actor: shaker, shake: sleeper });
    const budget = s.encounter.budget.action;
    ok(apply(s, a, DM));
    assert.ok(!asleep(s, sleeper) && !s.entities[sleeper].cond.incapacitated, "it is awake");
    assert.equal(s.encounter.budget.action, budget - 1, "it took the shaker's action");
    const next = aiStep(s, shaker);
    assert.notEqual(next.type, "use", "nothing left to shake");
  });

  test(`${grid}: one a few cells away walks up and shakes`, () => {
    const { s, sleeper, shaker } = field(grid, { d: 3 });
    assert.equal(cellsApart(s, shaker, sleeper), 3);
    const first = aiStep(s, shaker);
    assert.equal(first.type, "move", "it walks first");
    ok(apply(s, first, DM));
    assert.ok(cellsApart(s, shaker, sleeper) <= 1, "beside the sleeper");
    const second = aiStep(s, shaker);
    assert.deepEqual(second, { type: "use", actor: shaker, shake: sleeper });
    ok(apply(s, second, DM));
    assert.ok(!asleep(s, sleeper));
    turn(s, shaker);       // the rest of the turn is played without a refusal
  });

  test(`${grid}: one that can drop a foe at 1 Hit Point attacks instead; the same foe, healthy, is left and the sleeper shaken`, () => {
    const dying = field(grid, { foeAt: 3, hp: 1 });
    const steps = turn(dying.s, dying.shaker);
    assert.ok(!steps.some((a) => a.type === "use"), `no shake: ${JSON.stringify(steps)}`);
    assert.ok(steps.some((a) => a.type === "attack" || (a.type === "act" && a.target === "wizard")), "it attacked the wizard");
    assert.ok(asleep(dying.s, dying.sleeper), "the sleeper sleeps on");
    const healthy = field(grid, { foeAt: 3 });
    assert.deepEqual(aiStep(healthy.s, healthy.shaker), { type: "use", actor: healthy.shaker, shake: healthy.sleeper }, "a foe it cannot finish does not keep it from waking an ally");
  });

  test(`${grid}: a creature the DM put to sleep by hand (no shake part) is not shaken`, () => {
    const { s, sleeper, shaker } = field(grid, { hand: true });
    assert.ok(s.entities[sleeper].cond.unconscious && !asleep(s, sleeper));
    const steps = turn(s, shaker);
    assert.ok(!steps.some((a) => a.type === "use"), JSON.stringify(steps));
    assert.ok(s.entities[sleeper].cond.unconscious, "still down");
  });

  test(`${grid}: a sleeper with no attack is not worth waking, and an Incapacitated shaker is sent no shake`, () => {
    const { s, sleeper, shaker } = field(grid);
    const keep = s.entities[sleeper].actions;
    s.entities[sleeper].actions = [];
    assert.notEqual(aiStep(s, shaker)?.type, "use", "a sleeper with no attack is worth nothing to wake");
    s.entities[sleeper].actions = keep;
    assert.equal(aiStep(s, shaker)?.type, "use");
    s.entities[shaker].cond.incapacitated = { source: "wizard" };
    assert.notEqual(aiStep(s, shaker)?.type, "use", "it cannot act");
  });

  test(`${grid}: a creature the party does not know of is shaken by an ally like any other, and planned for only by one that is itself unknown (#1468)`, () => {
    // Both unknown to the party: the shaker plans on the whole state and shakes; the players are sent no name or place of either (view-events.js drops a `std` of an unknown creature).
    const both = field(grid);
    both.s.entities[both.sleeper].hidden = true;
    both.s.entities[both.shaker].hidden = true;
    assert.ok(unknown(both.s, both.s.entities[both.sleeper]) && unknown(both.s, both.s.entities[both.shaker]), "the DM hid both");
    assert.deepEqual(aiStep(both.s, both.shaker), { type: "use", actor: both.shaker, shake: both.sleeper });
    // A shaker the party knows of plans as if the sleeper it does not know of were not there (ai.js `there`), so what players are sent is what the same table without it would send.
    const one = field(grid);
    one.s.entities[one.sleeper].hidden = true;
    assert.ok(!unknown(one.s, one.s.entities[one.shaker]) && unknown(one.s, one.s.entities[one.sleeper]), "the party knows of the shaker, not of the sleeper");
    assert.notEqual(aiStep(one.s, one.shaker)?.type, "use");
  });
}
