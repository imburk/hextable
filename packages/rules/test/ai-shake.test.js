// #1657 (DEBT T354): a monster shakes a sleeping ally awake (`{ type: 'use', actor, shake }`, #1612). ai.js `shakeStep`: an ally within 5 feet that a shake would wake (a part of Sleep, Hypnotic Pattern and the like that says
// `shake: true`; a sleep the DM laid by hand has none), or one it can walk to and still act, is worth `SHAKE_TURNS` of the ally's turns against the monster's own attack (one turn of damage if a foe is in its reach, `KILL_TURNS` if it would finish the foe).
// docs/specs/ai-casting.md, "Build notes: shaking an ally awake". Both grids; the sleeper is put to sleep by the party's Sleep, as in a fight.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep, brainMode, companionStep } from "../src/ai.js";
import { shakeParts } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { unknown } from "../src/vision.js";
import { apart } from "../src/space.js";
import { DM, GRIDS, ok, spawn, table, turnOf } from "./c7-brain-kit.js";
import { fits, ring } from "./ai-casting-kit.js";

// The party's wizard alone (the rest of the party removed), goblins that only have a scimitar (the Shortbow reaches the whole map), the sleeper 10 cells from the wizard, put to sleep by the wizard's Sleep.
// The shaker (a third goblin's worth of room away from the Sleep) is then put `d` cells from the sleeper, on the side away from the wizard; the wizard goes `foeAt` cells from it if that is given, else stays out of its reach.
// `hp`: the wizard's Hit Points; `hand`: the sleeper is Unconscious by the DM's hand, not by the Sleep.
// `mage`: the sleeper is a Mage with no Arcane Burst, so what it is worth is in its spells (#1661); `spent`: and with every use of them spent.
function field(grid, { d = 1, foeAt = null, hp = 500, hand = false, mage = false, spent = false } = {}) {
  const s = table(grid);
  for (const id of ["fighter", "rogue", "cleric"]) ok(apply(s, { type: "remove", actor: id }, DM));
  const w = s.entities.wizard;
  Object.assign(w, { slots: { 1: 4 }, slotsMax: { 1: 4 }, hp, maxHp: 500 });
  w.spells.push("sleep");
  w.abil.int = 30;
  const goblin = (h) => { const id = spawn(s, "goblin-warrior", h); s.entities[id].actions = s.entities[id].actions.filter((a) => a.id === "scimitar"); return id; };
  const spots = ring(s, "wizard", 10).filter((h) => fits(s, mage ? "mage" : "goblin-warrior", h));
  assert.ok(spots.length, "room for a sleeper");
  const sleeper = mage ? spawn(s, "mage", spots[0]) : goblin(spots[0]);
  if (mage) {
    s.entities[sleeper].actions = [];
    if (spent) for (const k of Object.keys(s.entities[sleeper].uses ?? {})) s.entities[sleeper].uses[k] = 0;
  }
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

for (const grid of GRIDS) {
  test(`${grid}: a sleeping Mage whose worth is in its spells is shaken awake; with every use spent it weighs nothing (#1661, DEBT T374 (1))`, () => {
    const { s, sleeper, shaker } = field(grid, { mage: true });
    assert.ok(asleep(s, sleeper), "the Sleep took");
    assert.equal(s.entities[sleeper].actions.length, 0, "no Arcane Burst");
    assert.equal(cellsApart(s, shaker, sleeper), 1);
    assert.deepEqual(aiStep(s, shaker), { type: "use", actor: shaker, shake: sleeper });
    const spent = field(grid, { mage: true, spent: true });
    assert.ok(asleep(spent.s, spent.sleeper));
    assert.notEqual(aiStep(spent.s, spent.shaker)?.type, "use", "a Mage with nothing left to cast and no attack is worth nothing to wake");
  });
}

// ---------- a companion shakes its sleeping master (#1661, DEBT T374 (2); ai.js `companionStep`) ----------
// A hostile goblin keeps the fight going. The party's wizard and cleric (the rest removed): the cleric 10 cells from the wizard, put to sleep by the wizard's Sleep, with a goblin bonded to her as a pet (kind `pet`, its master unable to command: the brain plays it, `free`).
// The goblin is then put `d` cells from the cleric, on the side away from the wizard, with the hostile goblin `foeAt` cells from it.
// `palAway: n`: only the ally is put to sleep (the master wakes), and it lies `n` cells from the cleric. `ally`: a second sleeper, a goblin of the pet's side put to sleep by the same Sleep and set beside the pet; `leash`: the pet's leash in feet.
function ward(grid, { d = 1, foeAt = 12, noAttack = false, ally = false, leash = null, palAway = null } = {}) {
  const s = table(grid);
  for (const id of ["fighter", "rogue"]) ok(apply(s, { type: "remove", actor: id }, DM));
  const w = s.entities.wizard, c = s.entities.cleric;
  Object.assign(w, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
  w.spells.push("sleep");
  w.abil.int = 30;
  const spots = ring(s, "wizard", 10).filter((h) => fits(s, "goblin-warrior", h));
  assert.ok(spots.length, "room for the master");
  c.pos = { ...spots[0], z: 0 };
  c.abil.wis = -100;
  const pet = spawn(s, "goblin-warrior", ring(s, "wizard", 5).filter((h) => fits(s, "goblin-warrior", h))[0]);
  s.entities[pet].actions = s.entities[pet].actions.filter((a) => a.id === "scimitar");
  const foe = spawn(s, "goblin-warrior", ring(s, "wizard", 3).filter((h) => fits(s, "goblin-warrior", h))[0]);      // moved to its place after the cast
  s.entities[foe].actions = s.entities[foe].actions.filter((a) => a.id === "scimitar");
  ok(apply(s, { type: "bond", actor: pet, to: "cleric", kind: "pet", ...(noAttack ? { noAttack: true } : {}) }, DM));
  if (palAway) s.entities[pet].bond.auto = true;       // her master awake, the brain plays it only if it is let
  const pal = ally || palAway ? spawn(s, "goblin-warrior", (palAway ? ring(s, "wizard", 10).filter((h) => fits(s, "goblin-warrior", h) && Math.hypot(h.q - c.pos.q, h.r - c.pos.r) > 3).at(-1) : ring(s, "cleric", 1).filter((h) => fits(s, "goblin-warrior", h))[0])) : null;
  if (pal) { s.entities[pal].abil.wis = -100; s.entities[pal].side = s.entities[pet].side; }
  ok(apply(s, { type: "startEncounter", center: w.pos, radius: 30 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "sleep", slot: 1, hex: { ...(palAway ? s.entities[pal].pos : c.pos) } }, DM));
  const dist = (h) => Math.hypot(h.q - w.pos.q, h.r - w.pos.r);
  s.entities[pet].pos = { ...ring(s, "cleric", d).filter((h) => fits(s, "goblin-warrior", h)).sort((a, b) => dist(b) - dist(a))[0], z: 0 };
  if (leash !== null) s.entities[pet].bond.leash = leash;       // set where it stands: a leashed companion beyond it is gone
  // A hostile goblin keeps the fight going (it ends when no foe is left); by default far from the pet, beyond its attack and its walk.
  if (pal) s.entities[pal].pos = { ...(palAway ? ring(s, "cleric", palAway) : ring(s, pet, 1)).filter((h) => fits(s, "goblin-warrior", h))[0], z: 0 };
  for (let at = foeAt; at > 0; at--) {
    const h = ring(s, pet, at).filter((x) => fits(s, "goblin-warrior", x))[0];
    if (h) { s.entities[foe].pos = { ...h, z: 0 }; break; }
  }
  assert.ok(cellsApart(s, pet, foe) >= Math.min(foeAt, 8), "the foe is where the test put it");
  turnOf(s, pet);
  return { s, pet, foe, c, pal };
}

for (const grid of GRIDS) {
  test(`${grid}: a companion beside its sleeping master, with no foe in reach, shakes her awake`, () => {
    const { s, pet } = ward(grid);
    assert.ok(asleep(s, "cleric") && (s.entities.cleric.cond.unconscious || s.entities.cleric.cond.incapacitated), "the Sleep took");
    assert.equal(cellsApart(s, pet, "cleric"), 1);
    assert.equal(brainMode(s, s.entities[pet]), "free", "her pet is played by the brain while she cannot command it");
    const a = companionStep(s, pet);
    assert.deepEqual(a, { type: "use", actor: pet, shake: "cleric" });
    ok(apply(s, a, DM));
    assert.ok(!asleep(s, "cleric") && !s.entities.cleric.cond.unconscious && !s.entities.cleric.cond.incapacitated, "she is awake");
    assert.notEqual(companionStep(s, pet)?.type, "use", "nothing left to shake");
  });

  test(`${grid}: a companion a few cells off walks up to its sleeping master and shakes her`, () => {
    const { s, pet } = ward(grid, { d: 3 });
    assert.equal(cellsApart(s, pet, "cleric"), 3);
    const first = companionStep(s, pet);
    assert.equal(first.type, "move");
    ok(apply(s, first, DM));
    assert.ok(cellsApart(s, pet, "cleric") <= 1);
    assert.deepEqual(companionStep(s, pet), { type: "use", actor: pet, shake: "cleric" });
  });

  test(`${grid}: a companion with a foe in its reach attacks it and leaves its master asleep; with the foe out of reach it shakes`, () => {
    const near = ward(grid, { foeAt: 1 });
    assert.equal(cellsApart(near.s, near.pet, near.foe), 1);
    const steps = turn(near.s, near.pet);
    assert.ok(!steps.some((a) => a.type === "use"), `no shake: ${JSON.stringify(steps)}`);
    assert.ok(steps.some((a) => a.type === "attack" || (a.type === "act" && a.target === near.foe)), "it attacked the foe");
    assert.ok(asleep(near.s, "cleric"), "she sleeps on");
    const far = ward(grid);
    assert.ok(cellsApart(far.s, far.pet, far.foe) * 5 > 30 + 5, "the foe is beyond its attack and its walk");
    assert.deepEqual(companionStep(far.s, far.pet), { type: "use", actor: far.pet, shake: "cleric" });
  });

  test(`${grid}: a companion that cannot attack shakes its master whatever stands near`, () => {
    const { s, pet } = ward(grid, { foeAt: 1, noAttack: true });
    assert.deepEqual(companionStep(s, pet), { type: "use", actor: pet, shake: "cleric" });
  });

  test(`${grid}: a master the party does not know of is not shaken by a companion that is known (#1468)`, () => {
    const { s, pet } = ward(grid);
    s.entities.cleric.side = "monsters";
    s.entities.cleric.hidden = true;
    s.entities[pet].side = "monsters";
    s.entities[pet].bond.auto = true;
    assert.equal(brainMode(s, s.entities[pet]), "free");
    assert.ok(!unknown(s, s.entities[pet]), "the party knows of the companion");
    assert.ok(unknown(s, s.entities.cleric), "and not of its master");
    assert.notEqual(companionStep(s, pet)?.type, "use");
    s.entities[pet].hidden = true;
    assert.notEqual(companionStep(s, pet)?.type, "use", "nor one the party does not know of: its bond reads its master's side as `brainMode` and its leash do");
  });

  test(`${grid}: a foe's companion plays alike with a hidden master and with none, a sleeping ally beside it in view (#1468)`, () => {
    // The party sees the companion and its sleeping ally but not the master: what it does must not tell a hidden master from none (twin: hidden vs gone).
    const world = (gone) => {
      const w = ward(grid, { ally: true });
      const { s, pet, pal } = w;
      s.entities.cleric.side = "monsters";
      s.entities[pet].side = "monsters";
      s.entities[pal].side = "monsters";
      s.entities[pet].bond.auto = true;
      s.entities.cleric.hidden = true;
      assert.ok(asleep(s, pal) && !unknown(s, s.entities[pal]) && !unknown(s, s.entities[pet]), "the party sees the pet and the sleeping ally");
      assert.equal(cellsApart(s, pet, pal), 1);
      if (gone) delete s.entities.cleric;
      return companionStep(s, pet);
    };
    const hidden = world(false), gone = world(true);
    assert.deepEqual(hidden, gone, "the same step in both worlds");
    assert.notEqual(hidden?.type, "use", "a pet whose master the party does not know of shakes no one");
  });

  test(`${grid}: a companion does not walk past its leash to shake an ally`, () => {
    const free = ward(grid, { palAway: 5, noAttack: true });
    free.s.encounter.round = 2;       // no opening Hide
    assert.ok(asleep(free.s, free.pal) && !asleep(free.s, "cleric"), "only the ally sleeps");
    assert.equal(cellsApart(free.s, free.pet, free.pal) > 1, true);
    assert.equal(companionStep(free.s, free.pet).type, "move", "unleashed it walks up to the ally");
    const leashed = ward(grid, { palAway: 5, leash: 10, noAttack: true });
    leashed.s.encounter.round = 2;
    const step = companionStep(leashed.s, leashed.pet);
    assert.ok(step?.type !== "use", "too far to shake from where it stands");
    assert.equal(step?.type, "dodge", "no walk to the ally past the leash: it can't attack, so it guards");
    const there = companionStep(free.s, free.pet);
    assert.ok(apart(free.s, { ...free.s.entities[free.pet], pos: there.to }, free.s.entities[free.pal]) <= 1, "unleashed, the step is to the ally");
  });
}
