// #1467 (DEBT T232, T233): an ally beside a target is counted as if creatures the party does not know of were not there (the lead's ruling, as #1462 for cover and #1464 for Ranged Attacks in Close Combat). Before,
// Pack Tactics (`ally.adjacentToTarget`, modifiers.js `judge`) and the Sneak Attack rule's "an ally within 5 feet of the target" (engine/resolve.js `flank`) read every living creature, so a creature the DM hid beside the
// party's wizard made a wolf's bite roll with Advantage (players were sent `mode: "adv"`, `why: ["Pack Tactics"]` and two dice, and the table's seed moved under every later roll) and a foe with Sneak Attack deal the extra
// dice and say `Sneak Attack` in the note players are sent.
// Each twin plays a real action (Biter, a wolf the party sees, bites Pat's wizard; the party's rogue, put on the foes' side with her bow, shoots Pat's wizard, whose Armor Class is out of reach of a miss but a 1) with the creature
// the DM hid beside the wizard (alive, dead, or nobody: put in by the DM, hidden, once the fight is on, so it is not in it; the plain world burns its id, DEBT T11), then Pat's check, so that the dice of a later roll are
// compared too, and eight turns played by the brain. Each asserts its hidden case happened (by the rules, every creature counted, the creature is beside the wizard), that Pat is sent no Advantage (the bite) or no
// `Sneak Attack` (the shot), and the DM's note only with the creature alive. The `alive` ones fail with the guard out (modifiers.js `someCounted` and engine/rolls.js `flankers` counting every creature); the `dead` and `nobody`
// ones pass then too, as controls. No `todo` twin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { flankers } from "../../rules/src/engine/rolls.js";
import { judge, realState } from "../../rules/src/modifiers.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }];
const AT = { q: 5, r: 0 };         // beside Pat's wizard at 4,0
// An open field with nothing on it but the party (wizard, fighter, rogue, cleric at `party`), all Pat's.
const field = (w, party) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => { w.must({ type: "place", actor: id, to: party[i] }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
  for (const id of ["wizard", "fighter"]) s.entities[id].hp = s.entities[id].maxHp = 300;       // the fight lasts the eight turns
};
const lurker = (who, monster) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster, at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...AT, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (monster) => (w) => { w.must({ type: "spawn", monster, at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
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
const turnOf = (who) => (w) => { const id = who(w); for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const told = (world, re) => JSON.stringify(world.raw.dm).match(re)?.length ?? 0;

const WAYS = {
  "a wolf the party sees bites Pat's wizard, with a second wolf the DM hid beside the wizard": {
    monster: "wolf", note: /has Pack Tactics by the rules/g,
    setup(w) { field(w, [{ q: 4, r: 0 }, ...FAR]); w.must({ type: "spawn", monster: "wolf", at: { q: 3, r: 0 }, name: "Biter" }); Object.assign(byName(w, "Biter"), { hp: 500, maxHp: 500 }); },
    from: (w) => byName(w, "Biter").id,
    act: (w) => ({ type: "act", actor: byName(w, "Biter").id, action: "bite", target: "wizard" }),
    // By the rules, every creature counted: is an ally of the attacker beside the wizard?
    beside: (w) => realState(() => judge("ally.adjacentToTarget", { attacker: byName(w, "Biter"), target: w.state.entities.wizard }, w.state)),
    // What players are sent of the roll (a foe's dice are not sent them: the check after it shows the seed): no Advantage.
    sent: (roll) => roll && roll.mode === "normal" && !roll.why.length,
  },
  "a foe with Sneak Attack shoots Pat's wizard, with a goblin the DM hid beside the wizard": {
    monster: "goblin-warrior", note: /deals Sneak Attack damage/g,
    setup(w) {
      field(w, [{ q: 4, r: 0 }, ...FAR]);
      const g = w.state.entities.rogue;
      Object.assign(g, { side: "foe", owner: null, ownerName: null, pos: { q: 0, r: 0, z: 0 } });
    },
    from: () => "rogue",
    act: () => ({ type: "attack", actor: "rogue", attack: "shortbow", target: "wizard" }),
    beside: (w) => realState(() => flankers(w.state, w.state.entities.rogue, w.state.entities.wizard, Object.values(w.state.entities)).flank),
    sent: (roll) => roll && roll.hit,
  },
};
for (const [name, c] of Object.entries(WAYS)) {
  for (const who of WHO) test(`${name} (${who}), as with none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup: c.setup,
      steps: [
        check,
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
        turnOf(c.from),
        (w) => { w.state.entities.wizard.ac = -40; w.byRules = c.beside(w); w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length; },
        { by: "dm", act: c.act },
        (w) => { w.toldThen = told(w, c.note); w.roll = events(w, "Pat").slice(w.sentBefore).find((e) => e.type === "attack"); w.dmRoll = events(w, "dm").slice(w.dmBefore).find((e) => e.type === "attack"); w.noted = events(w, "Pat").slice(w.sentBefore).filter((e) => e.type === "note" && /Sneak Attack/.test(e.text ?? "")).length; },
        ...turns(8),
        check,
      ],
    }, { hide: lurker(who, c.monster), plain: burn(c.monster), at: 2 });
    const hidden = res.hidden, s = hidden.w.state, o = byName(hidden.w, "Lurker");
    if (who === "nobody") assert.equal(o, undefined);
    else assert.ok(o && o.pos.q === AT.q && o.pos.r === AT.r && (who === "dead" ? o.dead : o.hp === o.maxHp), "the creature is where it was put and untouched");
    assert.ok(o === undefined || unknown(s, o), "and the party does not know of it");
    assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
    // The hidden case happened: by the rules, the creature is beside the wizard (alive) and gives Advantage or Sneak Attack; with it dead or nobody there, nothing does.
    assert.equal(hidden.w.byRules, who === "alive", "the hidden case happened: the creature is beside the wizard");
    assert.equal(res.plain.w.byRules, false);
    assert.ok(c.sent(hidden.w.roll), `Pat is sent the roll as with nobody there: ${JSON.stringify(hidden.w.roll)}`);
    assert.deepEqual(hidden.w.roll, res.plain.w.roll);
    assert.equal(hidden.w.noted, 0, "no `Sneak Attack` in the note Pat is sent");
    assert.equal(hidden.w.dmRoll.mode, "normal");
    assert.equal(hidden.w.dmRoll.rolls.length, 1, "the DM sees one die");
    assert.equal(hidden.w.toldThen > 0, who === "alive", "the DM is told of what was not counted, only with the creature alive");
    assert.equal(told(res.plain, c.note), 0);
  });
}
