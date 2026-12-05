// Heroic Inspiration, part 1 (#1309; SRD 5.2.1 "Heroic Inspiration"): a creature has it or not (`inspired: true`), the DM gives or takes it (`inspire`),
// a Human's Resourceful gives it at the end of a Long Rest, a Champion's Heroic Warrior at the start of its turn in a fight, and the party is sent it.
// Spending it (rerolling a die) is the DM's until part 2.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { playerView } from "../src/view.js";
import { BETWEEN_OK } from "../src/reactions.js";
import { NOT_ACTING } from "../src/engine/crossing.js";

const DM = { role: "dm", userId: "dm" };
const P = { role: "player", userId: "u1" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 };
const fighter = (level, more = {}) => ({ name: "Fi", class: "fighter", level, ...(level >= 3 ? { subclass: "champion" } : {}), abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense", ...(level >= 7 ? { "additional-fighting-style": "archery" } : {}) }, armour: "chain-mail", weapons: ["longsword"], ...more });
function field(sheet) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "rogue") delete s.entities[id];
  s.settings.autoEngage = false;
  Object.assign(s.entities.rogue, { owner: "u1", ownerName: "Pat" });
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  return s;
}

test("the DM gives and takes Heroic Inspiration; a player is refused; one at most", () => {
  const s = field(fighter(1));
  no(apply(s, { type: "inspire", actor: "rogue", on: true }, P), /Only the DM/);
  assert.equal(s.entities.rogue.inspired, undefined);
  const r = ok(apply(s, { type: "inspire", actor: "rogue", on: true }, DM));
  assert.deepEqual(r.events.filter((e) => e.type === "inspired"), [{ type: "inspired", id: "rogue", on: true }]);
  assert.equal(s.entities.rogue.inspired, true);
  no(apply(s, { type: "inspire", actor: "rogue", on: true }, DM), /already has/);
  no(apply(s, { type: "inspire", actor: "rogue", on: "yes" }, DM));
  ok(apply(s, { type: "inspire", actor: "rogue", on: false }, DM));
  assert.equal(s.entities.rogue.inspired, undefined);
  no(apply(s, { type: "inspire", actor: "rogue", on: false }, DM), /has no/);
});

test("a Human's Resourceful gives it at the end of a Long Rest, once; others get none", () => {
  const s = field(fighter(1, { species: { id: "human" } }));
  assert.ok(s.entities.hero.feats.some((f) => f.id === "species-resourceful"));
  assert.equal(s.entities.hero.inspired, undefined);
  const r = ok(apply(s, { type: "rest" }, DM));
  assert.equal(s.entities.hero.inspired, true);
  assert.equal(s.entities.rogue.inspired, undefined, "the rogue has no such feature");
  assert.deepEqual(r.events.filter((e) => e.type === "inspired").map((e) => e.id), ["hero"]);
  ok(apply(s, { type: "rest" }, DM));
  assert.equal(s.entities.hero.inspired, true, "still one");
});

test("a Human at 0 Hit Points does not finish the Long Rest, so gains none", () => {
  const s = field(fighter(1, { species: { id: "human" } }));
  s.entities.hero.hp = 0;
  ok(apply(s, { type: "rest", ids: ["hero"] }, DM));
  assert.equal(s.entities.hero.inspired, undefined);
  const u = field(fighter(1, { species: { id: "human" } }));
  u.entities.hero.hp = 1;
  ok(apply(u, { type: "rest", ids: ["hero"] }, DM));
  assert.equal(u.entities.hero.inspired, true, "up at the start, it does finish it");
});

test("a Champion's Heroic Warrior gives it at the start of its turn in a fight when it has none", () => {
  const s = field(fighter(10));
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 } }, DM));
  assert.equal(s.entities.hero.inspired, undefined);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 12 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "hero");
  assert.equal(s.entities.hero.inspired, true);
  assert.equal(s.entities.rogue.inspired, undefined);
  // Spent (the DM takes it off), it comes back at the start of its next turn.
  ok(apply(s, { type: "inspire", actor: "hero", on: false }, DM));
  for (let i = 0; i < 12; i++) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); if (current(s) === "hero") break; }
  assert.equal(s.entities.hero.inspired, true);
});

test("a fighter below level 10 gets none at its turn", () => {
  const s = field(fighter(9));
  assert.ok(!s.entities.hero.feats.some((f) => f.id === "heroic-warrior") && derive(fighter(10)).record.feats.some((f) => f.id === "heroic-warrior") && ok(apply(s, { type: "inspire", actor: "hero", on: true }, DM)) && ok(apply(s, { type: "inspire", actor: "hero", on: false }, DM)));
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 12 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(s.entities.hero.inspired, undefined);
});

test("the party is sent a party creature's Heroic Inspiration, and the event; a foe's is told to no one", () => {
  const s = field(fighter(1));
  const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 } }, DM)).events[0].id;
  const given = ok(apply(s, { type: "inspire", actor: "hero", on: true }, DM));
  const foeGiven = ok(apply(s, { type: "inspire", actor: foe, on: true }, DM));
  const v = playerView(s, P);
  assert.equal(v.entities.hero.inspired, true);
  assert.ok(!JSON.stringify(v).includes('"inspired":true,"id":"' + foe), "the foe's is not sent");
  assert.equal(v.entities[foe]?.inspired, undefined);
  assert.equal(s.entities[foe].inspired, true, "the DM's state has it");
  assert.ok(given.events.some((e) => e.type === "inspired"));
  assert.ok(foeGiven.events.some((e) => e.type === "inspired"), "the engine told the DM");
});

test("the Resourceful and Heroic Warrior entries say the engine gives it and are assist", () => {
  const f = derive(fighter(1, { species: { id: "human" } })).record.feats.find((x) => x.id === "species-resourceful");
  assert.equal(f.tier, "assist");
  assert.ok(!/no Heroic Inspiration|does not track/.test(f.text));
  const hw = derive(fighter(10)).record.feats.find((x) => x.id === "heroic-warrior");
  assert.equal(hw.tier, "assist");
  assert.ok(!/does not track/.test(hw.text));
});

test("a creature made again from its sheet (refresh) keeps its Heroic Inspiration", () => {
  const s = field(fighter(3));
  ok(apply(s, { type: "inspire", actor: "rogue", on: true }, DM));
  ok(apply(s, { type: "refresh", actor: "rogue" }, DM));
  assert.equal(s.entities.rogue.inspired, true, "refresh keeps it");
});

test("inspire is allowed between turns (a legendary window) and is the DM's tool, not a creature acting", () => {
  assert.ok(BETWEEN_OK.has("inspire"));
  assert.ok(NOT_ACTING.has("inspire"));
});
