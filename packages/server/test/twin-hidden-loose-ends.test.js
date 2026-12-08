// #1470 (DEBT T231 (3), T234 (3), T237): probes of the chain "a creature the party knows of is handled as if what players are not sent were not there; the DM alone is told" (#1462 cover, #1464 Ranged Attacks
// in Close Combat, #1467 Pack Tactics), for the attack rolls the earlier twins did not play: a Multiattack, an Opportunity Attack, a touch a familiar delivers (`atk.via`), and a Large creature or one at
// another height beside the attacker or on the line. All of them go through the same `rollToHit`, so each is a twin of the guards that are there, not of a new one.
// Each twin plays the real actions with the creature the DM hid (alive, dead, or nobody: put in hidden once the fight is on, so it is not in it; the plain world burns its id, DEBT T11), then Pat's check and
// eight turns of the brain and Pat's check again, so that the dice of later rolls are compared. Each asserts its hidden case (by the rules, every creature counted, as the roll is about to be made) and what
// the DM is told. Where the rules give the roll something for the creature (cover, Disadvantage, Advantage), the table is set so that the DM is told (#1470: a note is sent only for a roll it could have
// changed), and the `alive` twin fails with its guard out; where they give it nothing (a melee roll beside a creature), the twin is a probe: it passes with the guards in or out, and says so.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { incapacitated, judge, realState } from "../../rules/src/modifiers.js";
import { hostile, living, up } from "../../rules/src/engine/shared.js";
import { die } from "../../rules/src/rng.js";
import { apart } from "../../rules/src/space.js";
import { canSee, coverOf } from "../../rules/src/sight.js";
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
const seen = (w, at, monster = "goblin-warrior", name = "Seen") => { w.must({ type: "spawn", monster, at, name }); Object.assign(byName(w, name), { hp: 500, maxHp: 500 }); };
// The creature the party does not know of. `c.lurk`: { monster, at, side, z }: where it is put by hand, the side it is on (the foes' own unless said) and how high it is.
const lurker = (who, c) => (w) => {
  const s = w.state, k = c.lurk;
  w.must({ type: "spawn", monster: k.monster ?? "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...k.at, z: k.z ?? 0 };
  if (k.side) o.side = k.side;
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (c) => (w) => { w.must({ type: "spawn", monster: c.lurk.monster ?? "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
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
const NOTES = { cover: /Half Cover by the rules: Lurker stands in the way/g, close: /with Lurker within 5 feet of [^,]*, which the party does not know of: by the rules that is Disadvantage/g, pack: /has Pack Tactics by the rules, because of Lurker/g };
const told = (world) => Object.fromEntries(Object.entries(NOTES).map(([k, re]) => [k, JSON.stringify(world.raw.dm).match(re)?.length ?? 0]));
const id = (w, who) => (w.state.entities[who] ? who : byName(w, who).id);
// By the rules, every living creature counted, as the roll is about to be made. Close combat: an enemy of `e` other than its target within 5 feet that can see it and is not Incapacitated.
const closeTo = (s, e, t) => living(s).some((o) => o.id !== t.id && up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");
const cover = (s, from, t) => coverOf(s, from, t, living(s).filter((o) => o.id !== from.id));
// The table's next d20, read without drawing it.
const next = (w) => die({ rng: structuredClone(w.state.rng) }, 20);
// The target's Armor Class is put at the roll's total (a hit by nothing, on a d20 that is neither a 1 nor a 20): the cover's 2 would have turned it, a lower second d20 too, and a higher one could make it a Critical Hit.
const exact = (w, t, bonus) => { const d = next(w); assert.ok(d > 1 && d < 20, `the table's next d20 leaves the roll to the Armor Class: ${d}`); t.ac = d + bonus; };

// The ways. `from`, `to`: the creature that rolls and the one aimed at (an id or a name); `lurk`: the creature the DM hid; `turn`: whose turn it is; `before`: steps before the roll; `rules(s, from, to)`: what
// the rules give the roll with every creature counted, asserted `alive` against `none` (the hidden case); `set(w, from, to)`: the table set for the roll; `by`, `act`: the action that makes the roll;
// `tell`: the notes the DM is sent with the creature alive (none: a probe); `more`: what else the roll's event must say.
const WAYS = {
  // A scout the party sees (at 0,0) takes Multiattack and shoots its longbow twice at Pat's wizard (at 4,0), with a creature of a third side the DM hid at 1,0: on the line, and beside the scout.
  "a Multiattack: a scout the party sees shoots Pat's wizard twice, with a creature the DM hid on the line and beside the scout": {
    from: "Seen", to: "wizard", lurk: { at: { q: 1, r: 0 }, side: "wild" }, turn: "Seen", by: "dm",
    setup(w) { field(w, [{ q: 4, r: 0 }, ...FAR]); seen(w, { q: 0, r: 0 }, "scout"); },
    before: [{ by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "multiattack" }) }],
    rules: (s, e, t) => ({ cover: cover(s, e, t), close: closeTo(s, e, t) }), alive: { cover: "half", close: true }, none: { cover: "none", close: false },
    set: (w, e, t) => exact(w, t, 4),
    act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "longbow", target: "wizard" }),
    after: [{ by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "longbow", target: "wizard" }) }],
    tell: ["cover", "close"], more: (x) => x.mode === "normal" && x.rolls.length === 1 && !("cover" in x) && x.hit && x.total === x.ac,
  },
  // Biter, a wolf the party sees (at 3,0), makes an Opportunity Attack on Pat's wizard as it walks from 4,0 to 5,-1, with a second wolf the DM hid at 5,0: beside the wizard where it leaves (Pack Tactics).
  "an Opportunity Attack: a wolf the party sees bites Pat's wizard as it walks away, with a second wolf the DM hid beside the wizard": {
    from: "Biter", to: "wizard", lurk: { monster: "wolf", at: { q: 5, r: 0 } }, turn: "wizard", by: "Pat",
    setup(w) { field(w, [{ q: 4, r: 0 }, ...FAR]); seen(w, { q: 3, r: 0 }, "wolf", "Biter"); },
    rules: (s, e, t) => realState(() => judge("ally.adjacentToTarget", { attacker: e, target: t }, s)), alive: true, none: false,
    set: (w, e, t) => { const d = next(w); assert.ok(d > 1 && d < 20, `not a Critical Hit already: ${d}`); t.ac = -40; },
    act: () => ({ type: "move", actor: "wizard", to: { q: 5, r: -1 } }),
    tell: ["pack"], more: (x) => x.opportunity === true && x.mode === "normal" && x.rolls.length === 1 && x.hit,
  },
  // Pat's fighter (at 0,0) makes an Opportunity Attack on a goblin the party sees as it walks from 1,0 to 3,0, with a creature of a third side the DM hid at -1,0: beside the fighter. A melee roll: the rules
  // give it nothing for a creature beside the attacker, so the DM is told of nothing. A probe.
  "an Opportunity Attack: Pat's fighter strikes a goblin the party sees as it walks away, with a creature the DM hid beside the fighter": {
    from: "fighter", to: "Seen", lurk: { at: { q: -1, r: 0 }, side: "wild" }, turn: "Seen", by: "dm",
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 1, r: 0 }); },
    rules: (s, e, t) => closeTo(s, e, t), alive: true, none: false,
    set: () => {},
    act: (w) => ({ type: "move", actor: byName(w, "Seen").id, to: { q: 3, r: 0 } }),
    tell: [], more: (x) => x.opportunity === true && x.mode === "normal" && x.rolls.length === 1,
  },
  // Pat's wizard (at 0,0) casts Shocking Grasp at a goblin the party sees (at 4,0) and its owl (at 3,0) delivers the touch, with a creature of a third side the DM hid at 4,-1: beside the owl and the goblin.
  // The roll is made from the owl's space (`atk.via`); a melee roll at a creature beside it has no cover from a creature and no Disadvantage from one, so the DM is told of nothing. A probe.
  "a familiar's touch: Pat's wizard casts Shocking Grasp through its owl at a goblin the party sees, with a creature the DM hid beside the owl and the goblin": {
    from: "wizard", to: "Seen", lurk: { at: { q: 4, r: -1 }, side: "wild" }, turn: "wizard", by: "Pat",
    setup(w) {
      field(w, [{ q: 0, r: 0 }, ...FAR]);
      const z = w.state.entities.wizard;
      z.spells.push("find-familiar", "shocking-grasp");
      w.must({ type: "cast", actor: "wizard", spell: "find-familiar", slot: 1, summon: { form: "owl", type: "fey", at: [{ q: 1, r: 0 }] } });
      const owl = Object.values(w.state.entities).find((e) => e.bond?.to === "wizard");
      assert.ok(owl, "the wizard has a familiar");
      Object.assign(owl, { name: "Owl", pos: { q: 3, r: 0, z: 0 } });
      seen(w, { q: 4, r: 0 });
    },
    // The owl stands beside the goblin, and the hidden creature beside both; the cover from the owl's space, every creature counted but the owl and its master.
    rules: (s, e, t) => { const owl = byName({ state: s }, "Owl"), l = byName({ state: s }, "Lurker"); return { beside: !!l && !l.dead && apart(s, l, owl) <= 1 && apart(s, l, t) <= 1, cover: coverOf(s, { ...e, pos: owl.pos, size: owl.size }, t, living(s).filter((o) => o !== owl && o !== e)) }; },
    alive: { beside: true, cover: "none" }, none: { beside: false, cover: "none" },
    set: (w, e, t) => exact(w, t, w.state.entities.wizard.spellAttack ?? 5),
    act: (w) => ({ type: "cast", actor: "wizard", spell: "shocking-grasp", target: byName(w, "Seen").id, deliver: byName(w, "Owl").id }),
    tell: [], more: (x, ev) => x.name === "Shocking Grasp" && x.mode === "normal" && x.rolls.length === 1 && ev.some((y) => y.type === "delivered"),
  },
  // Pat's fighter (at 0,0) throws a javelin at a goblin the party sees (at 4,0), with an ogre of a third side the DM hid behind it: Large, its space is -2,0, -1,0 and -2,1, so a part of it is beside the fighter.
  "a Large creature: Pat's fighter throws a javelin at a goblin the party sees, with an ogre the DM hid beside the fighter": {
    from: "fighter", to: "Seen", lurk: { monster: "ogre", at: { q: -2, r: 0 }, side: "wild" }, turn: "fighter", by: "Pat",
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }); },
    rules: (s, e, t) => ({ cover: cover(s, e, t), close: closeTo(s, e, t) }), alive: { cover: "none", close: true }, none: { cover: "none", close: false },
    set: (w, e, t) => exact(w, t, 5),
    act: (w) => ({ type: "attack", actor: "fighter", attack: "javelin-thrown", target: byName(w, "Seen").id }),
    tell: ["close"], more: (x) => x.mode === "normal" && x.rolls.length === 1 && !x.why.length && x.hit && x.total === x.ac,
  },
  // The same, with an eagle of a third side the DM hid in the air 5 feet up over -1,0: at another height, and within 5 feet of the fighter.
  "another height: Pat's fighter throws a javelin at a goblin the party sees, with an eagle the DM hid 5 feet up beside the fighter": {
    from: "fighter", to: "Seen", lurk: { monster: "eagle", at: { q: -1, r: 0 }, z: 5, side: "wild" }, turn: "fighter", by: "Pat",
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }); },
    rules: (s, e, t) => ({ cover: cover(s, e, t), close: closeTo(s, e, t) }), alive: { cover: "none", close: true }, none: { cover: "none", close: false },
    set: (w, e, t) => exact(w, t, 5),
    act: (w) => ({ type: "attack", actor: "fighter", attack: "javelin-thrown", target: byName(w, "Seen").id }),
    tell: ["close"], more: (x) => x.mode === "normal" && x.rolls.length === 1 && !x.why.length && x.hit && x.total === x.ac,
  },
  // The same two on the line of the javelin instead, and not beside the fighter: the ogre's space is 2,0, 3,0 and 2,1; the eagle is 5 feet up over 2,0. By the rules each gives the goblin Half Cover.
  "a Large creature: Pat's fighter throws a javelin at a goblin the party sees, with an ogre the DM hid on the line": {
    from: "fighter", to: "Seen", lurk: { monster: "ogre", at: { q: 2, r: 0 } }, turn: "fighter", by: "Pat",
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }); },
    rules: (s, e, t) => ({ cover: cover(s, e, t), close: closeTo(s, e, t) }), alive: { cover: "half", close: false }, none: { cover: "none", close: false },
    set: (w, e, t) => exact(w, t, 5),
    act: (w) => ({ type: "attack", actor: "fighter", attack: "javelin-thrown", target: byName(w, "Seen").id }),
    tell: ["cover"], more: (x) => x.mode === "normal" && !("cover" in x) && x.hit && x.total === x.ac,
  },
  "another height: Pat's fighter throws a javelin at a goblin the party sees, with an eagle the DM hid 5 feet up on the line": {
    from: "fighter", to: "Seen", lurk: { monster: "eagle", at: { q: 2, r: 0 }, z: 5 }, turn: "fighter", by: "Pat",
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }); },
    rules: (s, e, t) => ({ cover: cover(s, e, t), close: closeTo(s, e, t) }), alive: { cover: "half", close: false }, none: { cover: "none", close: false },
    set: (w, e, t) => exact(w, t, 5),
    act: (w) => ({ type: "attack", actor: "fighter", attack: "javelin-thrown", target: byName(w, "Seen").id }),
    tell: ["cover"], more: (x) => x.mode === "normal" && !("cover" in x) && x.hit && x.total === x.ac,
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
        turnOf((w) => id(w, c.turn)),
        ...(c.before ?? []),
        // What the rules give the roll as it is about to be made, every living creature counted; then the table is set for it.
        (w) => {
          const s = w.state, e = s.entities[id(w, c.from)], t = s.entities[id(w, c.to)];
          w.byRules = c.rules(s, e, t);
          c.set(w, e, t);
          w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length;
        },
        { by: c.by, act: c.act },
        (w) => { w.toldThen = told(w); w.roll = events(w, "Pat").slice(w.sentBefore).find((e) => e.type === "attack"); w.dmEvents = events(w, "dm").slice(w.dmBefore); w.dmRoll = w.dmEvents.find((e) => e.type === "attack"); },
        ...(c.after ?? []),
        check,
        ...turns(8),
        check,
      ],
    }, { hide: lurker(who, c), plain: burn(c), at: 2 });
    const hidden = res.hidden, s = hidden.w.state, o = byName(hidden.w, "Lurker");
    if (who === "nobody") assert.equal(o, undefined);
    // A body does not stay in the air: the dead eagle lies on the ground under where it was put (it drops with the first action, and players are sent nothing of it).
    else assert.ok(o && o.pos.q === c.lurk.at.q && o.pos.r === c.lurk.at.r && o.pos.z === (who === "dead" ? 0 : c.lurk.z ?? 0) && (who === "dead" ? o.dead : o.hp === o.maxHp) && o.hidden === true, "the creature is where it was put, untouched and still hidden");
    assert.ok(o === undefined || unknown(s, o), "and the party does not know of it");
    assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
    // The hidden case happened: by the rules, every creature counted, the creature is where it changes the roll (alive), and with it dead or nobody there, nothing is.
    assert.deepEqual(hidden.w.byRules, who === "alive" ? c.alive : c.none, "the hidden case happened");
    assert.deepEqual(res.plain.w.byRules, c.none);
    // The roll, as the DM is sent it and as Pat is: the one of the table with nobody there.
    const x = hidden.w.dmRoll;
    assert.ok(x && x.actor === id(hidden.w, c.from) && x.target === id(hidden.w, c.to) && c.more(x, hidden.w.dmEvents), `the roll was made, as with nobody there: ${JSON.stringify(x)}`);
    assert.ok(hidden.w.roll, "Pat is sent the roll");
    assert.deepEqual(hidden.w.roll, res.plain.w.roll);
    assert.deepEqual(x, res.plain.w.dmRoll, "the DM's own event of the roll is the same too");
    // The DM alone is told, only with the creature alive, and only of what the rules give the roll.
    for (const k of Object.keys(NOTES)) assert.equal(hidden.w.toldThen[k] > 0, who === "alive" && c.tell.includes(k), `the DM's note (${k})`);
    assert.deepEqual(told(res.plain), { cover: 0, close: 0, pack: 0 });
  });
}
