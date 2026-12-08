// #1464 (DEBT T229): Ranged Attacks in Close Combat (SRD) is read as if creatures the party does not know of were not there (the lead's ruling, as #1462 for cover). Before, `rollMode` counted every living enemy within 5
// feet that can see the attacker, so a creature the DM hid on a cell beside a ranged attacker gave its roll Disadvantage: players were sent `mode: "dis"` and `why: ["enemy within 5 ft"]` and two dice were drawn
// (the lower kept), where with the creature dead or gone one die is: its mere presence showed in the roll and moved the seed under every later roll.
// Each twin plays a real action (the party's javelin, the party's Fire Bolt, a goblin the party sees shooting Pat's wizard with a creature of a third side beside it) with the hidden creature beside the attacker (alive,
// dead, or nobody: put in by the DM, hidden, once the fight is on, so it is not in it; the plain world burns its id, DEBT T11), then Pat's check, so that the dice of a later roll are compared too, and for the party's
// attacks eight turns played by the brain. Each asserts its hidden case happened (by the rules, every creature counted, the attacker is in close combat as the roll is made), that Pat is sent one die and no Disadvantage,
// and the DM's note only with the creature alive. The table is set so that the Disadvantage would have turned the roll: the table's own next two dice are read before the action, and the target's Armor Class is put
// between the lower of them and the first (the party's attacks; a foe's roll is sent to players in part, so that one is only asserted from the DM's event). The `alive` ones fail with the guard out (engine/rolls.js
// `closeFoes` counting every creature); the `dead` and `nobody` ones pass then too, as controls. No `todo` twin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { incapacitated } from "../../rules/src/modifiers.js";
import { hostile, living, up } from "../../rules/src/engine/shared.js";
import { die } from "../../rules/src/rng.js";
import { apart } from "../../rules/src/space.js";
import { canSee } from "../../rules/src/sight.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }];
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
const seen = (w, at, name = "Seen") => { w.must({ type: "spawn", monster: "goblin-warrior", at, name }); Object.assign(byName(w, name), { hp: 500, maxHp: 500 }); };
// The creature the party does not know of, beside the attacker: `side` is the goblins' own unless the way says another.
const lurker = (who, at, side) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...at, z: 0 };
  if (side) o.side = side;
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
// One turn's step: the brain's action for a foe (the DM's auto-play sends it), the DM's end of turn for a party creature.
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
const NOTE = /by the rules that is Disadvantage/g;
const id = (w, who) => (w.state.entities[who] ? who : byName(w, who).id);
// Is the attacker in close combat by the rules: every living creature counted, as the roll is about to be made.
const byRules = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");
// The table's next two dice, read without drawing them: the first is the roll's, the second is the one Disadvantage would have drawn.
const nextTwo = (w) => { const g = { rng: structuredClone(w.state.rng) }; return [die(g, 20), die(g, 20)]; };

// The ways a ranged attack meets a creature beside it. `from`: the creature that attacks (an id, or a name); `bonus`: its attack bonus; `target(w)`: the creature whose Armor Class is set so that the lower of the two dice
// would have turned the hit into a miss (the roll is a hit of exactly its Armor Class). `side`: the hidden creature's side. `later`: turns of the brain after the roll.
const WAYS = {
  // The issue's own: Pat's fighter at 0,0 throws a javelin at `Seen`, a goblin the party sees at 4,0, with the creature behind it at -1,0.
  "Pat's fighter throws a javelin at a goblin the party sees": {
    from: "fighter", by: "Pat", bonus: 5, at: { q: -1, r: 0 }, target: (w, ac) => { byName(w, "Seen").ac = ac; }, later: 8,
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }); },
    act: (w) => ({ type: "attack", actor: "fighter", attack: "javelin-thrown", target: byName(w, "Seen").id }),
  },
  // Pat's wizard at 0,0 casts Fire Bolt at `Seen` at 4,0, with the creature behind it at -1,0: a spell attack, ranged.
  "Pat's wizard casts Fire Bolt at a goblin the party sees": {
    from: "wizard", by: "Pat", bonus: 5, at: { q: -1, r: 0 }, target: (w, ac) => { byName(w, "Seen").ac = ac; }, later: 8,
    setup(w) { field(w, [{ q: 0, r: 0 }, ...FAR]); seen(w, { q: 4, r: 0 }); },
    act: (w) => ({ type: "cast", actor: "wizard", spell: "fire-bolt", target: byName(w, "Seen").id }),
  },
  // `Seen` at 0,0 shoots Pat's wizard at 4,0, with a creature of a third side (hostile to it) the DM hid beside it at 1,0: the party knows of the attacker.
  "a goblin the party sees shoots Pat's wizard, with a creature of a third side beside it": {
    from: "Seen", by: "dm", bonus: 4, at: { q: 1, r: 0 }, side: "wild", target: (w, ac) => { w.state.entities.wizard.ac = ac; }, later: 0,
    setup(w) { field(w, [{ q: 4, r: 0 }, ...FAR]); seen(w, { q: 0, r: 0 }); },
    act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "shortbow", target: "wizard" }),
  },
};
for (const [name, c] of Object.entries(WAYS)) {
  for (const who of WHO) test(`${name}, with a creature the DM hid beside the attacker (${who}), as with none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup: c.setup,
      steps: [
        check,
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
        turnOf((w) => id(w, c.from)),
        // The close combat by the rules as the roll is about to be made, every living creature counted; the dice it would draw, and the Armor Class that makes the lower one miss.
        (w) => {
          const s = w.state, [d1, d2] = nextTwo(w);
          w.byRules = byRules(s, s.entities[id(w, c.from)]); w.dice = [d1, d2];
          assert.ok(d1 > 1 && d1 < 20 && d2 < d1, `the table's dice turn the roll: ${d1}, ${d2}`);
          c.target(w, d1 + c.bonus);
          w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length;
        },
        { by: c.by, act: c.act },
        (w) => { w.toldThen = told(w, NOTE); w.roll = events(w, "Pat").slice(w.sentBefore).find((e) => e.type === "attack"); w.dmRoll = events(w, "dm").slice(w.dmBefore).find((e) => e.type === "attack"); },
        ...turns(c.later),
        check,
      ],
    }, { hide: lurker(who, c.at, c.side), plain: burn, at: 2 });
    const hidden = res.hidden, s = hidden.w.state, o = byName(hidden.w, "Lurker");
    if (who === "nobody") assert.equal(o, undefined);
    else assert.ok(o && o.pos.q === c.at.q && o.pos.r === c.at.r && (who === "dead" ? o.dead : o.hp === o.maxHp), "the creature is where it was put and untouched");
    assert.ok(o === undefined || unknown(s, o), "and the party does not know of it");
    assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
    // The hidden case happened: the creature is beside the attacker, and by the rules the attacker was in close combat.
    assert.equal(hidden.w.byRules, who === "alive", "the hidden case happened: the creature is beside the attacker");
    assert.equal(res.plain.w.byRules, false);
    // The DM's own event: one die, no Disadvantage, and the roll is the exact hit the lower die would have turned into a miss.
    const x = hidden.w.dmRoll;
    assert.ok(x && x.mode === "normal" && x.rolls.length === 1 && x.nat === hidden.w.dice[0] && x.hit && x.total === x.ac, `the Disadvantage would have turned the roll: ${JSON.stringify(x)}`);
    assert.equal(x.bonus, c.bonus);
    if (c.by === "Pat") {
      assert.ok(hidden.w.roll && hidden.w.roll.mode === "normal" && hidden.w.roll.rolls.length === 1 && !hidden.w.roll.why.length, "Pat is sent one die and no Disadvantage");
      assert.deepEqual(hidden.w.roll, res.plain.w.roll);
    }
    assert.equal(hidden.w.toldThen > 0, who === "alive", "the DM is told of the Disadvantage not counted, only with the creature alive");
    assert.equal(told(res.plain, NOTE), 0);
  });
}
