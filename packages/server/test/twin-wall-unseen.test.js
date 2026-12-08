// #1494 (DEBT T256 (1), (2)): a strike at a wall panel (engine/hitspells.js `strikeWall`) reads Unseen Attackers and Targets, and what players are sent of a strike at a panel none of them is sent.
//  (1) An attacker in the dark that cannot see the panel has Disadvantage (rules test: packages/rules/test/wall-unseen.test.js). A light a creature the party does not know of carries would change that, so the roll is read
//      without it, as at a creature (`wallGlow` for an attacker the party knows of, `wallLost`'s `odd` for one it does not): the dice and what players are sent are those of the table with nobody there, and the DM alone is
//      told, with the creature alive or dead (a dead creature's torch still burns) and not with it gone. The `alive` and `dead` twins fail with the read of the light left in (the roll is one d20 against two).
//  (2) The probe: a creature the party sees (a lit archer) strikes a panel in no hex the party is sent, in the dark, and the same with an archer the party does not know of. The two worlds differ in the panel (its
//      Armor Class and Hit Points: struck and destroyed, or missed): the party is sent the same bytes, so is told nothing of the roll, the hit, the damage or the panel's end. The lit archer's twin failed before: players were
//      sent `attack` (hit, crit, mode) and "hits the wall: 7 damage" for a panel they are not sent. The unseen archer's held, as an attack at a creature the party does not know of does (view-events.js drops the event).
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };
const TORCH = { bright: 20, dim: 20 };
const WHO = ["alive", "dead", "nobody"];
const PARTY = [["wizard", { q: -6, r: -2 }], ["fighter", { q: -6, r: 0 }], ["rogue", { q: -6, r: 2 }], ["cleric", { q: -6, r: 4 }]];
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };

// Open grass, a Wall of Stone down x = 20 feet (the panels' Armor Class put down so that any roll but a 1 hits), the level dark, the party with no Darkvision and no light, and Archer, a goblin of the foes at 0,0 with no
// Darkvision. `sight`: "rooms" (the default: every hex of a revealed region is sent) or "light" (a hex is sent once the party has made it out: none of the wall's is).
const field = ({ sight = "rooms", fighter = false } = {}) => (w) => {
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
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const l = byName(w, "Lurker");
  Object.assign(l, { pos: { q: 3, r: 1, z: 0 }, side: "wild", light: TORCH });
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };

// ---- (1) a light a creature the party does not know of carries ----
for (const who of WHO) for (const attacker of ["party", "hidden"]) test(`${attacker === "party" ? "the party's fighter" : "the foes' archer the DM hid"}, in the dark, shoots a wall panel, with a torch carried by a creature the DM hid (${who}), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field({ fighter: attacker === "party" }),
    steps: [
      check,
      (w) => { if (attacker === "hidden") byName(w, "Archer").hidden = true; w.known = !unknown(w.state, attacker === "party" ? w.state.entities.fighter : byName(w, "Archer")); w.lurk = byName(w, "Lurker"); w.dmBefore = events(w, "dm").length; },
      { by: "dm", act: (w) => (attacker === "party" ? { type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "javelin-thrown" } : { type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); },
      check,
    ],
  }, { hide: lurker(who), plain: burn, at: 1 });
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
const panel = (hit) => (w) => { for (const p of w.state.map.walls) if (Number.isInteger(p.ac)) { p.ac = hit ? 1 : 100; if (hit) p.hp = 1; } };
for (const sight of ["lit", "dm"]) test(`${sight === "lit" ? "a lit archer the party sees" : "an archer the party does not know of"} shoots a wall panel in no hex the party is sent: struck and destroyed, or missed, Pat is sent the same`, () => {
  const res = twin({
    players: ["Pat"],
    setup: (w) => { field({ sight: "light" })(w); if (sight === "lit") byName(w, "Archer").light = { bright: 5, dim: 5 }; },
    steps: [
      (w) => { if (sight === "dm") byName(w, "Archer").hidden = true; w.known = !unknown(w.state, byName(w, "Archer")); w.dmBefore = events(w, "dm").length; w.panels = w.state.map.walls.filter((x) => Number.isInteger(x.hp)).length; },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.panelsAfter = w.state.map.walls.filter((x) => Number.isInteger(x.hp)).length; },
    ],
  }, { hide: panel(true), plain: panel(false), at: 0 });
  const hidden = res.hidden, plain = res.plain;
  assert.equal(hidden.w.known, sight === "lit", "whether the party knows of the archer");
  const roll = hidden.w.dm.find((e) => e.type === "attack");
  assert.ok(roll && roll.wall && roll.hit === true, "the shot hit the panel in the hidden world");
  assert.equal(plain.w.dm.find((e) => e.type === "attack")?.hit, false, "and missed in the plain one");
  assert.equal(hidden.w.panelsAfter, hidden.w.panels - 1, "the panel was destroyed in the hidden world");
  assert.equal(plain.w.panelsAfter, plain.w.panels);
  assert.deepEqual(events(hidden, "Pat").filter((e) => e.name === "Shortbow" || /hits the wall|Shortbow/.test(e.text ?? "")), [], "Pat is told nothing of the strike");
});
