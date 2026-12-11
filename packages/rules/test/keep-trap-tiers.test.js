// Cliff Keep traps, their tiers (#1549, DEBT T272, T307): the seven SRD sample traps the keep places, each played through `apply()` from the finding to the effect and the disarming, and what each still hands to the DM.
//   - Six of the seven are not raised: after #1523, #1530 and #1540 every one of them was run for its trigger, its save and damage, its reset and its Iron Spike, but not one was run in full by the SRD text. The Poisoned Needle is `auto` since #1585: #1577 built its failed disarm and its hour, and a lock that links it sets it off (trap-needle.test.js). An entry's tier says so honestly.
//   - Each test below plays what the engine does, then pins the one thing it does not (a `manual` step, a missing use), so that a later change that builds it fails
//     the test and its comment says to raise the tier then. `trap-study.test.js` holds the same tripwire for the five that are found by a Study or a Search and wedged with a spike (they must not be `auto`).
//   - What each test plays is on the DM's tools too: the DM's `setObject` for "or a similar object".
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const obj = (s, id) => s.map.objects.find((o) => o.id === id);
const thing = (id, def, q, r, more = {}) => ({ id, def, level: "ground", at: { q, r }, state: CONTENT.objects[def].initial, ...more });
const of = (res, type) => res.events.filter((e) => e.type === type);

// An open stone floor with the given objects on it. Pat's fighter stands at -2,0; the rest of the party is out of the way. Nothing can end the test.
function floor(objects = []) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  [["wizard", 5, -5], ["cleric", 5, -4], ["rogue", 5, -3]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  for (const e of Object.values(s.entities)) if (e.side === "party") e.hp = e.maxHp = 400;
  return s;
}
const walkTo = (s, q, r, actor = "fighter") => ok(apply(s, { type: "move", actor, to: { q, r } }, actor === "fighter" ? PAT : DM));
const search = (s) => ok(apply(s, { type: "search", actor: "fighter" }, PAT));
const study = (s) => ok(apply(s, { type: "search", mode: "study", actor: "fighter" }, PAT));
const useOn = (s, object, verb) => apply(s, { type: "use", actor: "fighter", object, verb }, PAT);
const spike = (s) => ok(apply(s, { type: "give", actor: "fighter", item: "Iron Spike" }, DM));
const manuals = (r) => of(r, "manual").map((e) => e.text);
const EASY = { dc: { find: 1 } };
// A seed on which the wanted thing happens: the dice are the engine's own.
const withDice = (s, act, want) => {
  for (let seed = 1; seed < 400; seed++) { const c = structuredClone(s); c.rng = seed; const r = act(c); if (want(r, c)) return { s: c, r }; }
  throw new Error("no seed gave the wanted outcome");
};

test("every entry still lints, and no one of the seven is raised: each keeps a part of the SRD text the engine does not run", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  for (const id of ["collapsing-roof", "falling-net", "fire-casting-statue", "hidden-pit", "spiked-pit", "poisoned-darts"]) assert.equal(CONTENT.objects[id].tier, "assist", id);
  // Why the statue and the darts stay `assist` since #1665 (the glyph and the holes are second finds the engine runs): the SRD's "sharp tool" and what the holes are plugged with are asked of nobody (the object vocabulary can
  // spend an item with `cost` but cannot ask for one that is kept), so the DM may refuse a defacing or a plugging; wedging something that is not an Iron Spike is the DM's; the darts have no path in the SRD (a `manual` step); and
  // Isaac's question k06 (which of these he would have the engine take on) is open. `trap-stages.test.js` plays both second finds.
  // #1585 raised the needle: a lock links it (`uses: ["pick"]`), so opening the lock with a pick sets it off, and the key and Knock do not (trap-needle.test.js). Every part of its SRD text is run, and the DM is told nothing at the find
  // but how the map wires it. The SRD's "At Higher Levels" scaling is a placed object's `dc.save` and the DM's, as for every trap here.
  assert.equal(CONTENT.objects["poisoned-needle"].tier, "auto");
  assert.doesNotMatch(of(search(floorWithNeedle()), "manual").map((e) => e.text).join(" "), /No lock is linked to it/);
  assert.equal(CONTENT.objects["rolling-stone"].tier, "manual");
});

test("Hidden Pit: found by a Study, it drops the creature for 1d6 and stays open; a spike wedged under the lid makes it safe. the fall puts the creature at the bottom of the pit, where only a Climb Speed, climbing gear or magic gets it out (pit-place.test.js)", () => {
  const s = floor([thing("p", "hidden-pit", 0, 0, EASY)]);
  walkTo(s, -1, 0);
  assert.equal(of(search(s), "check")[0].found, 0, "a Search does not find it");
  assert.equal(of(study(s), "check")[0].found, 1);
  assert.equal(obj(s, "p").state, "found");
  // Disarmed: a spike, one action; the lid is shut and the pit is crossed without a fall.
  const w = structuredClone(s);
  assert.equal(useOn(w, "p", "wedge").ok, false, "no spike, no wedge");
  spike(w);
  ok(useOn(w, "p", "wedge"));
  assert.equal(obj(w, "p").state, "safe");
  assert.equal(of(walkTo(w, 0, 0), "fell").length, 0);
  // Sprung: the fall is 10 feet, 1d6 Bludgeoning, no save, and the lid is open for the next creature as well.
  const r = walkTo(s, 0, 0);
  assert.equal(obj(s, "p").state, "open");
  assert.equal(of(r, "fell")[0].feet, 10);
  const hit = of(r, "damage");
  assert.equal(hit.length, 1);
  assert.deepEqual([hit[0].dice.length, hit[0].dice[0].sides, hit[0].dtype], [1, 6, "bludgeoning"]);
  assert.equal(of(r, "save").length, 0);
  // Built (#1555): the 10-foot pit is a place. The fighter is at the bottom, 10 feet down on the lid's hex, and the smooth walls keep it there without a Climb Speed, climbing gear or magic: the SRD's "Escape" (pit-place.test.js).
  assert.deepEqual(s.entities.fighter.pos, { q: 0, r: 0, z: -10 });
  assert.throws(() => walkTo(s, 1, 0), /smooth walls/);
  assert.deepEqual(s.entities.fighter.pos, { q: 0, r: 0, z: -10 });
  s.entities.fighter.gear = ["Climber's Kit"];
  walkTo(s, 1, 0);
  assert.deepEqual(s.entities.fighter.pos, { q: 1, r: 0, z: 0 });
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 1 } }, DM));
  assert.equal(of(walkTo(s, 0, 0, "cleric"), "fell").length, 1, "the lid stays open: the next creature falls too");
  // What is left, so that a later change that builds it fails here and the tier is raised then: "an Iron Spike or a similar object" and Arcane Lock on the lid are the DM's (DEBT T307 (1)); a rope lowered by a creature
  // at the top is read by nothing, so the DM moves a creature out that way. The tier stays `assist` (trap-study.test.js holds it so as well).
  assert.match(CONTENT.objects["hidden-pit"].text, /rope lowered by someone at the top is the DM's/);
});

test("Spiked Pit: the same pit, with 2d8 Piercing after the 1d6 of the fall, and as open for the next creature", () => {
  const s = floor([thing("p", "spiked-pit", 0, 0, EASY)]);
  walkTo(s, -1, 0);
  assert.equal(of(study(s), "check")[0].found, 1);
  const w = structuredClone(s);
  spike(w);
  ok(useOn(w, "p", "wedge"));
  assert.equal(of(walkTo(w, 0, 0), "fell").length, 0);
  const r = walkTo(s, 0, 0);
  const hits = of(r, "damage");
  assert.deepEqual(hits.map((e) => [e.dtype, e.dice.length, e.dice[0].sides]), [["bludgeoning", 1, 6], ["piercing", 2, 8]]);
  assert.equal(obj(s, "p").state, "open");
  assert.deepEqual(s.entities.fighter.pos, { q: 0, r: 0, z: -10 }, "held in the pit: the Escape paragraph is run (pit-place.test.js)");
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 1 } }, DM));
  assert.equal(of(walkTo(s, 0, 0, "cleric"), "damage").length, 2, "the lid stays open");
});

test("Fire-Casting Statue: found by a Search, it breathes the 15-foot Cone (DC 15 Dexterity, 2d10 Fire, half on a save) and a spike disarms it; the glyph is a second find (trap-stages.test.js), and a sharp tool for defacing it, a wedge of something that is not a spike and Isaac's open question k06 stay the DM's", () => {
  const s = floor([thing("st", "fire-casting-statue", 0, 0, { ...EASY, aim: { q: 3, r: 0 } })]);
  walkTo(s, -1, 0);
  assert.equal(of(study(s), "check")[0].found, 0, "a Study does not find it");
  const found = search(s);
  assert.equal(of(found, "check")[0].found, 1);
  assert.deepEqual(manuals(found), [], "built (#1665): the glyph is a second find, so finding the plate leaves nothing to tell the DM");
  assert.deepEqual(CONTENT.objects["fire-casting-statue"].use.map((u) => u.id), ["wedge", "read", "deface"], "the glyph is read and defaced by uses of its own, which only a creature that has found it is offered (trap-stages.test.js)");
  // What is left, so the tier stays `assist`: the object vocabulary can require an item without spending it by nothing, so the SRD's "sharp tool" is not asked for (the DM may refuse the defacing: the find's note says so); and wedging
  // something that is not an Iron Spike is the DM's. A later change that builds either fails here, and the tier is raised then.
  assert.equal(CONTENT.objects["fire-casting-statue"].use.find((u) => u.id === "deface").cost, undefined, "no sharp tool is asked for");
  assert.match(CONTENT.objects["fire-casting-statue"].find.then.note, /DM may refuse it/);
  const w = structuredClone(s);
  spike(w);
  ok(useOn(w, "st", "wedge"));
  assert.equal(of(walkTo(w, 0, 0), "triggered").length, 0);
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 2, r: 0 } }, DM));
  const r = walkTo(s, 0, 0);
  assert.deepEqual(of(r, "save").map((e) => [e.id, e.abil, e.dc]).sort(), [["cleric", "dex", 15], ["fighter", "dex", 15]]);
  assert.ok(of(r, "damage").every((e) => e.dtype === "fire" && e.dice.length === 2 && e.dice[0].sides === 10));
  assert.equal(obj(s, "st").state, "pressed");
});

test("Poisoned Darts: found by a Search, 1d3 darts of 1d6 Poison on a failed DC 13 Dexterity save, a spike disarms; the holes are a second find (trap-stages.test.js); the darts' path and what the holes are plugged with stay the DM's", () => {
  const s = floor([thing("d", "poisoned-darts", 0, 0, EASY)]);
  walkTo(s, -1, 0);
  const found = search(s);
  assert.equal(of(found, "check")[0].found, 1);
  assert.match(manuals(found).join(" "), /gives the darts no path/, "the DM is told that the SRD gives the darts no path when the plate is found");
  assert.deepEqual(CONTENT.objects["poisoned-darts"].use.map((u) => u.id), ["wedge", "plug"], "built (#1665): the holes are a second find and plugging them a use of its own");
  assert.equal(CONTENT.objects["poisoned-darts"].use.find((u) => u.id === "plug").cost, undefined, "nothing to plug them with is asked for: the DM may refuse it");
  const w = structuredClone(s);
  spike(w);
  ok(useOn(w, "d", "wedge"));
  assert.equal(of(walkTo(w, 0, 0), "triggered").length, 0);
  const hit = withDice(s, (c) => walkTo(c, 0, 0), (r) => of(r, "damage").length === 1);
  assert.equal(of(hit.r, "save")[0].dc, 13);
  assert.deepEqual([of(hit.r, "damage")[0].dtype, of(hit.r, "damage")[0].dice.every((d) => d.sides === 6)], ["poison", true]);
  assert.equal(obj(hit.s, "d").state, "pressed");
  // What is missing: the SRD gives the darts no path, so the engine hits the creature on the plate and tells the DM to judge who else is in it.
  assert.match(manuals(hit.r).join(" "), /darts' path/);
});

function floorWithNeedle() { const s = floor([thing("n", "poisoned-needle", 0, 0, EASY)]); walkTo(s, -1, 0); return s; }

test("Poisoned Needle: found by a Search, a DC 15 Sleight of Hand disarms it, a failed check or opening the lock otherwise sets it off (DC 11 Constitution, 1d10 Poison, Poisoned for an hour); the lock that sets it off is trap-needle.test.js", () => {
  const s0 = floor([thing("n", "poisoned-needle", 0, 0, EASY)]);
  walkTo(s0, -1, 0);
  assert.equal(of(search(s0), "check")[0].found, 1);
  assert.equal(obj(s0, "n").state, "found");
  const done = withDice(s0, (c) => useOn(c, "n", "disarm"), (r, c) => r.ok && obj(c, "n").state === "safe");
  assert.equal(of(done.r, "check").find((e) => e.skill === "sleight-of-hand").dc, 15);
  // Built (#1577): a failed check sets it off ("On a failed check, the creature triggers the trap").
  const failed = withDice(s0, (c) => useOn(c, "n", "disarm"), (r, c) => r.ok && obj(c, "n").state === "sprung");
  assert.equal(of(failed.r, "save")[0].dc, 11);
  // Opening the lock any other way: the save, the damage (half on a save) and the Poisoned condition, for an hour.
  const bad = withDice(s0, (c) => ok(useOn(c, "n", "open-lock")), (r) => of(r, "save")[0].success === false);
  assert.equal(of(bad.r, "save")[0].dc, 11);
  assert.deepEqual([of(bad.r, "damage")[0].dtype, of(bad.r, "damage")[0].dice[0].sides], ["poison", 10]);
  assert.ok(bad.s.entities.fighter.cond?.poisoned, "Poisoned");
  assert.equal(obj(bad.s, "n").state, "sprung");
  // Built (#1577): the hour is the engine's, so no `manual` step is left to say it.
  assert.doesNotMatch(manuals(bad.r).join(" "), /the DM ends it/);
  assert.equal(manuals(bad.r).length, 0);
  const held = withDice(s0, (c) => ok(useOn(c, "n", "open-lock")), (r) => of(r, "save")[0].success === true);
  const roll = of(held.r, "damage")[0];
  assert.equal(roll.amount, Math.floor(roll.dice[0].value / 2), "half damage on a save");
  assert.ok(!held.s.entities.fighter.cond?.poisoned);
});

test("Falling Net: found by a Search, DC 10 Dexterity or Restrained until it escapes (trap-net-escape.test.js), the wire can be cut; the Net's attack roll and its Immunity to Bludgeoning stay the DM's, so it stays assist", () => {
  const s = floor([thing("n", "falling-net", 0, 0, { ...EASY, dc: { find: 1, save: 40 } })]);
  walkTo(s, -1, 0);
  assert.equal(of(search(s), "check")[0].found, 1);
  const cut = structuredClone(s);
  ok(useOn(cut, "n", "cut"));
  assert.equal(obj(cut, "n").state, "safe");
  assert.equal(of(walkTo(cut, 0, 0), "triggered").length, 0);
  const r = walkTo(s, 0, 0);
  assert.equal(of(r, "save")[0].abil, "dex");
  assert.ok(s.entities.fighter.cond.restrained);
  // Built (#1552): the Restrained has a way out (the `escape` action, a creature within reach, the Net broken, a Huge creature never held: trap-net-escape.test.js).
  assert.doesNotMatch(manuals(r).join(" "), /Nothing ends it yet/);
  assert.ok(apply(s, { type: "escape", actor: "fighter" }, PAT).ok);
  // What is left, so that a later change that builds it fails here and the tier is raised then: the engine makes no attack roll at a map object, so the Net's AC 10 and its Immunity to Bludgeoning, Poison and Psychic
  // damage (data has no immunity for an object) are the DM's, told when the Net falls; and a Huge creature's automatic success is "never held" after a save that is still rolled.
  assert.match(manuals(r).join(" "), /attacks the Net \(AC 10, 5 Hit Points, Immune to Bludgeoning, Poison and Psychic damage\), the DM rolls it/);
  assert.equal(CONTENT.objects["falling-net"].triggers[0].effects[0].onFail[0].largest, "large");
});

test("Collapsing Roof: found by a Search, the wire can be cut, otherwise DC 13 Dexterity for 2d10 Bludgeoning (half on a save) for the creature that crosses it; the rest beneath the ceiling and the rubble are the DM's", () => {
  const s = floor([thing("c", "collapsing-roof", 0, 0, { ...EASY, dc: { find: 1, save: 13 } })]);
  walkTo(s, -1, 0);
  assert.equal(of(search(s), "check")[0].found, 1);
  const cut = structuredClone(s);
  ok(useOn(cut, "c", "cut"));
  assert.equal(of(walkTo(cut, 0, 0), "triggered").length, 0);
  const { s: failed, r } = withDice(s, (c) => walkTo(c, 0, 0), (res) => of(res, "save")[0].success === false);
  assert.equal(of(r, "save")[0].dc, 13);
  assert.equal(obj(failed, "c").state, "sprung");
  const dmg = of(r, "damage");
  assert.deepEqual([dmg[0].dtype, dmg[0].dice.length, dmg[0].dice[0].sides], ["bludgeoning", 2, 10], "2d10 on a failed save");
  const held = withDice(s, (c) => walkTo(c, 0, 0), (res) => of(res, "save")[0].success === true);
  assert.equal(of(held.r, "damage")[0].amount, Math.floor(of(held.r, "damage")[0].dice.reduce((a, d) => a + d.value, 0) / 2), "half on a save");
  // What is missing: the SRD gives no size for the "unstable section of ceiling" and the vocabulary has no rubble (Difficult Terrain) for an object's steps: both stay with the DM.
  assert.match(manuals(r).join(" "), /Every other creature beneath the collapsing ceiling section makes the same save\. The rubble is Difficult Terrain/);
});

test("Rolling Stone: found by a Study, a spike disarms it, and when it is sprung the DM is handed the whole of the rolling", () => {
  const s = floor([thing("r", "rolling-stone", 0, 0, EASY)]);
  walkTo(s, -1, 0);
  assert.equal(of(study(s), "check")[0].found, 1);
  const w = structuredClone(s);
  spike(w);
  ok(useOn(w, "r", "wedge"));
  assert.equal(obj(w, "r").state, "safe");
  const r = walkTo(s, 0, 0);
  assert.equal(obj(s, "r").state, "rolling");
  assert.match(manuals(r).join(" "), /A stone with a 5-foot radius rolls/);
  assert.equal(CONTENT.objects["rolling-stone"].tier, "manual");
});
