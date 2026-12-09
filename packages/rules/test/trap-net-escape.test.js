// The Falling Net's Restrained has a way out (#1552, DEBT T307 (5)). SRD 5.2.1, Falling Net: "The target must succeed on a DC 10 Dexterity saving throw or have the Restrained condition until it escapes. The target
// succeeds automatically if it's Huge or larger. A creature can take an action to make a DC 10 Strength (Athletics) check, freeing itself or another creature within its reach from the Net on a successful check."
// "Reducing the Net to 0 Hit Points frees any creature trapped in it."
//   - A condition step of a map object's trap that names an `escape` is held by a lasting effect of its own for the creature (engine/rolls.js `objectHold`), as a spell's hold is, and the same `escape` action frees it:
//     the target's own check, or a creature within 5 feet taking its action for the target (`of`). The DC is the one the trap's save ran with (`dc.save`, 10).
//   - A Huge or larger creature is never Restrained (`largest`); its save is still rolled (the vocabulary has no save a size passes without rolling), which this file pins as the one thing left.
//   - The Net has 5 Hit Points and breaks into `torn`: when it does, by an area's damage to objects or by the DM, everyone held by it is freed (engine/grapples.js `settleHolds`). An attack roll at the Net is the DM's.
//   - A creature the party does not know of rolls nothing to escape: no die moves, and the table is sent nothing; the DM is told alone.
// The tier stays `assist` (keep-trap-tiers.test.js pins it, and says why).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (s, a, ctx, re) => { const before = JSON.stringify(s), r = apply(s, a, ctx); assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "a refusal changes nothing"); };
const obj = (s, id) => s.map.objects.find((o) => o.id === id);
const of = (res, type) => res.events.filter((e) => e.type === type);
const manuals = (r) => of(r, "manual").map((e) => e.text);
const net = (id, q, r, more = {}) => ({ id, def: "falling-net", level: "ground", at: { q, r }, state: "found", ...more });
const heldBy = (s, id) => effectsOf(s).find((fx) => fx.object !== undefined && fx.parts.some((p) => p.target === id && p.escape && !p.ended));
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// An open stone floor with a Falling Net hanging at 0,0. The fighter (Pat's) stands at -1,0, the rogue beside it at -1,1; the wizard and the cleric are far off. Strength 1: a DC 10 check can be missed.
function hall(objects = [net("n", 0, 0)]) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 7).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "hall", name: "A hall", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  for (const [id, q, r] of [["fighter", -1, 0], ["rogue", -1, 1], ["wizard", 5, -5], ["cleric", 5, -4]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) if (e.side === "party") e.hp = e.maxHp = 400;
  s.entities.fighter.abil.str = 1; s.entities.rogue.abil.str = 1;
  return s;
}
// A seed on which the wanted thing happens: the dice are the engine's own.
function withDice(s, act, want) {
  for (let seed = 1; seed < 600; seed++) { const c = structuredClone(s); c.rng = seed; const r = act(c); if (want(r, c)) return { s: c, r }; }
  throw new Error("no seed gave the wanted outcome");
}
// A monster knows every trap and walks none: for the walk in, a creature is put on the party's side (a party member may step onto one it has not found) and back when it is caught.
function trip(c, id, to = { q: 0, r: 0 }) {
  const e = c.entities[id], side = e.side;
  e.side = "party";
  const r = apply(c, { type: "move", actor: id, to }, DM);
  e.side = side;
  return ok(r);
}
const walkIn = (s, id = "fighter", ctx = id === "fighter" ? PAT : DM) => apply(s, { type: "move", actor: id, to: { q: 0, r: 0 } }, ctx);
// The fighter walks into the Net and fails the save: Restrained.
const caught = (s0 = hall()) => withDice(s0, (c) => walkIn(c), (r) => of(r, "save")[0]?.success === false);

test("the entry lints, has the Net's 5 Hit Points and a state to break into, and is still assist", () => {
  const def = CONTENT.objects["falling-net"];
  assert.deepEqual([def.hp, def.breaks, def.states.torn.name], [5, "torn", "destroyed"]);
  assert.equal(def.tier, "assist");
  assert.deepEqual(lintEntry("objects", { ...structuredClone(def), id: "hb-t-net", name: "Net", source: "homebrew:t", checked: false }, { pack: "t" }), []);
  const step = def.triggers[0].effects[0];
  assert.deepEqual([step.save, step.onFail[0].condition, step.onFail[0].largest, step.onFail[0].escape], ["dex", "restrained", "large", { skill: "athletics", ends: "spell", helpers: "reach" }]);
  assert.equal(def.dc.save, 10);
});

test("a creature caught in the Net is held by an effect of its own that keeps the escape and the DC 10; the DM is no longer told that nothing ends it", () => {
  const { s, r } = caught();
  assert.equal(of(r, "save")[0].dc, 10);
  assert.ok(s.entities.fighter.cond.restrained);
  const fx = heldBy(s, "fighter");
  assert.ok(fx, "a lasting effect holds the Restrained");
  assert.deepEqual([fx.name, fx.escapeDc, fx.object, fx.source, fx.conc], ["Falling Net", 10, "n", null, false]);
  assert.deepEqual(fx.parts.find((p) => p.escape).escape, { skill: "athletics", ends: "spell", helpers: "reach" });
  assert.equal(s.entities.fighter.cond.restrained.effect, fx.id);
  assert.ok(!manuals(r).join(" ").includes("Nothing ends it yet"));
  assert.match(manuals(r).join(" "), /AC 10, 5 Hit Points, Immune to Bludgeoning, Poison and Psychic damage/);
  assert.equal(obj(s, "n").state, "sprung");
  // A second creature that crosses finds the Net already down: it held the first only.
  assert.equal(of(walkIn(s, "rogue"), "triggered").length, 0);
});

test("the creature escapes with a DC 10 Strength (Athletics) check: a failure keeps it held, a success frees it and the effect ends", () => {
  const { s } = caught();
  const miss = withDice(s, (c) => ok(apply(c, { type: "escape", actor: "fighter" }, PAT)), (r) => of(r, "check")[0].success === false);
  const c1 = of(miss.r, "check")[0];
  assert.deepEqual([c1.skill, c1.dc, c1.escape, c1.effect], ["athletics", 10, "someone", "Falling Net"]);
  assert.ok(miss.s.entities.fighter.cond.restrained, "still held");
  assert.ok(heldBy(miss.s, "fighter"));
  const hit = withDice(s, (c) => ok(apply(c, { type: "escape", actor: "fighter" }, PAT)), (r) => of(r, "check")[0].success === true);
  assert.equal(of(hit.r, "check")[0].total >= 10, true);
  assert.equal(hit.s.entities.fighter.cond.restrained, undefined, "free");
  assert.equal(heldBy(hit.s, "fighter"), undefined);
  assert.equal(effectsOf(hit.s).some((fx) => fx.object !== undefined), false, "the effect is gone, not left with an ended part");
  assert.ok(of(hit.r, "condEnd").some((e) => e.id === "fighter" && e.cond === "restrained"));
  assert.equal(obj(hit.s, "n").state, "sprung", "the Net stays where it fell");
  no(hit.s, { type: "escape", actor: "fighter" }, PAT, /isn't Grappled/);
});

test("in a fight the escape takes the creature's action, on its own turn", () => {
  const { s } = caught();
  s.entities.fighter.abil.str = 30;      // certain to succeed: only the action is asked
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  const other = s.encounter.order.find((o) => o.id !== "fighter").id;
  turnOf(s, other);
  no(s, { type: "escape", actor: "fighter" }, PAT, /isn't Fighter's turn|turn/i);
  turnOf(s, "fighter");
  const before = s.encounter.budget.action;
  ok(apply(s, { type: "escape", actor: "fighter" }, PAT));
  assert.equal(s.encounter.budget.action, before - 1, "an action");
  assert.equal(s.entities.fighter.cond.restrained, undefined);
});

test("a creature within 5 feet takes its own action to free another: the rogue rolls, the fighter is freed; one farther off cannot", () => {
  const { s } = caught();
  no(s, { type: "escape", actor: "wizard", of: "fighter" }, DM, /can't free that creature/);
  const near = withDice(s, (c) => ok(apply(c, { type: "escape", actor: "rogue", of: "fighter" }, DM)), (r) => of(r, "check")[0].success === true);
  const c = of(near.r, "check")[0];
  assert.deepEqual([c.id, c.skill, c.dc], ["rogue", "athletics", 10]);
  assert.equal(near.s.entities.fighter.cond.restrained, undefined);
  assert.equal(heldBy(near.s, "fighter"), undefined);
  const far = withDice(s, (cc) => ok(apply(cc, { type: "escape", actor: "rogue", of: "fighter" }, DM)), (r) => of(r, "check")[0].success === false);
  assert.ok(far.s.entities.fighter.cond.restrained, "a miss frees no one");
  // The helper spends its own action in a fight.
  const f = structuredClone(s);
  ok(apply(f, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 } }, DM));
  ok(apply(f, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(f, "rogue");
  const had = f.encounter.budget.action;
  ok(apply(f, { type: "escape", actor: "rogue", of: "fighter" }, DM));
  assert.equal(f.encounter.budget.action, had - 1);
});

test("a Huge creature is never Restrained: it is told it is too big for the Net (its save is still rolled: the one thing left)", () => {
  const s0 = hall([net("n", 0, 0, { state: "hidden" })]);
  ok(apply(s0, { type: "spawn", monster: "awakened-tree", at: { q: 3, r: 0 }, name: "Treant" }, DM));
  for (const id of ["fighter", "rogue"]) ok(apply(s0, { type: "place", actor: id, to: { q: -5, r: id === "rogue" ? 2 : 0 } }, DM));      // a Huge creature stands on several hexes: any one of them sets the Net off
  const tree = Object.values(s0.entities).find((e) => e.name === "Treant");
  assert.equal(tree.size, "huge");
  tree.abil.dex = 1;
  const { s, r } = withDice(s0, (c) => trip(c, tree.id, { q: 1, r: 0 }), (res) => of(res, "save")[0]?.success === false);
  assert.equal(of(r, "save").length, 1, "rolled, and missed");
  assert.equal(s.entities[tree.id].cond.restrained, undefined, "but not held");
  assert.equal(effectsOf(s).some((fx) => fx.object !== undefined), false);
  assert.ok(of(r, "note").some((e) => /bigger than Large.*Falling Net/.test(e.text)));
  // A Large creature is held.
  const l0 = hall([net("n", 0, 0, { state: "hidden" })]);
  ok(apply(l0, { type: "spawn", monster: "brown-bear", at: { q: 1, r: 0 }, name: "Bear" }, DM));
  const bear = Object.values(l0.entities).find((e) => e.name === "Bear");
  assert.equal(bear.size, "large");
  bear.abil.dex = 1;
  const l = withDice(l0, (c) => trip(c, bear.id), (res) => of(res, "save")[0]?.success === false);
  assert.ok(l.s.entities[bear.id].cond.restrained, "a Large creature is Restrained");
});

test("destroying the Net frees the creature: Shatter tears it (5 Hit Points) and the hold ends; so does the DM setting it destroyed", () => {
  const { s } = caught(hall([net("n", 0, 0, { hp: 1 })]));
  assert.ok(heldBy(s, "fighter"));
  const dm = structuredClone(s);
  const r2 = ok(apply(dm, { type: "setObject", object: "n", state: "torn" }, DM));
  assert.equal(dm.entities.fighter.cond.restrained, undefined, "freed with the Net");
  assert.equal(heldBy(dm, "fighter"), undefined);
  assert.ok(of(r2, "condEnd").some((e) => e.id === "fighter" && e.cond === "restrained"));
  // Shatter (3d8 Thunder, an area's damage to the objects in it): the Net has 1 Hit Point on this map, so it breaks.
  Object.assign(s.entities.wizard, { pos: { q: 3, r: 0, z: 0 }, slots: { 2: 3 }, slotsMax: { 2: 3 }, hp: 400, maxHp: 400 });
  s.entities.wizard.spells.push("shatter");
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "shatter", hex: { q: 0, r: 0 }, slot: 2 }, DM));
  assert.equal(obj(s, "n").state, "torn");
  assert.equal(s.entities.fighter.cond.restrained, undefined, "the Net is destroyed: the creature is free");
  assert.equal(heldBy(s, "fighter"), undefined);
  assert.ok(of(r, "condEnd").some((e) => e.id === "fighter" && e.cond === "restrained"));
});

test("a Net that is only damaged (hit points left) holds; one taken off the map is not a Net destroyed", () => {
  const { s } = caught();
  const o = obj(s, "n");
  o.hp = 2;
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  assert.ok(heldBy(s, "fighter"));
  s.map.objects = s.map.objects.filter((x) => x.id !== "n");
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  assert.ok(s.entities.fighter.cond.restrained, "the DM tidying the placed trap away does not free it: the check does");
  ok(apply(s, { type: "escape", actor: "fighter" }, PAT));
});

test("a creature the party does not know of that escapes rolls nothing and tells the table nothing: the dice are not moved and the DM alone is told", () => {
  const s0 = hall([net("n", 0, 0, { state: "hidden" })]);
  ok(apply(s0, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Lurker", hidden: true }, DM));
  const lurker = Object.values(s0.entities).find((e) => e.name === "Lurker");
  lurker.abil.dex = 1;
  const { s, r: trapped } = withDice(s0, (c) => trip(c, lurker.id), (res) => of(res, "save")[0]?.success === false);
  assert.ok(s.entities[lurker.id].cond.restrained, "the unseen creature is held");
  assert.equal(viewEvents(trapped.events, s, PAT).some((e) => ["cond", "effectStart", "save"].includes(e.type)), false, "the table is sent nothing of its fall into the Net");
  const sent = JSON.stringify(view(s, PAT));
  assert.ok(!sent.includes(lurker.id) && !sent.includes("escapeDc"), "no hold of it is sent");
  // It escapes (the DM acts for it): nothing is rolled.
  const rng = s.rng;
  const r = ok(apply(s, { type: "escape", actor: lurker.id }, DM));
  assert.equal(s.rng, rng, "no die was drawn");
  assert.equal(of(r, "check").length, 0);
  assert.ok(s.entities[lurker.id].cond.restrained, "the DM frees it");
  assert.match(manuals(r).join(" "), /does not know of.*rolls nothing.*Strength \(Athletics\) check against DC 10.*endEffect/);
  assert.deepEqual(viewEvents(r.events, s, PAT), [], "the table is sent nothing");
  assert.equal(JSON.stringify(view(s, PAT)), sent, "and its view does not change");
  // The DM ends the effect and the creature is free.
  ok(apply(s, { type: "endEffect", effect: heldBy(s, lurker.id).id }, DM));
  assert.equal(s.entities[lurker.id].cond.restrained, undefined);
  // An unseen creature that helps takes its action and rolls nothing either.
  const h0 = structuredClone(s0);
  ok(apply(h0, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: -1 }, name: "Ghost", hidden: true }, DM));
  const ghost = Object.values(h0.entities).find((e) => e.name === "Ghost");
  const caughtFighter = withDice(h0, (c) => walkIn(c), (res) => of(res, "save")[0]?.success === false).s;
  const rng2 = caughtFighter.rng;
  const hr = ok(apply(caughtFighter, { type: "escape", actor: ghost.id, of: "fighter" }, DM));
  assert.equal(caughtFighter.rng, rng2);
  assert.equal(of(hr, "check").length, 0);
  assert.ok(caughtFighter.entities.fighter.cond.restrained);
});

test("a spell's own escape is as it was (a known creature still rolls); a refusal changes nothing", () => {
  const { s } = caught();
  no(s, { type: "escape", actor: "fighter", skill: "acrobatics" }, PAT, /Strength \(Athletics\)/);
  no(s, { type: "escape", actor: "fighter", from: "rogue" }, PAT);
  no(s, { type: "escape", actor: "rogue", of: "fighter", skill: "acrobatics" }, DM, /Strength \(Athletics\)/);
});

// T309 (1): a hold a net laid is for its creature alone; once the DM takes the creature out of the game the effect has nothing to hold and is dropped, not left in `effects` with no live part.
test("a held creature the DM removes from the game takes its net's hold with it: the effect is dropped, and the table is told of it only if it knew the creature", () => {
  const { s } = caught();
  const fx = heldBy(s, "fighter");
  assert.ok(fx, "the fighter is held");
  const r = ok(apply(s, { type: "remove", actor: "fighter" }, DM));
  assert.equal(effectsOf(s).includes(fx), false, "the hold is gone from the state");
  assert.equal(effectsOf(s).some((x) => x.object !== undefined), false, "no net's hold is left");
  assert.deepEqual(of(r, "effectEnd").map((e) => [e.fx, e.targets, e.why]), [[fx.id, ["fighter"], "nothing is left of it"]], "told with the creature it was on");
  assert.ok(viewEvents(r.events, s, PAT).every((e) => e.type !== "effectEnd" || e.fx === fx.id), "a known creature's hold ending reads as any other");
  // One the party does not know of: the same, and the table is sent nothing of it.
  const s0 = hall([net("n", 0, 0, { state: "hidden" })]);
  ok(apply(s0, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Lurker", hidden: true }, DM));
  const lurker = Object.values(s0.entities).find((e) => e.name === "Lurker");
  lurker.abil.dex = 1;
  const { s: u } = withDice(s0, (c) => trip(c, lurker.id), (res) => of(res, "save")[0]?.success === false);
  assert.ok(heldBy(u, lurker.id), "the unseen creature is held");
  const before = JSON.stringify(view(u, PAT));
  const rr = ok(apply(u, { type: "remove", actor: lurker.id }, DM));
  assert.equal(effectsOf(u).some((x) => x.object !== undefined), false, "its hold is dropped");
  assert.equal(of(rr, "effectEnd").length, 1);
  assert.deepEqual(viewEvents(rr.events, u, PAT), [], "the table is sent nothing");
  assert.equal(JSON.stringify(view(u, PAT)), before, "and its view does not change");
});

// T309 (2): the hold has no end of its own, and nothing in a rest ends it.
for (const rest of [{ type: "rest" }, { type: "shortRest" }]) test(`a ${rest.type === "rest" ? "Long" : "Short"} Rest leaves the Net's hold on a creature as it was`, () => {
  const { s } = caught();
  const fx = heldBy(s, "fighter");
  assert.ok(fx);
  ok(apply(s, rest.type === "rest" ? { type: "rest", ids: ["fighter"] } : rest, DM));
  assert.ok(s.entities.fighter.cond.restrained, "still Restrained");
  assert.equal(heldBy(s, "fighter"), fx, "the same effect holds it, with its part live");
  assert.equal(fx.object, "n");
  assert.equal(fx.escapeDc, 10, "its DC is as it was");
  // The way out is as it was: the escape action, a check against DC 10.
  const out = withDice(s, (c) => apply(c, { type: "escape", actor: "fighter" }, PAT), (r) => r.ok && of(r, "check")[0]?.success === true);
  assert.equal(out.s.entities.fighter.cond.restrained, undefined, "a success after the rest frees it");
});

// T309 (4): a hidden creature held in a net that escapes each turn is told to the DM once for the hold, not again each turn.
test("the DM is told once per hold when a creature the party does not know of keeps trying to escape: the action is spent each time, nothing is rolled, and the mark is never sent", () => {
  const s0 = hall([net("n", 0, 0, { state: "hidden" })]);
  ok(apply(s0, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Lurker", hidden: true }, DM));
  ok(apply(s0, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: -1 }, name: "Ghost", hidden: true }, DM));
  const [lurker, ghost] = ["Lurker", "Ghost"].map((n) => Object.values(s0.entities).find((e) => e.name === n));
  lurker.abil.dex = 1;
  const { s } = withDice(s0, (c) => trip(c, lurker.id), (res) => of(res, "save")[0]?.success === false);
  const sent = JSON.stringify(view(s, PAT));
  const rng = s.rng;
  const first = ok(apply(s, { type: "escape", actor: lurker.id }, DM));
  assert.equal(manuals(first).length, 1, "told the first time");
  const again = ok(apply(s, { type: "escape", actor: lurker.id }, DM));
  assert.deepEqual(again.events, [], "not again: no manual, no check, nothing");
  ok(apply(s, { type: "escape", actor: lurker.id }, DM));
  assert.equal(s.rng, rng, "no die was drawn, any time");
  assert.ok(heldBy(s, lurker.id), "the DM frees it, as before");
  // Another creature's try at the same hold is new, and is told once.
  s.entities[ghost.id].pos = { ...s.entities[lurker.id].pos };
  const help = ok(apply(s, { type: "escape", actor: ghost.id, of: lurker.id }, DM));
  assert.equal(manuals(help).length, 1, "a different creature trying is told");
  assert.deepEqual(manuals(ok(apply(s, { type: "escape", actor: ghost.id, of: lurker.id }, DM))), [], "and only once");
  assert.equal(JSON.stringify(view(s, PAT)), sent, "the party's view does not change, and `told` is not in it");
  assert.ok(!JSON.stringify(view(s, PAT)).includes("told"));
  // The DM frees it: the hold, and its mark with it, is gone.
  ok(apply(s, { type: "endEffect", effect: heldBy(s, lurker.id).id }, DM));
  assert.equal(heldBy(s, lurker.id), undefined);
});
