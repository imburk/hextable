// #1461 (DEBT T223, T224): a push or a pull of a creature the party knows of passes over a creature the party does not know of, whoever makes it (the lead's ruling: what decides it is the creature that
// is moved; #1456 for a walk, #1458 for a drag). Before, `forcedStep` counted every creature but for a drag's pull, so a goblin the party sees, pushed by Thunderwave onto the cell where a creature the DM hid
// stands, was turned aside or stopped short with it alive and went on with it dead or gone, and players were sent where it went; so for a Shove of the party's own wizard and a Merrow's harpoon.
// Each twin plays a real action (the party's spell, the party's Shove, a monster's pull) with the hidden goblin on the path (alive, dead, or nobody: put in by the DM, hidden, once the fight is on, so it is not
// in it; the plain world burns its id, DEBT T11), then eight turns played by the brain, and Pat's check last, so that the order of the fight and the dice after are compared too. Each asserts its hidden case
// happened (the moved creature went by the goblin's cell, or ended in it), that it ends where it does with nobody there, and the DM's note only with the goblin alive. The `alive` ones fail with the guard out
// (engine/resolve.js `push` asking the creature it moves, `passedOver`, world.js); the `dead` and `nobody` ones pass then too, as controls. No `todo` twin.
// The party's own drag is not here: it is made on what the party knows, so with the creature alive the walk finds it and players are told (#474, the lead's amended ruling; rules tests `grapple-drag.test.js` and
// `push-hidden.test.js`). That is an honest find, not a leak, and a twin compares worlds that should send the same bytes. A Shove or a spell the party casts is a forced move like any other and stays in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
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
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.wizard.spells.push("thunderwave");
};
// The creature the party does not know of, on `at`.
const lurker = (who, at) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...at, z: 0 };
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
const track = (name) => (w) => { (w.where ??= []).push(key(byName(w, name).pos)); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const pathOf = (world, id) => events(world, "Pat").filter((e) => e.type === "moved" && e.id === id).flatMap((e) => e.path).map(key);
const told = (world, re) => JSON.stringify(world.raw.dm).match(re)?.length ?? 0;
const SHARED = /was (pushed|pulled) into the space where Lurker stands/g;

// The ways a creature is pushed or pulled. `moved`: its name; `at`: the goblin's cell; `ends`: where it ends with nobody there; `shared`: it ends in the goblin's space.
const WAYS = {
  // Pat's wizard casts Thunderwave at `Seen`, a goblin the party sees at 2,0 that cannot make the save: pushed 10 feet, 3,0 then 4,0.
  "Thunderwave pushes a goblin the party sees": {
    moved: "Seen", at: "4,0", ends: "4,0", shared: true,
    setup(w) {
      field(w, [{ q: 0, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Seen" });
      const g = byName(w, "Seen"); g.hp = g.maxHp = 200; g.saveBonus = { con: -40 };
    },
    fight: { center: { q: 0, r: 0 }, radius: 7 }, turn: () => "wizard", by: "Pat",
    act: () => ({ type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 } }),
  },
  // Pat's fighter shoves Pat's wizard, 5 feet from 0,0 to -1,0: the party's own push.
  "a Shove pushes the party's own wizard": {
    moved: "Tavin", at: "-1,0", ends: "-1,0", shared: true,
    setup(w) {
      field(w, [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 6, r: 0 }, { q: 6, r: 2 }]);
      w.state.entities.wizard.saveBonus = { str: -40, dex: -40 };
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Foe" });
    },
    fight: { center: { q: 0, r: 0 }, radius: 7 }, turn: () => "fighter", by: "Pat",
    act: () => ({ type: "attack", actor: "fighter", attack: "unarmed-strike", option: "shove", shove: "push", target: "wizard" }),
  },
  // A Merrow the party sees (Large, at 0,0) throws its harpoon at the wizard at 5,0: pulled 15 feet, 4,0, 3,0, then 2,0. The wizard's AC is put down so that only a 1 on the die misses.
  "a Merrow's harpoon pulls the party's own wizard": {
    moved: "Tavin", at: "2,0", ends: "2,0", shared: true,
    setup(w) {
      field(w, [{ q: 5, r: 0 }, { q: 8, r: 3 }, { q: 8, r: 4 }, { q: 8, r: 5 }]);
      w.state.entities.wizard.ac = 1;
      w.state.settings.creatureCover = "off";                        // a creature on the line of an attack gives half cover, known or not (DEBT T226): the pull's line is the attack's
      w.must({ type: "spawn", monster: "merrow", at: { q: 0, r: 0 }, name: "Merrow" });
    },
    fight: { center: { q: 2, r: 0 }, radius: 7 }, turn: (w) => byName(w, "Merrow").id, by: "dm",
    act: (w) => ({ type: "act", actor: byName(w, "Merrow").id, action: "harpoon-thrown", target: "wizard" }),
  },
  "a Merrow's harpoon pulls the wizard through the goblin's cell": {
    moved: "Tavin", at: "3,0", ends: "2,0", shared: false, same: "a Merrow's harpoon pulls the party's own wizard",
  },
};
for (const [name, base] of Object.entries(WAYS)) {
  const c = { ...WAYS[base.same], ...base };
  for (const who of WHO) test(`${name}, with a creature the DM hid on its way at ${c.at} (${who}), as with none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup: c.setup,
      steps: [
        check,
        { by: "dm", act: { type: "startEncounter", ...c.fight } },
        turnOf(c.turn),
        { by: c.by, act: c.act },
        track(c.moved),
        (w) => { w.toldThen = told(w, SHARED); },
        ...turns(8),
        check,
      ],
    }, { hide: lurker(who, hex(c.at)), plain: burn, at: 2 });
    const hidden = res.hidden, s = hidden.w.state, o = byName(hidden.w, "Lurker");
    if (who === "nobody") assert.equal(o, undefined);
    else assert.ok(o && key(o.pos) === c.at && (who === "dead" ? o.dead : o.hp === o.maxHp), "the creature is where it was put and untouched");
    assert.ok(o === undefined || unknown(s, o), "and the party does not know of it");
    assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
    assert.deepEqual(hidden.w.where, res.plain.w.where, "the creature is where it is with no such creature");
    assert.equal(hidden.w.where[0], c.ends, "it ends where it should");
    const id = byName(hidden.w, c.moved).id;
    assert.ok(pathOf(hidden, id).includes(c.at), "the hidden case happened: it was moved by the goblin's cell");
    assert.equal(hidden.w.toldThen > 0, who === "alive" && c.shared, "the DM is told of a shared space, only where it ends in a living creature's");
    assert.equal(told(res.plain, SHARED), 0);
  });
}
