// #1476 (DEBT T241): twins for what was left unprobed of "a roll is made as if creatures the party does not know of were not there; the DM alone is told". Each plays the real actions through the table server
// with the hidden creature alive, dead and gone (put in once the fight is on, so it is not in it; the plain world burns its id, DEBT T11), then Pat's check, four turns of the brain and Pat's check again, so
// that the dice of later rolls are compared. Each asserts its hidden case (by the rules, every creature counted, as the roll is about to be made) and what the DM is told.
//   (1) a rider and its mount the DM hid on the line of a shot; a rider the DM hid on a mount the party sees (probes);
//   (2) a creature the party saw that took the Hide action, on the line of a shot and beside the shooter (probes); and as the attacker, with a creature the DM hid beside its target (fixed in #1476: it was
//       read as unknown, so the real state held and players were sent `why: ["Pack Tactics", ...]`; the `alive` twins fail with rolls.js `onceRolled` out);
//   (3) Brutal Strike on a throw that such a creature puts in close combat: taken as with nobody there, the DM told it could not have been used (fixed in #1476: the DM was not told, and the roll's note was wrong);
//   (4) Cunning Strike named with Sneak Attack lost to such a creature (the DM's note now says the Cunning Strike is owed too);
//   (5) the rolls of #1470's twins (twin-hidden-loose-ends.test.js: cover on the line, close combat, Pack Tactics through an Opportunity Attack, a Multiattack) on squares and under the `los` and `light`
//       sight rules, where those hold hexes under `rooms` (probes; the `alive` twins fail with their guards out, as there).
// The rules tests are packages/rules/test/roll-loose.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { derive } from "../../rules/src/derive.js";
import { current, makeEntity } from "../../rules/src/engine.js";
import { hostile, living, up } from "../../rules/src/engine/shared.js";
import { incapacitated, judge, realState } from "../../rules/src/modifiers.js";
import { die } from "../../rules/src/rng.js";
import { apart } from "../../rules/src/space.js";
import { canSee, coverOf } from "../../rules/src/sight.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }, { q: -6, r: -2 }];
// An open field with nothing on it but the party (wizard, fighter, rogue, cleric at `party`), all Pat's. A cell one of the party still stands on is tried again once the others have moved.
const field = (w, party, sight = null) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  if (sight) w.must({ type: "setting", key: "sight", value: sight });
  let left = ["wizard", "fighter", "rogue", "cleric"].map((id, i) => [id, party[i]]);
  for (let n = 0; left.length && n < 4; n++) left = left.filter(([id, to]) => w.act("dm", { type: "place", actor: id, to }) !== undefined);
  assert.equal(left.length, 0, "the party is placed");
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat", hp: 300, maxHp: 300 });       // the fight lasts the turns
};
const seen = (w, at, monster = "goblin-warrior", name = "Seen") => { w.must({ type: "spawn", monster, at, name }); Object.assign(byName(w, name), { hp: 500, maxHp: 500 }); return byName(w, name); };
// A character of Pat's, built from a class, put on the table by hand.
const hero = (w, sheet, at) => { w.state.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { ...at, z: 0 } }); Object.assign(w.state.entities.hero, { owner: w.ids.Pat, ownerName: "Pat" }); };
// Creatures the party does not know of: each of `list` ({ name, monster, at, side, more }) is spawned hidden outside the arena and put by hand; `then(w, made)` runs with the ones that are there.
const lurkers = (who, list, then = () => {}) => (w) => {
  const s = w.state, made = [];
  for (const k of list) {
    w.must({ type: "spawn", monster: k.monster ?? "goblin-warrior", at: AWAY, name: k.name, hidden: true });
    const o = byName(w, k.name);
    Object.assign(o, { pos: { ...k.at, z: 0 }, side: k.side ?? "wild" }, k.more ?? {});
    if (who === "dead") { o.hp = 0; o.dead = true; }
    if (who === "nobody") delete s.entities[o.id];
    else { made.push(o); assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight"); }
  }
  if (who === "alive") then(w, made);
};
const burn = (list) => (w) => { for (const k of list) { w.must({ type: "spawn", monster: k.monster ?? "goblin-warrior", at: AWAY, name: k.name, hidden: true }); delete w.state.entities[byName(w, k.name).id]; } };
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
const idOf = (w, who) => (w.state.entities[who] ? who : byName(w, who).id);
const turnOf = (who) => (w) => { const id = idOf(w, who); for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
// By the rules, every living creature counted, as the roll is about to be made.
const closeTo = (s, e, t) => living(s).some((o) => o.id !== t.id && up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");
const cover = (s, from, t) => coverOf(s, from, t, living(s).filter((o) => o.id !== from.id));
const pack = (s, e, t) => realState(() => judge("ally.adjacentToTarget", { attacker: e, target: t }, s));
const flanked = (s, e, t) => living(s).some((o) => o.id !== e.id && up(o) && !incapacitated(o) && hostile(o, t) && apart(s, o, t) <= 1);
// The table's dice are drawn, the same number in both worlds, until the next d20 (and the one after, for `ok`) is as wanted: the hidden creature draws none.
const settle = (w, ok = (d) => d > 1 && d < 20) => { for (let i = 0; i < 2000; i++) { const g = { rng: structuredClone(w.state.rng) }; if (ok(die(g, 20), die(g, 20))) return; die(w.state, 20); } assert.fail("no such dice"); };
const next = (w) => die({ rng: structuredClone(w.state.rng) }, 20);
// The target's Armor Class is put at the roll's total: the cover's 2 would have turned the hit, and a lower second d20 too.
const exact = (w, t, bonus) => { settle(w); t.ac = next(w) + bonus; };

// One case. `c`: { grid, sight, setup(w), hidden: { hide(who), plain }, turn, before, rules(s, w), alive, none, set(w), by, act(w), after, told(notes, who, x), roll(x, dmEvents), names }.
// `names`: the names Pat must never be sent (none for a creature players saw before it hid).
function play(name, c) {
  for (const who of WHO) test(`${name} (${who}), as with none there`, () => {
    const res = twin({
      players: ["Pat"], ...(c.grid ? { grid: c.grid } : {}),
      setup: c.setup,
      steps: [
        check,
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
        ...(c.early ?? []),
        turnOf(c.turn),
        ...(c.before ?? []),
        // What the rules give the roll as it is about to be made, every living creature counted; then the table is set for it.
        (w) => { c.set?.(w); w.byRules = c.rules(w.state, w); w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length; },
        { by: c.by, act: c.act },
        (w) => {
          const mine = events(w, "Pat").slice(w.sentBefore), dm = events(w, "dm").slice(w.dmBefore);
          w.roll = mine.find((e) => e.type === "attack"); w.sent = mine; w.dmEvents = dm; w.dmRoll = dm.find((e) => e.type === "attack");
          w.dmTold = dm.filter((e) => e.type === "manual").map((e) => e.text);
        },
        ...(c.after ?? []),
        check,
        ...turns(4),
        check,
      ],
    }, { hide: c.hidden.hide(who), plain: c.hidden.plain, at: 2 + (c.early?.length ?? 0) });
    const hidden = res.hidden;
    for (const n of c.names) assert.ok(!JSON.stringify(hidden.raw.Pat).includes(n), `Pat is told nothing of ${n}`);
    // The hidden case happened: by the rules, every creature counted, the creature is where it changes the roll (alive), and with it dead or nobody there, nothing is.
    assert.deepEqual(hidden.w.byRules, who === "alive" ? c.alive : c.none, "the hidden case happened");
    assert.deepEqual(res.plain.w.byRules, c.none);
    // The roll, as the DM is sent it and as Pat is: the one of the table with nobody there.
    const x = hidden.w.dmRoll;
    assert.ok(x && c.roll(x, hidden.w.dmEvents), `the roll was made, as with nobody there: ${JSON.stringify(x)}`);
    assert.ok(hidden.w.roll, "Pat is sent the roll");
    assert.deepEqual(hidden.w.roll, res.plain.w.roll);
    assert.deepEqual(x, res.plain.w.dmRoll, "the DM's own event of the roll is the same too");
    assert.equal(hidden.w.sent.some((e) => e.type === "manual"), false, "Pat is sent no note");
    // The DM alone is told, only with the creature alive.
    assert.equal(res.plain.w.dmTold.length, 0, `nothing to tell in the plain world: ${JSON.stringify(res.plain.w.dmTold)}`);
    if (who !== "alive") assert.equal(hidden.w.dmTold.length, 0, `nothing to tell with the creature dead or gone: ${JSON.stringify(hidden.w.dmTold)}`);
    else c.told(hidden.w.dmTold, x);
  });
}
const one = (re) => (notes) => { assert.equal(notes.length, 1, `one note: ${JSON.stringify(notes)}`); assert.match(notes[0], re); };
const none = (notes) => assert.equal(notes.length, 0, `nothing to tell: ${JSON.stringify(notes)}`);
const javelin = { turn: "fighter", by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "javelin-thrown", target: byName(w, "Seen").id }) };
const mounted = (w, made) => { const [m, r] = [made.find((o) => o.name === "Mount") ?? byName(w, "Mount"), made.find((o) => o.name === "Rider")]; r.pos = { ...m.pos }; r.riding = { on: m.id, controlled: false, size: m.size ?? "medium" }; m.rider = r.id; };

// ---------- (1) a rider and a mount in the way of a shot ----------
// Pat's fighter (at 0,0) throws a javelin at a goblin the party sees (at 4,0). On the line at 2,0, a goblin riding a wolf, both hidden by the DM: by the rules Half Cover.
{
  const pair = [{ name: "Mount", monster: "wolf", at: { q: 2, r: 0 } }, { name: "Rider", at: { q: 2, r: 0 } }];
  play("a rider and its mount the DM hid on the line of Pat's javelin", {
    ...javelin, names: ["Mount", "Rider"],
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }); },
    hidden: { hide: (who) => lurkers(who, pair, mounted), plain: burn(pair) },
    rules: (s, w) => cover(s, s.entities.fighter, byName(w, "Seen")), alive: "half", none: "none",
    set: (w) => exact(w, byName(w, "Seen"), 5),
    roll: (x) => x.mode === "normal" && !("cover" in x) && x.hit && x.total === x.ac,
    told: one(/^Seen has Half Cover by the rules: Mount and Rider stand in the way, which the party does not know of\./),
  });
}
// The same line with a wolf the party sees on it (put there by hand once the fight is on, so it takes no turn), and a goblin the DM hid riding it: the wolf gives the cover in every world.
{
  const rider = [{ name: "Rider", at: { q: 2, r: 0 }, side: "foe" }];
  play("a rider the DM hid on a mount the party sees, on the line of Pat's javelin", {
    ...javelin, names: ["Rider"],
    setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }); },
    early: [(w) => { w.must({ type: "spawn", monster: "wolf", at: { q: 2, r: 2 }, name: "Mount" }); byName(w, "Mount").pos = { q: 2, r: 0, z: 0 }; }],
    hidden: { hide: (who) => lurkers(who, rider, mounted), plain: burn(rider) },
    rules: (s, w) => cover(s, s.entities.fighter, byName(w, "Seen")), alive: "half", none: "half",
    set: (w) => exact(w, byName(w, "Seen"), 5),
    roll: (x) => x.mode === "normal" && x.cover === "half" && !x.hit && x.total === x.ac - 2,
    told: none,
  });
}

// ---------- (2) a creature that took the Hide action ----------
// A goblin the party saw (Hider, outside the arena, so it takes no turn) took the Hide action; players are no longer sent it, and cannot know whether it stayed. In the plain world it hides where it was; in the
// hidden world it hides on `at` (alive), lies dead there, or is gone. `at` 2,0: on the line of Pat's javelin; -1,0: beside the fighter.
const hider = (at) => ({
  hide: (who) => (w) => {
    const s = w.state, h = byName(w, "Hider");
    assert.ok(h && !unknown(s, h), "players knew of it before it hid");
    Object.assign(h, { pos: { ...at, z: 0 }, hiding: { dc: 30 } });
    assert.ok(unknown(s, h) && !s.encounter.order.some((x) => x.id === h.id), "hiding, it is not sent, and it is not in the fight");
    if (who === "dead") { h.hp = 0; h.dead = true; }
    if (who === "nobody") delete s.entities[h.id];
  },
  plain: (w) => { const h = byName(w, "Hider"); h.hiding = { dc: 30 }; h.pos = { q: -9, r: 3, z: 0 }; },
});
const hiderSetup = (w) => { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]]); seen(w, { q: 4, r: 0 }); w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 3 }, name: "Hider" }); byName(w, "Hider").side = "wild"; };
play("a creature that took the Hide action on the line of Pat's javelin", {
  ...javelin, names: [], setup: hiderSetup, hidden: hider({ q: 2, r: 0 }),
  rules: (s, w) => cover(s, s.entities.fighter, byName(w, "Seen")), alive: "half", none: "none",
  set: (w) => exact(w, byName(w, "Seen"), 5),
  roll: (x) => x.mode === "normal" && !("cover" in x) && x.hit && x.total === x.ac,
  told: one(/^Seen has Half Cover by the rules: Hider stands in the way, which the party does not know of\./),
});
play("a creature that took the Hide action beside Pat's fighter as it throws", {
  ...javelin, names: [], setup: hiderSetup, hidden: hider({ q: -1, r: 0 }),
  rules: (s, w) => closeTo(s, s.entities.fighter, byName(w, "Seen")), alive: true, none: false,
  set: (w) => exact(w, byName(w, "Seen"), 5),
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && x.hit && x.total === x.ac,
  told: one(/with Hider within 5 feet of Brenna, which the party does not know of: by the rules that is Disadvantage/),
});
// As the attacker: Biter, a wolf the party sees (at 0,0), takes the Hide action (set by hand on its turn, in both worlds) and bites Pat's wizard (at 1,0), with a second wolf the DM hid at 2,0, beside the
// wizard: Pack Tactics by the rules. The bite ends the hiding and Pat is sent the roll with its reasons: `["attacker hidden"]` alone, as with nobody there.
for (const [grid, sight] of [[undefined, "rooms"], [undefined, "los"], [undefined, "light"], ["square", "rooms"], ["square", "los"], ["square", "light"]]) {
  const wolf = [{ name: "Lurker", monster: "wolf", at: { q: 2, r: 0 }, side: "foe" }];
  play(`${grid ?? "hex"}, sight ${sight}: a wolf that took the Hide action bites Pat's wizard, with a second wolf the DM hid beside the wizard`, {
    grid, names: ["Lurker"], turn: "Biter", by: "dm",
    setup(w) { field(w, [{ q: 1, r: 0 }, FAR[0], FAR[1], FAR[2]], sight); seen(w, { q: 0, r: 0 }, "wolf", "Biter"); },
    hidden: { hide: (who) => lurkers(who, wolf), plain: burn(wolf) },
    before: [(w) => { const b = byName(w, "Biter"); b.hiding = { dc: 30 }; assert.ok(unknown(w.state, b)); }],
    rules: (s, w) => pack(s, byName(w, "Biter"), s.entities.wizard), alive: true, none: false,
    set: (w) => settle(w, (d1, d2) => d1 > 1 && d2 > 1),
    act: (w) => ({ type: "act", actor: byName(w, "Biter").id, action: "bite", target: "wizard" }),
    roll: (x, ev) => x.mode === "adv" && x.rolls.length === 2 && JSON.stringify(x.why) === '["attacker hidden"]' && ev.some((y) => y.type === "unhidden"),
    told: none,                                         // by the rules the roll has Advantage too
  });
}

// ---------- (3) Brutal Strike ----------
// Ur, Pat's level 9 Barbarian (at 0,0), takes Reckless Attack and throws a javelin at a goblin the party sees (at 4,0) with Brutal Strike: Hamstring Blow. A creature the DM hid stands behind Ur (at -1,0):
// by the rules the throw is in close combat and has Disadvantage, so Brutal Strike cannot be used on it. A refusal would tell Pat of the creature: the engine takes it as with nobody there, and tells the DM.
const barb = { name: "Ur", class: "barbarian", level: 9, subclass: "berserker", abilities: { str: 18, dex: 14, con: 16, int: 8, wis: 12, cha: 10 }, skills: ["athletics", "survival", "perception"], weapons: ["greataxe", "javelin"] };
const CROWDED = { id: "crowded", name: "Crowded", modifiers: [{ on: "attack.roll", op: "disadvantage", when: ["enemy.adjacent"] }] };
const LONELY = { id: "lonely", name: "Lonely", modifiers: [{ on: "attack.roll", op: "advantage", when: ["enemy.adjacent"] }] };
const brutal = (feat, more = {}) => {
  const lurk = [{ name: "Lurker", at: { q: -1, r: 0 }, more }];
  return {
    names: ["Lurker"], turn: "hero", by: "Pat",
    setup(w) { field(w, FAR); hero(w, barb, { q: 0, r: 0 }); if (feat) w.state.entities.hero.feats.push(structuredClone(feat)); Object.assign(seen(w, { q: 4, r: 0 }), { ac: -40 }); },
    hidden: { hide: (who) => lurkers(who, lurk), plain: burn(lurk) },
    before: [{ by: "Pat", act: { type: "feature", actor: "hero", feature: "reckless-attack" } }],
    set: (w) => settle(w),
    act: (w) => ({ type: "attack", actor: "hero", attack: "javelin-thrown", target: byName(w, "Seen").id, brutal: "hamstring-blow" }),
    roll: (x, ev) => x.mode === "normal" && x.rolls.length === 1 && x.hit && ev.some((y) => y.type === "note" && /Brutal Strike: Hamstring Blow/.test(y.text)),
  };
};
play("Brutal Strike on Pat's barbarian's throw, with a creature the DM hid beside the barbarian", {
  ...brutal(null),
  rules: (s, w) => closeTo(s, s.entities.hero, byName(w, "Seen")), alive: true, none: false,
  told: one(/^Ur's Javelin \(thrown\) against Seen has Disadvantage by the rules \(Ranged Attacks in Close Combat\), because of Lurker, which the party does not know of, so by the rules Brutal Strike cannot be used on it\..*the attack hit, so the DM takes the Brutal Strike damage \(1d10\) off and undoes Hamstring Blow/),
});
play("Brutal Strike on a throw that a creature the DM hid gives a feat's Disadvantage and the close-combat one", {
  ...brutal(CROWDED),
  rules: (s, w) => [closeTo(s, s.entities.hero, byName(w, "Seen")), realState(() => judge("enemy.adjacent", { attacker: s.entities.hero, target: byName(w, "Seen") }, s))], alive: [true, true], none: [false, false],
  told: one(/has Disadvantage by the rules \(Crowded and Ranged Attacks in Close Combat\), because of Lurker, which the party does not know of, so by the rules Brutal Strike cannot be used on it/),
});
// The creature is Blinded, so it does not put the throw in close combat, and gives Ur's feat its Advantage by the rules: forgone with the rest, and nothing to tell.
play("Brutal Strike forgoes an Advantage that a creature the DM hid gives the throw", {
  ...brutal(LONELY, { cond: { blinded: {} } }),
  rules: (s, w) => [closeTo(s, s.entities.hero, byName(w, "Seen")), realState(() => judge("enemy.adjacent", { attacker: s.entities.hero, target: byName(w, "Seen") }, s))], alive: [false, true], none: [false, false],
  told: none,
});

// ---------- (4) Cunning Strike with Sneak Attack lost ----------
// Sly, Pat's level 9 Rogue (at 0,0), shoots a goblin the party sees (at 4,0) and names Cunning Strike: Trip; no ally is beside the goblin. A creature of a third side the DM hid stands beside it at 5,0: by the
// rules an enemy of the target within 5 feet, so Sneak Attack and the Trip. The engine deals none ("No Sneak Attack, so no Cunning Strike"), as with nobody there, and the DM is told both are owed.
{
  const rogue = { name: "Sly", class: "rogue", level: 9, subclass: "thief", abilities: { str: 10, dex: 18, con: 14, int: 12, wis: 12, cha: 10 }, skills: ["stealth", "perception", "acrobatics", "deception"], expertise: ["stealth", "perception", "acrobatics", "deception"], weapons: ["rapier", "shortbow", "club"] };
  const lurk = [{ name: "Lurker", at: { q: 5, r: 0 } }];
  play("Cunning Strike on Pat's rogue's shot, with a creature the DM hid beside the target", {
    names: ["Lurker"], turn: "hero", by: "Pat",
    setup(w) { field(w, FAR); hero(w, rogue, { q: 0, r: 0 }); Object.assign(seen(w, { q: 4, r: 0 }), { ac: -40 }); },
    hidden: { hide: (who) => lurkers(who, lurk), plain: burn(lurk) },
    rules: (s, w) => flanked(s, s.entities.hero, byName(w, "Seen")), alive: true, none: false,
    set: (w) => settle(w),
    act: (w) => ({ type: "attack", actor: "hero", attack: "shortbow", target: byName(w, "Seen").id, cunning: ["trip"] }),
    roll: (x, ev) => x.mode === "normal" && x.hit && ev.some((y) => y.type === "note" && y.text === "No Sneak Attack, so no Cunning Strike") && !ev.some((y) => y.type === "cond" && y.cond === "prone"),
    told: one(/by the rules it deals Sneak Attack damage \(5d6\) because Lurker is within 5 feet of Seen.*Sly named Cunning Strike \(Trip\), which the engine did not apply: by the rules it costs 1 of those dice, so the DM rolls 4d6/),
  });
}

// ---------- (5) #1470's rolls on squares, and under `los` and `light` ----------
for (const [grid, sight] of [[undefined, "los"], [undefined, "light"], ["square", "rooms"], ["square", "los"], ["square", "light"]]) {
  const tag = `${grid ?? "hex"}, sight ${sight}`;
  // Cover: a creature the DM hid on the line of Pat's javelin.
  {
    const lurk = [{ name: "Lurker", at: { q: 2, r: 0 }, side: "foe" }];
    play(`${tag}: Pat's fighter throws a javelin at a goblin the party sees, with a creature the DM hid on the line`, {
      ...javelin, grid, names: ["Lurker"],
      setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]], sight); seen(w, { q: 4, r: 0 }); },
      hidden: { hide: (who) => lurkers(who, lurk), plain: burn(lurk) },
      rules: (s, w) => [cover(s, s.entities.fighter, byName(w, "Seen")), closeTo(s, s.entities.fighter, byName(w, "Seen"))], alive: ["half", false], none: ["none", false],
      set: (w) => exact(w, byName(w, "Seen"), 5),
      roll: (x) => x.mode === "normal" && !("cover" in x) && x.hit && x.total === x.ac,
      told: one(/^Seen has Half Cover by the rules: Lurker stands in the way/),
    });
  }
  // Close combat: a creature of a third side the DM hid behind the fighter.
  {
    const lurk = [{ name: "Lurker", at: { q: -1, r: 0 } }];
    play(`${tag}: Pat's fighter throws a javelin at a goblin the party sees, with a creature the DM hid beside the fighter`, {
      ...javelin, grid, names: ["Lurker"],
      setup(w) { field(w, [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]], sight); seen(w, { q: 4, r: 0 }); },
      hidden: { hide: (who) => lurkers(who, lurk), plain: burn(lurk) },
      rules: (s, w) => [cover(s, s.entities.fighter, byName(w, "Seen")), closeTo(s, s.entities.fighter, byName(w, "Seen"))], alive: ["none", true], none: ["none", false],
      set: (w) => exact(w, byName(w, "Seen"), 5),
      roll: (x) => x.mode === "normal" && x.rolls.length === 1 && !x.why.length && x.hit && x.total === x.ac,
      told: one(/with Lurker within 5 feet of Brenna, which the party does not know of: by the rules that is Disadvantage/),
    });
  }
  // Pack Tactics through an Opportunity Attack: Biter, a wolf the party sees (at 3,0), bites Pat's wizard as it walks from 4,0 to 5,-1, with a second wolf the DM hid at 5,0.
  {
    const lurk = [{ name: "Lurker", monster: "wolf", at: { q: 5, r: 0 }, side: "foe" }];
    play(`${tag}: an Opportunity Attack by a wolf the party sees on Pat's wizard, with a second wolf the DM hid beside the wizard`, {
      grid, names: ["Lurker"], turn: "wizard", by: "Pat",
      setup(w) { field(w, [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], sight); seen(w, { q: 3, r: 0 }, "wolf", "Biter"); },
      hidden: { hide: (who) => lurkers(who, lurk), plain: burn(lurk) },
      rules: (s, w) => pack(s, byName(w, "Biter"), s.entities.wizard), alive: true, none: false,
      set: (w) => { settle(w); w.state.entities.wizard.ac = -40; },
      act: () => ({ type: "move", actor: "wizard", to: { q: 5, r: -1 } }),
      roll: (x) => x.opportunity === true && x.mode === "normal" && x.rolls.length === 1 && x.hit,
      told: one(/has Pack Tactics by the rules, because of Lurker/),
    });
  }
  // A Multiattack: a scout the party sees (at 0,0) shoots Pat's wizard (at 4,0) twice, with a creature of a third side the DM hid at 1,0: on the line, and beside the scout.
  {
    const lurk = [{ name: "Lurker", at: { q: 1, r: 0 } }];
    const shoot = { by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "longbow", target: "wizard" }) };
    play(`${tag}: a scout the party sees shoots Pat's wizard twice (Multiattack), with a creature the DM hid on the line and beside the scout`, {
      grid, names: ["Lurker"], turn: "Seen", ...shoot,
      setup(w) { field(w, [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], sight); seen(w, { q: 0, r: 0 }, "scout"); },
      hidden: { hide: (who) => lurkers(who, lurk), plain: burn(lurk) },
      before: [{ by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "multiattack" }) }],
      rules: (s, w) => [cover(s, byName(w, "Seen"), s.entities.wizard), closeTo(s, byName(w, "Seen"), s.entities.wizard)], alive: ["half", true], none: ["none", false],
      set: (w) => exact(w, w.state.entities.wizard, 4),
      after: [shoot],
      roll: (x) => x.mode === "normal" && x.rolls.length === 1 && !("cover" in x) && x.hit && x.total === x.ac,
      told: (notes) => { assert.ok(notes.some((t) => /Half Cover by the rules: Lurker stands in the way/.test(t)), JSON.stringify(notes)); assert.ok(notes.some((t) => /with Lurker within 5 feet of [^,]*, which the party does not know of: by the rules that is Disadvantage/.test(t)), JSON.stringify(notes)); },
    });
  }
}
