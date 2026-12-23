// The house rule `loadBesideShield` as the table plays it (#2089; docs/specs/hands.md): with a Shield held, a one-handed Ammunition weapon gives one shot, and loading it again is the creature's
// Action on its turn (`{ type: 'act', action: 'reload' }`). 'off' is the SRD and unchanged.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { attackRefusal, isUnloaded } from "../src/weapons.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const refusedClean = (s, action, ctx, re) => {
  const was = JSON.stringify(s), r = apply(s, action, ctx);
  assert.equal(r.ok, false, `${action.type} was refused`);
  assert.match(r.error, re);
  assert.equal(JSON.stringify(s), was, `${action.type} refused and changed nothing, byte for byte`);
};
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
// Brenna, a Fighter 5 (Extra Attack) with a Sling in hand and a Shield, the goblin m1 beside her with Hit Points to spare.
function field({ weapons = ["sling", "dagger"], shield = true, rule = "on", hands = "on", level = 5, more = {} } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  s.settings.autoEngage = false;
  if (hands !== "off") ok(apply(s, { type: "setting", key: "weaponsInHand", value: hands }, DM));
  if (rule !== "off") ok(apply(s, { type: "setting", key: "loadBesideShield", value: rule }, DM));
  const sheet = { name: "Brenna", class: "fighter", level, subclass: "champion", abilities: A, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons, ...(shield ? { shield: true } : {}), ...more };
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "pat" });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  s.entities.m1.hp = s.entities.m1.maxHp = 500;
  return s;
}
const fight = (s) => {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM));
  turnOf(s);
};
const turnOf = (s) => {
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "hero");
};
const nextTurn = (s) => { ok(apply(s, { type: "endTurn", actor: "hero" }, PAT)); turnOf(s); };
const shot = { type: "attack", actor: "hero", target: "m1", attack: "sling" };
const reload = { type: "act", actor: "hero", action: "reload", weapon: "sling" };
const UNLOADED = /^Sling is not loaded\. With a Shield held, Brenna loads it again with Reload, which takes its Action \(table rule\)\.$/;
const hero = (s) => s.entities.hero;

test("one shot from a load: Extra Attack gives no second, the refusal names Reload, another weapon still takes the attack left", () => {
  const s = field();
  fight(s);
  assert.equal(hero(s).unloaded, undefined, "a fight starts loaded");
  ok(apply(s, shot, PAT));
  assert.deepEqual(hero(s).unloaded, ["sling"]);
  assert.ok(s.encounter.budget.attacks, "Extra Attack left an attack");
  refusedClean(s, shot, PAT, UNLOADED);
  assert.match(attackRefusal(s, hero(s), hero(s).attacks.find((a) => a.id === "sling")), UNLOADED);
  assert.deepEqual(view(s, PAT).entities.hero.unloaded, ["sling"], "her player is told");
  ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "unarmed-strike" }, PAT));
  nextTurn(s);
  refusedClean(s, shot, PAT, UNLOADED);
});

test("Reload takes the Action; the weapon shoots from the next turn, not this one, even with a second action", () => {
  const s = field();
  fight(s);
  refusedClean(s, reload, PAT, /^Sling is already loaded\.$/);
  ok(apply(s, shot, PAT));
  refusedClean(s, reload, PAT, /already used an action/);
  nextTurn(s);
  const r = ok(apply(s, reload, PAT));
  assert.deepEqual(r.events.filter((e) => e.type === "std"), [{ type: "std", id: "hero", action: "Reload" }]);
  assert.equal(s.encounter.budget.action, 0);
  assert.equal(hero(s).unloaded, undefined);
  s.encounter.budget.action = 1;          // Action Surge's second action
  refusedClean(s, shot, PAT, /^Sling was reloaded this turn\. With a Shield held, it shoots again from Brenna's next turn \(table rule\)\.$/);
  nextTurn(s);
  ok(apply(s, shot, PAT));
  assert.deepEqual(hero(s).unloaded, ["sling"]);
});

test("Reload left unnamed loads the unloaded weapon; refusals change nothing", () => {
  const s = field();
  refusedClean(s, reload, PAT, /Outside a fight a weapon reloads freely/);
  fight(s);
  ok(apply(s, shot, PAT));
  nextTurn(s);
  refusedClean(s, { ...reload, weapon: "dagger" }, PAT, /no weapon that needs Reload/);
  refusedClean(s, { ...reload, weapon: 7 }, PAT, /no weapon that needs Reload/);
  refusedClean(s, reload, { role: "player", userId: "sam" }, /isn't yours to control/);
  hero(s).hands = [];
  refusedClean(s, reload, PAT, /^Sling is not in hand\. Draw it first\.$/);
  hero(s).hands = ["sling"];
  ok(apply(s, { type: "act", actor: "hero", action: "reload" }, PAT));
  assert.equal(hero(s).unloaded, undefined);
});

test("no Shield in hand: not affected; a Two-Handed Ammunition weapon: not affected", () => {
  const s = field({ weapons: ["sling"], shield: false });
  fight(s);
  ok(apply(s, shot, PAT));
  ok(apply(s, shot, PAT));
  assert.equal(hero(s).unloaded, undefined);
  nextTurn(s);
  refusedClean(s, reload, PAT, /no weapon that needs Reload/);
  const t = field({ weapons: ["longbow"], shield: false });
  fight(t);
  ok(apply(t, { ...shot, attack: "longbow" }, PAT));
  ok(apply(t, { ...shot, attack: "longbow" }, PAT));
  assert.equal(hero(t).unloaded, undefined);
});

test("out of a fight it reloads freely, and the next fight starts loaded", () => {
  const s = field();
  fight(s);
  ok(apply(s, shot, PAT));
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.equal(hero(s).unloaded, undefined);
  assert.equal(attackRefusal(s, hero(s), hero(s).attacks.find((a) => a.id === "sling")), "");
  fight(s);
  ok(apply(s, shot, PAT));
});

test("a shot that lands before the fight (strikeFirst) leaves it loaded when the fight begins", () => {
  const s = field();
  ok(apply(s, { type: "setting", key: "strikeFirst", value: "all" }, DM));
  ok(apply(s, shot, PAT));
  assert.ok(s.encounter, "the fight began");
  assert.equal(hero(s).unloaded, undefined);
  turnOf(s);
  ok(apply(s, shot, PAT));
});

test("a Hand Crossbow (Loading, Light) is held to it too, its Bonus Action attack with it", () => {
  const s = field({ weapons: ["hand-crossbow"] });
  fight(s);
  ok(apply(s, { ...shot, attack: "hand-crossbow" }, PAT));
  assert.ok(isUnloaded(hero(s), "hand-crossbow"));
  refusedClean(s, { ...shot, attack: "hand-crossbow" }, PAT, /Hand Crossbow is not loaded.*Reload/);
});

test("off (the SRD, the default) is unchanged, and with the weapons in hand rule off nothing is held to a load", () => {
  const off = field({ rule: "off" });
  fight(off);
  refusedClean(off, shot, PAT, /^Sling needs a free hand to load it, and Brenna's other hand is in use\.$/);
  const loose = field({ hands: "off" });
  fight(loose);
  ok(apply(loose, shot, PAT));
  ok(apply(loose, shot, PAT));
  assert.equal(hero(loose).unloaded, undefined);
  // A mark left from before the rule was switched off refuses nothing.
  const s = field();
  fight(s);
  ok(apply(s, shot, PAT));
  ok(apply(s, { type: "setting", key: "loadBesideShield", value: "off" }, DM));
  assert.equal(attackRefusal(s, hero(s), hero(s).attacks.find((a) => a.id === "sling")), "Sling needs a free hand to load it, and Brenna's other hand is in use.");
});

// A character made again in play (engine/sheets.js `carryPlay`) keeps the load: nothing that rebuilds it is a free Reload.
test("dropping a potion does not load the Sling: no second shot this turn or the next", () => {
  const s = field({ more: { items: [{ id: "i1", item: "potion-of-healing" }] } });
  fight(s);
  ok(apply(s, shot, PAT));
  ok(apply(s, { type: "drop", actor: "hero", item: "i1" }, PAT));
  assert.deepEqual(hero(s).unloaded, ["sling"]);
  refusedClean(s, shot, PAT, UNLOADED);
  nextTurn(s);
  refusedClean(s, shot, PAT, UNLOADED);
});

test("putting the Shield away and taking it up again does not load it", () => {
  const s = field();
  fight(s);
  ok(apply(s, shot, PAT));
  nextTurn(s);
  ok(apply(s, { type: "shield", actor: "hero", on: false }, PAT));
  nextTurn(s);
  ok(apply(s, { type: "shield", actor: "hero", on: true }, PAT));
  nextTurn(s);
  refusedClean(s, shot, PAT, UNLOADED);
});

test("True Strike's shot unloads the Sling as an attack's does; with no Shield it does not", () => {
  const more = { feats: [{ id: "magic-initiate", at: "background", list: "wizard", ability: "cha", spells: ["true-strike", "light", "magic-missile"] }] };
  const cast = { type: "cast", actor: "hero", spell: "true-strike", target: "m1", weapon: "sling" };
  const s = field({ more });
  fight(s);
  ok(apply(s, cast, PAT));
  assert.deepEqual(hero(s).unloaded, ["sling"]);
  nextTurn(s);
  refusedClean(s, cast, PAT, /Sling is not loaded/);
  refusedClean(s, shot, PAT, UNLOADED);
  const free = field({ more, shield: false });
  fight(free);
  ok(apply(free, cast, PAT));
  assert.equal(hero(free).unloaded, undefined);
});

test("the undo label says Reload", () => {
  const s = field();
  fight(s);
  ok(apply(s, shot, PAT));
  nextTurn(s);
  const before = mark(s), r = ok(apply(s, reload, PAT));
  assert.equal(describeStep(reload, r.events, before, s).label, "Brenna used Reload");
});
