// Hands R10e (docs/specs/hands.md, Decision 5, #2006): a creature that drops to 0 Hit Points or falls Unconscious (Sleep too) drops what it holds; the weapons lie loose on its hex (`e.loose`, copies kept honest);
// picking one up is a draw (`wield`, priced as Decision 4 and 3 say) when it is in reach, refused when too far; the DM's `wield` with `drop`. A refused action changes nothing.
// The twin (a hidden creature that falls) is in server/test/twin-worlds.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { effectsOf } from "../src/durations.js";
import { copiesOf, heldRefusal, looseOf } from "../src/weapons.js";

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
// Brenna ("hero", Pat's, a longsword in hand and javelins carried), the goblin m1 three hexes off, the starters kept away.
function field(more = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  s.settings.autoEngage = false;
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  built(s, "hero", sheetOf(more), { q: 0, r: 0 }, "pat");
  ok(apply(s, { type: "place", actor: "m1", to: { q: 3, r: 0 } }, DM));
  return s;
}
const fight = (s, who = "hero") => {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== who; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), who);
};
const handsEv = (r) => r.events.filter((e) => e.type === "hands");
const down = (s, id = "hero") => ok(apply(s, { type: "setHp", actor: id, hp: 0 }, DM));
const wake = (s, id = "hero") => ok(apply(s, { type: "setHp", actor: id, hp: 5 }, DM));

test("0 Hit Points: the weapon in hand lies loose where the creature stood; the other weapons stay on the person", () => {
  const s = field();
  const r = down(s);
  const hero = s.entities.hero;
  assert.ok(hero.cond.unconscious);
  assert.deepEqual(hero.hands, []);
  assert.deepEqual(hero.loose, [{ key: "longsword", at: { q: 0, r: 0, z: 0, level: s.map.levels[0].id } }]);
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: [], dropped: ["longsword"], cause: "fell" }]);
  assert.equal(copiesOf(hero, "longsword"), 0, "the longsword is not on the person");
  assert.equal(copiesOf(hero, "javelin"), 1, "the javelin is");
  // Hit by a blow in a fight: the same, through `damage`.
  const t = field();
  fight(t);
  ok(apply(t, { type: "harm", actor: "hero", amount: t.entities.hero.hp + 3 }, DM));
  assert.deepEqual(t.entities.hero.loose.map((l) => l.key), ["longsword"]);
});

test("a Shield stays donned (question 3); two weapons in hand are both dropped; a creature holding nothing drops nothing and says nothing", () => {
  const s = field({ weapons: ["dagger", "shortsword", "longbow"] });
  const hero = s.entities.hero;
  assert.deepEqual(hero.hands, ["dagger", "shortsword"]);
  down(s);
  assert.deepEqual(hero.loose.map((l) => l.key), ["dagger", "shortsword"]);
  const sh = field({ shield: true });
  down(sh);
  assert.equal(sh.entities.hero.shield, true, "the Shield is still on its arm");
  const none = field();
  ok(apply(none, { type: "wield", actor: "hero", stow: "longsword" }, PAT));
  const r = down(none);
  assert.equal(none.entities.hero.loose, undefined);
  assert.deepEqual(handsEv(r), []);
});

test("a monster and a hand-typed creature drop nothing the engine knows of (Decision 9)", () => {
  const s = field();
  const r = down(s, "m1");
  assert.equal(s.entities.m1.loose, undefined);
  assert.deepEqual(handsEv(r), []);
});

test("Unconscious by the DM's condition drops it too, and falling again drops nothing more", () => {
  const s = field();
  const r = ok(apply(s, { type: "condition", actor: "hero", condition: "unconscious", on: true }, DM));
  assert.deepEqual(handsEv(r).map((e) => e.dropped), [["longsword"]]);
  assert.equal(s.entities.hero.loose.length, 1);
  const r2 = down(s);
  assert.deepEqual(handsEv(r2), [], "already on the ground");
  assert.equal(s.entities.hero.loose.length, 1);
});

test("Sleep: a creature put to sleep drops what it holds", () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "m1"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "m1", to: { q: -8, r: 0 } }, DM);
  s.entities.m1.hp = s.entities.m1.maxHp = 9999;
  const slots = { 1: 4 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("sleep");
  s.entities.wizard.abil.int = 30;
  const g = built(s, "hero", sheetOf(), { q: 3, r: 0 }, "pat");
  g.hp = g.maxHp = 400; g.abil.wis = -100;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "sleep", slot: 1, hex: { q: 3, r: 0 } }, DM));
  assert.ok(g.cond.incapacitated && !g.cond.unconscious, "Incapacitated only after the first save");
  assert.deepEqual(g.hands, ["longsword"], "still holding it: it is not Unconscious yet");
  assert.ok(effectsOf(s).some((x) => x.name === "Sleep"));
  for (let i = 0; i < 40 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r = ok(apply(s, { type: "endTurn", actor: "hero" }, DM));
  assert.ok(g.cond.unconscious, "the second save failed");
  assert.deepEqual(g.hands, []);
  assert.deepEqual(g.loose.map((l) => l.key), ["longsword"]);
  assert.deepEqual(handsEv(r).map((e) => [e.dropped, e.cause]), [[["longsword"], "fell"]]);
});

test("pick up where it lies in a fight: the turn's free interaction, then the Utilize action; the loose entry goes", () => {
  const s = field();
  down(s); wake(s);
  fight(s);
  const hero = s.entities.hero;
  assert.equal(hero.loose.length, 1);
  const got = ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  assert.deepEqual(hero.hands, ["longsword"]);
  assert.equal(hero.loose, undefined);
  assert.deepEqual(handsEv(got).map((e) => [e.drew, e.picked, e.by]), [["longsword", true, "free"]]);
  assert.equal(copiesOf(hero, "longsword"), 1, "back on the person");
});

test("an attack's change picks it up: a melee attack in reach, then the draw is free with it", () => {
  const s = field();
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  down(s); wake(s);
  fight(s);
  const hero = s.entities.hero;
  ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "unarmed-strike" }, PAT));
  assert.equal(s.encounter.budget.swap, true, "the attack left its change for after");
  const r = ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  assert.deepEqual(handsEv(r).map((e) => [e.drew, e.picked, e.by]), [["longsword", true, "attack"]]);
  assert.equal(s.encounter.budget.swap, undefined, "the change is spent");
  assert.notEqual(s.encounter.flags.interact, true, "and the free interaction is not");
  assert.deepEqual(hero.hands, ["longsword"]);
});

test("too far: refused with where it lies, nothing changes; the DM's free takes it from where it lies", () => {
  const s = field();
  down(s); wake(s);
  ok(apply(s, { type: "place", actor: "hero", to: { q: -3, r: 0 } }, DM));
  refusedClean(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT, /Longsword lies where it was dropped, 15 ft from Brenna\./);
  assert.equal(s.entities.hero.loose.length, 1);
  refusedClean(s, { type: "wield", actor: "hero", draw: "longsword", free: true }, PAT, /Only the DM can change what a creature holds for nothing/);
  ok(apply(s, { type: "place", actor: "hero", to: { q: -1, r: 0 } }, DM));
  ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));           // one hex off: within 5 ft
  assert.deepEqual(s.entities.hero.hands, ["longsword"]);
  // The DM, from anywhere.
  const t = field();
  down(t); wake(t);
  ok(apply(t, { type: "place", actor: "hero", to: { q: -4, r: 2 } }, DM));
  ok(apply(t, { type: "wield", actor: "hero", draw: "longsword", free: true }, DM));
  assert.deepEqual(t.entities.hero.hands, ["longsword"]);
  assert.equal(t.entities.hero.loose, undefined);
});

test("a creature that is down cannot pick one up; a hand must be free; a weapon is picked up once", () => {
  const s = field();
  down(s);
  refusedClean(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT, /is down|can't act|unconscious/i);
  wake(s);
  ok(apply(s, { type: "wield", actor: "hero", draw: "javelin" }, PAT));
  ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  assert.deepEqual(s.entities.hero.hands, ["javelin", "longsword"]);
  refusedClean(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT, /already holds Longsword/);
  const t = field({ shield: true });
  down(t); wake(t);
  ok(apply(t, { type: "wield", actor: "hero", draw: "javelin" }, PAT));
  refusedClean(t, { type: "wield", actor: "hero", draw: "longsword" }, PAT, /no hand free/);
});

test("copies: a weapon listed twice drops twice and is picked up copy by copy; one on the person is drawn before one on the ground", () => {
  const s = field({ weapons: ["dagger", "dagger", "longsword"] });
  const hero = s.entities.hero;
  assert.deepEqual(hero.hands, ["dagger", "dagger"]);
  down(s); wake(s);
  assert.equal(looseOf(hero, "dagger").length, 2);
  assert.equal(copiesOf(hero, "dagger"), 0);
  ok(apply(s, { type: "wield", actor: "hero", draw: "dagger" }, PAT));
  assert.equal(looseOf(hero, "dagger").length, 1);
  assert.deepEqual(hero.hands, ["dagger"]);
  ok(apply(s, { type: "wield", actor: "hero", draw: "dagger" }, PAT));
  assert.equal(hero.loose, undefined);
  assert.deepEqual(hero.hands, ["dagger", "dagger"]);
  // One copy on the ground, one on the person: the one on the person is drawn first, the loose one stays.
  const u = field({ weapons: ["dagger", "dagger", "longsword"] });
  ok(apply(u, { type: "wield", actor: "hero", stow: "dagger" }, PAT));
  ok(apply(u, { type: "wield", actor: "hero", drop: "dagger" }, DM));
  assert.equal(looseOf(u.entities.hero, "dagger").length, 1);
  ok(apply(u, { type: "wield", actor: "hero", draw: "dagger" }, PAT));
  assert.equal(looseOf(u.entities.hero, "dagger").length, 1, "the loose copy stays where it lies");
  assert.equal(copiesOf(u.entities.hero, "dagger"), 1);
});

test("the table rule: a weapon lying loose is not in hand, and is attacked with once it is picked up", () => {
  const s = field();
  ok(apply(s, { type: "setting", key: "weaponsInHand", value: "on" }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  down(s); wake(s);
  const hero = s.entities.hero, atk = hero.attacks.find((a) => a.id === "longsword");
  assert.match(heldRefusal(s, hero, atk), /not in hand/);
  ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  assert.equal(heldRefusal(s, hero, atk), "");
});

test("an attack's `first` picks up a weapon that lies in reach, as part of the attack: no interaction, no change left for after", () => {
  const s = field();
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  down(s); wake(s);
  fight(s);
  const hero = s.entities.hero;
  const r = ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword", first: { draw: "longsword" } }, PAT));
  assert.deepEqual(hero.hands, ["longsword"]);
  assert.equal(hero.loose, undefined);
  assert.deepEqual(handsEv(r).map((e) => [e.drew, e.picked, e.by]), [["longsword", true, "attack"]]);
  assert.notEqual(s.encounter.flags.interact, true);
  assert.equal(s.encounter.budget.swap, undefined, "the change was this attack's");
});

test("an attack's `first` too far from the weapon: refused, nothing changes (no attack, the weapon still lies, the hands as they were)", () => {
  const s = field();
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  down(s); wake(s);
  ok(apply(s, { type: "place", actor: "hero", to: { q: 2, r: 0 } }, DM));
  fight(s);
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "unarmed-strike", first: { draw: "longsword" } }, PAT, /Longsword lies where it was dropped, 10 ft from Brenna\./);
  assert.equal(s.entities.hero.loose.length, 1);
  assert.deepEqual(s.entities.hero.hands, []);
  // A copy on the person is drawn by `first` before the one on the ground, and a name that is neither held nor loose is still refused.
  refusedClean(s, { type: "attack", actor: "hero", target: "m1", attack: "unarmed-strike", first: { draw: "greataxe" } }, PAT, /no such weapon/);
});

test("a remake keeps what lies loose: the weapon is not handed back to the person; one the new record no longer has goes", () => {
  const s = field();
  down(s);
  const hero = s.entities.hero;
  const sheet = structuredClone(hero.sheet);
  ok(apply(s, { type: "setSheet", actor: "hero", sheet }, DM));
  assert.deepEqual(looseOf(s.entities.hero, "longsword").length, 1, "the sword still lies where it fell");
  assert.equal(copiesOf(s.entities.hero, "longsword"), 0);
  assert.deepEqual(s.entities.hero.hands, []);
  assert.ok(s.entities.hero.cond.unconscious, "and it is still down");
  ok(apply(s, { type: "setSheet", actor: "hero", sheet: { ...structuredClone(sheet), weapons: ["javelin"] } }, DM));
  assert.equal(s.entities.hero.loose, undefined, "a weapon the sheet no longer lists is gone with it");
});

test("the DM's drop: a held weapon goes to the ground where the creature stands; players cannot; refusals change nothing", () => {
  const s = field();
  const hero = s.entities.hero;
  refusedClean(s, { type: "wield", actor: "hero", drop: "longsword" }, PAT, /Only the DM can make a creature drop/);
  refusedClean(s, { type: "wield", actor: "hero", drop: "javelin" }, DM, /is not holding Javelin/);
  refusedClean(s, { type: "wield", actor: "hero", drop: "bow" }, DM, /no such weapon/);
  refusedClean(s, { type: "wield", actor: "hero", drop: "longsword", draw: "javelin" }, DM, /Name one weapon/);
  refusedClean(s, { type: "wield", actor: "hero", drop: "longsword", free: true }, DM, /costs nothing already/);
  const r = ok(apply(s, { type: "wield", actor: "hero", drop: "longsword" }, DM));
  assert.deepEqual(handsEv(r), [{ type: "hands", id: "hero", hands: [], dropped: ["longsword"], cause: "dm" }]);
  assert.deepEqual(hero.loose.map((l) => l.key), ["longsword"]);
  assert.ok(!hero.cond.unconscious, "the creature is not hurt by it");
  // It picks it up again, in a fight at the cost of an interaction.
  fight(s);
  const got = ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  assert.equal(handsEv(got)[0].by, "free");
  // Its turn is not spent by the DM's drop.
  const t = field();
  fight(t);
  const before = JSON.stringify(t.encounter.budget), flags = JSON.stringify(t.encounter.flags);
  ok(apply(t, { type: "wield", actor: "hero", drop: "longsword" }, DM));
  assert.equal(JSON.stringify(t.encounter.budget), before);
  assert.equal(JSON.stringify(t.encounter.flags), flags);
});

test("what players are told: their own in full; a creature they see, that it dropped something and not what; `loose` is sent for the party's own", () => {
  const s = field();
  const foe = built(s, "bandit", sheetOf({ name: "Marl", weapons: ["shortsword", "shortbow"] }), { q: 2, r: 1 }, null);
  foe.side = "foe";
  const r = down(s);
  assert.deepEqual(viewEvents(handsEv(r), s, SAM), [{ type: "hands", id: "hero", hands: [], dropped: ["longsword"], cause: "fell" }]);
  assert.deepEqual(view(s, PAT).entities.hero.loose, s.entities.hero.loose);
  const r2 = ok(apply(s, { type: "wield", actor: "bandit", drop: "shortsword" }, DM));
  assert.deepEqual(viewEvents(handsEv(r2), s, PAT), [{ type: "hands", id: "bandit", dropped: true }]);
  assert.equal(view(s, PAT).entities.bandit.loose, undefined, "nothing of a foe's loose weapons is sent");
  wake(s);
  const r3 = ok(apply(s, { type: "wield", actor: "hero", draw: "longsword" }, PAT));
  assert.deepEqual(viewEvents(handsEv(r3), s, PAT), [{ type: "hands", id: "hero", hands: ["longsword"], drew: "longsword", picked: true, by: "free" }]);
});

test("undo: the fall and the pick-up are undone and redone whole, with their labels", () => {
  const s = field();
  const h = createHistory();
  const a = { type: "wield", actor: "hero", drop: "longsword" }, before = mark(s), was = JSON.stringify(s);
  const res = ok(apply(s, a, DM));
  const step = describeStep(a, res.events, before, s);
  assert.equal(step.label, "Brenna dropped a weapon");
  h.record(before, s, step);
  const after = JSON.stringify(s);
  h.undo(s);
  assert.equal(JSON.stringify(s), was, "undone");
  h.redo(s);
  assert.equal(JSON.stringify(s), after, "redone");
  const b2 = mark(s), a2 = { type: "wield", actor: "hero", draw: "longsword" }, r2 = ok(apply(s, a2, PAT));
  assert.equal(describeStep(a2, r2.events, b2, s).label, "Brenna picked up a weapon");
});

test("a creature taken off the map with weapons on the ground: the DM is told with a card of their own, players nothing", () => {
  const s = field();
  down(s);
  const r = ok(apply(s, { type: "remove", actor: "hero" }, DM));
  const m = r.events.filter((e) => e.type === "manual");
  assert.equal(m.length, 1);
  assert.equal(m[0].partial, true);
  assert.match(m[0].text, /left the game with a weapon lying where it fell/);
  assert.deepEqual(viewEvents(r.events, s, SAM).filter((e) => e.type === "manual"), []);
  const t = field();
  assert.deepEqual(ok(apply(t, { type: "remove", actor: "hero" }, DM)).events.filter((e) => e.type === "manual"), [], "none when nothing lay loose");
});
