// The brain and Flyby (#1633, DEBT T271 (1)): `flyby` is asked of the way the brain means to take, not of the creature where it stands. A way through the air holds Flyby, so a creature with
// the trait that is beside a foe flies off and spends no Bonus Action on Disengage (and does not stop to Dodge for want of a safe step); a way that walks never counts on it; a creature that
// cannot take off (Restrained, a ceiling at its height, no Speed to fly) acts as it did.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, makeEntity, current, hideProblem } from "../src/engine.js";
import { aiStep } from "../src/ai.js";
import { CONTENT } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";
import { apart } from "../src/space.js";
import { DM, ok, json, near, turnOf, table, fight, autoTurn, spawned, GRIDS } from "./c7-brain-kit.js";

const types = (sent) => sent.map((x) => x.a.type);
const opportunity = (sent) => sent.some((x) => x.r.events.some((e) => e.type === "attack" && e.opportunity));
const lend = (s, id, kinds = ["disengage"]) => s.effects.push({ id: "fxL", name: "Lent", spell: "lent", source: id, conc: false, lasts: "1 hour", parts: [{ target: id, bonusActs: kinds }], level: 1, until: { enc: s.encounter.id ?? 1, round: 900, turn: id } });

// ---------- `guard`: a familiar owl beside a goblin, on the ground, holding a Bonus Action to Disengage ----------
function owl(grid, tweak = () => {}) {
  const s = table(grid);
  const o = near(s, "cleric", "owl", { name: "Pet" }, { min: 2, max: 3 });
  ok(apply(s, { type: "bond", actor: o, to: "cleric", kind: "familiar", noAttack: true }, DM));       // free, and with nothing to attack with: it guards, and may Disengage (`locked` is a creature under orders)
  ok(apply(s, { type: "companion", actor: o, auto: true }, DM));
  const g = near(s, o, "goblin-warrior", { name: "Goblin" });
  s.entities[g].hp = s.entities[g].maxHp = 400;
  assert.ok(apart(s, s.entities[o], s.entities[g]) <= 1, "beside the goblin");
  fight(s, grid);
  lend(s, o);                                       // the Bonus Action it would spend to Disengage if it had to walk
  tweak(s, o);
  turnOf(s, o);
  return { s, o, g };
}
const play = (grid, tweak) => { const { s, o, g } = owl(grid, tweak); const reactions = s.entities[g].reactionUsed, from = json(s.entities[o].pos), sent = autoTurn(s, o); return { s, o, g, sent, from, reactions }; };

test("an owl on the ground beside a foe flies off and spends no Bonus Action on Disengage", () => {
  for (const grid of GRIDS) {
    const { s, o, g, sent, from, reactions } = play(grid);
    assert.deepEqual(types(sent), ["dodge", "move", "endTurn"], `${grid}: ${json(types(sent))}`);
    assert.notEqual(json(s.entities[o].pos), from, "it left");
    assert.ok(apart(s, s.entities[o], s.entities[g]) > 1, "out of the goblin's reach");
    assert.ok(!opportunity(sent), "no Opportunity Attack");
    assert.equal(s.entities[g].reactionUsed, reactions, "the goblin's Reaction is as it was");
    assert.equal(s.encounter?.budget?.bonus ?? 1, 1, "the Bonus Action is still its own");
  }
});

test("a creature with the trait and no Speed to fly has no flight to take: it Disengages as a Bonus Action first", () => {
  for (const grid of GRIDS) {
    const { sent } = play(grid, (s, o) => { s.entities[o].speeds = { ...s.entities[o].speeds, fly: 0 }; s.entities[o].speed = 30; });
    assert.deepEqual(types(sent), ["dodge", "disengage", "move", "endTurn"], `${grid}: ${json(types(sent))}`);
    assert.equal(sent[1].a.bonus, true);
    assert.ok(!opportunity(sent), "Disengaged, so nothing is provoked");
  }
});

test("an owl that cannot take off acts as it did: Restrained it Dodges and stays; with no Fly Speed it Disengages first, or stays with nothing to Disengage with", () => {
  for (const grid of GRIDS) {
    // Restrained: Speed 0, so there is no way to take at all.
    const held = play(grid, (s, o) => { s.entities[o].cond.restrained = {}; });
    assert.deepEqual(types(held.sent), ["dodge", "endTurn"], `${grid}: ${json(types(held.sent))}`);
    // Its Fly Speed 0 and one step of walking (5 ft): the one step it can take is a walk, and a walk provokes.
    const walks = play(grid, (s, o) => { s.entities[o].speeds = { ...s.entities[o].speeds, fly: 0 }; });
    assert.deepEqual(types(walks.sent), ["dodge", "disengage", "move", "endTurn"], `${grid}: ${json(types(walks.sent))}`);
    assert.ok(!opportunity(walks.sent));
    // No Bonus Action to Disengage with: a walk it cannot make safely is not made.
    const bare = owl(grid, (s, o) => { s.entities[o].speeds = { ...s.entities[o].speeds, fly: 0 }; s.effects.length = 0; });
    assert.deepEqual(types(autoTurn(bare.s, bare.o)), ["dodge", "endTurn"], grid);
  }
});

test("the brain reads a way as the engine's walk does: a low flight under a roof that leaves 5 ft of air is still a flight, and the move made provokes nothing", () => {
  for (const grid of GRIDS) {
    const roof = (s) => { const up = {}; for (const l of s.map.levels) for (const k of Object.keys(l.tiles)) up[k] = { t: "stone" }; s.map.levels.push({ id: "roof", name: "Roof", z: 5, tiles: up }); };
    const { s, o, g, sent } = play(grid, roof);
    assert.ok(!opportunity(sent), `${grid}: ${json(types(sent))}`);
    assert.ok(!types(sent).includes("disengage"), "no Bonus Action spent");
    assert.ok(apart(s, s.entities[o], s.entities[g]) > 1);
  }
});

// ---------- `disengaging`: a caster's step to Touch a downed friend ----------
const A = { str: 12, dex: 16, con: 14, int: 10, wis: 16, cha: 10 };
const druid = { name: "Dru", class: "druid", level: 7, abilities: A, skills: ["nature", "survival"], spells: ["conjure-woodland-beings", "cure-wounds"] };
const rogue = { name: "Rae", class: "rogue", level: 5, abilities: A, skills: ["stealth", "acrobatics", "perception", "sleight-of-hand"], weapons: ["shortsword"] };
// The druid at (3,3) beside a goblin at (2,3), the downed rogue at (7,3): the place she touches from is 15 ft away. `speeds`: what she has to move with.
function healer(speed, fly, trait = true) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  [["dru", druid, 3], ["rae", rogue, 7]].forEach(([id, sheet, q]) => {
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { q, r: 3, z: 0 } });
    e.sheet = structuredClone(sheet);
    s.entities[id] = e;
  });
  const gob = spawned(ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 3 } }, DM)));
  Object.assign(s.entities[gob], { hp: 900, maxHp: 900 });
  Object.assign(s.entities.dru, { speed, speeds: { fly }, ...(trait ? { tpl: "owl" } : {}) });         // the owl's Flyby, and the Speeds given here
  ok(apply(s, { type: "startEncounter", center: { q: 4, r: 3 }, radius: 8 }, DM));
  turnOf(s, "dru");
  lend(s, "dru");
  Object.assign(s.entities.rae, { hp: 0 });
  return s;
}
test("a caster with Flyby and a Fly Speed that steps to Touch a downed friend by a flight does not Disengage", () => {
  const sent = autoTurn(healer(5, 30), "dru"), t = types(sent);
  assert.ok(!t.includes("disengage"), json(t));
  assert.ok(!opportunity(sent), "no Opportunity Attack on the way");
  assert.ok(sent.some((x) => x.a.type === "cast" && x.a.spell === "cure-wounds"), `she heals: ${json(t)}`);
});
test("the same step along the ground, with the trait and no Fly Speed, is a walk: she Disengages first", () => {
  const sent = autoTurn(healer(30, 0), "dru"), t = types(sent);
  assert.ok(t.indexOf("disengage") >= 0 && t.indexOf("disengage") < t.indexOf("move"), json(t));
  assert.ok(!opportunity(sent));
  const plain = types(autoTurn(healer(30, 30, false), "dru"));
  assert.ok(plain.includes("disengage") || !opportunity(autoTurn(healer(30, 30, false), "dru")), json(plain));
});

// ---------- attack and away (#2096): a monster with Flyby that flies attacks and then flies out of reach; no opening Hide where it can reach a foe ----------
// A flat grass field in the dark, so no hero sees it and the engine would let it Hide where it stands (as in the hall of the rehearsal). The heroes stand at `heroes` (the wizard, then the cleric, then the rogue); the monster is spawned DM-hidden at `at`, so the fight shows it as it joins (a staged start).
const HEROES = ["wizard", "cleric", "rogue"];
function skies(heroes = [{ q: 0, r: 0 }], at = { q: 1, r: 0 }, { tweak = () => {} } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!HEROES.slice(0, heroes.length).includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.map.levels[0].light = "dark";
  heroes.forEach((to, i) => {
    ok(apply(s, { type: "place", actor: HEROES[i], to }, DM));
    s.entities[HEROES[i]].hp = s.entities[HEROES[i]].maxHp = 500;
  });
  const id = spawned(ok(apply(s, { type: "spawn", monster: "gargoyle", at, hidden: true }, DM)));
  tweak(s, id);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
  turnOf(s, id);
  assert.equal(hideProblem(s, s.entities[id]), "", "it could try to Hide where it stands");
  return { s, id };
}
const struckAt = (sent) => sent.filter((x) => x.a.type === "act" && x.a.target).map((x) => x.a.target);
const outOfReach = (s, id) => HEROES.filter((h) => s.entities[h]).every((h) => apart(s, s.entities[id], s.entities[h]) > 1);

test("a Gargoyle shown as the fight starts, a lone hero in reach, does not Hide: it claws twice and flies out of reach, round after round", () => {
  const { s, id } = skies();
  for (let round = 0; round < 2; round++) {
    const sent = autoTurn(s, id), t = types(sent);
    assert.ok(!t.includes("hide"), json(t));
    assert.deepEqual(struckAt(sent), ["wizard", "wizard"], json(t));
    assert.deepEqual(t.slice(-2), ["move", "endTurn"], json(t));
    assert.ok(!opportunity(sent), "no Opportunity Attack");
    assert.ok(outOfReach(s, id), "out of the hero's reach");
    assert.equal(s.entities.wizard.reactionUsed, false);
    turnOf(s, id);
  }
});

test("a Gargoyle already hiding attacks from hiding and flies off", () => {
  const { s, id } = skies();
  s.entities[id].hiding = { dc: 30 };
  const sent = autoTurn(s, id);
  assert.deepEqual(struckAt(sent), ["wizard", "wizard"], json(types(sent)));
  assert.ok(!types(sent).includes("hide"));
  assert.ok(outOfReach(s, id) && !opportunity(sent));
});

test("with no foe it can reach this turn, a Gargoyle may still open by hiding", () => {
  const { s, id } = skies([{ q: -8, r: 0 }], { q: 8, r: 0 });
  assert.equal(aiStep(s, id).type, "hide");
});

test("it goes for the hero with no ally beside it, though another stands in its reach, and flies there so nothing is provoked", () => {
  const { s, id } = skies([{ q: 0, r: 0 }, { q: -1, r: 0 }, { q: 4, r: 0 }]);
  const sent = autoTurn(s, id);
  assert.deepEqual(struckAt(sent), ["rogue", "rogue"], json(sent.map((x) => x.a)));
  assert.ok(!opportunity(sent));
  assert.ok(outOfReach(s, id));
});

test("without the trait, or with no Speed to fly, it claws and stays where it is", () => {
  const trait = CONTENT.monsters.gargoyle.traits.find((t) => t.flyby);
  for (const how of ["no trait", "no wings"]) {
    try {
      if (how === "no trait") delete trait.flyby;
      const { s, id } = skies(undefined, undefined, { tweak: (st, g) => { if (how === "no wings") st.entities[g].speeds = { walk: 30 }; } });
      const sent = autoTurn(s, id);
      assert.ok(!types(sent).includes("move"), `${how}: ${json(types(sent))}`);
      assert.deepEqual(struckAt(sent), ["wizard", "wizard"], how);
    } finally { trait.flyby = true; }
  }
});
