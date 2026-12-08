// #1478 (DEBT T225 (1), T227 (1)(2)): what #1458 and #1461 left unprobed, as twins. The hidden thing is the creature itself, a goblin the DM hid, put in once the fight is on (so it is not in it): alive,
// dead, or nobody (the plain world burns its id, DEBT T11). Rules tests of the same: `packages/rules/test/left-in-space.test.js`.
// (1) A creature the party knows of that a Shove, a spell's push or a frog's drag left in the goblin's space, and then: its own next move (the party's wizard, by Pat; a goblin the party sees, by the brain);
//     Web laid on the space; Fireball laid on it. No difference was found: these pass with and without #1478's changes. Fireball with the goblin alive is no twin after the cast, since an aimed area finds a
//     creature the DM hid wherever it stands (hidden-information.md, section 5; DEBT T240 (1)): every message before the cast is compared, and of the cast every event not about the creature found.
//     The hidden creature's own turn has no twin: one the DM hid takes none, and a twin cannot vary a creature that takes turns (DEBT T240 (2)); the rules test holds it.
// (3) A push asked once. A goblin the party sees pushed into a room not revealed (`rooms`) or out of the light (`light`), past the hidden goblin or onto it: no difference, the push and the check after it are
//     the same bytes, and so are the eight turns the brain then plays. The other way round differed and is fixed: a goblin in the dark that a Merrow the party sees
//     pulls into the light was stopped short by the hidden goblin, and players were sent where (or nothing, where they are sent the pull with nobody there). Those `alive` twins fail with the guard out
//     (`passedOver` asked the whole move, engine/world.js); the others pass then too, as controls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin, twinRun, describe } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
// An open field with nothing on it but the party (wizard Tavin, fighter, rogue, cleric at `party`), all Pat's. `rule`: "rooms" with a room not revealed from column 4 on, or "light" with the level dark and
// nobody seeing in the dark.
const field = (w, party, rule = null) => {
  const s = w.state, lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  PARTY.forEach((id, i) => { w.must({ type: "place", actor: id, to: party[i] }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.wizard.spells.push("thunderwave", "fireball", "web");
  if (rule === "rooms") {
    s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < 4), revealed: true });
    s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= 4), revealed: false });
  }
  if (rule === "light") { s.settings.sight = "light"; lv.light = "dark"; for (const id of PARTY) s.entities[id].senses = {}; }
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
const turnOf = (who) => (w) => { const id = typeof who === "function" ? who(w) : who; for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const track = (name) => (w) => { (w.where ??= []).push(key(byName(w, name).pos)); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const pathOf = (world, id) => events(world, "Pat").filter((e) => e.type === "moved" && e.id === id).flatMap((e) => e.path).map(key);
const told = (world, re) => JSON.stringify(world.raw.dm).match(re)?.length ?? 0;
const SHARED = /(was (pushed|pulled) into|is in) the space where Lurker stands/g;
function untouched(res, who, at) {
  const s = res.hidden.w.state, o = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(o, undefined);
  else assert.ok(o && key(o.pos) === at && (who === "dead" ? o.dead : o.hp === o.maxHp) && unknown(s, o), "the creature is where it was put, untouched and unknown");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  assert.deepEqual(res.hidden.w.where, res.plain.w.where, "the creature that was moved is where it is with no such creature");
  assert.equal(told(res.plain, SHARED), 0);
}

// ---------- (1) what follows a shared space ----------
// The ways a creature the party knows of is left in the goblin's space. `moved`: its name; `at`: the goblin's cell.
const LEFT = {
  // Pat's fighter shoves Pat's wizard from 0,0 to -1,0.
  "a Shove leaves the party's wizard": {
    moved: "Tavin", at: "-1,0", mover: "wizard",
    setup(w) {
      field(w, [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 6, r: 0 }, { q: 6, r: 2 }]);
      w.state.entities.wizard.saveBonus = { str: -40, dex: -40 };
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Foe" });
    },
    turn: () => "fighter", by: "Pat",
    act: () => ({ type: "attack", actor: "fighter", attack: "unarmed-strike", option: "shove", shove: "push", target: "wizard" }),
    // Its own next move: Pat walks the wizard out of the space.
    next: [turnOf("wizard"), { by: "Pat", act: { type: "move", actor: "wizard", to: { q: -3, r: 0 } } }],
    went: (w) => key(w.state.entities.wizard.pos) === "-3,0",
  },
  // Pat's wizard casts Thunderwave at `Seen`, a goblin the party sees at 2,0 that cannot make the save: pushed to 4,0.
  "Thunderwave leaves a goblin the party sees": {
    moved: "Seen", at: "4,0",
    setup(w) {
      field(w, [{ q: 0, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Seen" });
      const g = byName(w, "Seen"); g.hp = g.maxHp = 200; g.saveBonus = { con: -40, dex: -40 };
    },
    turn: () => "wizard", by: "Pat",
    act: () => ({ type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 } }),
    // Its own next move: the brain's, on its turn.
    next: [turnOf((w) => byName(w, "Seen").id), brain],
    went: (w) => key(byName(w, "Seen").pos) !== "4,0",
  },
  // `Frog`, a Giant Frog the party sees, holds the wizard and drags it from 1,0 to -2,0.
  "a frog's drag leaves the party's wizard": {
    moved: "Tavin", at: "-2,0", held: true,
    setup(w) {
      field(w, [{ q: 1, r: 0 }, { q: 5, r: 1 }, { q: 4, r: 3 }, { q: 3, r: 4 }]);
      w.must({ type: "spawn", monster: "giant-frog", at: { q: 0, r: 0 }, name: "Frog" });
      const frog = byName(w, "Frog");
      w.state.entities.wizard.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range: 5 }] };
    },
    turn: (w) => byName(w, "Frog").id, by: "dm",
    act: (w) => ({ type: "move", actor: byName(w, "Frog").id, to: hex("-3,0") }),
    // Its own next move: Pat tries to walk the wizard away (held, its Speed is 0: refused in the same words), then the hold is let go by hand and on its next turn Pat walks it out, to a cell still in the frog's reach (a step out of it draws the bite that holds it again, in every world).
    next: [turnOf("wizard"), { by: "Pat", act: { type: "move", actor: "wizard", to: { q: -2, r: 1 } } },
      (w) => { delete w.state.entities.wizard.cond.grappled; w.must({ type: "endTurn", actor: "wizard" }); }, turnOf("wizard"),
      { by: "Pat", act: { type: "move", actor: "wizard", to: { q: -3, r: 1 } } }],
    went: (w) => key(w.state.entities.wizard.pos) === "-3,1",
  },
};
const opening = (c) => [
  check,
  { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
  turnOf(c.turn),
  { by: c.by, act: c.act },
  track(c.moved),
  (w) => { w.toldThen = told(w, SHARED); },
];
const left = (c, who, res) => {
  assert.equal(res.hidden.w.where[0], c.at, "the hidden case happened: it was left in the goblin's space");
  assert.equal(res.hidden.w.toldThen > 0, who === "alive", "and the DM was told, only with the goblin there alive");
};

for (const [name, c] of Object.entries(LEFT)) for (const who of WHO) {
  test(`${name} in the space of a creature the DM hid (${who}), and it moves out by itself: as with none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup: c.setup,
      steps: [...opening(c), ...c.next, track(c.moved), (w) => { w.went = c.went(w); }, ...turns(8), check],
    }, { hide: lurker(who, hex(c.at)), plain: burn, at: 2 });
    left(c, who, res);
    untouched(res, who, c.at);
    assert.ok(res.hidden.w.went && res.plain.w.went, "it went out of the space");
  });
}

// Web laid on the space (by the wizard; on the frog's table the hold is let go first, in both worlds): it catches nobody as it is laid, and the goblin has no turn to start in it.
const webOn = (c) => [
  (w) => { if (current(w.state) === "wizard") w.must({ type: "endTurn", actor: "wizard" }); },
  turnOf("wizard"),
  (w) => { w.state.entities.wizard.cond = {}; },
];
for (const [name, c] of Object.entries(LEFT)) for (const who of WHO) {
  test(`${name} in the space of a creature the DM hid (${who}), and Web is laid on it: as with none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup: c.setup,
      steps: [...opening(c), ...webOn(c), { by: "Pat", act: { type: "cast", actor: "wizard", spell: "web", hex: hex(c.at), slot: 2 } }, ...turns(8), check],
    }, { hide: lurker(who, hex(c.at)), plain: burn, at: 2 });
    left(c, who, res);
    untouched(res, who, c.at);
    assert.ok(events(res.hidden, "Pat").some((e) => e.type === "cast" && e.spell === "web"), "the Web was laid");
  });
}

// Fireball laid on the space.
const fireball = (c, who) => [{
  players: ["Pat"],
  setup: c.setup,
  steps: [...opening(c), ...webOn(c), (w) => { w.before = w.raw.Pat.length; }, { by: "Pat", act: { type: "cast", actor: "wizard", spell: "fireball", hex: hex(c.at), slot: 3 } }, (w) => { w.then = w.raw.Pat.length; },
    ...(who === "alive" ? [] : [...turns(8), check])],
}, { hide: lurker(who, hex(c.at)), plain: burn, at: 2 }];
for (const [name, c] of Object.entries(LEFT)) for (const who of WHO) {
  if (who !== "alive") test(`${name} in the space of a creature the DM hid (${who}), and Fireball is laid on it: as with none there`, () => {
    const res = twin(...fireball(c, who));
    left(c, who, res);
    assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"));
  });
  else test(`${name} in the space of a creature the DM hid (alive), and Fireball is laid on it: the same bytes up to the cast, the fire where it goes with none there, and then it finds the creature`, () => {
    const res = twinRun(...fireball(c, who));
    left(c, who, res);
    const id = byName(res.hidden.w, "Lurker").id, a = res.plain.streams.Pat, b = res.hidden.streams.Pat, at = res.plain.w.before;
    assert.equal(res.hidden.w.before, at);
    assert.equal(res.diffs.length, 1, "Pat's stream differs once the fire has found the creature");
    assert.ok(res.diffs[0].index >= at, `nothing differs before the cast: ${describe(res.diffs)}`);
    for (let i = 0; i < at; i++) assert.equal(b[i].text, a[i].text);
    const about = (e) => e.id === id || e.target === id;
    const mine = (world) => world.raw.Pat.slice(at, world.w.then).flatMap((m) => m.events ?? []);
    const there = mine(res.hidden), bare = mine(res.plain);
    const rest = there.filter((e) => !about(e)).map((e) => (e.type === "cast" ? { ...e, targets: e.targets.filter((t) => t !== id) } : e));
    assert.ok(bare.some((e) => e.type === "cast" && e.hexes?.length) && bare.some((e) => e.type === "save") && bare.some((e) => e.type === "damage"), "Pat is sent where the fire went, the saves and the damage");
    assert.deepEqual(rest, bare, "the cast's events as Pat is sent them, but for those about the creature found");
    assert.equal(there.filter(about)[0].type, "revealed", "the fire found the creature (the engine's rule for an area)");
  });
}

// ---------- (3) a push asked once ----------
// Pat's wizard at 0,0 casts Thunderwave at `Seen`, a goblin the party sees on the far cell of the cube, 3,0: pushed to 4,0 and 5,0, in the room not revealed or beyond the wizard's light.
for (const rule of ["rooms", "light"]) for (const at of ["4,0", "5,0"]) for (const who of WHO) {
  test(`a goblin the party sees is pushed ${rule === "rooms" ? "into a room not revealed" : "out of the light"}, a creature the DM hid at ${at} (${who}): as with none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) {
        field(w, [{ q: 0, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }], rule);
        if (rule === "light") w.state.entities.wizard.light = { bright: 15, dim: 0 };
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
        const g = byName(w, "Seen"); g.hp = g.maxHp = 200; g.saveBonus = { con: -40 };
        assert.ok(!unknown(w.state, g), "the party knows of the goblin");
      },
      steps: [
        check,
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
        turnOf("wizard"),
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 2, r: 0 } } },
        track("Seen"),
        (w) => { w.toldThen = told(w, SHARED); w.lost = unknown(w.state, byName(w, "Seen")); },
        ...turns(8),
        check,
      ],
    }, { hide: lurker(who, hex(at)), plain: burn, at: 2 });
    untouched(res, who, at);
    assert.equal(res.hidden.w.where[0], "5,0", "the hidden case happened: it was pushed by the creature's cell, the two cells");
    assert.ok(res.hidden.w.lost && res.plain.w.lost, "and the party lost sight of it on the way");
    assert.equal(res.hidden.w.toldThen > 0, who === "alive" && at === "5,0", "the DM is told where it ends in a living creature's space");
  });
}

// The other way round. `Dark`, a goblin in the fight that stands in the dark at 5,0, is harpooned by a Merrow the party sees at 0,0 and pulled 4,0, then 3,0 and 2,0 in the wizard's light.
for (const at of ["3,0", "2,0", "4,0"]) for (const who of WHO) {
  test(`a goblin in the dark is pulled into the light past a creature the DM hid at ${at} (${who}): as with none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) {
        field(w, [{ q: -1, r: 2 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }], "light");
        w.state.entities.wizard.light = { bright: 20, dim: 0 };
        w.must({ type: "spawn", monster: "merrow", at: { q: 0, r: 0 }, name: "Merrow" });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Dark" });
        const d = byName(w, "Dark"); d.ac = 1; d.hp = d.maxHp = 200;
      },
      steps: [
        check,
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
        turnOf((w) => byName(w, "Merrow").id),
        (w) => { assert.ok(unknown(w.state, byName(w, "Dark")) && !unknown(w.state, byName(w, "Merrow")), "the party sees the Merrow, and not the goblin in the dark"); },
        { by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Merrow").id, action: "harpoon-thrown", target: byName(w, "Dark").id }) },
        track("Dark"),
        (w) => { w.toldThen = told(w, SHARED); },
        ...turns(8),
        check,
      ],
    }, { hide: lurker(who, hex(at)), plain: burn, at: 2 });
    untouched(res, who, at);
    assert.equal(res.hidden.w.where[0], "2,0", "the hidden case happened: it was pulled by the creature's cell into the light");
    assert.ok(pathOf(res.hidden, byName(res.hidden.w, "Dark").id).includes("2,0"), "and Pat was sent it");
    assert.equal(res.hidden.w.toldThen > 0, who === "alive" && at === "2,0", "the DM is told where it ends in a living creature's space");
  });
}
