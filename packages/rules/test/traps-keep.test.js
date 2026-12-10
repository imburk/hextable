// Cliff Keep traps (#1523, DEBT T269 (11), (12)): what the engine now does of the four SRD traps the keep's map places, from data.
//   - a trigger `turn` (a creature that starts its turn on the object) and `reset` (the trap comes back at the start of the next turn, and only `times` times): the Fire-Casting Statue, Poisoned Darts;
//   - `times` as dice: Poisoned Darts' 1d3 darts, each 1d6;
//   - `cone`: the statue's 15-foot Cone, from the object toward its `aim`.
// The map's own objects are the hextable-homebrew repository's and are not copied here; the keep's map was linted from there by hand (see the pull request).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { lintPack } from "../src/content/schema.js";
import { apply, current } from "../src/engine.js";
import * as H from "../src/hex.js";
import { lintMap, newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { unknown } from "../src/vision.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const obj = (s, id) => s.map.objects.find((o) => o.id === id);
const thing = (id, def, q, r, more = {}) => ({ id, def, level: "ground", at: { q, r }, state: CONTENT.objects[def].initial, ...more });

// An open stone floor with the given objects on it. Pat's fighter stands at -2,0; the rest of the party is out of the way (5,-5, 5,-4, 5,-3).
function floor(objects = []) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  [["wizard", 5, -5], ["cleric", 5, -4], ["rogue", 5, -3]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  for (const e of Object.values(s.entities)) if (e.side === "party") e.hp = e.maxHp = 400;      // a trap cannot end the test
  return s;
}
const walkTo = (s, q, r, actor = "fighter") => ok(apply(s, { type: "move", actor, to: { q, r } }, actor === "fighter" ? PAT : DM));
const of = (res, type) => res.events.filter((e) => e.type === type);
const fires = (res) => of(res, "triggered").length;
// A fight with a goblin far off (it is told to end its turns): the party's creature moves first.
function fight(s) {
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 4 }, name: "Goblin" }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  s.encounter.order = s.encounter.order.filter((x) => x.id === "fighter" || s.entities[x.id].name === "Goblin");
  s.encounter.turn = s.encounter.order.findIndex((x) => x.id === "fighter");
  return s;
}
// End turns (the DM's, as auto-play does) until it is `id`'s turn; returns the events of every turn begun.
function untilTurnOf(s, id) {
  const events = [];
  for (let i = 0; i < 12; i++) {
    const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    events.push(...r.events);
    if (current(s) === id) return events;
  }
  throw new Error(`the turn never came to ${id}`);
}
const withDice = (s, act, want) => {
  for (let seed = 1; seed < 400; seed++) { const c = structuredClone(s); c.rng = seed; const r = act(c); if (want(r, c)) return { s: c, r }; }
  throw new Error("no seed gave the wanted outcome");
};

test("the pack still lints, and the linter holds the new words to what they mean", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  const bad = (id, change) => { const o = structuredClone(CONTENT.objects[id]); change(o); return lintPack({ pack: PACKS[0].pack, objects: [o] }).join(" | "); };
  assert.match(bad("fire-casting-statue", (o) => { o.triggers[0].cone = 12; }), /`cone` must be the length of a Cone in feet, a multiple of 5/);
  assert.match(bad("fire-casting-statue", (o) => { o.triggers[0].area = 10; }), /an `area` or a `cone`, not both/);
  assert.match(bad("fire-casting-statue", (o) => { delete o.triggers[0].effects; }), /a `cone` needs effects/);
  assert.match(bad("fire-casting-statue", (o) => { o.triggers[2].effects = [{ fall: 10 }]; }), /a `calm` trigger only puts the object back/);
  assert.match(bad("fire-casting-statue", (o) => { o.triggers[2].calm = false; }), /`calm` is true or left out/);
  assert.match(bad("fire-casting-statue", (o) => { o.reset = { from: "pressed", to: "pressed" }; }), /two of its states/);
  assert.match(bad("fire-casting-statue", (o) => { o.reset = { from: "pressed", to: "nowhere" }; }), /two of its states/);
  assert.match(bad("poisoned-darts", (o) => { o.reset.times = 7; }), /`reset.times` is a whole number from 1 to 6/);
  assert.match(bad("poisoned-darts", (o) => { o.reset.when = "never"; }), /reset/);
  assert.match(bad("poisoned-darts", (o) => { o.triggers[0].effects[0].onFail[0].times = "10d10"; }), /plain dice \(like 1d3\) of at most 10 in all/);
  assert.match(bad("poisoned-darts", (o) => { o.triggers[0].effects[0].onFail[0].times = "1d3+1"; }), /plain dice/);
  // Dice for `times` belong to an object's steps alone: a spell or a monster's action takes a whole number.
  const spell = structuredClone(CONTENT.spells["magic-missile"]); spell.effects = [{ damage: "1d6", type: "force", times: "1d3" }];
  assert.match(lintPack({ pack: PACKS[0].pack, spells: [spell] }).join(" | "), /`times` must be a positive whole number/);
  const near = structuredClone(CONTENT.objects["poisoned-darts"]); near.reset.times = 3;
  assert.deepEqual(lintPack({ pack: PACKS[0].pack, objects: [near] }), []);
});

test("a map's `aim` must be a hex of its level, on an object that has a Cone to aim; `fired` a count", () => {
  const map = (more) => newMap({ id: "m", name: "M", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "G", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 3).map((h) => [H.col(h), { t: "stone" }])) }], objects: [thing("st", "fire-casting-statue", 0, 0, more)] });
  assert.deepEqual(lintMap(map({ aim: { q: 2, r: 0 } })), []);
  assert.match(lintMap(map({ aim: { q: 9, r: 9 } })).join(), /aim that is not a hex of its level/);
  assert.match(lintMap(map({ fired: -1 })).join(), /count of times gone off/);
  const pit = newMap({ id: "m", name: "M", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "G", z: 0, tiles: { "0,0": { t: "stone" } } }], objects: [thing("p", "hidden-pit", 0, 0, { aim: { q: 0, r: 0 } })] });
  assert.match(lintMap(pit).join(), /no Cone to aim/);
});

test("Poisoned Darts: a failed save is struck by 1d3 darts, each its own 1d6, and the table is told the count", () => {
  const s0 = floor([thing("d", "poisoned-darts", 0, 0, { dc: { save: 30 } })]);
  const counts = new Set();
  for (let seed = 1; seed < 60; seed++) {
    const s = structuredClone(s0); s.rng = seed;
    const r = walkTo(s, 0, 0), t = of(r, "triggered")[0], dmg = of(r, "damage")[0];
    assert.equal(t.rolled.length, 1);
    assert.equal(t.rolled[0].dice, "1d3");
    assert.ok(t.rolled[0].total >= 1 && t.rolled[0].total <= 3);
    assert.equal(dmg.dice.length, t.rolled[0].total, "one 1d6 for each dart");
    assert.ok(dmg.dice.every((d) => d.sides === 6));
    assert.equal(dmg.dtype, "poison");
    counts.add(t.rolled[0].total);
  }
  assert.deepEqual([...counts].sort(), [1, 2, 3], "every number of darts comes up");
  assert.deepEqual(CONTENT.objects["poisoned-darts"].triggers[0].effects[0].onFail[0].times, "1d3", "the pack's own data says it, the engine does not change it");
});

test("Poisoned Darts: a save that holds takes no dart and rolls no count (#1577): the count is each creature's own, rolled after its save", () => {
  const s0 = floor([thing("d", "poisoned-darts", 0, 0, { dc: { save: 1 } })]);
  const held = withDice(s0, (c) => walkTo(c, 0, 0), (r) => of(r, "save")[0].success);
  assert.equal(of(held.r, "damage").length, 0);
  assert.equal(of(held.r, "triggered")[0].rolled, undefined, "nothing was rolled for the creature that saved");
});

test("Poisoned Darts: in a fight it goes off again for the next turn's first step onto the plate, and has fired three times, it stays pressed", () => {
  const s = fight(floor([thing("d", "poisoned-darts", 0, 0, { state: "found" })]));
  assert.equal(current(s), "fighter");
  assert.equal(fires(walkTo(s, 0, 0)), 1);                           // 1st
  assert.equal(obj(s, "d").state, "pressed");
  assert.equal(obj(s, "d").fired, 1);
  assert.equal(fires(walkTo(s, 1, 0)), 0, "stepping off in a fight does not put the plate back");
  assert.equal(obj(s, "d").state, "pressed");
  assert.equal(fires(walkTo(s, 0, 0)), 0, "and stepping on it again the same turn goes off nothing: it has not reset");
  untilTurnOf(s, "fighter");                                          // the start of the next turn: it resets
  assert.equal(obj(s, "d").state, "found");
  assert.equal(fires(walkTo(s, 1, 0)), 0);
  assert.equal(fires(walkTo(s, 0, 0)), 1);                           // 2nd
  assert.equal(obj(s, "d").fired, 2);
  untilTurnOf(s, "fighter");
  assert.equal(fires(walkTo(s, 1, 0)) + fires(walkTo(s, 0, 0)), 1);   // 3rd
  assert.equal(obj(s, "d").fired, 3);
  untilTurnOf(s, "fighter");
  assert.equal(obj(s, "d").state, "pressed", "fewer than three times: it has fired three, so it does not reset");
  assert.equal(fires(walkTo(s, 1, 0)) + fires(walkTo(s, 0, 0)), 0);
  assert.equal(obj(s, "d").fired, 3);
});

test("Poisoned Darts: with no fight on there are no turns, so the plate comes up when the creature steps off, until it has fired three times", () => {
  const s = floor([thing("d", "poisoned-darts", 0, 0, { state: "found" })]);
  for (let n = 1; n <= 3; n++) {
    assert.equal(fires(walkTo(s, 0, 0)), 1, `time ${n}`);
    assert.equal(obj(s, "d").fired, n);
    walkTo(s, 1, 0);
    assert.equal(obj(s, "d").state, n < 3 ? "found" : "pressed");
  }
  assert.equal(fires(walkTo(s, 0, 0)), 0, "the fourth time nothing goes off");
});

test("Fire-Casting Statue: the Cone is 15 feet from the object toward its aim; each creature the party knows of in it makes the save, and one outside does not", () => {
  const s = floor([thing("st", "fire-casting-statue", 0, 0, { state: "found", aim: { q: 3, r: 0 } })]);
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 2, r: 0 } }, DM));         // in the Cone
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 0, r: 3 } }, DM));          // not
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 5, r: 0 } }, DM));         // beyond its 15 feet
  const r = walkTo(s, 0, 0);
  assert.deepEqual(of(r, "save").map((e) => e.id).sort(), ["cleric", "fighter"]);
  assert.equal(of(r, "damage").length, 2);
  assert.ok(of(r, "damage").every((e) => e.dtype === "fire"));
  assert.equal(of(r, "manual").length, 0, "nothing is left to the DM");
  assert.equal(obj(s, "st").state, "pressed");
});

test("Fire-Casting Statue: a creature the party does not know of in the Cone is left out and the DM alone told; the fire is the same as with none there", () => {
  const withGoblin = (who) => {
    const s = floor([thing("st", "fire-casting-statue", 0, 0, { state: "found", aim: { q: 3, r: 0 } })]);
    ok(apply(s, { type: "place", actor: "cleric", to: { q: 2, r: 0 } }, DM));
    if (who !== "nobody") {
      ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 4 }, name: "Lurker", hidden: true }, DM));
      const g = Object.values(s.entities).find((e) => e.name === "Lurker");
      g.pos = { q: 3, r: 0, z: 0 };
      if (who === "dead") { g.hp = 0; g.dead = true; }
      if (who === "alive") assert.ok(unknown(s, g), "the party does not know of it");
    }
    s.rng = 7;
    return { s, r: walkTo(s, 0, 0) };
  };
  const a = withGoblin("alive"), none = withGoblin("nobody");
  assert.deepEqual(of(a.r, "save").map((e) => e.id).sort(), ["cleric", "fighter"], "no save is rolled for the one the party does not know of");
  assert.deepEqual(a.r.events.filter((e) => e.type === "save" || e.type === "damage"), none.r.events.filter((e) => e.type === "save" || e.type === "damage"), "the same dice, the same saves and damage");
  const note = a.r.events.filter((e) => e.type === "manual");
  assert.equal(note.length, 1);
  assert.equal(note[0].partial, true);
  assert.match(note[0].text, /Lurker/);
  assert.match(note[0].text, /the engine left it out/);
  assert.equal(none.r.events.filter((e) => e.type === "manual").length, 0);
  const told = JSON.stringify(viewEvents(a.r.events, a.s, PAT));
  assert.ok(!told.includes("Lurker"), "players are not told of it");
  assert.equal(a.s.entities[Object.keys(a.s.entities).find((k) => a.s.entities[k].name === "Lurker")].hp, a.s.entities[Object.keys(a.s.entities).find((k) => a.s.entities[k].name === "Lurker")].maxHp);
  const dead = withGoblin("dead");
  assert.deepEqual(dead.r.events.filter((e) => e.type === "save" || e.type === "damage"), none.r.events.filter((e) => e.type === "save" || e.type === "damage"));
});

test("Fire-Casting Statue: with no `aim` on the map the Cone has no direction, so the creature on the plate takes it alone and the DM is told to add the rest", () => {
  const s = floor([thing("st", "fire-casting-statue", 0, 0, { state: "found" })]);
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 2, r: 0 } }, DM));
  const r = walkTo(s, 0, 0);
  assert.deepEqual(of(r, "save").map((e) => e.id), ["fighter"]);
  const note = of(r, "manual");
  assert.equal(note.length, 1);
  assert.equal(note[0].partial, true);
  assert.match(note[0].text, /gives it no direction/);
});

test("Fire-Casting Statue: it goes off for a creature that starts its turn on the plate, once the trap has reset at the start of that turn", () => {
  const s = fight(floor([thing("st", "fire-casting-statue", 0, 0, { state: "found", aim: { q: 3, r: 0 } })]));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM));         // put on the plate: placing sets nothing off
  assert.equal(obj(s, "st").state, "found");
  const one = untilTurnOf(s, "fighter");                                              // the goblin's turn, then the fighter's: it starts its turn there
  assert.equal(one.filter((e) => e.type === "triggered").length, 1);
  assert.equal(obj(s, "st").state, "pressed");
  const order = one.filter((e) => ["turn", "triggered", "save"].includes(e.type)).map((e) => e.type);
  assert.deepEqual(order, ["turn", "turn", "triggered", "save"], "the goblin's turn, the fighter's turn, then the fire");
  const two = untilTurnOf(s, "fighter");                                              // it resets at the goblin's turn and goes off again at the fighter's
  assert.equal(two.filter((e) => e.type === "triggered").length, 1);
  assert.ok(two.some((e) => e.type === "object" && e.object === "st" && e.state === "found"), "it reset");
  // A creature that is elsewhere at the start of its turn sets nothing off; one that steps on it the first time on a turn does, once.
  walkTo(s, 1, 0);
  const three = untilTurnOf(s, "fighter");
  assert.equal(three.filter((e) => e.type === "triggered").length, 0);
  assert.equal(obj(s, "st").state, "found");
  assert.equal(fires(walkTo(s, 0, 0)), 1);
  assert.equal(fires(walkTo(s, 1, 0)) + fires(walkTo(s, 0, 0)), 0, "not twice on one turn");
});

test("Fire-Casting Statue: outside a fight the plate comes up when the creature leaves it, so the next step onto it fires it again", () => {
  const s = floor([thing("st", "fire-casting-statue", 0, 0, { state: "found", aim: { q: 3, r: 0 } })]);
  assert.equal(fires(walkTo(s, 0, 0)), 1);
  walkTo(s, 1, 0);
  assert.equal(obj(s, "st").state, "found");
  assert.equal(fires(walkTo(s, 0, 0)), 1);
  assert.equal(obj(s, "st").fired, undefined, "the statue has no count: it resets every time");
});

test("a hidden statue plate fires for a creature that starts its turn on it and says nothing the party was not already told", () => {
  const s = fight(floor([thing("st", "fire-casting-statue", 0, 0, { aim: { q: 3, r: 0 } })]));      // hidden
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM));
  const events = untilTurnOf(s, "fighter");
  assert.equal(events.filter((e) => e.type === "triggered").length, 1);
  assert.equal(obj(s, "st").state, "pressed");
});

test("the pit objects are as before: the Hidden Pit's fall and the Spiked Pit's spikes, and the lid stays open", () => {
  for (const [def, spikes] of [["hidden-pit", false], ["spiked-pit", true]]) {
    const s = floor([thing("p", def, 0, 0)]);
    const r = walkTo(s, 0, 0);
    assert.equal(of(r, "fell").length, 1, def);
    assert.equal(of(r, "damage").some((e) => e.dtype === "piercing"), spikes, def);
    assert.equal(obj(s, "p").state, "open");
  }
});

test("the reader says what each part does, in plain words", () => {
  const statue = readEntry("object", CONTENT.objects["fire-casting-statue"]).lines.join("\n"), darts = readEntry("object", CONTENT.objects["poisoned-darts"]).lines.join("\n");
  assert.deepEqual(readEntry("object", CONTENT.objects["fire-casting-statue"]).problems ?? [], []);
  assert.deepEqual(readEntry("object", CONTENT.objects["poisoned-darts"]).problems ?? [], []);
  assert.match(statue, /starts its turn in a fight/);
  assert.match(statue, /15-foot Cone that starts at the object and points at the hex the placed object faces/);
  assert.match(statue, /at the start of each creature's turn, it goes from "pressed" \(called "pressed"\) back to "found"/);
  assert.match(statue, /Then a trigger `turn` goes off/);
  assert.doesNotMatch(darts, /Then a trigger `turn`/);
  assert.match(statue, /only matters while no fight is on/);
  assert.match(darts, /rolled as many times as the dice 1d3 show/);
  assert.match(darts, /fewer than 3 times/);
});

test("a plate that went off in a fight is live again once the fight is over, whoever steps on or off it; one that has gone off its three times is not", () => {
  for (const [def, setup] of [["poisoned-darts", {}], ["fire-casting-statue", { aim: { q: 3, r: 0 } }]]) {
    const s = fight(floor([thing("d", def, 0, 0, { state: "found", ...setup })]));
    assert.equal(fires(walkTo(s, 0, 0)), 1, def);
    walkTo(s, 1, 0);                                                    // off it in the fight: it stays pressed
    assert.equal(obj(s, "d").state, "pressed");
    ok(apply(s, { type: "endEncounter" }, DM));
    assert.equal(s.encounter, null);
    assert.equal(fires(walkTo(s, 0, 0)), 1, `${def}: the fight is over and the plate fires again`);
    walkTo(s, 1, 0);
    assert.equal(obj(s, "d").state, "found");
  }
  // A creature that was standing on it when the fight ended and steps off puts it back; the next one to step on sets it off.
  const s = fight(floor([thing("d", "poisoned-darts", 0, 0, { state: "found" })]));
  walkTo(s, 0, 0);
  ok(apply(s, { type: "endEncounter" }, DM));
  walkTo(s, 1, 0);
  assert.equal(obj(s, "d").state, "found");
  assert.equal(fires(walkTo(s, 0, 0)), 1);
  // The darts' count carries over: three firings in all, in a fight or out of one.
  const t = fight(floor([thing("d", "poisoned-darts", 0, 0, { state: "found" })]));
  walkTo(t, 0, 0);                                                     // 1st, in the fight
  ok(apply(t, { type: "endEncounter" }, DM));
  walkTo(t, 1, 0);
  assert.equal(fires(walkTo(t, 0, 0)), 1);                              // 2nd
  walkTo(t, 1, 0);
  assert.equal(fires(walkTo(t, 0, 0)), 1);                              // 3rd
  walkTo(t, 1, 0);
  assert.equal(obj(t, "d").state, "pressed");
  assert.equal(fires(walkTo(t, 0, 0)), 0);
  assert.equal(obj(t, "d").fired, 3);
});
