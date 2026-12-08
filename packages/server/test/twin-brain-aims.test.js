// #1468 (DEBT T219, T234 (2)): what the monster brain (ai.js) aims at, who it targets and who it counts beside it read every creature, so the choice made for a foe the players are sent could tell
// of a creature they do not know of: a red dragon wyrmling breathed elsewhere so as not to catch a goblin the DM hid beside the party, a caster kept Ice Knife off a target with such a goblin
// within 5 feet of it, and a caster with such an enemy beside it chose a spell with no ranged attack roll. Now a foe the party knows of plans as if a creature the party does not know of were not
// there (ai.js `there`, the lead's ruling, as #1456 for its moves); what it then does is applied on the real state as any action is.
// Here the foe's turn is played through `aiStep`, as the DM's auto-play plays it. The hidden thing is the creature (alive, dead, or nobody: put in by the DM, hidden, once the fight is on, so it is
// not in it; the plain world burns its id, DEBT T11). Each body asserts its hidden case (by the rules, every creature counted, the creature is in the area, in the burst, or beside the caster) and
// that the brain chose what it chooses with nobody there.
//   - Closeness: a twin through and through, with Pat's check after it and eight more turns of the brain, so the dice of later rolls are compared.
//   - The burst (Ice Knife): a twin through the cast and the final sync. The burst then catches the hidden creature, which saves unseen: nothing of it is sent, but its save moves the table's
//     seed, so a roll after it differs. That is the engine's (effects.js, the `around` step: DEBT T238), not the brain's: the same twin with Pat's check after it is a `todo`.
//   - The cone (Fire Breath): the breath goes where it goes with nobody there, and then finds the creature the DM hid in it, as any area does (world.js `reveal`): players are told of it from
//     there on, by the rules and not by the brain. So with the creature alive it is not a twin after the breath: Pat is sent the same bytes up to the breath, and of the breath the same events
//     (where it went, each party creature's save and the damage) but for those about the creature found. Dead and nobody are twins, with the check and the brain's turns after.
// With the guard out (ai.js `there` saying yes to every creature) the three `alive` ones fail on the choice itself; the `dead` and `nobody` ones pass then too, as controls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { areaTargets, current, hostile, up } from "../../rules/src/engine.js";
import { apart } from "../../rules/src/space.js";
import { unknown } from "../../rules/src/vision.js";
import { twin, twinRun, describe } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
// An open field with nothing on it but the party (fighter, rogue, cleric, wizard at `party`), all Pat's, with Hit Points to last the turns.
const field = (w, party) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { w.must({ type: "place", actor: id, to: party[i] }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat", hp: 300, maxHp: 300 }); });
};
// Pat's wizard put on the foes' side as a caster the brain plays (a creature with `spells` and no `actions`): it knows `spells` alone and has no weapon.
const caster = (w, spells, slots) => Object.assign(w.state.entities.wizard, { side: "foe", owner: null, ownerName: null, spells, slots, attacks: [], hp: 300, maxHp: 300 });
// The creature the party does not know of at `at`: `monster`, hidden by the DM, on `side` (the foes' own unless given).
const lurker = (who, c) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: c.monster, at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...c.at, z: 0 };
  if (c.side) o.side = c.side;
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (c) => (w) => { w.must({ type: "spawn", monster: c.monster, at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
// One step of the turn in play: the brain's action for a foe (the DM's auto-play sends it), the DM's end of turn for a party creature.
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

const WAYS = {
  // The issue's probe: the wyrmling at 4,0, the party at 2,0, 2,1, 1,1 and 1,0, a goblin of the wyrmling's side hidden at 2,-1. With every creature counted it breathes at 2,1.
  "a red dragon wyrmling the party sees breathes fire, with a goblin the DM hid in the cone": {
    monster: "goblin-warrior", at: { q: 2, r: -1 }, found: true,
    setup(w) { field(w, [{ q: 2, r: 0 }, { q: 1, r: 1 }, { q: 1, r: 0 }, { q: 2, r: 1 }]); w.must({ type: "spawn", monster: "red-dragon-wyrmling", at: { q: 4, r: 0 }, name: "Wing" }); Object.assign(byName(w, "Wing"), { hp: 500, maxHp: 500 }); },
    from: (w) => byName(w, "Wing").id,
    chose: (a) => a.type === "act" && a.action === "fire-breath" && a.hex.q === 2 && a.hex.r === 0,
    // By the rules, every creature counted: the breath as it was aimed catches the creature.
    byRules: (w, a, o) => { const e = byName(w, "Wing"); return areaTargets(w.state, e, e.actions.find((x) => x.id === a.action), a.hex).includes(o); },
  },
  // The foes' caster at 6,0 with Ice Knife alone; the fighter at 2,0 is the nearest it reaches, the rogue further off, and a goblin of the caster's side is hidden within 5 feet of the fighter.
  // With every creature counted it casts at the rogue.
  "a caster the party sees casts Ice Knife, with a goblin the DM hid within 5 feet of its target": {
    monster: "goblin-warrior", at: { q: 2, r: -1 }, unseen: "DEBT T238: the burst round a target (effects.js `around`) makes a creature the DM hid in it save unseen, and its save moves the table's seed",
    setup(w) { field(w, [{ q: 2, r: 0 }, { q: -2, r: 3 }, { q: -3, r: 0 }, { q: 6, r: 0 }]); caster(w, ["ice-knife"], { 1: 4 }); },
    from: () => "wizard",
    chose: (a) => a.type === "cast" && a.spell === "ice-knife" && a.target === "fighter",
    byRules: (w, a, o) => apart(w.state, w.state.entities[a.target], o) <= 1,
  },
  // The foes' caster at 6,0 with Fire Bolt and Acid Splash; the fighter and the rogue stand side by side, so Acid Splash would catch both; a creature of a third side is hidden beside the caster.
  // With every creature counted Fire Bolt has Disadvantage in the brain's sums and it casts Acid Splash.
  "a caster the party sees casts Fire Bolt, with an enemy the DM hid beside it": {
    monster: "goblin-warrior", at: { q: 7, r: 0 }, side: "wild",
    setup(w) { field(w, [{ q: 2, r: 0 }, { q: 2, r: 1 }, { q: -3, r: 0 }, { q: 6, r: 0 }]); caster(w, ["fire-bolt", "acid-splash"], {}); },
    from: () => "wizard",
    chose: (a) => a.type === "cast" && a.spell === "fire-bolt" && a.target === "fighter",
    byRules: (w, a, o) => { const e = w.state.entities.wizard; return up(o) && hostile(o, e) && apart(w.state, o, e) <= 1; },
  },
};
// The script: Pat's check, the fight, the creature put in (`at: 2`), the foe's turn, the brain's action for it (kept as `w.chose`, with what the rules say of the creature just before),
// and with `after` Pat's check and eight more turns of the brain and the check again.
const script = (c, who, after) => [{
  players: ["Pat"],
  setup: c.setup,
  steps: [
    check,
    { by: "dm", act: { type: "startEncounter", center: { q: 3, r: 0 }, radius: 9 } },
    turnOf(c.from),
    (w) => { w.before = w.raw.Pat.length; },
    { by: "dm", act: (w) => { const a = aiStep(w.state, c.from(w)), o = byName(w, "Lurker"); w.chose = a; w.byRules = !!o && !o.dead && c.byRules(w, a, o); return a; } },
    (w) => { w.then = w.raw.Pat.length; },
    ...(after ? [check, ...turns(8), check] : []),
  ],
}, { hide: lurker(who, c), plain: burn(c), at: 2 }];
// What every body holds: the hidden case happened, and the brain chose in the hidden world what it chooses with nobody there.
function happened(c, who, res) {
  const o = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(o, undefined);
  assert.equal(res.hidden.w.byRules, who === "alive", "the hidden case: by the rules, every creature counted, the creature is in the area, in the burst, or beside the caster (only alive)");
  assert.equal(res.plain.w.byRules, false);
  assert.ok(c.chose(res.plain.w.chose), `with nobody there the brain chose ${JSON.stringify(res.plain.w.chose)}`);
  assert.deepEqual(res.hidden.w.chose, res.plain.w.chose, "the brain chose what it chooses with no such creature");
  const sent = events(res.hidden, "Pat").find((e) => (e.type === "act" || e.type === "cast") && e.actor === res.hidden.w.chose.actor);
  assert.ok(sent, "Pat was sent the foe's action");
}
const quiet = (res) => assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");

for (const [name, c] of Object.entries(WAYS)) {
  for (const who of WHO) {
    const strict = who !== "alive" || (!c.found && !c.unseen);
    // A twin with the dice after it compared: every way with the creature dead or gone, and closeness with it alive.
    if (strict) test(`${name} (${who}), as with none there, and the rolls after it`, () => {
      const res = twin(...script(c, who, true));
      happened(c, who, res);
      quiet(res);
    });
    // The burst with the creature alive: a twin through the cast; the creature is caught and saves unseen.
    if (who === "alive" && c.unseen) {
      test(`${name} (${who}), as with none there, through the cast`, () => {
        const res = twin(...script(c, who, false));
        happened(c, who, res);
        quiet(res);
        const o = byName(res.hidden.w, "Lurker");
        assert.ok(o.hidden && unknown(res.hidden.w.state, o), "the creature is still hidden");
        assert.ok(events(res.hidden, "dm").some((e) => e.type === "save" && e.id === o.id), "the burst caught it: it saved, and the DM alone was told");
      });
      test(`${name} (${who}), as with none there, and the rolls after it`, { todo: c.unseen }, () => {
        happened(c, who, twin(...script(c, who, true)));
      });
    }
    // The cone with the creature alive: the breath goes where it goes with nobody there, and finds the creature.
    if (who === "alive" && c.found) test(`${name} (${who}): the same bytes up to the breath, the breath where it goes with none there, and then the fire finds the creature`, () => {
      const res = twinRun(...script(c, who, false));
      happened(c, who, res);
      const id = byName(res.hidden.w, "Lurker").id, a = res.plain.streams.Pat, b = res.hidden.streams.Pat, at = res.plain.w.before;
      assert.equal(res.hidden.w.before, at);
      // Up to the breath: every message the same.
      assert.equal(res.diffs.length, 1, "Pat's stream differs once the fire has found the creature");
      assert.ok(res.diffs[0].index >= at, `nothing differs before the breath: ${describe(res.diffs)}`);
      for (let i = 0; i < at; i++) assert.equal(b[i].text, a[i].text);
      // The breath: where it went and what it did to the party, as with nobody there; what is left over is about the creature found.
      const about = (e) => e.id === id || e.target === id;
      const mine = (world, from, to) => world.raw.Pat.slice(from, to).flatMap((m) => m.events ?? []);
      const there = mine(res.hidden, at, res.hidden.w.then), bare = mine(res.plain, at, res.plain.w.then);
      const rest = there.filter((e) => !about(e)).map((e) => (e.type === "act" ? { ...e, targets: e.targets.filter((t) => t !== id) } : e));
      assert.ok(bare.some((e) => e.type === "act" && e.hexes?.length) && bare.some((e) => e.type === "save") && bare.some((e) => e.type === "damage"), "Pat is sent where the breath went, the saves and the damage");
      assert.deepEqual(rest, bare, "the breath's events as Pat is sent them, but for those about the creature found");
      assert.deepEqual(there.filter(about).map((e) => e.type).slice(0, 2), ["revealed", "save"], "the fire found the creature (the engine's rule for an area), and it saved");
    });
  }
}
