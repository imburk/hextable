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
import { twin, twinRun } from "./twin.js";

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
// for its Hide action ("hiding", `hiding` put on by hand once the fight is on); a wolf of its side the DM hid stands beside it at 2,0. Players are sent the same bytes with the ally alive, dead and gone, in both
// cases, and the dice after it are the same. #1492 (DEBT T257): the SRD's Pack Tactics is "an attack roll against a creature", and a wall is none, so the bite has no Pack Tactics with any ally (modifiers.js
// `judge`; packages/rules/test/wall-pack-hidden.test.js holds the control, the same ally seen: one d20), and the DM is told nothing in any case, the hider's included (before #1492 `wallLost` handed its ally back).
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
  assert.deepEqual(told(hidden.w), [], "the DM is told nothing: by the rules an ally gives a bite at a wall nothing (#1492, DEBT T257 (2))");
});

// #1494 (DEBT T256 (1), (2)): a strike at a wall panel (engine/hitspells.js `strikeWall`) reads Unseen Attackers and Targets, and what players are sent of a strike at a panel none of them is sent.
//  (1) An attacker in the dark that cannot see the panel has Disadvantage (rules test: packages/rules/test/wall-unseen.test.js). A light a creature the party does not know of carries would change that, so the roll is read
//      without it, as at a creature (`wallGlow` for an attacker the party knows of, `wallLost`'s `odd` for one it does not): the dice and what players are sent are those of the table with nobody there, and the DM alone is
//      told, with the creature alive or dead (a dead creature's torch still burns) and not with it gone. The `alive` and `dead` twins fail with the read of the light left in (the roll is one d20 against two).
//  (2) The probe: a creature the party sees (a lit archer) strikes a panel in no hex the party is sent, in the dark, and the same with an archer the party does not know of. The two worlds differ in the panel (its
//      Armor Class and Hit Points: struck and destroyed, or missed): the party is sent the same bytes, so is told nothing of the roll, the hit, the damage or the panel's end. The lit archer's twin failed before: players were
//      sent `attack` (hit, crit, mode) and "hits the wall: 7 damage" for a panel they are not sent. The unseen archer's held, as an attack at a creature the party does not know of does (view-events.js drops the event).
const TORCH = { bright: 20, dim: 20 };

// Open grass, a Wall of Stone down x = 20 feet (the panels' Armor Class put down so that any roll but a 1 hits), the level dark, the party with no Darkvision and no light, and Archer, a goblin of the foes at 0,0 with no
// Darkvision. `sight`: "rooms" (the default: every hex of a revealed region is sent) or "light" (a hex is sent once the party has made it out: none of the wall's is).
const fieldU = ({ sight = "rooms", fighter = false } = {}) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["wizard", { q: 0, r: 0 }], ["fighter", { q: 3, r: 0 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -1, r: 1 }]].forEach(([id, to]) => w.must({ type: "place", actor: id, to }));
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  s.entities.wizard.spells.push("wall-of-stone");
  w.must({ type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
  for (const p of s.map.walls) if (Number.isInteger(p.ac)) p.ac = -100;
  PARTY.forEach(([id, to]) => { if (id !== "fighter" || !fighter) w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; Object.assign(s.entities[id], { hp: 300, maxHp: 300 }); });
  s.map.levels[0].light = "dark";
  for (const [id] of PARTY) { s.entities[id].senses = {}; delete s.entities[id].light; }
  Object.assign(s.entities.fighter.attacks.find((x) => x.id === "javelin-thrown"), { bonus: 100, damage: "+7" });
  if (sight === "light") { w.must({ type: "setting", key: "sight", value: "light" }); delete s.map.seen; }
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 0 }, name: "Archer" });
  Object.assign(byName(w, "Archer"), { side: "foe", hp: 500, maxHp: 500, senses: {} });
};
const lurkerU = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const l = byName(w, "Lurker");
  Object.assign(l, { pos: { q: 3, r: 1, z: 0 }, side: "wild", light: TORCH });
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l), "the party does not know of it");
};
const burnU = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };

// ---- (1) a light a creature the party does not know of carries ----
for (const who of WHO) for (const attacker of ["party", "hidden"]) test(`${attacker === "party" ? "the party's fighter" : "the foes' archer the DM hid"}, in the dark, shoots a wall panel, with a torch carried by a creature the DM hid (${who}), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: fieldU({ fighter: attacker === "party" }),
    steps: [
      check,
      (w) => { if (attacker === "hidden") byName(w, "Archer").hidden = true; w.known = !unknown(w.state, attacker === "party" ? w.state.entities.fighter : byName(w, "Archer")); w.lurk = byName(w, "Lurker"); w.dmBefore = events(w, "dm").length; },
      { by: "dm", act: (w) => (attacker === "party" ? { type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "javelin-thrown" } : { type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); },
      check,
    ],
  }, { hide: lurkerU(who), plain: burnU, at: 1 });
  const hidden = res.hidden, plain = res.plain;
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  assert.equal(hidden.w.known, attacker === "party", "whether the party knows of the attacker");
  assert.equal(!!hidden.w.lurk && !hidden.w.lurk.dead, who === "alive");
  const roll = hidden.w.dm.find((e) => e.type === "attack");
  assert.ok(roll && roll.wall && roll.mode === "dis" && roll.rolls.length === 2 && roll.why.includes("target in darkness"), JSON.stringify(roll));
  assert.deepEqual(roll, plain.w.dm.find((e) => e.type === "attack"), "the DM's own event of the roll is the same in both worlds");
  const told = (w) => w.dm.filter((e) => e.type === "manual" && /Lurker/.test(e.text)).map((e) => e.text);
  assert.deepEqual(told(plain.w), []);
  if (who === "nobody") assert.deepEqual(told(hidden.w), []);
  else {
    assert.equal(told(hidden.w).length, 1, JSON.stringify(told(hidden.w)));
    assert.match(told(hidden.w)[0], /with (the light of )?Lurker counted, which the party does not know of\. The engine rolled two d20s/);
  }
});

// ---- (2) a strike at a panel none of the party is sent ----
// The worlds differ in the panel: Armor Class 1 and 1 Hit Point (struck, and destroyed) or Armor Class 100 (missed).
const panelU = (hit) => (w) => { for (const p of w.state.map.walls) if (Number.isInteger(p.ac)) { p.ac = hit ? 1 : 100; if (hit) p.hp = 1; } };
for (const sight of ["lit", "dm"]) test(`${sight === "lit" ? "a lit archer the party sees" : "an archer the party does not know of"} shoots a wall panel in no hex the party is sent: struck and destroyed, or missed, Pat is sent the same`, () => {
  const res = twin({
    players: ["Pat"],
    setup: (w) => { fieldU({ sight: "light" })(w); if (sight === "lit") byName(w, "Archer").light = { bright: 5, dim: 5 }; },
    steps: [
      (w) => { if (sight === "dm") byName(w, "Archer").hidden = true; w.known = !unknown(w.state, byName(w, "Archer")); w.dmBefore = events(w, "dm").length; w.panels = w.state.map.walls.filter((x) => Number.isInteger(x.hp)).length; },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.panelsAfter = w.state.map.walls.filter((x) => Number.isInteger(x.hp)).length; },
    ],
  }, { hide: panelU(true), plain: panelU(false), at: 0 });
  const hidden = res.hidden, plain = res.plain;
  assert.equal(hidden.w.known, sight === "lit", "whether the party knows of the archer");
  const roll = hidden.w.dm.find((e) => e.type === "attack");
  assert.ok(roll && roll.wall && roll.hit === true, "the shot hit the panel in the hidden world");
  assert.equal(plain.w.dm.find((e) => e.type === "attack")?.hit, false, "and missed in the plain one");
  assert.equal(hidden.w.panelsAfter, hidden.w.panels - 1, "the panel was destroyed in the hidden world");
  assert.equal(plain.w.panelsAfter, plain.w.panels);
  assert.deepEqual(events(hidden, "Pat").filter((e) => e.name === "Shortbow" || /hits the wall|Shortbow/.test(e.text ?? "")), [], "Pat is told nothing of the strike");
});

// #1495 (DEBT T258 (2)): what the attack roll of such a strike ends. Pat's cleric cast Sanctuary on the lit archer (a creature that is not the party's, which the party sees); the archer then shoots the panel. `endWards`
// ends the ward for "Archer made an attack roll", and that `effectEnd` named no actor for `unseen` to catch: Pat was sent it, with its words, while the attack itself was dropped. `wallHush` now marks every such event of
// the strike that the roll itself ended or spent `hush`, which view-events.js sends no player: Pat is sent nothing of the roll or of what it ended. What is left is the state: the ward was the party's own, so it is gone
// from `effects` in Pat's view in both worlds (asserted). The worlds differ as #1494's do: the panel is struck and destroyed, or missed. The ward ends in both, so their bytes were the same before too: with the fix out the
// twin fails by its assertion on Pat's stream (no `effectEnd`, no "made an attack roll").
// The control is the same strike at a panel the party is sent (the `rooms` rule), the worlds differing in the panel's Hit Points, which players are never sent: Pat is told the roll and that the ward ended, and why, as ever.
const warded = (sight) => (w) => {
  fieldU({ sight })(w);
  const s = w.state, a = byName(w, "Archer"), c = s.entities.cleric;
  a.light = { bright: 5, dim: 5 };
  if (!c.spells.includes("sanctuary")) c.spells.push("sanctuary");
  Object.assign(c, { slots: { 1: 3 }, slotsMax: { 1: 3 } });
  w.must({ type: "place", actor: "cleric", to: { q: -1, r: 1 } });
  w.must({ type: "cast", actor: "cleric", spell: "sanctuary", slot: 1, target: a.id });
  w.must({ type: "place", actor: "cleric", to: PARTY.find(([id]) => id === "cleric")[1] });
  assert.ok(s.effects.some((fx) => fx.name === "Sanctuary" && fx.source === "cleric"), "the cleric's ward is on the archer");
};
const hpU = (hp) => (w) => { for (const p of w.state.map.walls) if (Number.isInteger(p.hp)) { p.hp = hp; p.maxHp = hp; } };
const wardSent = (world, who) => JSON.stringify(world.raw[who].findLast((m) => m.state).state.effects).includes("Sanctuary");      // in the last full view that player was sent
for (const sent of [false, true]) test(`a lit archer the party sees, warded by the party's Sanctuary, shoots a wall panel ${sent ? "the party is sent: the ward's end is told, and why" : "in no hex the party is sent: struck and destroyed, or missed, Pat is sent no event of it"}`, () => {
  const res = twin({
    players: ["Pat"],
    setup: warded(sent ? "rooms" : "light"),
    steps: [
      (w) => { w.known = !unknown(w.state, byName(w, "Archer")); w.dmBefore = events(w, "dm").length; w.patBefore = events(w, "Pat").length; w.ward = w.state.effects.some((fx) => fx.name === "Sanctuary"); w.patWard = wardSent(w, "Pat"); },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.pat = events(w, "Pat").slice(w.patBefore); w.wardAfter = w.state.effects.some((fx) => fx.name === "Sanctuary"); },
    ],
  }, sent ? { hide: hpU(40), plain: hpU(900), at: 0 } : { hide: panelU(true), plain: panelU(false), at: 0 });
  const hidden = res.hidden, plain = res.plain;
  for (const world of [hidden, plain]) {
    // The hidden case happened: the party sees the archer, the ward stood, the roll was made and the ward ended for it. The DM is sent all of it.
    assert.equal(world.w.known, true, "the party knows of the archer");
    assert.equal(world.w.ward, true); assert.equal(world.w.wardAfter, false, "the ward ended");
    assert.ok(world.w.dm.find((e) => e.type === "attack")?.wall, "the roll was made");
    assert.deepEqual(world.w.dm.filter((e) => e.type === "effectEnd").map((e) => [e.name, e.why]), [["Sanctuary", "Archer made an attack roll"]], "the DM is told the ward ended, and why");
    // The state itself: the party's own ward is gone from the view Pat is sent last.
    assert.equal(world.w.patWard, true, "Pat was sent the ward");
    assert.equal(wardSent(world, "Pat"), false, "and it is gone from Pat's view");
  }
  if (sent) {
    assert.deepEqual(hidden.w.pat.filter((e) => e.type === "effectEnd").map((e) => [e.name, e.why]), [["Sanctuary", "Archer made an attack roll"]], "Pat is told the ward ended, and why");
    assert.ok(hidden.w.pat.some((e) => e.type === "attack" && e.name === "Shortbow"), "and the roll");
    return;
  }
  assert.equal(hidden.w.dm.find((e) => e.type === "attack").hit, true, "the shot hit the panel in the hidden world");
  assert.equal(plain.w.dm.find((e) => e.type === "attack").hit, false, "and missed in the plain one");
  assert.deepEqual(hidden.w.pat, [], "Pat is sent no event of the strike");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("made an attack roll"), "nor its words anywhere, the record included");
});

// #1495 (2), the probe of a Reaction such a strike sets off. A wall is no creature, so none of the SRD's Reactions is set off by a strike at one: nothing is hit, damaged or targeted, no spell is cast and nobody leaves a
// reach. The one question the strike asks is Heroic Inspiration's reroll (rolls.js `inspireReroll`; not a Reaction, but asked as one): the lit archer has it from the DM, with the instruction to ask, so the strike stops
// to ask the DM on every attack roll, hit or miss. Played with the worlds differing in the panel as above, the DM rerolling a die or letting the roll stand: Pat is sent the same bytes, so nothing of the panel is told.
// The question was first told to Pat as a wait (`prompt: { waiting: true }`: view-events.js `perceived` reads who acts, not what is struck; DEBT T259 (2)). Since #1514 the question is marked `hush` where it is asked
// (hitspells.js `strikeWall`: the strike is one players are told nothing of) and `viewPrompt` sends no player a wait for it: Pat's prompt is null, as it is for a question a creature the party does not know of sets off.
for (const take of ["heroic-inspiration:0", null]) test(`a lit archer with Heroic Inspiration (the DM is asked) shoots a wall panel in no hex the party is sent, and ${take ? "rerolls a die" : "lets the roll stand"}: struck and destroyed, or missed, Pat is sent the same`, () => {
  const res = twin({
    players: ["Pat"],
    setup: (w) => { fieldU({ sight: "light" })(w); const a = byName(w, "Archer"); a.light = { bright: 5, dim: 5 }; w.must({ type: "inspire", actor: a.id, on: true }); w.must({ type: "reactions", actor: a.id, set: { "heroic-inspiration": "ask" } }); },
    steps: [
      (w) => { w.known = !unknown(w.state, byName(w, "Archer")); w.dmBefore = events(w, "dm").length; w.patBefore = events(w, "Pat").length; },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.asked = structuredClone(w.state.pending?.ask ?? null); w.say("Pat", { t: "sync" }); w.waits = w.raw.Pat.findLast((m) => m.state).state.prompt; },
      { by: "dm", act: (w) => ({ type: "react", prompt: w.state.pending.n, take }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.pat = events(w, "Pat").slice(w.patBefore); },
    ],
  }, { hide: panelU(true), plain: panelU(false), at: 0 });
  const hidden = res.hidden, plain = res.plain;
  for (const world of [hidden, plain]) {
    assert.equal(world.w.known, true, "the party knows of the archer");
    assert.ok(world.w.asked?.trigger === "reroll" && world.w.asked.roll === "attack", "the strike stopped to ask, hit or miss");
    assert.equal(world.w.waits, null, "Pat is sent no prompt: the question is the DM's alone");
    assert.equal(world.w.asked.hush, true, "the question was marked");
    assert.equal(world.w.state.pending ?? null, null, "the question was answered");
    assert.deepEqual(world.w.pat, [], "Pat is sent no event of the strike");
  }
  assert.equal(hidden.w.dm.find((e) => e.type === "attack").hit, true, "the shot hit the panel in the hidden world");
  assert.equal(plain.w.dm.find((e) => e.type === "attack").hit, false, "and missed in the plain one");
});

// The review of #1495: a panel that falls opens the view. The same warded archer shoots a panel with Armor Class 1 behind which lies a region the party has not seen (the vault): the panel falls, `editMap`'s
// `lookAround` reveals the region, and Pat is sent `region`, as players always were; the ward's end stays the DM's. The worlds differ in the panel's Hit Points (1 or 3: it falls in both), which players are never sent.
// The first version of `wallHush` marked every event of the strike but four types, the `region` among them: the region was revealed in Pat's view with no event (this twin fails there, by its assertion).
const VAULT = ["6,-1", "6,0", "6,1", "6,2", "7,-1", "7,0", "7,1", "7,2"];
const frail = (hp) => (w) => { for (const p of w.state.map.walls) if (Number.isInteger(p.ac)) { p.ac = 1; p.hp = hp; } };
test("a lit archer the party sees, warded by the party's Sanctuary, destroys a wall panel in no hex the party is sent and opens a region to its sight: Pat is sent the region, and nothing of the roll", () => {
  const res = twin({
    players: ["Pat"],
    setup: (w) => { warded("light")(w); w.state.map.regions = [{ id: "vault", name: "The vault", level: w.state.map.levels[0].id, hexes: VAULT, revealed: false }]; },
    steps: [
      (w) => { w.known = !unknown(w.state, byName(w, "Archer")); w.dmBefore = events(w, "dm").length; w.patBefore = events(w, "Pat").length; w.panels = w.state.map.walls.length; w.shut = w.state.map.regions[0].revealed === false; },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.pat = events(w, "Pat").slice(w.patBefore); w.panelsAfter = w.state.map.walls.length; w.open = w.state.map.regions[0].revealed === true; },
    ],
  }, { hide: frail(1), plain: frail(3), at: 0 });
  for (const world of [res.hidden, res.plain]) {
    assert.equal(world.w.known, true, "the party knows of the archer");
    assert.equal(world.w.shut, true, "the wall hides the vault");
    assert.equal(world.w.panelsAfter, world.w.panels - 1, "the panel fell");
    assert.equal(world.w.open, true, "and the party sees into the vault");
    assert.deepEqual(world.w.dm.filter((e) => e.type === "effectEnd").map((e) => [e.name, e.why]), [["Sanctuary", "Archer made an attack roll"]], "the DM is told the ward ended, and why");
    assert.deepEqual(world.w.pat, [{ type: "region", region: "vault", name: "The vault" }], "Pat is sent the region, and no other event");
    assert.ok(!JSON.stringify(world.raw.Pat).includes("made an attack roll"), "nor the roll's words anywhere");
  }
});

// #1514 (DEBT T259 (2)), against the table where the strike was never made. Pat is compared with a world in which the DM never has the archer shoot: where the strike is made the DM is asked (the archer's Heroic Inspiration, to
// ask), answers (rerolling a die or leaving the roll), and the panel is struck and destroyed or missed; where it is not, the DM makes two changes in its place that tell players nothing (`reactions`, set to what it is), one
// where the question is asked and one where it is answered. Pat is sent the same bytes in both, message for message: while the DM is asked, the update of the action that waits is the same (empty) as the other's, with no
// `waiting` prompt (this twin fails with `hush` out: the prompt is then `{ waiting: true }`), and what the DM answers, and how the roll fell, is told to nobody. Nothing differs that players are sent; what differs is the DM's
// own stream, and the state players are not sent (the archer's Heroic Inspiration, spent on a reroll; the panel).
for (const [panel, hit] of [["struck and destroyed", true], ["missed", false]]) for (const take of ["heroic-inspiration:0", null]) test(`a lit archer with Heroic Inspiration (the DM is asked) shoots a wall panel in no hex the party is sent, ${panel}, the DM ${take ? "rerolling a die" : "letting the roll stand"}: Pat is sent the same as at the table where it was never made`, () => {
  const strike = (w) => w.variant === "hidden";
  const quiet = (w) => ({ type: "reactions", actor: byName(w, "Archer").id, set: { "heroic-inspiration": "ask" } });
  const res = twin({
    players: ["Pat"],
    setup: (w) => { fieldU({ sight: "light" })(w); const a = byName(w, "Archer"); a.light = { bright: 5, dim: 5 }; w.must({ type: "inspire", actor: a.id, on: true }); w.must({ type: "reactions", actor: a.id, set: { "heroic-inspiration": "ask" } }); },
    steps: [
      (w) => { w.known = !unknown(w.state, byName(w, "Archer")); w.dmBefore = events(w, "dm").length; w.patBefore = events(w, "Pat").length; },
      { by: "dm", act: (w) => (strike(w) ? { type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" } : quiet(w)) },
      (w) => { w.asked = structuredClone(w.state.pending?.ask ?? null); w.say("Pat", { t: "sync" }); w.waits = w.raw.Pat.findLast((m) => m.state).state.prompt; },
      { by: "dm", act: (w) => (strike(w) ? { type: "react", prompt: w.state.pending.n, take } : quiet(w)) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.pat = events(w, "Pat").slice(w.patBefore); },
    ],
  }, { hide: panelU(hit), plain: () => {}, at: 0 });
  const struck = res.hidden, never = res.plain;
  assert.equal(struck.w.known, true, "the party knows of the archer");
  assert.ok(struck.w.asked?.trigger === "reroll" && struck.w.asked.roll === "attack" && struck.w.asked.hush === true, "the strike stopped to ask the DM, and marked the question");
  assert.equal(never.w.asked, null, "the other table never asked");
  for (const world of [struck, never]) {
    assert.equal(world.w.waits, null, "Pat is sent no prompt");
    assert.equal(world.w.state.pending ?? null, null);
    assert.deepEqual(world.w.pat, [], "Pat is sent no event");
  }
  assert.equal(struck.w.dm.find((e) => e.type === "attack").hit, hit, "the shot hit the panel, or missed it");
});

// #2314 (docs/specs/prompts.md, "What each viewer is sent", point 2; stage P1): the Bardic die's own question at such a strike. A strike is one players are told nothing of only where the striker is not of the party
// (hitspells.js `wallHushed`), and the die's question is put only to a creature a player runs: so the case is a creature Sam runs that is not of the party (lit, so the party knows of it), holding a Bardic
// Inspiration die. It shoots a wall panel in no hex the party is sent and misses, and the strike stops to ask Sam about the die. As Heroic Inspiration's question there (#1514), the question is marked `hush`
// (rolls.js `rescue`, handed it by `strikeWall`): Pat, who is not asked, is sent no `waiting` prompt and the same bytes as at a table where the strike was never made (this twin fails with `hush` not handed
// on: Pat's prompt is then `{ waiting: true }`). Sam is asked, so Sam is not compared: what Sam learns is that Sam's own creature rolled.
// Where Sam rolls the die the twin finds a leak that is not the question's: the die's effect leaves the list of effects Pat is sent, in the struck world only. It is marked `todo` (DEBT T531 (9)); the same is true
// of the die rolled by instruction (`always`) at such a strike, before #2314.
for (const take of ["bardic-die", null]) test(`a creature Sam runs, not of the party, with a Bardic die shoots a wall panel in no hex the party is sent and misses, Sam ${take ? "rolling the die" : "letting the roll stand"}: Pat is sent the same as with no strike`, { todo: take ? "DEBT T531 (9): the die rolled at a strike players are told nothing of leaves the effects Pat is sent (the Bardic Inspiration on a creature the party knows of ends), so Pat can tell the roll was made" : false }, () => {
  const strike = (w) => w.variant === "hidden";
  const quiet = (w) => ({ type: "reactions", actor: "rogue", set: { "bardic-die": "ask" } });
  const bard = { name: "Zaa", class: "bard", level: 8, subclass: "lore", abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
    skills: ["performance", "persuasion", "insight", "history", "arcana", "deception"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery"] };
  const res = twinRun({
    players: ["Pat", "Sam"],
    setup: (w) => {
      w.must({ type: "setSheet", sheet: bard });
      fieldU({ sight: "light" })(w);
      Object.assign(w.state.entities.rogue, { owner: w.ids.Sam, ownerName: "Sam", side: "foe", light: { bright: 5, dim: 5 } });
      delete w.state.entities[byName(w, "Archer").id];      // the rogue stands where the archer of the twins above stands
      w.must({ type: "place", actor: "rogue", to: { q: 0, r: 0 } });
      w.must({ type: "feature", actor: byName(w, "Zaa").id, feature: "bardic-inspiration", target: "rogue" });
      w.must(quiet(w));
    },
    steps: [
      (w) => { w.known = !unknown(w.state, w.state.entities.rogue); w.dmBefore = events(w, "dm").length; w.patBefore = events(w, "Pat").length; },
      { by: "dm", act: (w) => (strike(w) ? { type: "hitWall", actor: "rogue", at: { x: 20, y: 1 }, attack: "shortbow" } : quiet(w)) },
      (w) => { w.asked = structuredClone(w.state.pending?.ask ?? null); w.say("Pat", { t: "sync" }); w.waits = w.raw.Pat.findLast((m) => m.state).state.prompt; },
      { by: "dm", act: (w) => (strike(w) ? { type: "react", prompt: w.state.pending.n, take } : quiet(w)) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.pat = events(w, "Pat").slice(w.patBefore); },
    ],
  }, { hide: panelU(false), plain: () => {}, at: 0 });
  const struck = res.hidden, never = res.plain;
  assert.deepEqual(res.diffs.filter((d) => d.who === "Pat"), [], "Pat was sent the same bytes in both worlds");
  assert.ok(res.diffs.some((d) => d.who === "Sam"), "Sam, who was asked, was not");
  assert.equal(struck.w.known, true, "the party knows of the creature");
  assert.ok(struck.w.asked?.trigger === "reroll" && struck.w.asked.roll === "attack" && struck.w.asked.hush === true, "the strike stopped to ask about the die, and marked the question");
  assert.deepEqual(struck.w.asked.options.map((o) => o.reaction), ["bardic-die"]);
  assert.ok(Number.isInteger(struck.w.asked.rolled) && Number.isInteger(struck.w.asked.total), "with the roll and its total");
  assert.equal(never.w.asked, null, "the other table never asked");
  for (const world of [struck, never]) {
    assert.equal(world.w.waits, null, "Pat is sent no prompt");
    assert.equal(world.w.state.pending ?? null, null);
    assert.deepEqual(world.w.pat, [], "Pat is sent no event");
  }
  assert.equal(!!struck.w.dm.find((e) => e.type === "attack").rescued, !!take, "the die was rolled, or kept");
});
