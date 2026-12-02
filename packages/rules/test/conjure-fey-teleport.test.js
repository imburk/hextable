// Issue #1155 (docs/specs/companions.md, the Conjure Fey amendment): `bond.teleport` and the command's `to`, and `ends.of: "caster"`.
// Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);
function refused(s, action, ctx, words) {
  const before = json(s), r = apply(s, action, ctx);
  assert.equal(r.ok, false, `${action.type} should be refused`);
  if (words) assert.match(r.error, words);
  assert.equal(json(s), before, "a refused action changes nothing");
}

function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -3, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 6: 2 }, slotsMax: { 6: 2 } });
  s.entities.wizard.spells.push("conjure-fey");
  s.entities.wizard.owner = "pat";
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 500; e.ac = 1; return e; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// A fight with a goblin far off, the spirit cast and its first turn spent: the caster's next turn, the spirit 2 hexes out.
function later() {
  const s = field(), g = spawn(s, "goblin-warrior", 3, 5);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  const id = ok(apply(s, { type: "cast", actor: "wizard", spell: "conjure-fey", slot: 6, summon: { at: [{ q: 2, r: 0 }] } }, PAT)).events.find((e) => e.type === "summoned").id;
  return { s, g, id };
}
const nextTurn = (s, id) => { turnOf(s, id); ok(apply(s, { type: "endTurn", actor: id }, PAT)); turnOf(s, "wizard"); };

test("the bond's `teleport` is feet in steps of 5 for a creature that takes commands, and Conjure Fey says 30", () => {
  assert.equal(SPELLS["conjure-fey"].def.effects[0].bond.teleport, 30);
  assert.deepEqual(lintEntry("spells", SPELLS["conjure-fey"].def, { strict: false }), []);
  for (const bad of [7, 0, 125, "30", true]) {
    const def = structuredClone(SPELLS["conjure-fey"].def);
    def.effects[0].bond.teleport = bad;
    assert.ok(lintEntry("spells", def, { strict: false }).some((m) => /teleport/.test(m)), String(bad));
  }
  const free = structuredClone(SPELLS["conjure-fey"].def);
  free.effects[0].bond.orders = "free"; delete free.effects[0].bond.range; delete free.effects[0].bond.first;
  assert.ok(lintEntry("spells", free, { strict: false }).some((m) => /teleport/.test(m)), "a creature played freely takes no command to teleport on");
});

test("the command teleports the spirit up to 30 feet to a space the caster sees, as the same Bonus Action", () => {
  const { s, id } = later();
  ok(apply(s, { type: "endTurn", actor: "wizard" }, PAT));
  ok(apply(s, { type: "endTurn", actor: id }, PAT));
  turnOf(s, "wizard");
  const bonus = s.encounter.budget.bonus;
  const r = ok(apply(s, { type: "command", actor: "wizard", ids: [id], to: { q: 8, r: 0 } }, PAT));         // 6 hexes from (2, 0): 30 feet
  assert.deepEqual([s.entities[id].pos.q, s.entities[id].pos.r], [8, 0]);
  assert.ok(r.events.some((e) => e.type === "moved" && e.id === id && e.teleport), json(r.events.map((e) => e.type)));
  assert.equal(s.encounter.budget.bonus, bonus - 1, "one Bonus Action, for the command and the teleport together");
  assert.ok(s.entities[id].bond.commanded, "it is commanded for its turn");
});

test("a teleport is refused beyond 30 feet, onto a known creature, to a space the caster cannot see, and on the turn the spirit appeared: nothing changes", () => {
  const { s, g, id } = later();
  refused(s, { type: "command", actor: "wizard", ids: [id], to: { q: 6, r: 0 } }, PAT, /later turn/);          // the turn it appeared
  ok(apply(s, { type: "endTurn", actor: "wizard" }, PAT));
  ok(apply(s, { type: "endTurn", actor: id }, PAT));
  turnOf(s, "wizard");
  refused(s, { type: "command", actor: "wizard", ids: [id], to: { q: 9, r: 0 } }, PAT, /reaches 30 ft/);       // 35 feet
  g.pos = { q: 5, r: 0, z: 0 };
  refused(s, { type: "command", actor: "wizard", ids: [id], to: { q: 5, r: 0 } }, PAT, /occupied/);
  refused(s, { type: "command", actor: "wizard", ids: [id], to: { q: 2, r: 0 } }, PAT, /already there/);
  s.entities.wizard.cond.blinded = {};
  refused(s, { type: "command", actor: "wizard", ids: [id], to: { q: 4, r: 0 } }, PAT, /can't see/);
  delete s.entities.wizard.cond.blinded;
  refused(s, { type: "command", actor: "wizard", ids: [id, "fighter"], to: { q: 4, r: 0 } }, PAT);
  ok(apply(s, { type: "command", actor: "wizard", ids: [id], to: { q: 4, r: 0 } }, PAT));
});

test("a creature with no `teleport` bond is not teleported by a command: Spiritual Weapon is unchanged", () => {
  const s = field();
  Object.assign(s.entities.wizard, { slots: { 2: 2 }, slotsMax: { 2: 2 } });
  s.entities.cleric.owner = "pat";
  Object.assign(s.entities.cleric, { slots: { 2: 2 }, slotsMax: { 2: 2 } });
  s.entities.cleric.spells.push("spiritual-weapon");
  spawn(s, "goblin-warrior", 3, 5);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "cleric");
  const id = ok(apply(s, { type: "cast", actor: "cleric", spell: "spiritual-weapon", slot: 2, summon: { at: [{ q: -2, r: 2 }] } }, PAT)).events.find((e) => e.type === "summoned").id;
  assert.equal(s.entities[id].bond.teleport, undefined);
  assert.equal(s.entities[id].bond.commanded.first, undefined, "only a teleporting bond marks its first command");
  refused(s, { type: "command", actor: "cleric", ids: [id], to: { q: -1, r: 2 } }, PAT, /does not teleport/);
  ok(apply(s, { type: "endTurn", actor: "cleric" }, PAT));
  ok(apply(s, { type: "endTurn", actor: id }, PAT));
  turnOf(s, "cleric");
  ok(apply(s, { type: "command", actor: "cleric", ids: [id], order: "guard" }, PAT));
});

test("`ends.of: \"caster\"` frees a creature the spirit frightened at the start of the caster's next turn, not the spirit's", () => {
  const { s, g, id } = later();
  s.entities.fighter.owner = null;
  // The spirit's own strike, said as the vocabulary now allows (the content entry keeps `of: "source"` until its own change).
  const hit = s.entities[id].actions[0].effects[0].onHit.find((x) => x.condition);
  hit.ends.of = "caster";
  g.pos = { q: 3, r: 0, z: 0 };
  ok(apply(s, { type: "endTurn", actor: "wizard" }, PAT));
  assert.equal(current(s), id);
  ok(apply(s, { type: "act", actor: id, action: "fey-strike", target: g.id }, PAT));
  assert.ok(g.cond.frightened, "hit and frightened");
  ok(apply(s, { type: "endTurn", actor: id }, PAT));
  for (let i = 0; i < 40 && current(s) !== "wizard"; i++) { assert.ok(g.cond.frightened, `still frightened at ${current(s)}'s turn`); ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); }
  assert.equal(current(s), "wizard");
  assert.ok(!g.cond.frightened, "gone when the caster's turn starts, before the spirit's");
});

test("`ends.of` takes target, source or caster in a summon block", () => {
  const block = (of) => { const b = structuredClone(CONTENT.summons["fey-spirit"]); b.actions[0].effects[0].onHit.find((x) => x.condition).ends.of = of; return lintEntry("summons", b, { strict: false }); };
  for (const of of ["target", "source", "caster"]) assert.deepEqual(block(of), [], of);
  assert.ok(block("master").some((m) => /ends\.of/.test(m)));
});
