// Outside dice, stage O1a (docs/specs/outside-dice.md, review points 5 to 7; #2233): two worlds through the table server, a creature the DM hid being the difference.
//
// The table lets everyone roll their own dice (`outsideDice: 'everyone'`). Pat's rogue Pip (at 0,0) rolls her attacks and damage herself and shoots a goblin the party sees (at 4,0),
// with Pat's fighter beside the goblin: Sneak Attack. A creature of a third side that the DM hid stands behind Pip (at -1,0), alive, dead, or not there at all, and the DM rolls that
// creature's dice by hand (`diceFrom`). Each twin plays:
//   1. the hidden creature makes a Stealth check, the DM's action for it: with the creature alive the table stops on a question for dice put to the DM alone; with it dead or not there the
//      action is refused. Pat asks for a full view while it waits, and then the DM answers. Pat must be sent the same bytes: no question, no "the table waits", no count that moved.
//   2. Pip's shot. By the rules, every creature counted, it is in close combat and has Disadvantage (alive); the roll is made as with nobody there, so the question put to Pat asks
//      for one d20 in both worlds, and the damage question names Sneak Attack in both. Pat answers both with the same faces.
//   3. Pat's check, eight turns of the brain, Pat's check again: the dice of later rolls are compared too.
// Each asserts its hidden case (the DM was asked for the hidden creature's dice, and by the rules the shot has Disadvantage). Tried without the guard: with `viewDicePrompt` (view-events.js)
// answering `{ waiting: true }` for a question put to the DM about the DM's own creature, the `alive` twin fails on Pat's full view.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { hostile, living, up } from "../../rules/src/engine/shared.js";
import { incapacitated } from "../../rules/src/modifiers.js";
import { die } from "../../rules/src/rng.js";
import { apart } from "../../rules/src/space.js";
import { canSee } from "../../rules/src/sight.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const AT = { q: -1, r: 0 };        // behind Pip at 0,0: beside her, not on the line of the shot
const WHO = ["alive", "dead", "nobody"];
const setup = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  // The map was changed by hand, which the views' memo of a map (kept by the map object) cannot see. An action that stops to ask puts the game back with a map object of its
  // own, which would show the players the hand-made map in one world only: so the map is a new object from here on, in both.
  s.map = structuredClone(s.map);
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "outsideDice", value: "everyone" });
  const at = { wizard: { q: -6, r: 0 }, fighter: { q: 5, r: 0 }, rogue: { q: 0, r: 0 }, cleric: { q: -6, r: 4 } };
  for (const [id, to] of Object.entries(at)) { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; }
  for (const id of ["wizard", "fighter", "rogue"]) s.entities[id].hp = s.entities[id].maxHp = 300;       // the fight lasts the eight turns
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" });
  Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
};
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  Object.assign(o, { pos: { ...AT, z: 0 }, side: "wild", dice: { kinds: ["attack", "damage", "check"] } });      // the DM rolls its dice by hand
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
  w.lurker = o.id;
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); const o = byName(w, "Lurker"); w.lurker = o.id; delete w.state.entities[o.id]; };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
const brain = {
  by: "dm", allowError: true,
  act: (w) => {
    const s = w.state, id = s.encounter ? current(s) : null;
    if (!id) return { type: "check", actor: "cleric", skill: "athletics" };
    return (s.entities[id].side === "party" ? null : aiStep(s, id)) ?? { type: "endTurn", actor: id };
  },
};
const turns = (n) => Array.from({ length: n }, () => brain);
const turnOf = (id) => (w) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const closeBy = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");
const ones = (w) => w.state.pending.ask.parts.flatMap((p) => Array(p.n).fill(p.sides === 20 ? 15 : 2));

for (const who of WHO) test(`a creature the DM hid rolls its own dice at the DM's hand beside Pat's rogue, who rolls hers (${who}): Pat is sent the same questions and the same bytes as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup,
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      { by: "Pat", act: { type: "diceFrom", actor: "rogue", kinds: ["attack", "damage", "extra"] } },
      // 1. The hidden creature's own roll: a question for the DM alone, or a refusal.
      { by: "dm", allowError: true, act: (w) => ({ type: "check", actor: w.lurker, skill: "stealth" }) },
      (w) => { w.dmAsked = w.state.pending?.ask?.kind === "dice" ? structuredClone(w.state.pending) : null; },
      { by: "Pat", send: { t: "sync" } },
      (w) => { w.promptWhile = w.last("Pat", "state")?.view?.prompt ?? w.raw.Pat.findLast((m) => m.view)?.view?.prompt ?? null; },
      { by: "dm", allowError: true, act: (w) => ({ type: "roll", prompt: w.state.pending?.n ?? -1, faces: [11], from: "dm" }) },
      // The hidden creature's check drew its d20 from the table's seed, entered faces or not (Decision 3), as any roll players are not sent does (DEBT T238: not this stage's to close).
      // A world where no check was made burns the same die, so that what is compared from here on is what the question tells, not that known debt.
      (w) => { assert.equal(w.state.pending, undefined, "nothing waits after the DM's answer"); if (!w.dmAsked) die(w.state, 20); },
      // 2. Pip's shot, her own dice.
      turnOf("rogue"),
      (w) => {
        const s = w.state, g = byName(w, "Seen");
        assert.ok(die({ rng: structuredClone(s.rng) }, 20) > 1);
        g.ac = -40;
        w.byRules = closeBy(s, s.entities.rogue);
        w.sentBefore = events(w, "Pat").length;
      },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "rogue", attack: "shortbow", target: byName(w, "Seen").id }) },
      (w) => { w.q1 = structuredClone(w.state.pending.ask); },
      { by: "Pat", act: (w) => ({ type: "roll", prompt: w.state.pending.n, faces: ones(w), from: "typed" }) },
      (w) => { w.q2 = structuredClone(w.state.pending.ask); },
      { by: "Pat", act: (w) => ({ type: "roll", prompt: w.state.pending.n, faces: ones(w), from: "typed" }) },
      (w) => {
        const mine = events(w, "Pat").slice(w.sentBefore);
        w.asked = mine.filter((e) => e.type === "diceAsked");
        w.roll = mine.find((e) => e.type === "attack");
        w.hurt = mine.find((e) => e.type === "damage");
      },
      check,
      ...turns(8),
      check,
    ],
  }, { hide: lurker(who), plain: burn, at: 2 });
  const hidden = res.hidden, s = hidden.w.state, o = byName(hidden.w, "Lurker");
  if (who === "nobody") assert.equal(o, undefined);
  else assert.ok(o && o.pos.q === AT.q && o.pos.r === AT.r && o.hidden === true && unknown(s, o), "the creature is where it was put, still hidden, and the party does not know of it");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker") && !JSON.stringify(hidden.raw.Pat).includes(`"${hidden.w.lurker}"`), "Pat is told nothing of the creature, by name or by id");
  // The hidden case happened. With the creature alive the DM, and nobody else, was asked for its dice; dead or not there, no question was asked at all.
  assert.equal(!!hidden.w.dmAsked, who === "alive", "the DM was asked for the hidden creature's dice");
  assert.equal(res.plain.w.dmAsked, null);
  if (who === "alive") {
    assert.equal(hidden.w.dmAsked.ask.to, "dm"); assert.ok(hidden.w.dmAsked.n < 0, "numbered from the counter no player is sent");
    assert.ok(hidden.raw.dm.some((m) => (m.events ?? []).some((e) => e.type === "diceAsked" && e.id === hidden.w.lurker)), "the DM is sent the question");
  }
  assert.equal(hidden.w.promptWhile, null, "while it waits Pat's view holds no question and no notice that the table waits");
  assert.equal(hidden.w.byRules, who === "alive", "by the rules, every creature counted, the shot has Disadvantage");
  // The questions Pat is sent: one d20, then the damage with Sneak Attack named, in both worlds.
  for (const w of [hidden.w, res.plain.w]) {
    assert.deepEqual(w.q1.parts, [{ n: 1, sides: 20 }]); assert.equal(w.q1.keep, null);
    assert.deepEqual(w.q2.parts, [{ n: 1, sides: 6 }, { n: 1, sides: 6, name: "Sneak Attack" }]);
    assert.equal(w.asked.length, 2);
    assert.ok(w.roll.hit && w.roll.rolls.length === 1 && w.roll.nat === 15 && w.roll.outside.from === "typed");
    assert.deepEqual(w.hurt.dice.map((d) => d.value), [2, 2]);
  }
  assert.deepEqual(hidden.w.asked, res.plain.w.asked);
});
