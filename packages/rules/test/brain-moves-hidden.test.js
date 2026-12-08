// #1456 (DEBT T212): a foe the party knows of moves as if a creature the party does not know of were not there. The monster brain (ai.js) plans on the ways the engine offers
// (engine/world.js `moveOptions`), and for such a foe those ways leave out the creatures the party does not know of: their space neither blocks it, nor costs more, nor is refused as a
// place to stop. So a seen flyer whose way ends where a creature stands on a loft not revealed goes where it goes with that creature dead or gone, or with no loft at all; it is left
// sharing the space, and the DM alone is told (a `manual`, `partial`, no dice). A foe the party does not know of moves on the real map as before. Each case is held to the same table
// with no loft (or no hidden creature) and fails with `moveOptions` counting every creature again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current, moveOptions } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const CELLS = ["5,0", "6,0", "4,0", "5,1", "5,-1", "6,-1", "4,1"];
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r},${h.z ?? 0}`;

// An open field, the wizard at `wizard` and the others far off; `Wing`, a flying sword the party sees, `wz` feet up at 7,-1; a loft 8 feet up over CELLS in a room not revealed
// (`loft` false: none), and on it at `at` a goblin the party does not know of (`who`: "alive", "dead", "nobody"). `hidden`: the DM hid it instead (on the ground, with no loft).
// `wingHidden`: the DM hid Wing too (a foe the party does not know of). Then a fight, and Wing's turn.
function table({ who = "alive", loft = true, at = { q: 5, r: -1, z: 8 }, wizard = { q: 3, r: 0 }, wz = 18, hidden = false, wingHidden = false, monster = "animated-flying-sword", from = { q: 7, r: -1 }, lurks = "goblin-warrior" } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: [...CELLS, "3,0", "2,0", "3,1"], revealed: true });
  if (loft) {
    s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles: Object.fromEntries(CELLS.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: CELLS, revealed: false });
  }
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", wizard], ["fighter", { q: -5, r: 5 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  must(s, { type: "spawn", monster, at: { q: 8, r: -6 }, name: "Wing" });
  const wing = byName(s, "Wing");
  wing.pos = { ...from, z: wz };
  // The fight first (one the DM hid in the arena would join it, shown: nobody fights unseen), then the creature, as the DM puts one in during it.
  must(s, { type: "startEncounter", center: { q: 4, r: 0 }, radius: 7 });
  must(s, { type: "spawn", monster: lurks, at: { q: -6, r: 0 }, name: "Lurker", hidden: true });      // outside the arena: put in by hand, it does not join the fight
  const l = byName(s, "Lurker");
  l.pos = { ...at };
  if (!hidden) delete l.hidden;
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
  if (wingHidden) wing.hidden = true;
  // #1481: a flyer may now land (it could not come down to the ground from 8 feet up, and these tests pinned where it hung). The field is rock but for where the party stands, so a flyer in the
  // air has nowhere to land and plans as it did: its way is the same one, ending in the loft's cells.
  if (wz > 0) { const stand = new Set(Object.values(s.entities).filter((e) => e.side === "party").map((e) => `${e.pos.q},${e.pos.r}`)); for (const k of Object.keys(lv.tiles)) if (!stand.has(k)) lv.tiles[k] = { t: "rock" }; }
  for (let i = 0; i < 10 && current(s) !== wing.id; i++) must(s, { type: "endTurn", actor: current(s) });
  assert.equal(current(s), wing.id, "Wing's turn");
  return { s, wing, lurker: byName(s, "Lurker") };
}
// Wing's turn played by the brain: the action it chose and what each step did. `rng`: the dice as they stand after it.
function play(opts) {
  const t = table(opts), acts = [], events = [];
  for (let i = 0; i < 12 && current(t.s) === t.wing.id; i++) {
    const a = aiStep(t.s, t.wing.id) ?? { type: "endTurn", actor: t.wing.id };
    acts.push(a);
    const r = apply(t.s, a, DM);
    if (!r.ok) { acts.push({ refused: r.error }); apply(t.s, { type: "endTurn", actor: t.wing.id }, DM); break; }
    events.push(...r.events);
  }
  return { ...t, acts, events, rng: t.s.rng };
}
const notes = (events) => events.filter((x) => x.type === "manual" && /does not know of/.test(x.text ?? ""));
// The note of a foe the party sees that ended standing on a floor players are not sent (world.js `unsentFloorNote`, #1508, DEBT T252): the loft here. For the DM alone as well.
const floorNotes = (events) => events.filter((x) => x.type === "manual" && /ended its move standing on a floor the party has not made out/.test(x.text ?? ""));
const plain = (events) => JSON.stringify(events.filter((x) => !notes([x]).length && !floorNotes([x]).length));

test("the case: with the goblin on the loft alive, Wing's way ends where it stands", () => {
  const p = play({ who: "nobody" });
  const mv = p.acts.find((a) => a.type === "move");
  assert.ok(mv, "Wing moves");
  assert.equal(key(mv.to), "5,-1,8", "with nobody there it stops where the goblin stands in the other table");
});

for (const who of ["alive", "dead", "nobody"]) test(`a foe the party sees moves as with no loft, the goblin on it ${who}`, () => {
  const a = play({ who }), b = play({ loft: false, who: "nobody" });
  assert.deepEqual(a.acts, b.acts, "the same actions, the same moves");
  assert.deepEqual(a.wing.pos, b.wing.pos, "it ends where it ends with no loft");
  assert.equal(plain(a.events), plain(b.events), "every event but the DM's note is the same");
  assert.equal(a.rng, b.rng, "the same dice");
  if (who === "alive") assert.equal(key(a.wing.pos), key(a.lurker.pos), "it shares the goblin's space");
  assert.equal(floorNotes(b.events).length, 0, "with no loft there is no floor to tell of");
  const f = floorNotes(a.events);
  assert.equal(f.length, 1, "the DM is told once that it stands on the loft");
  assert.equal(f[0].partial, true, "for the DM alone");
  assert.equal(f[0].actor, a.wing.id);
});

test("the DM alone is told, once, where it ended in the space of a creature the party does not know of; no die is drawn", () => {
  const a = play({ who: "alive" }), b = play({ who: "nobody" });
  const n = notes(a.events);
  assert.equal(n.length, 1, "one note");
  assert.equal(n[0].partial, true, "for the DM alone");
  assert.equal(n[0].actor, a.wing.id);
  assert.match(n[0].text, /Wing ended its move in the space where Lurker stands/);
  assert.equal(notes(b.events).length, 0, "with nobody there, nothing is told");
  assert.equal(a.rng, b.rng, "the note draws no dice");
});

test("a way that only passes through such a creature's space is not told of", () => {
  // A flying sword the DM hid, in the air on a cell of Wing's way that is not its last.
  const b = play({ who: "nobody" });
  const path = b.events.filter((x) => x.type === "moved" && x.id === b.wing.id).flatMap((x) => x.path);
  assert.ok(path.length >= 2, "a way of more than one step");
  const mid = path[path.length - 2];
  const a = play({ who: "alive", hidden: true, at: mid, lurks: "animated-flying-sword" });
  const went = a.events.filter((x) => x.type === "moved" && x.id === a.wing.id).flatMap((x) => x.path);
  assert.ok(went.some((h) => key(h) === key(a.lurker.pos)), "the hidden case happened: the way went through its space");
  assert.deepEqual(a.wing.pos, b.wing.pos, "it goes where it goes with nobody there");
  assert.notEqual(key(a.wing.pos), key(a.lurker.pos));
  assert.equal(notes(a.events).length, 0, "it ended elsewhere: nothing is told");
});

test("on open ground, a walker the party sees goes into the space of a creature the DM hid as if it were not there", () => {
  const go = (who) => play({ who, loft: false, hidden: true, monster: "goblin-warrior", wz: 0, from: { q: 7, r: -1 }, at: { q: 4, r: 0, z: 0 }, wizard: { q: 2, r: 1 } });
  const none = go("nobody"), mv = none.acts.find((x) => x.type === "move");
  assert.ok(mv, "the walker moves");
  const at = { ...mv.to, z: mv.to.z ?? 0 };
  const run = (who) => play({ who, loft: false, hidden: true, monster: "goblin-warrior", wz: 0, from: { q: 7, r: -1 }, at, wizard: { q: 2, r: 1 } });
  const a = run("alive"), d = run("dead");
  for (const x of [a, d]) {
    assert.deepEqual(x.acts, none.acts);
    assert.deepEqual(x.wing.pos, none.wing.pos);
    assert.equal(plain(x.events), plain(none.events));
    assert.equal(x.rng, none.rng);
  }
  assert.equal(key(a.wing.pos), key(a.lurker.pos), "the hidden case happened: it stands in the hidden goblin's space");
  assert.equal(notes(a.events).length, 1);
  assert.equal(notes(d.events).length, 0, "a body is no one to settle with");
});

test("a foe the party does not know of plans on the real map: it does not stop where a creature stands", () => {
  const a = table({ who: "alive", wingHidden: true }), b = table({ who: "nobody", wingHidden: true });
  assert.ok(unknown(a.s, a.wing), "the party does not know of Wing");
  assert.equal(moveOptions(a.s, a.wing).get("5,-1,8")?.canStop, false, "the goblin's space is no place to stop");
  assert.equal(moveOptions(b.s, b.wing).get("5,-1,8")?.canStop, true, "with nobody there it is");
  const mA = aiStep(a.s, a.wing.id), mB = aiStep(b.s, b.wing.id);
  assert.equal(key(mB.to), "5,-1,8");
  assert.notEqual(key(mA.to), "5,-1,8", "it goes elsewhere, as before #1456");
});

test("a creature the party knows of still refuses a place to stop: only those the party does not know of are passed over", () => {
  const t = table({ who: "alive" });
  delete t.lurker.hidden;
  t.s.map.regions.find((r) => r.id === "loftroom").revealed = true;
  assert.ok(!unknown(t.s, t.lurker), "the party now knows of the goblin");
  assert.equal(moveOptions(t.s, t.wing).get("5,-1,8")?.canStop, false);
  const u = table({ who: "alive" });
  assert.equal(moveOptions(u.s, u.wing).get("5,-1,8")?.canStop, true, "not knowing of it, Wing may stop there");
});
