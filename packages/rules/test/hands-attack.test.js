// Hands and attacks (docs/specs/hands.md, stages R10b and R10d, #1993). R10d is the table rule `weaponsInHand`, off by default: `field()` turns it on unless told not to. R10b: the change of weapon an attack of the Attack action carries, before it (`attack.first`) or after it
// (`budget.swap`, which the next `wield` uses), and a thrown weapon leaving the hand. R10d: `handsFull` reads the hands (Decision 2: a weapon must be in hand, two hands, a throw, a hand
// free to load, a grapple and a Shield), the Opportunity Attack takes what is in hand or else the Unarmed Strike, and `equip` points to `wield` for a weapon in a fight.
import assert from "node:assert/strict";
import { test } from "node:test";
import { typed } from "./fixtures/typed.js";
import { apply, current, makeEntity, wieldCost } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { opportunityAttack } from "../src/reactions.js";
import { afterThrow, attackRefusal, handsFull, handsUsed, heldRefusal, inHand, isThrow, loadsBesideShield, readyBy } from "../src/weapons.js";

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
const sheetOf = (more) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons: ["longsword", "javelin"], ...more });
const built = (s, id, sheet, pos, owner) => {
  s.entities[id] = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { ...pos, z: 0 }, owner, ownerName: owner });
  s.entities[id].sheet = structuredClone(sheet);
  return s.entities[id];
};
// Brenna ("hero", Pat's, a Fighter 5 with Extra Attack: a longsword and javelins unless told otherwise), the goblin m1 beside her with Hit Points to spare, the starters kept away.
function field(more = {}, gap = 1, rule = "on") {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  s.settings.autoEngage = false;
  if (rule !== "off") ok(apply(s, { type: "setting", key: "weaponsInHand", value: rule }, DM));          // the table rule that holds attacks to the hands; off by default
  built(s, "hero", sheetOf(more), { q: 0, r: 0 }, "pat");
  ok(apply(s, { type: "place", actor: "m1", to: { q: gap, r: 0 } }, DM));
  s.entities.m1.hp = s.entities.m1.maxHp = 500;
  return s;
}
const fight = (s, who = "hero") => {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM));
  for (let i = 0; i < 20 && current(s) !== who; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), who);
};
const hit = (s, attack, more = {}, ctx = PAT) => apply(s, { type: "attack", actor: "hero", target: "m1", attack, ...more }, ctx);
const handsEv = (r) => r.events.filter((e) => e.type === "hands");
const rec = (e, id) => e.attacks.find((a) => a.id === id);

// ---------- R10d: what an attack needs of the hands (Decision 2) ----------

test("rule 1: a weapon must be in hand to attack with it; the refusal names it and changes nothing", () => {
  const s = field({ weapons: ["longsword", "longbow"] });
  const hero = s.entities.hero;
  assert.deepEqual(hero.hands, ["longsword"]);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "longbow" }, PAT, /^Longbow is not in hand\. Draw it first\.$/);
  fight(s);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "longbow" }, PAT, /^Longbow is not in hand\. Draw it first\.$/);
  ok(hit(s, "longsword"));
  assert.equal(attackRefusal(s, hero, rec(hero, "longbow")), "Longbow is not in hand. Draw it first.");
  assert.equal(attackRefusal(s, hero, rec(hero, "unarmed-strike")), "", "an Unarmed Strike names no weapon");
});

test("rule 2: a Two-Handed weapon and a Versatile weapon's two-handed attack need the weapon to be the only thing in use", () => {
  const s = field({ weapons: ["greatsword", "dagger", "longsword"] });
  const hero = s.entities.hero;
  assert.deepEqual(hero.hands, ["greatsword"]);
  fight(s);
  ok(apply(s, { type: "wield", actor: "hero", draw: "dagger" }, PAT));
  assert.deepEqual(hero.hands, ["greatsword", "dagger"], "holding one costs one hand; only the attack needs two");
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "greatsword" }, PAT, /Greatsword needs both hands, and Brenna has another hand in use/);
  ok(hit(s, "dagger"));
  ok(apply(s, { type: "wield", actor: "hero", stow: "greatsword", free: true }, DM));
  ok(apply(s, { type: "wield", actor: "hero", draw: "longsword", free: true }, DM));
  assert.deepEqual(hero.hands, ["dagger", "longsword"]);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword-two-handed" }, PAT, /Longsword \(two hands\) needs both hands/);
  ok(hit(s, "longsword"), "with one hand it goes");
});

test("rule 2: the Shield refusal that was there before keeps its words, and comes before the hands", () => {
  const s = field({ weapons: ["longsword", "longbow"], shield: true });
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "longbow" }, PAT, /^Longbow is a Two-Handed weapon and needs both hands, and Brenna carries a Shield\. Brenna can put the Shield away first \(Put Shield away; in a fight it takes the Utilize action\)\.$/);
});

test("rule 3: a throw goes with the weapon in hand, or with a hand free to draw it; the weapon is in no hand after, hit or miss", () => {
  // In hand: it leaves the hand.
  const s = field({ weapons: ["javelin", "longsword"] }, 3);
  const hero = s.entities.hero;
  assert.deepEqual(hero.hands, ["javelin"]);
  fight(s);
  let r = ok(hit(s, "javelin-thrown"));
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: [], by: "thrown" }]);
  assert.ok(r.events.findIndex((e) => e.type === "hands") < r.events.findIndex((e) => e.type === "attack"), "it leaves the hand as it is thrown");
  assert.deepEqual(hero.hands, []);
  // Not in hand, a hand free: drawn as part of the throw, so the hands do not change and nothing is said of them.
  r = ok(hit(s, "javelin-thrown"));
  assert.deepEqual(handsEv(r), []);
  assert.deepEqual(hero.hands, []);
  // A weapon in the other hand stays there.
  const t = field({ weapons: ["longsword", "javelin"] }, 3);
  fight(t);
  r = ok(hit(t, "javelin-thrown"));
  assert.deepEqual(t.entities.hero.hands, ["longsword"]);
  assert.deepEqual(handsEv(r), []);
  // No hand free: a longsword and a Shield.
  const u = field({ weapons: ["longsword", "javelin"], shield: true }, 3);
  fight(u);
  refusedClean(u, { type: "attack", actor: "hero", target: "m1", attack: "javelin-thrown" }, PAT, /^Brenna has no hand free to throw Javelin\.$/);
});

test("rule 3: a Dart is a Ranged weapon whose one record is the throw", () => {
  const s = field({ weapons: ["dart", "dagger"] }, 2);
  const hero = s.entities.hero;
  assert.ok(isThrow(rec(hero, "dart")));
  assert.ok(isThrow(rec(hero, "dagger-thrown")));
  assert.ok(!isThrow(rec(hero, "dagger")));
  assert.deepEqual(afterThrow(hero, rec(hero, "dart")), []);
  assert.equal(afterThrow(hero, rec(hero, "dagger-thrown")), null, "not in hand: nothing changes");
  fight(s);
  ok(hit(s, "dart"));
  assert.deepEqual(hero.hands, []);
  ok(hit(s, "dart"), "the next is drawn as part of its throw");
  assert.deepEqual(hero.hands, []);
});

test("rule 4: a one-handed Ammunition weapon needs the other hand free of weapon, Shield and held creature", () => {
  assert.equal(loadsBesideShield(field({}, 2)), false, "question 2 of the spec, as the SRD's words have it: off unless the table's house rule `loadBesideShield` says otherwise");
  const s = field({ weapons: ["sling", "dagger"], shield: true }, 2);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "sling" }, PAT, /^Sling needs a free hand to load it, and Brenna's other hand is in use\.$/);
  ok(apply(s, { type: "shield", actor: "hero", on: false }, PAT));
  fight(s);
  ok(hit(s, "sling"), "with the Shield put away it goes");
  ok(apply(s, { type: "wield", actor: "hero", draw: "dagger", free: true }, DM));
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "sling" }, PAT, /needs a free hand to load it/);
  // A Two-Handed Ammunition weapon is rule 2's.
  const t = field({ weapons: ["longbow"] }, 2);
  fight(t);
  ok(hit(t, "longbow"));
});

test("house rule `loadBesideShield` (#2002): a Sling or Hand Crossbow beside a Shield is refused off, allowed on, with the weapons in hand rule on; a second weapon or a held creature still takes the hand", () => {
  const s = field({ weapons: ["sling", "dagger"], shield: true }, 2);
  const hero = s.entities.hero, rec = (id) => hero.attacks.find((a) => a.id === id);
  assert.equal(s.settings.loadBesideShield, undefined, "a new game does not carry it");
  fight(s);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "sling" }, PAT, /^Sling needs a free hand to load it, and Brenna's other hand is in use\.$/);
  refusedClean(s, { type: "setting", key: "loadBesideShield", value: "on" }, PAT, /Only the DM/);
  refusedClean(s, { type: "setting", key: "loadBesideShield", value: "yes" }, DM, /That setting can be: off, on\./);
  ok(apply(s, { type: "setting", key: "loadBesideShield", value: "on" }, DM));
  assert.equal(loadsBesideShield(s), true);
  assert.equal(handsFull(s, hero, rec("sling")), "");
  ok(hit(s, "sling"));
  // a second weapon in the other hand is still in the way, Shield or not
  hero.shield = false;          // (put away by hand: the shield action would cost the turn's action)
  ok(apply(s, { type: "wield", actor: "hero", draw: "dagger", free: true }, DM));
  assert.match(handsFull(s, hero, rec("sling")), /needs a free hand to load it/);
  // the Shield back on beside the Sling alone (the Sling's hand): allowed with the setting on, refused with it off
  ok(apply(s, { type: "wield", actor: "hero", stow: "dagger", free: true }, DM));
  hero.shield = true;
  assert.equal(handsFull(s, hero, rec("sling")), "");
  ok(apply(s, { type: "setting", key: "loadBesideShield", value: "off" }, DM));
  assert.match(handsFull(s, hero, rec("sling")), /needs a free hand to load it/);
  // the setting means nothing while the weapons in hand are not asked: the rule off, nothing is refused either way
  ok(apply(s, { type: "setting", key: "weaponsInHand", value: "off" }, DM));
  assert.equal(handsFull(s, hero, rec("sling")), "");
  // a creature held with a hand still takes it with the setting on
  const t = field({ weapons: ["sling"], shield: true }, 1);
  ok(apply(t, { type: "setting", key: "loadBesideShield", value: "on" }, DM));
  t.entities.m1.cond = { grappled: { holds: [{ by: "hero", with: "hand" }] } };
  assert.match(handsFull(t, t.entities.hero, t.entities.hero.attacks.find((a) => a.id === "sling")), /needs a free hand to load it/);
});

test("rule 5: a new grapple counts the weapons in hand; the sword is stowed first, with the attack's own change", () => {
  const s = field({ shield: true });
  const hero = s.entities.hero;
  fight(s);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "unarmed-strike", option: "grapple" }, PAT, /^Brenna has no hand free to grapple: a Shield and Longsword take both hands\. Stow Longsword first \(wield\)\.$/);
  assert.match(handsFull(s, hero, rec(hero, "unarmed-strike"), true), /no hand free to grapple/);
  const r = ok(hit(s, "unarmed-strike", { option: "grapple", first: { stow: "longsword" } }));
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: [], stowed: "longsword", by: "attack" }]);
  assert.deepEqual(hero.hands, []);
  // One weapon and no Shield leaves a hand: as before.
  const t = field();
  fight(t);
  ok(hit(t, "unarmed-strike", { option: "grapple" }));
});

test("rule 5: taking up a Shield counts the weapons in hand", () => {
  const s = field({ weapons: ["dagger", "shortsword"], shield: true, shieldStowed: true });
  const hero = s.entities.hero;
  assert.deepEqual(hero.hands, ["dagger", "shortsword"]);
  refusedClean(s, { type: "shield", actor: "hero", on: true }, PAT, /^Brenna has no hand free for a Shield: it is holding Dagger and Shortsword\. Stow a weapon first \(wield\)\.$/);
  ok(apply(s, { type: "wield", actor: "hero", stow: "shortsword" }, PAT));
  ok(apply(s, { type: "shield", actor: "hero", on: true }, PAT));
  assert.deepEqual(s.entities.hero.hands, ["dagger"]);
  assert.equal(handsUsed(s, s.entities.hero), 2);
});

test("monsters and hand-typed creatures are held to nothing new", () => {
  const s = newGame(5);
  ok(apply(s, { type: "setting", key: "weaponsInHand", value: "on" }, DM));
  assert.match(attackRefusal(s, s.entities.rogue, rec(s.entities.rogue, "shortbow")), /Shortbow is not in hand/, "the rule is on: a starter is held to it");
  const m = s.entities.m1;
  assert.equal(inHand(m), null);
  for (const a of m.attacks ?? []) assert.equal(attackRefusal(s, m, a), "");
  const t = typed(s, "rogue");
  assert.equal(t.hands, undefined);
  for (const a of t.attacks) assert.equal(attackRefusal(s, t, a), "", `${a.id}: a hand-typed creature keeps no hands`);
});

test("the Opportunity Attack takes what is in hand, else the Unarmed Strike", () => {
  const s = field({ weapons: ["longsword", "longbow"] });
  const hero = s.entities.hero;
  assert.equal(opportunityAttack(hero, s).id, "longsword");
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  assert.equal(opportunityAttack(hero, s).id, "unarmed-strike", "nothing in hand");
  ok(apply(s, { type: "wield", actor: "hero", draw: "longbow" }, PAT));
  assert.equal(opportunityAttack(hero, s).id, "unarmed-strike", "a bow in hand is no melee weapon");
  // Played: the goblin walks away from the fighter, who holds a bow.
  fight(s, "m1");
  let r = ok(apply(s, { type: "move", actor: "m1", to: { q: 3, r: 0 } }, DM));
  assert.equal(r.events.find((e) => e.type === "attack" && e.actor === "hero")?.name, "Unarmed Strike");
  assert.equal(s.encounter.budget.swap, undefined, "a Reaction's attack carries no change of weapon");
  // And with the sword in hand.
  const t = field({ weapons: ["longsword", "longbow"] });
  fight(t, "m1");
  r = ok(apply(t, { type: "move", actor: "m1", to: { q: 3, r: 0 } }, DM));
  assert.equal(r.events.find((e) => e.type === "attack" && e.actor === "hero")?.name, "Longsword");
  assert.equal(t.encounter.budget.swap, undefined);
});

test("equip in a fight: the refusal points to wield for a weapon, and is word for word what it was for the rest", () => {
  const s = field({ weapons: ["dagger"], items: [{ id: "i1", item: "weapon-plus-1", base: "longsword", equipped: true }, { id: "i2", item: "weapon-plus-1", base: "greatsword" }] });
  assert.deepEqual(s.entities.hero.hands, ["item-i1"]);
  fight(s);
  refusedClean(s, { type: "equip", actor: "hero", item: "i1", on: false }, PAT, /^Brenna can't change what they wear in the middle of a fight\. Longsword \+1 is a weapon: draw or stow it instead \(wield\)\.$/);
  refusedClean(s, { type: "equip", actor: "hero", item: "i2", on: true }, PAT, /^Brenna can't change what they wear in the middle of a fight\.$/);
  refusedClean(s, { type: "equip", actor: "hero", item: "nothing" }, PAT, /^Brenna can't change what they wear in the middle of a fight\.$/);
  ok(apply(s, { type: "wield", actor: "hero", stow: "item-i1" }, PAT));
  assert.deepEqual(s.entities.hero.hands, []);
});

test("a key in the hands that names no weapon carried holds nothing, and is gone at the next change (a save edited by hand)", () => {
  const s = field({ weapons: ["longsword", "longbow"] });
  const hero = s.entities.hero;
  hero.hands = ["ghost", "longsword"];
  assert.deepEqual(inHand(hero), ["longsword"]);
  assert.equal(handsUsed(s, hero), 1);
  assert.equal(attackRefusal(s, hero, rec(hero, "longsword-two-handed")), "", "the ghost fills no hand");
  hero.hands = ["longsword", "longsword"];
  assert.deepEqual(inHand(hero), ["longsword"], "no more copies than it carries");
  hero.hands = ["ghost", "longsword"];
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  assert.deepEqual(hero.hands, []);
});

test("a creature in a form: its weapons are part of the form; wield and an attack's change are refused, and its hands are as they were", () => {
  const s = field();
  const hero = s.entities.hero;
  hero.form = { name: "Wolf", kept: { attacks: structuredClone(hero.attacks) }, absent: [] };
  hero.attacks = [{ id: "bite", name: "Bite", type: "melee", bonus: 4, damage: "1d6+2", dtype: "piercing", reach: 5 }];
  assert.deepEqual(inHand(hero), ["longsword"], "read by the attacks it keeps");
  refusedClean(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT, /is in another form/);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "bite", first: { stow: "longsword" } }, PAT, /is in another form/);
  assert.equal(attackRefusal(s, hero, hero.attacks[0]), "", "the form's own attack names no weapon");
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword", free: true }, DM), "the DM's tool still may");
});

// ---------- the table rule off (the default): hands are bookkeeping only ----------

test("rule off: nothing is refused for the hands; a weapon thrown from the hand can be thrown again, and the starters play as before", () => {
  const s = field({ weapons: ["javelin", "longbow", "greatsword"], shield: true, shieldStowed: true }, 2, "off");
  const hero = s.entities.hero;
  assert.equal(s.settings.weaponsInHand, undefined);
  assert.deepEqual(hero.hands, ["javelin"]);
  fight(s);
  let r = ok(hit(s, "javelin-thrown"));
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: [], by: "thrown" }], "the hands are still kept");
  r = ok(hit(s, "javelin-thrown"), "and the next throw goes");
  assert.deepEqual(handsEv(r), []);
  for (const id of ["javelin", "javelin-thrown", "longbow", "greatsword"]) assert.equal(attackRefusal(s, hero, rec(hero, id)), "", `${id}: carried, so allowed`);
  assert.equal(handsFull(s, hero, rec(hero, "unarmed-strike"), true), "", "a grapple does not count weapons");
  assert.match(heldRefusal(s, hero, rec(hero, "longbow")), /Longbow is not in hand/, "the question a screen may ask is still answered");
  // Two weapons in hand and a Shield taken up: not refused; the second weapon is put away, as R10a built it.
  const t = field({ weapons: ["dagger", "shortsword"], shield: true, shieldStowed: true }, 1, "off");
  assert.deepEqual(t.entities.hero.hands, ["dagger", "shortsword"]);
  ok(apply(t, { type: "shield", actor: "hero", on: true }, PAT));
  assert.deepEqual(t.entities.hero.hands, ["dagger"]);
  ok(hit(t, "shortsword"), "and the sword not in hand still strikes");
  // The Opportunity Attack is what it was: the first melee weapon, in hand or not.
  const u = field({ weapons: ["longbow", "longsword"] }, 1, "off");
  assert.deepEqual(u.entities.hero.hands, ["longbow"]);
  assert.equal(opportunityAttack(u.entities.hero, u).id, "longsword");
  // The starters: Brenna's Javelin beside sword and Shield, Pip's Shortbow.
  const v = newGame(5);
  for (const [who, id] of [["fighter", "javelin-thrown"], ["fighter", "javelin"], ["rogue", "shortbow"], ["wizard", "dagger-thrown"]]) assert.equal(attackRefusal(v, v.entities[who], rec(v.entities[who], id)), "", `${who} ${id}`);
});

test("rule off: an attack's change before and after still works (R10b is always on), and a throw with the other hand full is not refused", () => {
  const s = field({ shield: true }, 1, "off");
  const hero = s.entities.hero;
  fight(s);
  ok(hit(s, "javelin-thrown"), "sword and Shield in hand, and the Javelin is thrown all the same");
  assert.deepEqual(hero.hands, ["longsword"]);
  assert.equal(s.encounter.budget.swap, true);
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "attack" });
  const r = ok(hit(s, "longsword", { first: { stow: "longsword" } }), "stowed first, and it strikes with it anyway: nothing is asked of the hands");
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: [], stowed: "longsword", by: "attack" }]);
  assert.equal(s.encounter.budget.swap, undefined);
});

// ---------- R10b: the Attack action's equip or unequip (Decision 4) ----------

test("before and before: stow the sword and throw, then draw the sword and strike; the turn's interaction and the action's attacks are untouched", () => {
  const s = field({ shield: true });
  const hero = s.entities.hero;
  fight(s);
  let r = ok(hit(s, "javelin-thrown", { first: { stow: "longsword" } }));
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: [], stowed: "longsword", by: "attack" }], "the javelin is drawn as part of its throw");
  assert.equal(s.encounter.budget.swap, undefined, "the change was used before the attack");
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "free" });
  r = ok(hit(s, "longsword", { first: { draw: "longsword" } }));
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: ["longsword"], drew: "longsword", by: "attack" }]);
  assert.ok(r.events.findIndex((e) => e.type === "hands") < r.events.findIndex((e) => e.type === "attack"));
  assert.equal(s.encounter.flags.interact, undefined, "the free interaction is still there");
  assert.equal(s.encounter.budget.attacks, undefined, "both attacks of the Attack action were made");
  assert.deepEqual(hero.hands, ["longsword"]);
});

test("after and before: an attack with no change leaves one for after; the next wield takes it, at no cost", () => {
  const s = field({ shield: true });
  const hero = s.entities.hero;
  fight(s);
  ok(hit(s, "longsword"));
  assert.equal(s.encounter.budget.swap, true);
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "attack" });
  let r = ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  assert.deepEqual(r.events, [{ type: "hands", id: "hero", hands: [], stowed: "longsword", by: "attack" }]);
  assert.equal(s.encounter.budget.swap, undefined);
  assert.equal(s.encounter.flags.interact, undefined, "not the free interaction");
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "free" });
  // The spec's own example: stow the sword after the first attack, draw a javelin before the second.
  r = ok(hit(s, "javelin", { first: { draw: "javelin" } }));
  assert.equal(handsEv(r)[0].by, "attack");
  assert.deepEqual(hero.hands, ["javelin"]);
  assert.equal(s.encounter.budget.swap, undefined);
});

test("after and after: each attack leaves its own change; then the free interaction; then nothing, the action being spent", () => {
  const s = field({ weapons: ["longsword", "javelin", "dagger"] });
  const hero = s.entities.hero;
  fight(s);
  ok(hit(s, "longsword"));
  ok(apply(s, { type: "wield", actor: "hero", draw: "dagger" }, PAT));
  assert.equal(s.encounter.budget.swap, undefined);
  ok(hit(s, "dagger"));
  assert.equal(s.encounter.budget.swap, true, "the second attack has its own");
  let r = ok(apply(s, { type: "wield", actor: "hero", stow: "dagger" }, PAT));
  assert.equal(r.events[0].by, "attack");
  r = ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  assert.equal(r.events[0].by, "free");
  assert.deepEqual(hero.hands, []);
  refusedClean(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT, /already handled one thing this turn and used an action/);
});

test("before and after: a change made before the attack leaves none for after; a change left unused does not add up", () => {
  const s = field({ weapons: ["longsword", "javelin", "dagger"] });
  const hero = s.entities.hero;
  fight(s);
  ok(hit(s, "longsword", { first: { draw: "dagger" } }), "the weapon drawn need not be the one used");
  assert.deepEqual(hero.hands, ["longsword", "dagger"]);
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "free" });
  ok(hit(s, "dagger"));
  ok(apply(s, { type: "endTurn", actor: "hero" }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(s.encounter.budget.swap, undefined, "it ends with the turn");
  ok(hit(s, "longsword"));
  ok(hit(s, "longsword"));
  assert.equal(s.encounter.budget.swap, true, "one, not two: the first attack's ended with the second attack");
  ok(apply(s, { type: "wield", actor: "hero", stow: "dagger" }, PAT));
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "free" });
});

test("a refused attack leaves the hands as they were, whatever its change", () => {
  const s = field({ weapons: ["longsword", "javelin", "longbow"] }, 3);
  fight(s);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword", first: { draw: "javelin" } }, PAT, /./);      // out of reach
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "longbow", first: { draw: "longbow" } }, PAT, /Longbow needs both hands, and Brenna has another hand in use/);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "longbow", first: { stow: "longsword" } }, PAT, /Longbow is not in hand/);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "javelin-thrown", first: { stow: "javelin" } }, PAT, /is not holding Javelin/);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "javelin-thrown", first: { draw: "longsword" } }, PAT, /already holds Longsword/);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "javelin-thrown", first: { draw: "club" } }, PAT, /has no such weapon/);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "javelin-thrown", first: { draw: "javelin", stow: "longsword" } }, PAT, /Name one weapon/);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "javelin-thrown", first: "javelin" }, PAT, /Name one weapon/);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "javelin-thrown", first: { draw: 7 } }, PAT, /by its key/);
  refusedClean(s, { type: "hitWall", actor: "hero", at: { x: 0, y: 0 }, attack: "longsword", first: { draw: "javelin" } }, PAT, /first goes with an attack at a creature/);
  refusedClean(s, { type: "attack", actor: "m1", target: "hero", attack: s.entities.m1.actions?.[0]?.id ?? s.entities.m1.attacks[0].id, first: { draw: "javelin" } }, DM, /drawn or stowed|no hands the engine keeps/);
  // The rogue's road to her bow in one turn: the free interaction stows the sword, the attack's change draws the bow.
  assert.deepEqual(readyBy(s, s.entities.hero, rec(s.entities.hero, "longbow")), null, "no one change does it");
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  assert.deepEqual(readyBy(s, s.entities.hero, rec(s.entities.hero, "longbow")), { draw: "longbow" });
  const r = ok(hit(s, "longbow", { first: { draw: "longbow" } }));
  assert.equal(handsEv(r)[0].by, "attack");
});

test("not with a Bonus Action attack: it carries no change before, and leaves none for after", () => {
  const s = field({ class: "monk", level: 2, subclass: undefined, choices: {}, skills: ["athletics", "acrobatics"], weapons: ["shortsword", "dagger"], shield: undefined });
  const hero = s.entities.hero;
  assert.ok(rec(hero, "unarmed-strike-bonus"), "the Monk's Bonus Action Unarmed Strike");
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "unarmed-strike-bonus", first: { stow: "dagger" } }, PAT, /with an attack of the Attack action, not with a Bonus Action attack/);      // outside a fight too: it starts none and changes no hands
  assert.equal(s.encounter, null);
  fight(s);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "unarmed-strike-bonus", first: { stow: "dagger" } }, PAT, /with an attack of the Attack action, not with a Bonus Action attack/);
  ok(hit(s, "unarmed-strike-bonus"));
  assert.equal(s.encounter.budget.swap, undefined);
  assert.deepEqual(wieldCost(s, hero), { why: "", time: "free" });
  // An Attack action's change left for after outlasts a Bonus Action attack, which has none of its own.
  const t = field({ class: "monk", level: 2, subclass: undefined, choices: {}, skills: ["athletics", "acrobatics"], weapons: ["shortsword", "dagger"], shield: undefined });
  fight(t);
  ok(hit(t, "shortsword"));
  ok(hit(t, "unarmed-strike-bonus"));
  assert.equal(t.encounter.budget.swap, true);
  assert.deepEqual(wieldCost(t, t.entities.hero), { why: "", time: "attack" });
});

test("outside a fight: an attack's change costs nothing and is made, then the fight starts; a creature with no hands leaves no change", () => {
  const s = field({ weapons: ["longsword", "longbow"] }, 3);
  const hero = s.entities.hero;
  ok(apply(s, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "longbow" }, PAT, /Longbow is not in hand/);
  const r = ok(hit(s, "longbow", { first: { draw: "longbow" } }));
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: ["longbow"], drew: "longbow", by: "free" }]);
  assert.ok(s.encounter, "the attack started the fight");
  assert.deepEqual(hero.hands, ["longbow"]);
  // A monster's attack leaves no `swap` in the budget.
  for (let i = 0; i < 20 && current(s) !== "m1"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  const m = s.entities.m1, id = (m.actions ?? []).find((x) => !x.multiattack)?.id ?? m.attacks[0].id;
  ok(apply(s, { type: "attack", actor: "m1", target: "hero", attack: id }, DM));
  assert.equal(s.encounter?.budget.swap, undefined);
});

test("a character that carries no weapon has no change to leave: its attack writes nothing into the turn's budget", () => {
  const s = field({ weapons: [] });
  s.entities.hero.hands = [];          // as a remake from its sheet or the migration leaves a character that holds nothing (makeEntity alone gives it none)
  fight(s);
  ok(hit(s, "unarmed-strike"));
  assert.equal(s.encounter.budget.swap, undefined);
  assert.equal("swap" in s.encounter.budget, false);
});
