// Hands as play state (docs/specs/hands.md, stage R10a, #1987): `e.hands` (the weapons in a creature's hands), `defaultHands`, `handsUsed`, `heldRefusal` and `readyBy` (pure; nothing is refused for them yet),
// the `wield` action (free outside a fight; in one the turn's free object interaction, then the Utilize action; the DM's `free`), `wieldCost`, the `hands` event as players are told it, the undo label,
// what a remake keeps, and the migration of a saved game. The twin (a creature the party does not know of) is in server/test/twin-worlds.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { typed } from "./fixtures/typed.js";
import { apply, current, makeEntity, wieldCost } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { migrate, VERSION } from "../src/migrate.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { copiesOf, defaultHands, handsFull, handsUsed, heldLight, heldRefusal, readyBy } from "../src/weapons.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const refusedClean = (s, action, ctx, re) => {
  const was = JSON.stringify(s), r = apply(s, action, ctx);
  assert.equal(r.ok, false, `${action.type} was refused`);
  assert.match(r.error, re);
  assert.equal(JSON.stringify(s), was, `${action.type} refused and changed nothing, byte for byte`);
};
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const sheetOf = (more) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons: ["longsword", "javelin"], ...more });
const built = (s, id, sheet, pos, owner) => {
  s.entities[id] = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { ...pos, z: 0 }, owner, ownerName: owner });
  s.entities[id].sheet = structuredClone(sheet);
  return s.entities[id];
};
// Brenna ("hero", Pat's, a longsword and javelins, no Shield unless asked), the goblin m1 three hexes off, the starters kept away.
function field(more = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  s.settings.autoEngage = false;
  built(s, "hero", sheetOf(more), { q: 0, r: 0 }, "pat");
  ok(apply(s, { type: "place", actor: "m1", to: { q: 3, r: 0 } }, DM));
  return s;
}
const fight = (s, who = "hero") => {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM));
  for (let i = 0; i < 20 && current(s) !== who; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), who);
};

test("default hands for each pregen: the first weapon of its sheet; with a Shield, one", () => {
  const s = newGame(5);
  assert.deepEqual(["fighter", "rogue", "cleric", "wizard"].map((id) => s.entities[id].hands), [["longsword"], ["shortsword"], ["mace"], ["dagger"]]);
  assert.equal(s.entities.fighter.shield, true);
  assert.equal(handsUsed(s, s.entities.fighter), 2, "a weapon and a Shield fill both hands");
  assert.equal(handsUsed(s, s.entities.rogue), 1);
  assert.equal(s.entities.m1.hands, undefined, "a monster has none");
});

test("default hands: two Light weapons with no Shield, one with; a magic weapon before the plain ones; none for no weapon; a hand-typed character has none", () => {
  const made = (sheet) => derive(sheet).record;
  assert.deepEqual(defaultHands(made(sheetOf({ weapons: ["dagger", "shortsword", "longbow"] }))), ["dagger", "shortsword"]);
  assert.deepEqual(defaultHands(made(sheetOf({ weapons: ["dagger", "dagger"] }))), ["dagger", "dagger"], "a weapon listed twice is two copies");
  assert.deepEqual(defaultHands(made(sheetOf({ weapons: ["dagger", "shortsword"], shield: true }))), ["dagger"]);
  assert.deepEqual(defaultHands(made(sheetOf({ weapons: ["longsword", "dagger"] }))), ["longsword"], "the first is not Light");
  assert.deepEqual(defaultHands(made(sheetOf({ weapons: ["dagger", "dart"] }))), ["dagger"], "a thrown Light weapon is not a Melee one: a Dart is Ranged");
  const wand = made(sheetOf({ weapons: ["dagger"], items: [{ id: "i1", item: "weapon-plus-1", base: "greatsword", equipped: true }] }));
  assert.ok(wand.attacks.some((a) => a.id === "item-i1"));
  assert.deepEqual(defaultHands(wand), ["item-i1"], "the magic weapon first");
  assert.deepEqual(defaultHands(made(sheetOf({ weapons: [] }))), []);
  const s = newGame(5);
  assert.equal(typed(s, "rogue").hands, undefined, "typed in by hand: no hands");
  assert.deepEqual(defaultHands({ attacks: [], shield: true }), []);
});

test("wield outside a fight costs nothing; one weapon each action; a hand must be free to draw", () => {
  const s = field();
  const hero = s.entities.hero;
  assert.deepEqual(hero.hands, ["longsword"]);
  assert.deepEqual(wieldCost(s, hero), { why: "", time: null });
  let r = ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, { ...PAT }));
  assert.deepEqual(r.events, [{ type: "hands", id: "hero", hands: [], stowed: "longsword", by: "free" }]);
  assert.deepEqual(hero.hands, []);
  r = ok(apply(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT));
  assert.deepEqual(r.events, [{ type: "hands", id: "hero", hands: ["javelin"], drew: "javelin", by: "free" }]);
  ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  assert.deepEqual(hero.hands, ["javelin", "longsword"]);
  assert.equal(handsUsed(s, hero), 2);
  refusedClean(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT, /already holds Javelin/);
  hero.sheet.weapons.push("longsword");
});

test("a Shield takes a hand: with one a hand is not free for a second weapon", () => {
  const s = field({ shield: true });
  const hero = s.entities.hero;
  assert.deepEqual(hero.hands, ["longsword"]);
  assert.equal(handsUsed(s, hero), 2);
  refusedClean(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT, /no hand free for Javelin/);
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  ok(apply(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT));
  assert.deepEqual(hero.hands, ["javelin"]);
});

test("in a fight: the first change is the turn's free interaction, the next takes the Utilize action, then nothing", () => {
  const s = field();
  fight(s);
  const hero = s.entities.hero;
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "free" });
  let r = ok(apply(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT));
  assert.equal(r.events[0].by, "free");
  assert.equal(s.encounter.flags.interact, true);
  assert.equal(s.encounter.budget.action, 1, "the free interaction costs no action");
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "action" });
  r = ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  assert.equal(r.events[0].by, "utilize");
  assert.equal(s.encounter.budget.action, 0, "the Utilize action");
  assert.deepEqual(hero.hands, ["javelin"]);
  assert.match(wieldCost(s, hero).why, /already handled one thing this turn and used an action/);
  refusedClean(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT, /already handled one thing this turn/);
  // The interaction is one for every kind of handling: a pass or a drop took it, and so does a wield.
  ok(apply(s, { type: "endTurn", actor: "hero" }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "free" }, "a new turn, a new interaction");
});

test("in a fight, not on its turn: refused; the DM's `free` is for nothing at any time", () => {
  const s = field();
  fight(s);
  ok(apply(s, { type: "endTurn", actor: "hero" }, DM));
  assert.notEqual(current(s), "hero");
  assert.match(wieldCost(s, s.entities.hero).why, /isn't Brenna's turn/);
  refusedClean(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT, /isn't Brenna's turn/);
  refusedClean(s, { type: "wield", actor: "hero", draw: "javelin", free: true }, PAT, /Only the DM/);
  const budget = JSON.stringify(s.encounter);
  const r = ok(apply(s, { type: "wield", actor: "hero", draw: "javelin", free: true }, DM));
  assert.deepEqual(r.events, [{ type: "hands", id: "hero", hands: ["longsword", "javelin"], drew: "javelin", by: "dm" }]);
  assert.equal(JSON.stringify(s.encounter), budget, "it cost the fight nothing");
});

test("a creature that is down or can't act holds what it holds; the DM may still change it", () => {
  const s = field();
  Object.assign(s.entities.hero, { hp: 0 });
  refusedClean(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT, /is down/);
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword", free: true }, DM));
  assert.deepEqual(s.entities.hero.hands, []);
});

test("wield refusals change nothing", () => {
  const s = field();
  const no = (action, re, ctx = PAT) => refusedClean(s, action, ctx, re);
  no({ type: "wield", actor: "hero" }, /one weapon to draw or stow/);
  no({ type: "wield", actor: "hero", draw: "javelin", stow: "longsword" }, /one weapon to draw or stow/);
  no({ type: "wield", actor: "hero", draw: 5 }, /by its key/);
  no({ type: "wield", actor: "hero", draw: "" }, /by its key/);
  no({ type: "wield", actor: "hero", draw: "javelin", free: "yes" }, /true or false/, DM);
  no({ type: "wield", actor: "hero", draw: "greataxe" }, /no such weapon/);
  no({ type: "wield", actor: "hero", draw: "javelin-thrown" }, /no such weapon/);
  no({ type: "wield", actor: "hero", draw: "__proto__" }, /no such weapon/);
  no({ type: "wield", actor: "hero", draw: "longsword" }, /already holds Longsword/);
  no({ type: "wield", actor: "hero", stow: "javelin" }, /is not holding Javelin/);
  no({ type: "wield", actor: "hero", stow: "javelin" }, /not|control|belong|yours|player/i, SAM);
  no({ type: "wield", actor: "nobody", stow: "javelin" }, /./);
  no({ type: "wield", actor: "m1", draw: "javelin" }, /no hands the engine keeps/, DM);
  no({ type: "wield", actor: "hero", draw: "javelin", free: true }, /Only the DM/);
  const s2 = newGame(5);
  typed(s2, "rogue");
  no2(s2, { type: "wield", actor: "rogue", draw: "shortsword" }, /no hands the engine keeps/);
  function no2(st, action, re) { refusedClean(st, action, DM, re); }
});

test("copies: a weapon the sheet lists twice can be held twice, and no more", () => {
  const s = field({ weapons: ["dagger", "dagger"] });
  const hero = s.entities.hero;
  assert.equal(copiesOf(hero, "dagger"), 2);
  assert.deepEqual(hero.hands, ["dagger", "dagger"]);
  ok(apply(s, { type: "wield", actor: "hero", stow: "dagger" }, PAT));
  assert.deepEqual(hero.hands, ["dagger"]);
  ok(apply(s, { type: "wield", actor: "hero", draw: "dagger" }, PAT));
  refusedClean(s, { type: "wield", actor: "hero", draw: "dagger" }, PAT, /already holds Dagger/);
});

test("heldRefusal and readyBy: the rules of Decision 2, asked of the hands, nothing refused by them yet", () => {
  const s = field({ weapons: ["longsword", "greatsword", "longbow", "shortbow", "javelin", "handaxe"] });
  const hero = s.entities.hero, atk = (id) => hero.attacks.find((a) => a.id === id);
  assert.deepEqual(hero.hands, ["longsword"]);
  assert.equal(heldRefusal(s, hero, atk("longsword")), "");
  assert.match(heldRefusal(s, hero, atk("greatsword")), /Greatsword is not in hand\. Draw it first\./);
  assert.deepEqual(readyBy(s, hero, atk("longsword")), null, "allowed already");
  assert.deepEqual(readyBy(s, hero, atk("handaxe")), { draw: "handaxe" });
  hero.hands = ["longsword", "handaxe"];
  assert.deepEqual(readyBy(s, hero, atk("greatsword")), null, "both hands are in use: one change does not do it");
  // Two-Handed: the only thing in use.
  hero.hands = ["greatsword", "longsword"];
  assert.match(heldRefusal(s, hero, atk("greatsword")), /needs both hands/);
  assert.deepEqual(readyBy(s, hero, atk("greatsword")), { stow: "longsword" });
  hero.hands = ["greatsword"];
  assert.equal(heldRefusal(s, hero, atk("greatsword")), "");
  // Versatile in two hands needs the hand free; Thrown is drawn as part of the throw.
  hero.hands = ["longsword", "handaxe"];
  assert.match(heldRefusal(s, hero, atk("longsword-two-handed")), /needs both hands/);
  assert.deepEqual(readyBy(s, hero, atk("longsword-two-handed")), { stow: "handaxe" });
  assert.match(heldRefusal(s, hero, atk("javelin-thrown")), /no hand free to throw/);
  hero.hands = ["longsword"];
  assert.equal(heldRefusal(s, hero, atk("javelin-thrown")), "", "a hand is free to draw it");
  // Ammunition in one hand: the longbow is Two-Handed (held alone); a Light crossbow's like.
  hero.hands = ["longbow", "longsword"];
  assert.match(heldRefusal(s, hero, atk("longbow")), /needs both hands/);
  assert.deepEqual(readyBy(s, hero, atk("longbow")), { stow: "longsword" });
  // A Shield and a held creature are not something one change can put away.
  hero.shield = true; hero.hands = ["longsword"];
  assert.deepEqual(readyBy(s, hero, atk("greatsword")), null, "stowing the sword frees a hand, but a Shield remains: Two-Handed is still refused");
  assert.deepEqual(readyBy(s, hero, atk("handaxe")), null, "no hand is free to draw it");
  // An attack that names no weapon, or a creature with no hands, is held to nothing.
  assert.equal(heldRefusal(s, hero, atk("unarmed-strike")), "");
  assert.equal(heldRefusal(s, s.entities.m1, s.entities.m1.attacks[0]), "");
  assert.equal(readyBy(s, s.entities.m1, s.entities.m1.attacks[0]), null);
});

// Stage R10d (#1993) made this a table rule, `weaponsInHand`, off by default: the first half is R10a's test as it was, the second turns the rule on. The rest is in hands-attack.test.js.
test("nothing is refused for hands by default: an attack with a weapon not in hand still goes; with the table rule on it is refused until drawn", () => {
  const s = field();
  const hero = s.entities.hero;
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  assert.deepEqual(hero.hands, []);
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT));
  const t = field();
  ok(apply(t, { type: "setting", key: "weaponsInHand", value: "on" }, DM));
  ok(apply(t, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  ok(apply(t, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  refusedClean(t, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT, /^Longsword is not in hand\. Draw it first\.$/);
  ok(apply(t, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  ok(apply(t, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT));
});

test("what players are told: the party's own creature, in full; a creature they see, only that it did; the undo label", () => {
  const s = field();
  const mate = built(s, "mate", sheetOf({ name: "Tavin", weapons: ["dagger"] }), { q: -1, r: 0 }, "sam");
  const r = ok(apply(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT));
  const told = (ctx) => viewEvents(r.events, s, ctx);
  assert.deepEqual(told(PAT), [{ type: "hands", id: "hero", hands: ["longsword", "javelin"], drew: "javelin", by: "free" }]);
  assert.deepEqual(told(SAM), [{ type: "hands", id: "hero", hands: ["longsword", "javelin"], drew: "javelin", by: "free" }], "the whole party is the party's");
  // A foe built from a sheet that the party sees.
  const foe = built(s, "bandit", sheetOf({ name: "Marl", weapons: ["shortsword", "shortbow"] }), { q: 2, r: 1 }, null);
  foe.side = "foe";
  const r2 = ok(apply(s, { type: "wield", actor: "bandit", stow: "shortsword", free: true }, DM));
  assert.deepEqual(viewEvents(r2.events, s, PAT), [{ type: "hands", id: "bandit", stowed: true }], "what it did, not which weapon or what it still holds");
  assert.equal(mate.hands[0], "dagger");
  // Undo and its label.
  const h = createHistory();
  const a = { type: "wield", actor: "hero", stow: "javelin" }, before = mark(s), was = JSON.stringify(s);
  const res = ok(apply(s, a, DM));
  const step = describeStep(a, res.events, before, s);
  assert.equal(step.label, "Brenna stowed a weapon");
  h.record(before, s, step);
  const after = JSON.stringify(s);
  h.undo(s);
  assert.equal(JSON.stringify(s), was, "undone");
  h.redo(s);
  assert.equal(JSON.stringify(s), after, "redone");
  const a2 = { type: "wield", actor: "hero", draw: "javelin" }, b2 = mark(s), r3 = ok(apply(s, a2, DM));
  assert.equal(describeStep(a2, r3.events, b2, s).label, "Brenna drew a weapon");
});

test("a party creature's hands are sent to players, as the state keeps them", () => {
  const s = field();
  assert.deepEqual(view(s, PAT).entities.hero.hands, ["longsword"]);
  assert.equal(view(s, PAT).entities.m1.hands, undefined);
});

test("a remake keeps what is held: a weapon the record no longer has goes, a Shield donned trims, an edit with the DM's own record keeps them", () => {
  const s = field();
  const hero = s.entities.hero;
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  ok(apply(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT));
  ok(apply(s, { type: "refresh", actor: "hero" }, DM));
  assert.deepEqual(s.entities.hero.hands, ["javelin"], "made again from its sheet, it still holds the javelin");
  // The longsword leaves the sheet: it was not held. Then the javelin does: nothing is held.
  ok(apply(s, { type: "setSheet", actor: "hero", sheet: sheetOf({ weapons: ["javelin", "dagger"] }) }, DM));
  assert.deepEqual(s.entities.hero.hands, ["javelin"]);
  ok(apply(s, { type: "setSheet", actor: "hero", sheet: sheetOf({ weapons: ["dagger"] }) }, DM));
  assert.deepEqual(s.entities.hero.hands, [], "a weapon its record no longer has is not held");
  // Two weapons held, and now a Shield: only what the hands can hold stays.
  ok(apply(s, { type: "setSheet", actor: "hero", sheet: sheetOf({ weapons: ["dagger", "shortsword"] }) }, DM));
  ok(apply(s, { type: "wield", actor: "hero", draw: "dagger" }, DM));
  ok(apply(s, { type: "wield", actor: "hero", draw: "shortsword" }, DM));
  assert.deepEqual(s.entities.hero.hands, ["dagger", "shortsword"]);
  ok(apply(s, { type: "setSheet", actor: "hero", sheet: sheetOf({ weapons: ["dagger", "shortsword"], shield: true }) }, DM));
  assert.deepEqual(s.entities.hero.hands, ["dagger"]);
  // A sheet with no weapon holds nothing, and says so (an empty list, not none).
  const t = newGame(5);
  ok(apply(t, { type: "setSheet", sheet: sheetOf({ name: "Bare", weapons: [] }) }, DM));
  const bare = Object.values(t.entities).find((e) => e.name === "Bare");
  assert.deepEqual(bare.hands, []);
  // The DM types a record for a creature made from a sheet: it has no sheet then, but it is remade as a refresh remakes it (refresh.test.js holds the two to one list of fields), so what it held it still holds.
  const u = newGame(5);
  const was = [...u.entities.rogue.hands];
  const rec = structuredClone(derive(u.entities.rogue.sheet).record);
  ok(apply(u, { type: "editCharacter", actor: "rogue", record: rec }, DM));
  assert.deepEqual(u.entities.rogue.hands, was);
  assert.equal(u.entities.rogue.sheet, undefined);
  // A record that names no weapon holds nothing and leaves the field out, as a new creature's does.
  const bareRec = { ...rec, attacks: [] };
  ok(apply(u, { type: "editCharacter", actor: "rogue", record: bareRec }, DM));
  assert.equal(u.entities.rogue.hands, undefined);
});

test("a save and a load give the same creature: one with a sheet set by hand, of either kind, holding a weapon or none", () => {
  for (const kind of ["pc", "npc"]) for (const weapons of [["mace"], []]) {
    const s = newGame(5), sheet = sheetOf({ name: "Mara", weapons });
    s.entities.x = makeEntity(derive(sheet).record, { id: "x", kind, side: kind === "pc" ? "party" : "foe", pos: { ...s.entities.m1.pos, q: s.entities.m1.pos.q + 4 } });
    s.entities.x.sheet = structuredClone(sheet);
    assert.deepEqual(s.entities.x.hands, kind === "pc" && weapons.length ? ["mace"] : undefined, `${kind} with ${weapons.length} weapons`);
    assert.equal(JSON.stringify(migrate(JSON.parse(JSON.stringify(s)))), JSON.stringify(s), `${kind} with ${weapons.length} weapons: loaded as it was saved`);
  }
});

test("saved games: a creature with a sheet and no hands gets its default hands; nothing else changes; running it again changes nothing", () => {
  const s = newGame(5);
  const want = Object.fromEntries(["fighter", "rogue", "cleric", "wizard"].map((id) => [id, s.entities[id].hands]));
  const old = structuredClone(s);
  for (const e of Object.values(old.entities)) delete e.hands;
  old.entities.cleric.hands = ["mace", "mace", "mace"];                 // a list that is not whole is made again
  old.entities.wizard.hands = ["dagger"];                                // one that is whole is left
  const m = migrate(structuredClone(old));
  assert.deepEqual(Object.fromEntries(["fighter", "rogue", "cleric", "wizard"].map((id) => [id, m.entities[id].hands])), want);
  assert.equal(m.entities.m1.hands, undefined, "a monster has none");
  assert.equal(m.version, VERSION);
  // Everything else is as it was.
  const strip = (st) => { const c = structuredClone(st); for (const e of Object.values(c.entities)) delete e.hands; return JSON.stringify(c); };
  assert.equal(strip(m), strip(old));
  assert.equal(JSON.stringify(migrate(structuredClone(m))), JSON.stringify(m), "again: nothing to do");
  // A hand-typed character (no sheet) has none.
  const t = newGame(5);
  typed(t, "rogue").maxHp += 1;                                          // (a typed starter just as the pack made it is given its sheet, and so its hands: #672)
  assert.equal(migrate(t).entities.rogue.hands, undefined);
  assert.equal(migrate(t).entities.rogue.sheet, undefined);
  // A game saved mid-fight goes on with the first weapon in hand.
  const f = newGame(5);
  ok(apply(f, { type: "startEncounter", center: f.entities.m1.pos, radius: 30 }, DM));
  for (const e of Object.values(f.entities)) delete e.hands;
  const g = migrate(JSON.parse(JSON.stringify(f)));
  assert.deepEqual(g.entities.fighter.hands, ["longsword"]);
});

// #2015 (hands.md, Decision 12): a lit Torch, Lamp or Lantern takes a hand at a table whose rule `weaponsInHand` is on; a light of the DM's radii takes none.
test("a lit torch takes a hand with the rule on, and not with it off; putting it out frees the hand; a light of custom radii takes none", () => {
  const s = field({ shield: true, weapons: ["longsword", "javelin"], gear: ["Torch (PHB)"] });
  const hero = s.entities.hero;
  const atk = (id) => hero.attacks.find((a) => a.id === id);
  assert.equal(handsUsed(s, hero), 2, "weapon and Shield already fill them");
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  assert.equal(handsUsed(s, hero), 1, "a Shield alone");
  ok(apply(s, { type: "setLight", actor: "hero", item: "torch" }, PAT));
  assert.equal(hero.light.item, "torch");
  assert.equal(handsUsed(s, hero), 1, "rule off: the torch takes none");
  ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  ok(apply(s, { type: "setting", key: "weaponsInHand", value: "on" }, DM));
  assert.ok(heldLight(hero));
  assert.equal(handsUsed(s, hero), 2, "Shield and torch");
  refusedClean(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT, /no hand free for Longsword/);
  assert.match(heldRefusal(s, hero, atk("javelin-thrown")), /no hand free to throw Javelin/);
  // Shield off, the torch alone leaves one hand: a weapon may be drawn, a Two-Handed one is not.
  hero.shield = false;
  assert.equal(handsUsed(s, hero), 1);
  ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  assert.equal(handsUsed(s, hero), 2);
  // putting the torch out frees the hand
  hero.shield = true;
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  ok(apply(s, { type: "setLight", actor: "hero", item: null }, PAT));
  assert.equal(handsUsed(s, hero), 1);
  ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  // custom radii (no `item`): no hand
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  ok(apply(s, { type: "setLight", actor: "hero", light: { bright: 20, dim: 20 } }, DM));
  assert.equal(hero.light.item, undefined);
  assert.equal(heldLight(hero), null);
  assert.equal(handsUsed(s, hero), 1);
});

test("a lit torch with a Two-Handed weapon, a loaded Sling and a new grapple (rule on); a monster's light takes nothing", () => {
  const s = field({ weapons: ["greatsword", "sling", "javelin"], gear: ["Torch (PHB)"] });
  ok(apply(s, { type: "setting", key: "weaponsInHand", value: "on" }, DM));
  const hero = s.entities.hero, atk = (id) => hero.attacks.find((a) => a.id === id);
  hero.hands = ["greatsword"];
  assert.equal(heldRefusal(s, hero, atk("greatsword")), "");
  ok(apply(s, { type: "setLight", actor: "hero", item: "torch" }, PAT));
  assert.match(heldRefusal(s, hero, atk("greatsword")), /needs both hands, and Brenna has another hand in use/);
  assert.match(handsFull(s, hero, atk("greatsword")), /needs both hands/);
  assert.deepEqual(readyBy(s, hero, atk("greatsword")), null, "no one change puts the torch away");
  hero.hands = ["sling"];
  assert.match(heldRefusal(s, hero, atk("sling")), /needs a free hand to load it/);
  hero.hands = ["javelin"];
  assert.match(handsFull(s, hero, null, true), /no hand free to grapple: a lit Torch and Javelin take both hands/, "a new grapple: the weapon's hand and the torch's");
  hero.hands = [];
  assert.equal(handsFull(s, hero, null, true), "", "torch alone: a hand is free");
  // a creature that keeps no hands (a monster) holds nothing new
  s.entities.m1.light = { bright: 20, dim: 20, item: "torch" };
  assert.equal(heldLight(s.entities.m1), null);
  assert.equal(handsUsed(s, s.entities.m1), 0);
});

test("a Sling beside a Shield (loadBesideShield off) is refused for the Shield, not for 'not in hand'; the order and the house rule", () => {
  const s = field({ shield: true, weapons: ["longsword", "sling"] });
  ok(apply(s, { type: "setting", key: "weaponsInHand", value: "on" }, DM));
  const hero = s.entities.hero, atk = hero.attacks.find((a) => a.id === "sling");
  assert.deepEqual(hero.hands, ["longsword"]);
  assert.equal(heldRefusal(s, hero, atk), "A Sling needs a hand free of your Shield to load (table rule).");
  assert.deepEqual(readyBy(s, hero, atk), null, "drawing would not help");
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "sling" }, PAT, /^A Sling needs a hand free of your Shield to load \(table rule\)\.$/);
  // a weapon that is not that case keeps its words
  hero.shield = false;
  assert.equal(heldRefusal(s, hero, atk), "Sling is not in hand. Draw it first.");
  hero.shield = true;
  // a Hand Crossbow takes "A"; the house rule on gives the old answer
  ok(apply(s, { type: "setting", key: "loadBesideShield", value: "on" }, DM));
  assert.equal(heldRefusal(s, hero, atk), "Sling is not in hand. Draw it first.");
  // the Shield's Two-Handed sibling is not this case
  const t = field({ shield: true, weapons: ["longsword", "longbow"] });
  ok(apply(t, { type: "setting", key: "weaponsInHand", value: "on" }, DM));
  assert.match(heldRefusal(t, t.entities.hero, t.entities.hero.attacks.find((a) => a.id === "longbow")), /^Longbow is not in hand\. Draw it first\.$/);
});
