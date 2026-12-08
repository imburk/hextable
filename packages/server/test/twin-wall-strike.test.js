// #1487 (DEBT T253 (5)): a strike at a wall by an attacker the party does not know of. `strikeWall` (engine/hitspells.js) asked the real state, so an archer out of the party's sight (in the dark under `light`, or hidden
// by the DM) shooting a Wall of Stone the party sees, with a second creature the party does not know of beside it, drew two d20s (Disadvantage: Ranged Attacks in Close Combat) where the table with nobody there draws
// one: every die after it, and whether the panel was hit, differed. Now the roll is read as at a creature the party knows of (#1483): as if the other such creatures were not there, and the DM alone is told.
// The twin plays the DM's strike (the foes' archer, Archer, at 0,0; the creature at 1,0) through the table server with the second creature alive, dead and gone (put in once the fight is on, so it is not in it; the plain
// world burns its id, DEBT T11), then four turns ended by the DM and Pat's check, so that the dice after it are compared. It asserts the hidden case (by the rules the creature gives the roll Disadvantage, and the archer is
// not known to the party as the roll is made), that the roll is the one of the table with nobody there, and that the DM is told only with the creature alive. The `alive` twins fail with the fix out; `dead` and `nobody` pass then too.
// The rules tests are packages/rules/test/push-ride-hidden.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const PARTY = [["wizard", { q: -6, r: -2 }], ["fighter", { q: -6, r: 0 }], ["rogue", { q: -6, r: 2 }], ["cleric", { q: -6, r: 4 }]];
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
const pass = { by: "dm", allowError: true, act: (w) => (w.state.encounter ? { type: "endTurn", actor: current(w.state) } : { type: "check", actor: "cleric", skill: "athletics" }) };
const turnOf = (name) => (w) => { const id = byName(w, name).id; for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };

// Open grass with a Wall of Stone down x = 20 feet (the panels hit by anything), the party far to the west, the foes' archer at 0,0. `sight`: "dark" (the `light` rule on a map with no light and a party with no
// Darkvision: the party does not see the archer) or "dm" (the DM hid the archer once the fight is on). `monster` and `at`: the attacker (named Archer whatever it is) and where it stands.
const field = (sight, { monster = "goblin-warrior", at = { q: 0, r: 0 } } = {}) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["wizard", { q: 0, r: 0 }], ["fighter", { q: 3, r: 0 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -1, r: 1 }]].forEach(([id, to]) => w.must({ type: "place", actor: id, to }));
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  s.entities.wizard.spells.push("wall-of-stone");
  w.must({ type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
  for (const w_ of s.map.walls) if (Number.isInteger(w_.ac)) w_.ac = -100;                   // every roll but a 1 hits
  PARTY.forEach(([id, to]) => { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; Object.assign(s.entities[id], { hp: 300, maxHp: 300 }); });
  if (sight === "dark") {
    w.must({ type: "setting", key: "sight", value: "light" });
    s.map.levels[0].light = "dark";
    for (const id of PARTY.map(([x]) => x)) { s.entities[id].senses = {}; delete s.entities[id].light; }
  }
  w.must({ type: "spawn", monster, at, name: "Archer" });
  Object.assign(byName(w, "Archer"), { side: "foe", hp: 500, maxHp: 500 });
};
// The second creature, at 1,0 beside the archer, a creature of a third side the DM hid, put in once the fight is on.
const lurker = (who, sight) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const l = byName(w, "Lurker");
  Object.assign(l, { pos: { q: 1, r: 0, z: 0 }, side: "wild" });
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((x) => x.id === l.id), "the party does not know of it, and it is not in the fight");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };

// #1489 (DEBT T255 (4)): "hiding" is an archer the party sees that took the Hide action (its `hiding` put on by hand once the fight is on, as twin-unknown-rolls.test.js does), so the party does not know of it only for its
// hiding. `strikeWall` reads it as one the party does not know of (`wallLurkers` makes no exception for hiding, as resolve.js `lurkersFor` does): played, and it does not differ, since the creature beside it cannot see a
// hider either (the roll is made before the attack ends the hiding: `closeFoes`), so by the rules it gives nothing and the DM is told nothing.
const LABEL = { dark: "in the dark", dm: "the DM hid", hiding: "hiding (the Hide action)" };
for (const sight of ["dark", "dm", "hiding"]) for (const who of WHO) test(`the foes' archer ${LABEL[sight]} shoots a wall panel, with a creature the DM hid beside it (${who}), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field(sight),
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("Archer"),
      (w) => { if (sight === "dm") byName(w, "Archer").hidden = true; if (sight === "hiding") { w.seen = !unknown(w.state, byName(w, "Archer")); byName(w, "Archer").hiding = { dc: 30 }; } },
      (w) => { w.known = !unknown(w.state, byName(w, "Archer")); w.lurk = byName(w, "Lurker"); w.lurkUp = !!w.lurk && !w.lurk.dead && w.lurk.pos.q === 1 && w.lurk.pos.r === 0; w.dmBefore = events(w, "dm").length; w.hpBefore = w.state.map.walls.filter((x) => x.hp !== undefined).map((x) => x.hp); },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.hpAfter = w.state.map.walls.filter((x) => x.hp !== undefined).map((x) => x.hp); },
      pass, pass, pass, pass, check,
    ],
  }, { hide: lurker(who, sight), plain: burn, at: 2 });
  const hidden = res.hidden, plain = res.plain;
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  // The hidden case happened: the party does not know of the archer, and the roll is the one of the table with nobody there: one d20, a normal roll, and a hit on the panel.
  assert.equal(hidden.w.known, false, "the party does not know of the archer");
  const roll = hidden.w.dm.find((e) => e.type === "attack");
  assert.ok(roll && roll.wall && roll.mode === "normal" && roll.rolls.length === 1 && roll.hit, JSON.stringify(roll));
  assert.deepEqual(roll, plain.w.dm.find((e) => e.type === "attack"), "the DM's own event of the roll is the same in both worlds");
  assert.notDeepEqual(hidden.w.hpAfter, hidden.w.hpBefore, "the panel took the hit");
  assert.deepEqual(hidden.w.hpAfter, plain.w.hpAfter);
  // The DM alone is told, with the creature alive: by the rules it gives Disadvantage (Ranged Attacks in Close Combat).
  const told = (w) => w.dm.filter((e) => e.type === "manual" && /Lurker/.test(e.text)).map((e) => e.text);
  assert.deepEqual(told(plain.w), []);
  assert.equal(hidden.w.lurkUp, who === "alive", "the creature stands beside the archer as the roll is made");
  if (sight === "hiding") {
    // The hidden case: the party saw the archer, does not know of it only for its hiding as the roll is made, and the attack ends its hiding (Pat is sent that).
    assert.equal(hidden.w.seen, true, "the party saw the archer before it hid");
    assert.ok(hidden.w.dm.some((e) => e.type === "unhidden" && e.id === byName(hidden.w, "Archer").id), "the attack ends its hiding");
    assert.equal(unknown(hidden.w.state, byName(hidden.w, "Archer")), false, "and the party knows of it after");
    assert.deepEqual(told(hidden.w), [], "a creature that cannot see a hider gives its roll nothing by the rules");
  } else if (who === "alive") {
    assert.equal(told(hidden.w).length, 1, JSON.stringify(told(hidden.w)));
    assert.match(told(hidden.w)[0], /^Archer's Shortbow is a ranged attack roll with Lurker within 5 feet of Archer, which the party does not know of: by the rules that is Disadvantage\./);
  } else assert.deepEqual(told(hidden.w), []);
});

// #1489 (DEBT T255 (3)): a creature the party does not know of that takes a reason away from the strike. The archer, Poisoned, is one the DM hid; a creature of its side the DM hid stands at -1,0 holding an aura (10 feet) that
// makes its allies immune to Poisoned (the shape of Aura of Courage, against Poisoned, as a homebrew feature would give it: no SRD route was found). By the rules the shot is a normal roll; it is rolled as with nobody there,
// with Disadvantage (Poisoned), and the DM alone is now told the mode by the rules. The `alive` twin fails with the note out (its assertion on the DM's note); the bytes players are sent were the same before.
const aura = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const l = byName(w, "Lurker");
  Object.assign(l, { pos: { q: -1, r: 0, z: 0 }, side: "foe", feats: [{ id: "clean-air", name: "Aura of Clean Air", aura: { range: 10, immune: ["poisoned"] } }] });
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((x) => x.id === l.id), "the party does not know of it, and it is not in the fight");
};
for (const who of WHO) test(`the foes' archer the DM hid, Poisoned, shoots a wall panel, with a creature the DM hid holding an aura against Poisoned (${who}), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field("dm"),
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("Archer"),
      (w) => { const a = byName(w, "Archer"); a.hidden = true; a.cond.poisoned = {}; },
      (w) => { w.known = !unknown(w.state, byName(w, "Archer")); w.lurk = byName(w, "Lurker"); w.dmBefore = events(w, "dm").length; },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); },
      pass, pass, pass, pass, check,
    ],
  }, { hide: aura(who), plain: burn, at: 2 });
  const hidden = res.hidden, plain = res.plain;
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  // The hidden case: the party does not know of the archer, the creature holding the aura is up within 10 feet of it, and the roll is the one of the table with nobody there (Disadvantage, Poisoned).
  assert.equal(hidden.w.known, false, "the party does not know of the archer");
  assert.equal(!!hidden.w.lurk && !hidden.w.lurk.dead, who === "alive", "the aura's holder is up");
  const roll = hidden.w.dm.find((e) => e.type === "attack");
  assert.ok(roll && roll.wall && roll.mode === "dis" && roll.rolls.length === 2 && roll.why.includes("attacker poisoned"), JSON.stringify(roll));
  assert.deepEqual(roll, plain.w.dm.find((e) => e.type === "attack"), "the DM's own event of the roll is the same in both worlds");
  const told = (w) => w.dm.filter((e) => e.type === "manual" && /Lurker/.test(e.text)).map((e) => e.text);
  assert.deepEqual(told(plain.w), []);
  if (who === "alive") {
    assert.equal(told(hidden.w).length, 1, JSON.stringify(told(hidden.w)));
    assert.match(told(hidden.w)[0], /^Archer's Shortbow against the wall is a normal roll by the rules, with Lurker counted, which the party does not know of\. The engine rolled two d20s/);
  } else assert.deepEqual(told(hidden.w), []);
});

// #1491 (DEBT T256 (3)), a probe that changed no engine code: Pack Tactics at a wall. The attacker is a wolf of the foes at 3,0 (named Archer, as `field` names it) that the party knows of ("seen"), or knows of but
// for its Hide action ("hiding", `hiding` put on by hand once the fight is on); a wolf of its side the DM hid stands beside it at 2,0. At a wall the engine reads an ally beside the attacker as one beside the
// target (the stand-in stands where the attacker does), so by its own reading the bite has Advantage; packages/rules/test/wall-pack-hidden.test.js holds that control (the same ally, seen: two d20s).
// Players are sent the same bytes with the ally alive, dead and gone, in both cases, and the dice after it are the same. The DM: for the hider he is told (`wallLurkers` reads a hider as one the party does not
// know of, so `wallLost` hands the ally back); for the attacker the party knows of he is told nothing (`strikeWall` asks `modifiers` outside `gathering`). He need not be by the SRD, whose Pack Tactics is "an
// attack roll against a creature": pinned as found, and DEBT T257 has what is not settled.
const packmate = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "wolf", at: AWAY, name: "Lurker", hidden: true });
  const l = byName(w, "Lurker");
  Object.assign(l, { pos: { q: 2, r: 0, z: 0 }, side: "foe" });
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((x) => x.id === l.id), "the party does not know of it, and it is not in the fight");
};
const burnWolf = (w) => { w.must({ type: "spawn", monster: "wolf", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
for (const sight of ["seen", "hiding"]) for (const who of WHO) test(`the foes' wolf the party ${sight === "seen" ? "knows of" : "knows of but for its Hide action"} bites a wall panel, with a wolf of its side the DM hid beside it (${who}; Pack Tactics), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field(sight, { monster: "wolf", at: { q: 3, r: 0 } }),
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("Archer"),
      (w) => { w.seen = !unknown(w.state, byName(w, "Archer")); if (sight === "hiding") byName(w, "Archer").hiding = { dc: 30 }; },
      (w) => {
        const a = byName(w, "Archer");
        w.known = !unknown(w.state, a); w.lurk = byName(w, "Lurker"); w.dmBefore = events(w, "dm").length; w.hpBefore = w.state.map.walls.filter((x) => x.hp !== undefined).map((x) => x.hp);
        w.mate = !!w.lurk && !w.lurk.dead && w.lurk.side === a.side && w.lurk.pos.q === 2 && w.lurk.pos.r === 0 && a.pos.q === 3 && a.pos.r === 0 && unknown(w.state, w.lurk);
      },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "bite" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.hpAfter = w.state.map.walls.filter((x) => x.hp !== undefined).map((x) => x.hp); },
      pass, pass, pass, pass, check,
    ],
  }, { hide: packmate(who), plain: burnWolf, at: 2 });
  const hidden = res.hidden, plain = res.plain;
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  // The hidden case happened: the party saw the wolf (and knows of it as the roll is made, but for a hider), an ally of its side the party does not know of stands beside it, up, as the roll is made, and the
  // roll is the one of the table with nobody there: one d20, a normal roll with no Pack Tactics, and a hit on the panel.
  assert.equal(hidden.w.seen, true, "the party saw the wolf");
  assert.equal(hidden.w.known, sight === "seen", "and knows of it as the roll is made, but for a hider");
  assert.equal(hidden.w.mate, who === "alive", "an ally the party does not know of stands beside the wolf as the roll is made");
  const roll = hidden.w.dm.find((e) => e.type === "attack");
  assert.ok(roll && roll.wall && roll.mode === "normal" && roll.rolls.length === 1 && roll.why.length === 0 && roll.hit, JSON.stringify(roll));
  assert.deepEqual(roll, plain.w.dm.find((e) => e.type === "attack"), "the DM's own event of the roll is the same in both worlds");
  assert.ok(events(hidden, "Pat").some((e) => e.type === "attack" && e.actor === roll.actor && e.name === "Bite" && e.mode === "normal" && e.why.length === 0 && e.hit), "Pat is sent the roll's mode and its reasons");
  assert.notDeepEqual(hidden.w.hpAfter, hidden.w.hpBefore, "the panel took the hit");
  assert.deepEqual(hidden.w.hpAfter, plain.w.hpAfter);
  assert.equal(unknown(hidden.w.state, byName(hidden.w, "Archer")), false, "the party knows of the wolf after the roll");
  if (sight === "hiding") assert.ok(hidden.w.dm.some((e) => e.type === "unhidden" && e.id === byName(hidden.w, "Archer").id), "the attack ends its hiding");
  const told = (w) => w.dm.filter((e) => e.type === "manual" && /Lurker/.test(e.text)).map((e) => e.text);
  assert.deepEqual(told(plain.w), []);
  if (sight === "hiding" && who === "alive") {
    assert.equal(told(hidden.w).length, 1, JSON.stringify(told(hidden.w)));
    assert.match(told(hidden.w)[0], /^Archer's Bite against the wall has Pack Tactics by the rules, because of Lurker, which the party does not know of: Advantage\./);
  } else assert.deepEqual(told(hidden.w), [], "the DM is told nothing (an attacker the party knows of: DEBT T257)");
});
