// #1472 (DEBT T243): Sneak Attack dealt on a ranged attack that by the rules has Disadvantage from a creature the party does not know of. Pat's rogue Pip (at 0,0) shoots her Shortbow at a goblin the party sees (at 4,0,
// its Armor Class out of reach of a miss but a 1), with Pat's fighter beside the goblin (at 5,0): Sneak Attack is owed unless the roll has Disadvantage. A creature of a third side the DM hid stands behind Pip (at -1,0):
// by the rules the shot is in close combat and has Disadvantage, so no Sneak Attack. Since #1464 the roll is made as with nobody there (one d20; `closeFoes`) and since #1467 Sneak Attack is read the same way, so
// players get the Sneak Attack either way and learn nothing. What #1472 adds is the DM's note that the dice dealt are not owed (`sneakOwedNote`: `manual`, `partial`, no dice).
// Each twin plays it with the creature alive, dead or nobody there (put in hidden once the fight is on, so it is not in it; the plain world burns its id, DEBT T11), then Pat's check, eight turns of the brain and
// Pat's check again, so that the dice of later rolls are compared. Each asserts its hidden case (by the rules, every creature counted, the shot is in close combat), that Pat is sent one d20 and `Sneak Attack`, and
// that the DM is told the dice are not owed only with the creature alive. The twins pass with #1472's note taken out (the dice and what players are sent are not changed by it); the `alive` one fails then on the
// DM's note, and with `closeFoes` counting every creature on the bytes Pat is sent.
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
// An open field with nothing on it but the party (wizard, fighter beside the goblin, rogue, cleric), all Pat's, and the goblin the party sees.
const setup = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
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
  Object.assign(o, { pos: { ...AT, z: 0 }, side: "wild" });
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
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
const OWED = /which by the rules it does not deal/g, CLOSE = /by the rules that is Disadvantage/g;
const told = (world, re) => JSON.stringify(world.raw.dm).match(re)?.length ?? 0;
// By the rules, every living creature counted: is a ranged attack by `e` in close combat?
const closeBy = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");

for (const who of WHO) test(`Pat's rogue shoots a goblin with an ally beside it and a creature the DM hid beside her (${who}): Sneak Attack as with none there, and the DM told it is not owed`, () => {
  const res = twin({
    players: ["Pat"],
    setup,
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("rogue"),
      (w) => {
        const s = w.state, g = byName(w, "Seen");
        const d = die({ rng: structuredClone(s.rng) }, 20);
        assert.ok(d > 1, `the table's next d20 is not a 1: ${d}`);
        g.ac = -40;
        w.byRules = closeBy(s, s.entities.rogue);
        w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length;
      },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "rogue", attack: "shortbow", target: byName(w, "Seen").id }) },
      (w) => {
        const mine = events(w, "Pat").slice(w.sentBefore);
        w.roll = mine.find((e) => e.type === "attack");
        w.sneak = mine.filter((e) => e.type === "note" && /Sneak Attack/.test(e.text ?? "")).length;
        w.owed = told(w, OWED); w.close = told(w, CLOSE);
        w.dmRoll = events(w, "dm").slice(w.dmBefore).find((e) => e.type === "attack");
      },
      check,
      ...turns(8),
      check,
    ],
  }, { hide: lurker(who), plain: burn, at: 2 });
  const hidden = res.hidden, s = hidden.w.state, o = byName(hidden.w, "Lurker");
  if (who === "nobody") assert.equal(o, undefined);
  else assert.ok(o && o.pos.q === AT.q && o.pos.r === AT.r && (who === "dead" ? o.dead : o.hp === o.maxHp) && o.hidden === true, "the creature is where it was put, untouched and still hidden");
  assert.ok(o === undefined || unknown(s, o), "and the party does not know of it");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  // The hidden case happened: by the rules, every creature counted, the shot is in close combat (alive); with it dead or nobody there, it is not.
  assert.equal(hidden.w.byRules, who === "alive", "the hidden case happened: by the rules the shot has Disadvantage");
  assert.equal(res.plain.w.byRules, false);
  // What Pat is sent: one d20, a hit, and Sneak Attack, as with nobody there.
  const x = hidden.w.roll;
  assert.ok(x && x.mode === "normal" && x.rolls.length === 1 && x.hit, `the roll as with nobody there: ${JSON.stringify(x)}`);
  assert.deepEqual(x, res.plain.w.roll);
  assert.deepEqual(hidden.w.dmRoll, res.plain.w.dmRoll, "the DM's own event of the roll is the same too");
  assert.equal(hidden.w.sneak, 1, "Pat is sent `Sneak Attack`");
  assert.equal(res.plain.w.sneak, 1);
  // The DM alone is told, only with the creature alive: of the Disadvantage, and that the Sneak Attack dice are not owed.
  assert.equal(hidden.w.close > 0, who === "alive", "the DM's note on the roll");
  assert.equal(hidden.w.owed > 0, who === "alive", "the DM's note on the Sneak Attack (its event, and the to-do card it makes)");
  assert.equal(told(res.plain, OWED) + told(res.plain, CLOSE), 0);
});
