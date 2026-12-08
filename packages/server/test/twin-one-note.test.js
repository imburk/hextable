// #1475 (DEBT T245, T246): twins for the DM's notes on what a roll lost to a creature the party does not know of, with the creature alive, dead and gone (put in hidden once the fight is on, so it is not in it; the plain
// world burns its id, DEBT T11). Each plays the script, then Pat's check, four turns of the brain and Pat's check again, so that the dice of later rolls are compared, and asserts its hidden case happened and that
// the DM is told only with the creature alive.
//   (1) one note where a roll lost both a Disadvantage a feat gives and the close-combat Disadvantage (T245);
//   (2) the Sneak Attack note of #1472 (dice dealt, not owed) on squares and under the `light` and `los` sight rules (T246);
//   (3) Sneak Attack through an Opportunity Attack (T246): the other way, the dice owed and not dealt.
// (T246's Reverse Gravity hold whose caster is gone is not a script a table plays, so it is a rules test: one-note.test.js compares what Pat is sent.)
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
const WHO = ["alive", "dead", "nobody"];
const CROWDED = [{ id: "crowded", name: "Crowded", modifiers: [{ on: "attack.roll", op: "disadvantage", when: ["enemy.adjacent"] }] }];
// An open field with nothing on it but the party (all Pat's) at `at`, then `more`.
const field = (at, more = () => {}, sight = null) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  if (sight) w.must({ type: "setting", key: "sight", value: sight });
  for (const [id, to] of Object.entries(at)) { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; }
  for (const id of Object.keys(at)) s.entities[id].hp = s.entities[id].maxHp = 300;       // the fight lasts the turns
  more(w);
};
const lurker = (who, at, name, more = {}) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name, hidden: true });
  const o = byName(w, name);
  Object.assign(o, { pos: { ...at, z: 0 }, side: "wild", ...more });
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (name) => (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name, hidden: true }); delete w.state.entities[byName(w, name).id]; };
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
const told = (world, re) => JSON.stringify(world.raw.dm).match(re)?.length ?? 0;
const closeBy = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");
const NEXT_NOT_ONE = (w) => { const d = die({ rng: structuredClone(w.state.rng) }, 20); assert.ok(d > 1, `the table's next d20 is not a 1: ${d}`); };
// What the DM was sent and Pat was sent of the action that follows `mark`.
const mark = (w) => { w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length; };
const grab = (w) => {
  const mine = events(w, "Pat").slice(w.sentBefore);
  w.roll = mine.find((e) => e.type === "attack");
  w.sneak = mine.filter((e) => e.type === "note" && /Sneak Attack/.test(e.text ?? "")).length;
  w.dmRoll = events(w, "dm").slice(w.dmBefore).find((e) => e.type === "attack");
  w.dmTold = events(w, "dm").slice(w.dmBefore).filter((e) => e.type === "manual").map((e) => e.text);
};
const noNotes = (w) => assert.equal(events(w, "Pat").some((e) => e.type === "manual"), false, "Pat is sent no note");

// ---------- (1) T245: one note ----------
// Pip (at 0,0, with a feat that gives her Disadvantage while an enemy is within 5 feet) shoots a goblin the party sees (at 4,0). The creature the DM hid behind her (at -1,0) gives both that and the close-combat
// Disadvantage by the rules; the engine rolls as with nobody there, and the DM is told in one note.
for (const who of WHO) test(`T245, Pip shoots with a creature the DM hid beside her (${who}): the DM is told in one note, Pat of nothing`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field({ wizard: { q: -6, r: 0 }, fighter: { q: -6, r: 2 }, rogue: { q: 0, r: 0 }, cleric: { q: -6, r: 4 } }, (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500, ac: -40 });
      w.state.entities.rogue.feats = structuredClone(CROWDED);
    }),
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("rogue"),
      (w) => { NEXT_NOT_ONE(w); w.byRules = closeBy(w.state, w.state.entities.rogue); mark(w); },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "rogue", attack: "shortbow", target: byName(w, "Seen").id }) },
      grab,
      check,
      ...turns(4),
      check,
    ],
  }, { hide: lurker(who, { q: -1, r: 0 }, "Lurker"), plain: burn("Lurker"), at: 2 });
  const hidden = res.hidden;
  assert.equal(hidden.w.byRules, who === "alive", "the hidden case happened: by the rules the shot is in close combat");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  assert.deepEqual(hidden.w.roll, res.plain.w.roll);
  assert.ok(hidden.w.roll && hidden.w.roll.mode === "normal" && hidden.w.roll.rolls.length === 1, "one d20, as with nobody there");
  const notes = hidden.w.dmTold.filter((t) => !/Sneak Attack/.test(t));
  assert.equal(notes.length, who === "alive" ? 1 : 0, `the DM's note on the roll: ${JSON.stringify(notes)}`);
  if (who === "alive") assert.match(notes[0], /has Crowded and Ranged Attacks in Close Combat by the rules, because of Lurker, which the party does not know of: Disadvantage\./);
  assert.equal(res.plain.w.dmTold.filter((t) => !/Sneak Attack/.test(t)).length, 0);
  noNotes(hidden);
});

// ---------- (2) T246: the Sneak Attack note on squares, and under `light` and `los` ----------
const OWED = /which by the rules it does not deal/;
for (const [grid, sight] of [[undefined, "los"], [undefined, "light"], ["square", "rooms"], ["square", "los"], ["square", "light"]]) for (const who of WHO) test(`${grid ?? "hex"}, sight ${sight}: Pat's rogue shoots a goblin with an ally beside it, a creature the DM hid beside her (${who}): Sneak Attack as with none there, the DM told it is not owed`, () => {
  const res = twin({
    players: ["Pat"], ...(grid ? { grid } : {}),
    setup: field({ wizard: { q: -6, r: 0 }, fighter: { q: 5, r: 0 }, rogue: { q: 0, r: 0 }, cleric: { q: -6, r: 4 } }, (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
    }, sight),
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("rogue"),
      (w) => { NEXT_NOT_ONE(w); byName(w, "Seen").ac = -40; w.byRules = closeBy(w.state, w.state.entities.rogue); mark(w); },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "rogue", attack: "shortbow", target: byName(w, "Seen").id }) },
      grab,
      check,
      ...turns(4),
      check,
    ],
  }, { hide: lurker(who, { q: -1, r: 0 }, "Lurker"), plain: burn("Lurker"), at: 2 });
  const hidden = res.hidden;
  assert.equal(hidden.w.byRules, who === "alive", "the hidden case happened");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"));
  const x = hidden.w.roll;
  assert.ok(x && x.mode === "normal" && x.rolls.length === 1 && x.hit, `the roll as with nobody there: ${JSON.stringify(x)}`);
  assert.deepEqual(x, res.plain.w.roll);
  assert.equal(hidden.w.sneak, 1, "Pat is sent `Sneak Attack`");
  assert.equal(res.plain.w.sneak, 1);
  assert.equal(hidden.w.dmTold.filter((t) => OWED.test(t)).length, who === "alive" ? 1 : 0, "the DM's note on the Sneak Attack");
  assert.equal(res.plain.w.dmTold.length, 0);
  noNotes(hidden);
});

// ---------- (3) T246: Sneak Attack through an Opportunity Attack ----------
// Pip, on the foes' side, has an Opportunity Attack on Tavin (Pat's, at 1,0) as he walks out of her reach (to 2,-1). A foe the DM hid stands at 2,0, beside him throughout: by the rules Pip has an ally beside her
// target, so Sneak Attack, which the engine does not deal (as with nobody there) and the DM is told is owed.
const LOST = /by the rules it deals Sneak Attack damage/;
for (const who of WHO) test(`Pip's Opportunity Attack on Pat's wizard with a foe the DM hid beside him (${who}): no Sneak Attack as with none there, the DM told it is owed`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field({ wizard: { q: 1, r: 0 }, fighter: { q: -6, r: 2 }, rogue: { q: 0, r: 0 }, cleric: { q: -6, r: 4 } }, (w) => {
      Object.assign(w.state.entities.rogue, { side: "foe", owner: null });
      w.state.entities.wizard.ac = -40;
    }),
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("wizard"),
      (w) => { NEXT_NOT_ONE(w); mark(w); },
      { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 2, r: -1 } } },
      grab,
      check,
      ...turns(4),
      check,
    ],
  }, { hide: lurker(who, { q: 2, r: 0 }, "Ally", { side: "foe" }), plain: burn("Ally"), at: 2 });
  const hidden = res.hidden, x = hidden.w.roll;
  assert.ok(x && x.opportunity && x.actor === "rogue" && x.hit, `Pip made the Opportunity Attack: ${JSON.stringify(x)}`);
  assert.deepEqual(x, res.plain.w.roll);
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Ally"), "Pat is told nothing of the creature");
  assert.equal(hidden.w.sneak + res.plain.w.sneak, 0, "no Sneak Attack dealt");
  assert.equal(hidden.w.dmTold.filter((t) => LOST.test(t)).length, who === "alive" ? 1 : 0, "the DM is told Sneak Attack is owed, with the creature alive");
  assert.equal(res.plain.w.dmTold.length, 0);
  noNotes(hidden);
});
