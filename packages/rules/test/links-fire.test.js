// Links that fire (#1530, DEBT T272 (3); docs/specs/maps-and-objects.md, "Build notes: links that fire"): a link with `fires: true` sets the linked object's trigger off for the creature that set the
// first object off, as Cliff Keep's plates do to the statues in its walls. The keep's own map is the hextable-homebrew repository's and is not copied here: these floors are made for the test.
//   - the linked object goes off as if the creature had set it off: the table is told, it goes to the state the link sets, its steps run from it;
//   - a Cone is laid from the linked object toward its `aim`: the creature on the plate is caught only if it stands in the Cone;
//   - `reset`, `times` and `fired` are the linked object's own; the plate comes up as before;
//   - the chain is planned and checked before anything changes: a depth cap, no loop, and a chain that cannot be carried out whole is cut back and handed to the DM;
//   - with no creature (the DM's tool) nothing goes off and the DM alone is told.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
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
const fires = (object, sets = "pressed") => ({ object, when: "pressed", sets, fires: true });
const doc = (objects) => newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }])) }], objects });

// An open stone floor with the given objects on it. Pat's fighter stands at -4,3; the rest of the party is out of the way (5,-5, 5,-4, 5,-3).
function floor(objects = []) {
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: doc(objects) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  [["fighter", -4, 3], ["wizard", 5, -5], ["cleric", 5, -4], ["rogue", 5, -3]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  for (const e of Object.values(s.entities)) if (e.side === "party") e.hp = e.maxHp = 400;      // a trap cannot end the test
  return s;
}
const put = (s, id, q, r) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
const walkTo = (s, q, r, actor = "fighter") => ok(apply(s, { type: "move", actor, to: { q, r } }, actor === "fighter" ? PAT : DM));
const of = (res, type) => res.events.filter((e) => e.type === type);
// The statue at 0,0 faces 3,0: its 15-foot Cone holds 1,0, 2,0 and 3,0. A plate in the Cone (1,0) and one behind the statue (-1,0), each wired to it.
const STATUE = () => thing("st", "fire-casting-statue", 0, 0, { state: "found", aim: { q: 3, r: 0 } });
const hall = () => floor([STATUE(), thing("in", "pressure-plate", 1, 0, { links: [fires("st")] }), thing("out", "pressure-plate", -1, 0, { links: [fires("st")] })]);
function fight(s) {
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 5 }, name: "Goblin" }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  s.encounter.order = s.encounter.order.filter((x) => x.id === "fighter" || s.entities[x.id].name === "Goblin");
  s.encounter.turn = s.encounter.order.findIndex((x) => x.id === "fighter");
  return s;
}
function untilTurnOf(s, id) {
  const events = [];
  for (let i = 0; i < 12; i++) {
    const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    events.push(...r.events);
    if (current(s) === id) return events;
  }
  throw new Error(`the turn never came to ${id}`);
}

test("the map linter: a link's keys are closed, `fires` is true or left out, and what it fires must have a trigger with steps that leads there, and an aim if it breathes a Cone", () => {
  const lint = (link, statue = {}) => lintMap(doc([{ ...STATUE(), ...statue }, thing("darts", "poisoned-darts", 3, 3), thing("lever", "lever", 2, 2), thing("pl", "pressure-plate", 1, 0, { links: [link] })])).join(" | ");
  assert.equal(lint(fires("st")), "");
  assert.equal(lint({ object: "st", when: "pressed", sets: "pressed" }), "", "a link that only sets a state is as before");
  assert.equal(lint(fires("darts")), "", "a trap with no Cone needs no aim");
  assert.match(lint({ ...fires("st"), trigger: 0 }), /has a link with "trigger", which a link does not have \(object, when, sets, fires, uses\)/);
  assert.match(lint({ ...fires("st"), fires: "yes" }), /`fires` is not true/);
  assert.match(lint({ ...fires("st"), fires: false }), /`fires` is not true/);
  assert.match(lint(fires("st", "safe")), /fires "st", whose kind has no trigger with steps that leads to "safe"/);
  assert.match(lint(fires("st", "found")), /no trigger with steps that leads to "found"/, "the statue's `leave` trigger has no steps");
  assert.match(lint({ object: "lever", when: "pressed", sets: "down", fires: true }), /fires "lever", whose kind has no trigger with steps/);
  const noAim = lintMap(doc([{ ...STATUE(), aim: undefined }, thing("pl", "pressure-plate", 1, 0, { links: [fires("st")] })])).join(" | ");
  assert.match(noAim, /fires "st", which breathes a Cone and has no `aim`/);
  assert.equal(lintMap(doc([{ ...STATUE(), aim: undefined }, thing("pl", "pressure-plate", 1, 0, { links: [{ object: "st", when: "pressed", sets: "pressed" }] })])).join(" | "), "", "a statue with no aim that nothing fires lints as before");
});

test("a plate that fires a statue: the statue goes off for the creature on the plate, the table is told, and the Cone is laid from the statue toward its aim", () => {
  const s = hall();
  put(s, "cleric", 2, 0);                                    // in the Cone
  put(s, "rogue", 0, 3);                                     // not
  put(s, "fighter", 1, 1);
  const r = walkTo(s, 1, 0);                                 // the plate in the Cone
  assert.deepEqual(r.events.filter((e) => e.type === "object" || e.type === "triggered").map((e) => `${e.type} ${e.object} ${e.state ?? e.id}`),
    ["object in pressed", "triggered st fighter", "object st pressed"], "the plate goes down, then the statue goes off for the fighter and is pressed");
  assert.ok(r.events.findIndex((e) => e.type === "moved") < r.events.findIndex((e) => e.type === "object"), "the step is told before what it set off");
  assert.deepEqual(of(r, "save").map((e) => e.id).sort(), ["cleric", "fighter"], "everyone in the Cone saves: the fighter on the plate stands in it");
  assert.ok(of(r, "save").every((e) => e.dc === 15 && e.abil === "dex"));
  assert.equal(of(r, "damage").length, 2);
  assert.ok(of(r, "damage").every((e) => e.dtype === "fire"));
  assert.equal(of(r, "manual").length, 0, "nothing is left to the DM");
  assert.deepEqual([obj(s, "in").state, obj(s, "st").state], ["pressed", "pressed"]);
  assert.deepEqual(s.entities.fighter.pos, { q: 1, r: 0, z: 0 }, "the walk ends on the plate");
});

test("the creature on the plate is caught only if it stands in the Cone: from a plate behind the statue it is not, and whoever is in the Cone is", () => {
  const s = hall();
  put(s, "cleric", 2, 0);
  put(s, "fighter", -2, 0);
  const r = walkTo(s, -1, 0);                                // the plate behind the statue
  assert.equal(of(r, "triggered").length, 1);
  assert.deepEqual(of(r, "save").map((e) => e.id), ["cleric"], "the fighter set it off and is not in the Cone");
  assert.equal(s.entities.fighter.hp, 400);
  // With nobody in the Cone the statue still goes off: nothing is rolled.
  const t = hall();
  put(t, "fighter", -2, 0);
  const none = walkTo(t, -1, 0);
  assert.equal(of(none, "triggered").length, 1);
  assert.equal(of(none, "save").length + of(none, "damage").length + of(none, "manual").length, 0);
  assert.equal(obj(t, "st").state, "pressed");
});

test("a statue a link fires that has lost its aim reaches nobody, and the DM alone is told to apply the Cone", () => {
  const s = hall();
  delete obj(s, "st").aim;                                   // the linter refuses such a map; the engine still does not guess
  put(s, "fighter", 1, 1);
  const r = walkTo(s, 1, 0);
  assert.equal(of(r, "triggered").length, 1);
  assert.equal(of(r, "save").length, 0);
  const note = of(r, "manual");
  assert.equal(note.length, 1);
  assert.equal(note[0].partial, true);
  assert.match(note[0].text, /gives it no direction.*applied it to nobody/);
  assert.equal(viewEvents(r.events, s, PAT).filter((e) => e.type === "manual").length, 0, "players are not sent the note");
});

test("a creature the party does not know of in a linked statue's Cone is left out and the DM alone told; the dice are those of a floor with none there", () => {
  const play = (who) => {
    const s = hall();
    put(s, "cleric", 2, 0);
    put(s, "fighter", -2, 0);
    if (who !== "nobody") {
      ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 5 }, name: "Lurker", hidden: true }, DM));
      const g = Object.values(s.entities).find((e) => e.name === "Lurker");
      g.pos = { q: 3, r: 0, z: 0 };
      assert.ok(unknown(s, g), "the party does not know of it");
    }
    s.rng = 7;
    return { s, r: walkTo(s, -1, 0) };
  };
  const a = play("alive"), none = play("nobody");
  const rolls = (x) => x.r.events.filter((e) => e.type === "save" || e.type === "damage");
  assert.deepEqual(of(a.r, "save").map((e) => e.id), ["cleric"]);
  assert.deepEqual(rolls(a), rolls(none));
  assert.match(of(a.r, "manual").map((e) => e.text).join(" "), /Lurker.*the engine left it out/);
  assert.ok(of(a.r, "manual").every((e) => e.partial));
  assert.ok(!JSON.stringify(viewEvents(a.r.events, a.s, PAT)).includes("Lurker"));
  assert.equal(of(none.r, "manual").length, 0);
});

test("with no fight on there are no turns: every step onto a wired plate fires the statue again, and each plate comes up when the creature leaves it", () => {
  const s = hall();
  put(s, "cleric", 2, 0);
  put(s, "fighter", -2, 0);
  assert.equal(of(walkTo(s, -1, 0), "triggered").length, 1);
  assert.equal(obj(s, "st").state, "pressed", "nothing puts the statue back out of a fight");
  const off = walkTo(s, -2, 0);
  assert.equal(of(off, "triggered").length, 0);
  assert.equal(obj(s, "out").state, "found", "the plate comes up (its own `leave` trigger)");
  const again = walkTo(s, -1, 0);
  assert.equal(of(again, "triggered").length, 1, "the statue counts as reset: it goes off again");
  assert.deepEqual(of(again, "save").map((e) => e.id), ["cleric"]);
  assert.deepEqual(again.events.filter((e) => e.type === "object").map((e) => e.object), ["out"], "the statue was pressed already: only the plate is told to change");
  assert.equal(obj(s, "st").fired, undefined, "the statue has no `times`, so nothing is counted");
});

test("in a fight the statue breathes once a turn: a second wired plate on the same turn does nothing, and after the reset at the next turn's start it goes off again", () => {
  const s = hall();
  obj(s, "out").at = { q: 0, r: 1 };                         // beside the plate in the Cone, out of it
  put(s, "cleric", 2, 0);
  put(s, "fighter", 1, 1);
  fight(s);
  assert.equal(of(walkTo(s, 1, 0), "triggered").length, 1);
  const second = walkTo(s, 0, 1);
  assert.equal(of(second, "triggered").length, 0, "the statue is pressed until the next turn starts");
  assert.equal(of(second, "manual").length, 0, "and that is not something for the DM to mend");
  assert.deepEqual([obj(s, "in").state, obj(s, "out").state, obj(s, "st").state], ["found", "pressed", "pressed"], "the first plate came up as the fighter left it; the second went down");
  const between = untilTurnOf(s, "fighter");
  assert.equal(between.filter((e) => e.type === "triggered").length, 0);
  assert.equal(obj(s, "st").state, "found", "the statue reset at the start of the next turn");
  assert.equal(obj(s, "out").state, "pressed", "a bare plate stays down under the creature standing on it");
  const third = walkTo(s, 1, 0);
  assert.equal(of(third, "triggered").length, 1, "a new turn: the statue goes off again");
  assert.deepEqual(of(third, "save").map((e) => e.id).sort(), ["cleric", "fighter"]);
});

test("`times` and `fired` are counted on the object that goes off: darts a plate fires hit the creature on the plate, three times and no more", () => {
  const s = floor([thing("darts", "poisoned-darts", 3, 3), thing("pl", "pressure-plate", 0, 0, { links: [fires("darts")] })]);
  put(s, "fighter", -1, 0);
  for (const n of [1, 2, 3]) {
    const r = walkTo(s, 0, 0);
    assert.deepEqual(of(r, "triggered").map((e) => `${e.object} ${e.id}`), ["darts fighter"]);
    assert.equal(of(r, "triggered")[0].rolled?.length ?? 0, of(r, "save")[0].success ? 0 : 1, "the count of darts is rolled for a creature that failed its save, and told, as when the darts' own plate is stepped on (#1577)");
    assert.deepEqual(of(r, "save").map((e) => e.id), ["fighter"], "the darts have no area: they are for the creature that set them off");
    assert.equal(obj(s, "darts").fired, n);
    assert.equal(obj(s, "pl").fired, undefined);
    walkTo(s, -1, 0);
    assert.equal(obj(s, "pl").state, "found");
  }
  const r = walkTo(s, 0, 0);
  assert.equal(of(r, "triggered").length, 0, "it has gone off its three times");
  assert.equal(of(r, "manual").length, 0);
  assert.deepEqual([obj(s, "pl").state, obj(s, "darts").state, obj(s, "darts").fired], ["pressed", "pressed", 3]);
});

test("a linked trap the party has not found goes off as a trap does and is found by it; one sprung or wedged does not go off and stays as it is", () => {
  const s = floor([thing("slit", "arrow-trap", 3, 3), thing("pl", "pressure-plate", 0, 0, { links: [fires("slit", "sprung")] })]);
  put(s, "fighter", -1, 0);
  assert.equal(obj(s, "slit").state, "hidden");
  const r = walkTo(s, 0, 0);
  assert.deepEqual(of(r, "triggered").map((e) => e.object), ["slit"]);
  assert.equal(of(r, "attack").length, 1, "its arrow is loosed at the creature on the plate");
  assert.equal(obj(s, "slit").state, "sprung", "it is hidden no longer");
  walkTo(s, -1, 0);
  const again = walkTo(s, 0, 0);
  assert.equal(of(again, "triggered").length + of(again, "attack").length + of(again, "manual").length, 0, "a sprung trap has no arrow left");
  assert.equal(obj(s, "slit").state, "sprung");
  // A wedged statue is not put back to work by a plate.
  const t = hall();
  obj(t, "st").state = "safe";
  put(t, "fighter", 1, 1);
  const safe = walkTo(t, 1, 0);
  assert.equal(of(safe, "triggered").length + of(safe, "save").length + of(safe, "manual").length, 0);
  assert.deepEqual([obj(t, "in").state, obj(t, "st").state], ["pressed", "safe"]);
});

test("nothing goes off without a creature that set the plate off: the DM's own change of the plate leaves the statue, and tells the DM alone", () => {
  const s = hall();
  put(s, "cleric", 2, 0);
  const r = ok(apply(s, { type: "setObject", object: "in", state: "pressed" }, DM));
  assert.equal(of(r, "triggered").length + of(r, "save").length, 0);
  assert.deepEqual([obj(s, "in").state, obj(s, "st").state], ["pressed", "found"]);
  const note = of(r, "manual");
  assert.equal(note.length, 1);
  assert.equal(note[0].partial, true);
  assert.match(note[0].text, /is linked to set Fire-Casting Statue off, but no creature set Pressure plate off/);
  assert.equal(viewEvents(r.events, s, PAT).filter((e) => e.type === "manual").length, 0);
  // A link that only sets a state is followed as it always was.
  const t = floor([{ ...STATUE() }, thing("pl", "pressure-plate", 1, 0, { links: [{ object: "st", when: "pressed", sets: "pressed" }] })]);
  put(t, "fighter", 1, 1);
  const plain = walkTo(t, 1, 0);
  assert.equal(of(plain, "triggered").length + of(plain, "save").length + of(plain, "manual").length, 0);
  assert.equal(obj(t, "st").state, "pressed");
});

test("a chain of links that fire is planned whole: each object goes off once, a ring cannot loop, and nothing goes off more than eight links from the plate", () => {
  // A ring: the plate fires slit a, a fires b, b fires a again and the plate's own state.
  const ring = floor([
    thing("a", "arrow-trap", 3, 3, { links: [{ object: "b", when: "sprung", sets: "sprung", fires: true }] }),
    thing("b", "arrow-trap", 3, 2, { links: [{ object: "a", when: "sprung", sets: "sprung", fires: true }, { object: "pl", when: "sprung", sets: "pressed" }] }),
    thing("pl", "pressure-plate", 0, 0, { links: [fires("a", "sprung")] }),
  ]);
  put(ring, "fighter", -1, 0);
  const r = walkTo(ring, 0, 0);
  assert.deepEqual(of(r, "triggered").map((e) => e.object), ["a", "b"]);
  assert.equal(of(r, "attack").length, 2);
  assert.equal(of(r, "manual").length, 0);
  // Ten slits in a row: eight go off, the ninth is left and the DM told.
  const ids = Array.from({ length: 10 }, (_, i) => `s${i}`);
  const row = floor([
    ...ids.map((id, i) => thing(id, "arrow-trap", -4 + i, -2, i < 9 ? { links: [{ object: ids[i + 1], when: "sprung", sets: "sprung", fires: true }] } : {})),
    thing("pl", "pressure-plate", 0, 0, { links: [fires("s0", "sprung")] }),
  ]);
  put(row, "fighter", -1, 0);
  const long = walkTo(row, 0, 0);
  assert.deepEqual(of(long, "triggered").map((e) => e.object), ids.slice(0, 8));
  assert.deepEqual(ids.map((id) => obj(row, id).state), [...Array(8).fill("sprung"), "hidden", "hidden"]);
  assert.match(of(long, "manual").map((e) => e.text).join(" "), /the chain of links is more than 8 long/);
});

test("a chain that cannot be carried out whole is cut back before anything changes: the plate goes down, nothing goes off, and the DM is told", () => {
  // The slit's own link would stand a broken crate up again, which would fill a space: the engine does not judge that.
  const s = floor([
    thing("crate", "crate", 4, 0, { state: "broken" }),
    thing("slit", "arrow-trap", 3, 3, { links: [{ object: "crate", when: "sprung", sets: "standing" }] }),
    thing("pl", "pressure-plate", 0, 0, { links: [fires("slit", "sprung")] }),
  ]);
  put(s, "fighter", -1, 0);
  const r = walkTo(s, 0, 0);
  assert.equal(of(r, "triggered").length + of(r, "attack").length, 0);
  assert.deepEqual([obj(s, "pl").state, obj(s, "slit").state, obj(s, "crate").state], ["pressed", "hidden", "broken"]);
  assert.match(of(r, "manual").map((e) => e.text).join(" "), /could not be carried out whole \(something in it would come to fill a space\)/);
  assert.equal(obj(s, "slit").fired, undefined);
});

test("an object's own trigger and its link both go off: a statue on its plate that fires a second statue, at a step and at the start of a turn", () => {
  const s = floor([{ ...STATUE(), links: [fires("far")] }, thing("far", "fire-casting-statue", 4, -4, { state: "found", aim: { q: 4, r: -1 } })]);
  put(s, "cleric", 4, -2);                                   // in the far statue's Cone, not the near one's
  put(s, "rogue", -4, -1);                                   // the rest of the party stands clear of both
  put(s, "wizard", -4, -2);
  put(s, "fighter", 0, 1);
  fight(s);
  const r = walkTo(s, 0, 0);
  assert.deepEqual(of(r, "triggered").map((e) => e.object), ["st", "far"]);
  assert.deepEqual(of(r, "save").map((e) => e.id), ["fighter", "cleric"], "the near statue's fire on the creature on it, then the far one's on whoever is in its Cone");
  const next = untilTurnOf(s, "fighter");
  assert.deepEqual(next.filter((e) => e.type === "triggered").map((e) => e.object), ["st", "far"], "both reset, and both go off for the creature that starts its turn on the plate");
});

test("a bare plate wired to a trap is a trap to those who walk: a monster's way goes round it, and the party notices it in passing under the `traps` rule", () => {
  const s = floor([STATUE(), thing("in", "pressure-plate", 1, 0, { state: "found", links: [fires("st")] }), thing("bare", "pressure-plate", -3, 2, { dc: { find: 1 } }), thing("wired", "pressure-plate", -3, 3, { dc: { find: 1 }, links: [fires("st")] })]);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 1 }, name: "Goblin" }, DM));
  const g = Object.values(s.entities).find((e) => e.name === "Goblin");
  const r = ok(apply(s, { type: "move", actor: g.id, to: { q: 1, r: -1 } }, DM));      // straight across the plate, were it no trap
  assert.ok(!of(r, "moved").flatMap((e) => e.path).some((h) => h.q === 1 && h.r === 0), "its way does not cross the plate");
  assert.equal(of(r, "triggered").length, 0);
  ok(apply(s, { type: "setting", key: "passiveFind", value: "traps" }, DM));
  const walk = walkTo(s, -4, 2);
  assert.deepEqual(of(walk, "noticed").map((e) => e.object), ["wired"], "the wired plate is a trap; the bare one is not");
});

test("a creature the party does not know of fires no link: the linked statue is left, the DM alone is told, and no die is rolled", () => {
  // A plate that fires when it is let go (`when: found`): no creature the party does not know of can walk onto a plate that fires (its way goes round it), but one standing on a plate can step off.
  const play = (known) => {
    const s = floor([STATUE(), thing("pl", "pressure-plate", -3, 3, { state: "pressed", links: [{ object: "st", when: "found", sets: "pressed", fires: true }] })]);
    put(s, "cleric", 2, 0);
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 5 }, name: "Lurker", hidden: !known }, DM));
    const g = Object.values(s.entities).find((e) => e.name === "Lurker");
    g.pos = { q: -3, r: 3, z: 0 };
    assert.equal(unknown(s, g), !known);
    const rng = s.rng;
    const r = ok(apply(s, { type: "move", actor: g.id, to: { q: -3, r: 4 } }, DM));
    return { s, r, drew: s.rng !== rng };
  };
  const a = play(false);
  assert.equal(of(a.r, "triggered").length + of(a.r, "save").length + of(a.r, "damage").length, 0);
  assert.deepEqual([obj(a.s, "pl").state, obj(a.s, "st").state], ["found", "found"], "the plate came up; the statue is as it was");
  assert.equal(a.drew, false, "no die was drawn");
  const note = of(a.r, "manual");
  assert.equal(note.length, 1);
  assert.equal(note[0].partial, true);
  assert.match(note[0].text, /Lurker, which the party does not know of, set Pressure plate off.*The DM runs it/);
  assert.ok(!JSON.stringify(viewEvents(a.r.events, a.s, PAT)).includes("Lurker"));
  // One the party knows of fires it, as a hero does.
  const b = play(true);
  assert.deepEqual(of(b.r, "triggered").map((e) => e.object), ["st"]);
  assert.deepEqual(of(b.r, "save").map((e) => e.id), ["cleric"]);
  assert.equal(of(b.r, "manual").length, 0);
});

test("a wired plate whose chain was cut back is a bare plate to the walk: it does not stop there, and the step is told as over a plate with no links (review of #1530)", () => {
  const cross = (wired) => {
    const s = floor([
      thing("crate", "crate", 4, 0, { state: "broken" }),
      thing("slit", "arrow-trap", 3, 3, { links: [{ object: "crate", when: "sprung", sets: "standing" }] }),
      thing("pl", "pressure-plate", 0, 0, wired ? { links: [fires("slit", "sprung")] } : {}),
    ]);
    put(s, "fighter", -1, 0);
    return { s, r: walkTo(s, 1, 0) };                        // straight over the plate nobody has found
  };
  const cut = cross(true), bare = cross(false);
  assert.deepEqual(cut.s.entities.fighter.pos, { q: 1, r: 0, z: 0 }, "nothing went off, so the walk goes on to where it was sent");
  assert.equal(of(cut.r, "triggered").length, 0);
  assert.equal(of(cut.r, "manual").length, 1, "the DM is told what was left");
  const shape = (x) => x.r.events.filter((e) => e.type !== "manual").map((e) => `${e.type} ${e.object ?? e.id} ${e.state ?? JSON.stringify(e.path)}`);
  assert.deepEqual(shape(cut), shape(bare), "the same events in the same order as over a bare plate");
  // Where the chain can be carried out, the walk stops on the plate.
  const s = floor([thing("slit", "arrow-trap", 3, 3), thing("pl", "pressure-plate", 0, 0, { links: [fires("slit", "sprung")] })]);
  put(s, "fighter", -1, 0);
  walkTo(s, 1, 0);
  assert.deepEqual(s.entities.fighter.pos, { q: 0, r: 0, z: 0 });
});

test("a plate wired to a trap that cannot go off now is not noticed as a trap, nor gone round (review of #1530)", () => {
  const s = floor([{ ...STATUE(), state: "safe" }, thing("wedged", "pressure-plate", -3, 3, { dc: { find: 1 }, links: [fires("st")] }), thing("live", "pressure-plate", -3, 1, { dc: { find: 1 }, links: [fires("slit", "sprung")] }), thing("slit", "arrow-trap", 3, 3)]);
  ok(apply(s, { type: "setting", key: "passiveFind", value: "traps" }, DM));
  put(s, "fighter", -5, 2);
  assert.deepEqual(of(walkTo(s, -4, 2), "noticed").map((e) => e.object), ["live"], "the statue is wedged: its plate is only a plate");
});

test("the Cone-without-aim lint runs for a link with `uses` too (#1585)", () => {
  const lint = (aim) => lintMap(doc([{ ...STATUE(), aim }, thing("c", "chest", 1, 1, { state: "locked", key: "k", links: [{ object: "st", when: "closed", sets: "pressed", fires: true, uses: ["pick"] }] })])).join(" | ");
  assert.equal(lint({ q: 3, r: 0 }), "");
  assert.match(lint(undefined), /fires "st", which breathes a Cone and has no `aim`/);
});

test("`planBlocker` refuses an object that comes to block, and not one that blocks already (#1585)", async () => {
  const { planBlocker } = await import("../src/engine/world.js");
  const s = floor([thing("crate", "crate", 0, 0, { state: "broken" }), thing("c", "chest", 1, 1, { state: "closed" })]);
  assert.equal(planBlocker(s, [[obj(s, "crate"), "standing"]]), "blocks", "a broken crate set standing would fill its hex");
  assert.equal(planBlocker(s, [[obj(s, "c"), "open"]]), null, "a chest that fills its hex already is not shutting anyone in by opening");
});
