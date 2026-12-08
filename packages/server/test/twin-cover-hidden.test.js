// #1462 (DEBT T226): the cover a roll is made with is read as if creatures the party does not know of were not there (the lead's ruling, as #1456 for a move and #1461 for a push). Before, sight.js `coverOf`
// was handed every living creature, so a creature the DM hid on the line of an attack gave its target Half Cover: players were sent `cover: "half"` and an Armor Class 2 higher with it alive than with it dead
// or gone, a Dexterity save 2 higher, and then a hit or a save that could go the other way.
// Each twin plays a real action (the party's javelin, a goblin's arrow at the party, the party's spell that asks a Dexterity save) with the hidden goblin on the line (alive, dead, or nobody: put in by the DM,
// hidden, once the fight is on, so it is not in it; the plain world burns its id, DEBT T11), then eight turns played by the brain (the goblin the party sees shoots across the same line again), and Pat's check
// last, so that the later rolls and the order of the fight are compared too. Each asserts its hidden case happened (by the rules, every creature counted, the target has Half Cover as the roll is made: the
// creature is on the line), that Pat is sent a roll with no cover, and the DM's note only with the goblin alive. Players are sent less of a foe's roll than of their own (of a goblin's save, only whether it
// succeeded), so each table is set so that the cover would have turned the roll: the javelin and the arrow hit by less than 2, the save fails by no more than 2. That is asserted too, from the DM's event. The `alive` ones fail with the guard out (engine/rolls.js `knownCover` giving back `coverOf`'s
// answer over every creature); the `dead` and `nobody` ones pass then too, as controls. No `todo` twin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { living } from "../../rules/src/engine/shared.js";
import { coverOf } from "../../rules/src/sight.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const ON_LINE = { q: 2, r: 0 };    // every line here runs from 0,0 to 4,0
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
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 6: 2 }, slotsMax: { 1: 4, 2: 3, 3: 3, 6: 2 } });
  s.entities.wizard.spells.push("disintegrate");
  for (const id of ["wizard", "fighter"]) s.entities[id].hp = s.entities[id].maxHp = 300;       // the fight lasts the eight turns
};
const seen = (w, at, more = {}) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Seen" }); const g = byName(w, "Seen"); Object.assign(g, { hp: 500, maxHp: 500 }, more); };
// The creature the party does not know of, on the line.
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...ON_LINE, z: 0 };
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
const NOTE = /Half Cover by the rules: Lurker stands in the way/g;
const id = (w, who) => (w.state.entities[who] ? who : byName(w, who).id);

// The ways a roll meets cover. `from` and `to`: the creature that attacks and the one aimed at (an id, or a name); `roll`: the type of the event the roll is told by. The table's dice give a 15 for the roll
// (the seed's; `turned` fails if they change): each target's Armor Class or save bonus is set so that Half Cover's 2 would have turned it.
const hitByLessThan2 = (x) => x.hit && x.nat !== 20 && x.total >= x.ac && x.total < x.ac + 2;
const failedByNoMoreThan2 = (x) => !x.success && x.total < x.dc && x.total + 2 >= x.dc;
const WAYS = {
  // The issue's own: Pat's fighter at 0,0 throws a javelin at `Seen`, a goblin the party sees at 4,0.
  "Pat's fighter throws a javelin at a goblin the party sees": {
    from: "fighter", to: "Seen", roll: "attack", by: "Pat", turned: hitByLessThan2,
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }, { ac: 19 }); },       // 15 and 5: 20 against 19
    act: (w) => ({ type: "attack", actor: "fighter", attack: "javelin-thrown", target: byName(w, "Seen").id }),
  },
  // `Seen` at 0,0 shoots Pat's wizard at 4,0.
  "a goblin the party sees shoots Pat's wizard": {
    from: "Seen", to: "wizard", roll: "attack", by: "dm", turned: hitByLessThan2,
    setup(w) { field(w, [{ q: 4, r: 0 }, ...FAR]); seen(w, { q: 0, r: 0 }); w.state.entities.wizard.ac = 18; },   // 15 and 4: 19 against 18
    act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "shortbow", target: "wizard" }),
  },
  // Pat's wizard at 0,0 casts Disintegrate at `Seen` at 4,0: a Dexterity save, which cover against the caster helps.
  "Pat's wizard casts Disintegrate at a goblin the party sees": {
    from: "wizard", to: "Seen", roll: "save", by: "Pat", turned: failedByNoMoreThan2,
    setup(w) { field(w, [{ q: 0, r: 0 }, ...FAR]); seen(w, { q: 4, r: 0 }, { saveBonus: { dex: -4 } }); },        // 15 less 4: 11 against DC 13
    act: (w) => ({ type: "cast", actor: "wizard", spell: "disintegrate", target: byName(w, "Seen").id, slot: 6 }),
  },
};
for (const [name, c] of Object.entries(WAYS)) {
  for (const who of WHO) test(`${name}, with a creature the DM hid on the line at 2,0 (${who}), as with none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup: c.setup,
      steps: [
        check,
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
        turnOf((w) => id(w, c.from)),
        // The cover by the rules as the roll is about to be made, every living creature counted.
        (w) => { const s = w.state; w.byRules = coverOf(s, s.entities[id(w, c.from)], s.entities[id(w, c.to)], living(s)); w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length; },
        { by: c.by, act: c.act },
        (w) => { w.toldThen = told(w, NOTE); w.roll = events(w, "Pat").slice(w.sentBefore).find((e) => e.type === c.roll); w.dmRoll = events(w, "dm").slice(w.dmBefore).find((e) => e.type === c.roll); },
        ...turns(8),
        check,
      ],
    }, { hide: lurker(who), plain: burn, at: 2 });
    const hidden = res.hidden, s = hidden.w.state, o = byName(hidden.w, "Lurker");
    if (who === "nobody") assert.equal(o, undefined);
    else assert.ok(o && o.pos.q === ON_LINE.q && o.pos.r === ON_LINE.r && (who === "dead" ? o.dead : o.hp === o.maxHp), "the creature is where it was put and untouched");
    assert.ok(o === undefined || unknown(s, o), "and the party does not know of it");
    assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
    // The hidden case happened: the creature was on the line, and by the rules gave the target Half Cover.
    assert.equal(hidden.w.byRules, who === "alive" ? "half" : "none", "the hidden case happened: the creature is on the line");
    assert.equal(res.plain.w.byRules, "none");
    assert.ok(hidden.w.roll && !("cover" in hidden.w.roll), "Pat is sent the roll, with no cover");
    assert.deepEqual(hidden.w.roll, res.plain.w.roll);
    assert.ok(c.turned(hidden.w.dmRoll), `the cover would have turned the roll: ${JSON.stringify(hidden.w.dmRoll)}`);
    assert.equal(hidden.w.toldThen > 0, who === "alive", "the DM is told of the cover not counted, only with the creature alive");
    assert.equal(told(res.plain, NOTE), 0);
  });
}
