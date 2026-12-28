// An answer is read only by the question it was given to (#2269, DEBT T493; engine/shared.js `recorded`): a creature that is never asked takes none, and a companion whose
// master is set aside is not asked either.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const react = (s, take, slot) => apply(s, { type: "react", prompt: s.pending?.n, take, ...(slot !== undefined ? { slot } : {}) }, DM);
const notes = (r, id) => r.events.filter((e) => e.type === "manual" && e.actor === id);
const paladin = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 },
  skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };

// A paladin beside a goblin (m1) with Shield on `ask`: the goblin is the DM's, so it is told of and never asked, and its turn to be asked comes before the smite question.
function smiteField() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(paladin).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1, spells: ["shield"], slots: { 1: 2 }, slotsMax: { 1: 2 }, reactions: { shield: "ask" } });
  fight(s);
  turnOf(s, "hero");
  return s;
}
const hit = (s) => apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT);
const shieldNotes = (r) => notes(r, "m1").filter((e) => e.name === "Shield");

test("a paladin's hit on a goblin with Shield on ask: Divine Smite is asked once, the answer is its own and the DM's note is not lost", () => {
  for (const take of ["divine-smite", null]) {
    const s = smiteField();
    ok(hit(s));
    assert.equal(s.pending?.ask.trigger, "ownHit");
    const r = ok(react(s, take, take ? 1 : undefined));
    assert.equal(s.pending, undefined, `asked once (${take})`);
    assert.equal(r.events.filter((e) => e.type === "damage" && e.from === "Divine Smite").length, take ? 1 : 0);
    assert.equal(shieldNotes(r).length, 1, "the goblin's note");
  }
});

test("a game saved by the code before #2269 with the question put twice is finished as that code would: the second answer stands", () => {
  const s = smiteField();
  ok(hit(s));
  // What that code saved after the first answer: the answer unmarked (the goblin was to take it), and the same question again.
  s.pending.answers = [{ reactor: "hero", take: "divine-smite", slot: 1 }];
  const saved = JSON.parse(JSON.stringify(s));
  const r = ok(react(saved, null));
  assert.equal(saved.pending, undefined);
  assert.equal(r.events.some((e) => e.from === "Divine Smite"), false, "declined, as answered the second time");
});

// ---------- a never-asked creature before, between and after two real questions ----------

// m1 (which cannot be missed) walks out of reach of Pat's wizard, Kim's fighter and a guard nobody runs, all with the Opportunity Attack on `ask`. `at`: where the guard stands among them.
function walk(at, seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const { wizard, fighter, m1 } = s.entities;
  wizard.owner = "pat"; fighter.owner = "kim";
  const guard = { ...structuredClone(fighter), id: "guard", name: "Guard", kind: "npc", owner: null };
  const reactors = [wizard, fighter];
  reactors.splice(at, 0, guard);
  s.entities = { m1, ...Object.fromEntries(reactors.map((e) => [e.id, e])) };
  [["m1", 0, 0], ["wizard", -1, 0], ["fighter", -1, 1], ["guard", 0, -1]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 500; if (e.id !== "m1") e.reactions = { "opportunity-attack": "ask", shield: "never" }; }
  fight(s);
  turnOf(s, "m1");
  return s;
}
const leave = (s) => apply(s, { type: "move", actor: "m1", to: { q: 4, r: 0 } }, DM);
const attackers = (r) => r.events.filter((e) => e.type === "attack").map((e) => e.actor).sort();
// The game at its second question, the first answered with the attack.
const replay = (at) => { const s = walk(at); ok(leave(s)); ok(react(s, "opportunity-attack")); return s; };
function twoQuestions(s, takes) {
  let r = ok(leave(s));
  const asked = [];
  for (let i = 0; s.pending; i++) { assert.ok(i < 2, `asked again: ${asked}`); asked.push(s.pending.ask.reactor); r = ok(react(s, takes[s.pending.ask.reactor])); }
  return { r, asked: asked.sort() };
}

test("a never-asked creature before, between and after two real questions takes neither answer and is noted once", () => {
  const places = new Set();                        // how many of the two come before the guard, as the events show
  for (const at of [0, 1, 2]) for (const takes of [{ wizard: "opportunity-attack", fighter: null }, { wizard: null, fighter: "opportunity-attack" }]) {
    const s = walk(at);
    const { r, asked } = twoQuestions(s, takes);
    const where = `guard at ${at}, ${JSON.stringify(takes)}`;
    assert.deepEqual(asked, ["fighter", "wizard"], where);
    assert.deepEqual(attackers(r), ["wizard", "fighter"].filter((id) => takes[id]).sort(), where);
    assert.equal(notes(r, "guard").length, 1, where);
    const both = ok(react(replay(at), "opportunity-attack")), order = both.events.filter((e) => e.type === "attack" || notes(both, "guard").includes(e));
    places.add(order.findIndex((e) => e.type === "manual"));
  }
  assert.deepEqual([...places].sort(), [0, 1, 2], "before, between and after");
});

test("undo and redo across the questions are exact, and a game saved between them answers the same", () => {
  for (const at of [0, 1, 2]) {
    const s = walk(at);
    ok(leave(s));
    const first = JSON.stringify(s);
    ok(react(s, "opportunity-attack"));
    const second = JSON.stringify(s), saved = JSON.parse(second);
    ok(react(s, "opportunity-attack"));
    ok(react(saved, "opportunity-attack"));
    assert.equal(JSON.stringify(saved), JSON.stringify(s), "saved and read in");
    // Back to each waiting game (as undo does), and forward again: the same bytes.
    for (const [state, steps] of [[second, 1], [first, 2]]) {
      const back = JSON.parse(state);
      for (let i = 0; i < steps; i++) ok(react(back, "opportunity-attack"));
      assert.equal(JSON.stringify({ ...back, timeline: null }), JSON.stringify({ ...s, timeline: null }), `guard at ${at}`);
    }
  }
});

test("a creature that could not be asked when the action began, claimed while it waits, takes no other creature's answer", () => {
  const s = walk(0);
  s.entities.guard.bond = { to: "cleric", kind: "companion" };
  s.entities.cleric = { ...structuredClone(s.entities.wizard), id: "cleric", name: "Cleric", owner: null, pos: { q: -6, r: 0, z: 0 }, reactions: {} };
  ok(leave(s));
  const first = s.pending.ask.reactor;
  s.entities.cleric.owner = "lee";
  ok(react(s, "opportunity-attack"));
  let r = ok(react(s, "opportunity-attack"));
  // The guard, met after both, is now its new player's: it may be asked, but neither of the two is asked again.
  if (s.pending) { assert.equal(s.pending.ask.reactor, "guard"); r = ok(react(s, null)); }
  assert.equal(s.pending, undefined);
  assert.ok(["wizard", "fighter"].includes(first));
  assert.deepEqual(attackers(r), ["fighter", "wizard"]);
});

// ---------- the companion of a set-aside master ----------

// The guard is the wizard's companion, run by its player.
function companion() {
  const s = walk(1);                        // the companion is met first
  s.entities.guard.bond = { to: "wizard", kind: "companion" };
  return s;
}

test("the companion of a set-aside master is not put to the absent player: the DM is told once", () => {
  for (const how of ["dodge", "hold", "standIn"]) {
    const s = companion();
    ok(apply(s, { type: "stepAway", actor: "wizard", how }, DM));
    turnOf(s, "m1");
    const r = ok(leave(s));
    assert.equal(s.pending?.ask.reactor, "fighter", how);
    const done = ok(react(s, null));
    assert.equal(s.pending, undefined);
    assert.equal(notes(r, "guard").length, 0, "the run that stopped to ask left nothing");
    assert.equal(notes(done, "guard").length, 1, how);
  }
});

test("a companion's question already waiting when its master is set aside (saved before the rule) is still answered", () => {
  const s = companion();
  ok(leave(s));
  assert.equal(s.pending.ask.reactor, "guard");
  s.entities.wizard.away = { how: "dodge", by: "dm" };
  ok(react(s, "opportunity-attack"));
  while (s.pending) { assert.equal(s.pending.ask.reactor, "fighter", "not the companion again, nor the wizard"); ok(react(s, null)); }
});

test("the light: a caster released while its question waits still has its answer read", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["cleric", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const c = Object.assign(s.entities.cleric, { owner: "pat", slots: { 7: 3 }, slotsMax: { 7: 3 }, hp: 200, maxHp: 400 });
  c.spells.push("conjure-celestial");
  ok(apply(s, { type: "place", actor: "cleric", to: { q: -3, r: 1 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 6, r: 0 } }, DM));
  fight(s); turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 3, r: 0 } }, PAT));
  turnOf(s, "m1");
  ok(apply(s, { type: "place", actor: "m1", to: { q: 3, r: 0 } }, DM));
  const r = ok(apply(s, { type: "endTurn", actor: "m1" }, DM));
  assert.equal(r.events[0].type, "reactionAsked");
  s.entities.cleric.owner = null;
  const done = ok(react(s, "searing"));
  assert.equal(s.pending, undefined);
  assert.equal(done.events.find((e) => e.type === "zone" && e.id === "m1")?.chosen, "caster");
});
