// #1513 (DEBT T210): whether a creature is in the air, for `concealed` and `unseenCreature` (space.js), is read from the state where the state is at hand, as the engine's `aloft` reads it (a Fly Speed a lasting
// effect gives, a hold, a mount that flies, an Incapacitated flyer that does not hover coming down), not from the creature's record alone. space.js cannot read the state: its callers pass `flies`, and
// the modules below the engine ask vision.js `aloftIn`, which must answer as `aloft` does. The record-only reading stays the default where no `flies` is given.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aloft, apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { concealed, unseenCreature } from "../src/space.js";
import { aloftIn, concealedIn, unknown } from "../src/vision.js";
import { classify, view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const CELLS = ["5,0", "6,0", "4,0"];
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// A yard (revealed) with, unless `loft` is "none", a loft 10 feet up over CELLS in a room not revealed.
function yard(loft = "hidden") {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.settings.autoEngage = false;
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: ["5,0", "6,0", "4,0", "3,0", "2,0"], revealed: true });
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: 10, tiles: Object.fromEntries(CELLS.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: CELLS, revealed: loft === "shown" });
  }
  return s;
}
const spawn = (s, monster, name, at = { q: 2, r: 0 }) => { ok(apply(s, { type: "spawn", monster, at, name }, DM)); return Object.values(s.entities).find((e) => e.name === name); };
const sent = (s, e) => !!view(s, PAT).entities[e.id];
// A goblin (no Fly Speed of its own) that cast Fly on itself and flew to 5,0, 10 feet up: level with the loft. Returns the game and the move's events.
function flown(loft) {
  const s = yard(loft), foe = spawn(s, "goblin-warrior", "Foe");
  Object.assign(foe, { spells: ["fly"], slots: { 3: 1 }, slotsMax: { 3: 1 }, spellcasting: { ability: "int" } });
  ok(apply(s, { type: "cast", actor: foe.id, spell: "fly", target: foe.id }, DM));
  s.entities[foe.id].pos = { q: 2, r: 0, z: 10 };
  const r = ok(apply(s, { type: "move", actor: foe.id, to: { q: 5, r: 0, z: 10 } }, DM));
  return { s, foe: s.entities[foe.id], events: r.events };
}

test("a foe flying by the Fly spell level with a loft not revealed is sent, as with no loft", () => {
  const a = flown("hidden"), b = flown("none");
  for (const { s, foe } of [a, b]) {
    assert.deepEqual(foe.pos, { q: 5, r: 0, z: 10 });
    assert.ok(aloft(s, foe) && aloftIn(s, foe), "the spell holds it up");
    assert.equal(concealedIn(s, foe), false);
    assert.equal(unknown(s, foe), false);
    assert.equal(classify(s, foe.id), "seen");
    assert.ok(sent(s, foe));
  }
  assert.equal(concealed(a.s.map, a.foe), true, "the hidden case: by its record alone it stands on the loft (the default reading, kept where no state is at hand)");
  assert.equal(unseenCreature(a.s.map, a.foe, (c) => aloft(a.s, c)), false);
  assert.equal(unseenCreature(a.s.map, a.foe, true), false, "a boolean is taken as well");
});

test("the path of a foe flying by the Fly spell level with a loft not revealed is sent whole, as with no loft (view-events)", () => {
  const paths = ["hidden", "none"].map((loft) => {
    const { s, events } = flown(loft);
    return viewEvents(events, s, PAT).filter((e) => e.type === "moved").map((e) => e.path);
  });
  assert.equal(paths[0].length, 1);
  assert.deepEqual(paths[0], paths[1]);
  assert.deepEqual(paths[0][0].at(-1), { q: 5, r: 0, z: 10 }, "the steps over the loft are kept");
});

test("a foe flying by the Fly spell level with a loft not revealed joins the fight, as with no loft (startEncounter)", () => {
  for (const loft of ["hidden", "none"]) {
    const { s, foe } = flown(loft);
    ok(apply(s, { type: "place", actor: "wizard", to: { q: 1, r: 1 } }, DM));
    ok(apply(s, { type: "startEncounter", center: { q: 3, r: 0 }, radius: 8 }, DM));
    assert.ok(s.encounter.order.some((x) => x.id === foe.id), `${loft}: in the order`);
  }
});

test("an Incapacitated flyer that does not hover, level with a loft not revealed, stands on it; one that hovers stays in the air", () => {
  const s = yard();
  const hawk = spawn(s, "blood-hawk", "Hawk"), sword = spawn(s, "animated-flying-sword", "Sword", { q: 3, r: 0 });
  hawk.pos = { q: 5, r: 0, z: 10 }; sword.pos = { q: 6, r: 0, z: 10 };
  for (const e of [hawk, sword]) assert.equal(concealedIn(s, e), false, `${e.name} is up`);
  hawk.cond.stunned = true; sword.cond.stunned = true;
  assert.equal(aloft(s, hawk), false);
  assert.equal(concealed(s.map, hawk), false, "the hidden case: its record alone still counts it up");
  assert.equal(concealedIn(s, hawk), true, "it stands on the loft, which players are not sent");
  assert.equal(sent(s, hawk), false);
  assert.equal(concealedIn(s, sword), false, "a hoverer stays up when Incapacitated");
  assert.ok(sent(s, sword));
});

test("a rider on a mount that flies, level with a loft not revealed, is in the air with it", () => {
  for (const loft of ["hidden", "none"]) {
    const s = yard(loft);
    const griffon = spawn(s, "griffon", "Griffon"), rider = spawn(s, "goblin-warrior", "Rider", { q: 0, r: 3 });
    griffon.pos = { q: 5, r: 0, z: 10 }; rider.pos = { q: 5, r: 0, z: 10 };
    rider.riding = { on: griffon.id, controlled: true, size: "large" }; griffon.rider = rider.id;
    assert.ok(aloft(s, rider) && aloftIn(s, rider), `${loft}: held up by its mount`);
    for (const e of [griffon, rider]) { assert.equal(concealedIn(s, e), false, `${loft}: ${e.name}`); assert.ok(sent(s, e)); }
    if (loft === "hidden") assert.equal(concealed(s.map, rider), true, "the hidden case: by its record alone the rider stands on the loft");
  }
});

test("vision.js `aloftIn` answers as the engine's `aloft`", () => {
  const s = yard();
  const cases = [];
  const add = (label, e) => cases.push([label, e]);
  const goblin = spawn(s, "goblin-warrior", "Goblin"); goblin.pos = { q: 5, r: 0, z: 10 }; add("walker on the loft", goblin);
  const hawk = spawn(s, "blood-hawk", "Hawk", { q: 3, r: 0 }); hawk.pos = { q: 6, r: 0, z: 10 }; add("flyer", hawk);
  const prone = spawn(s, "blood-hawk", "Prone", { q: 3, r: 1 }); prone.cond.prone = true; add("Prone flyer", prone);
  const dead = spawn(s, "blood-hawk", "Dead", { q: 2, r: 1 }); dead.hp = 0; dead.dead = true; add("dead flyer", dead);
  const down = spawn(s, "blood-hawk", "Down", { q: 1, r: 1 }); down.hp = 0; add("flyer at 0 Hit Points", down);
  const hover = spawn(s, "animated-flying-sword", "Hover", { q: 1, r: 0 }); hover.cond.prone = true; hover.cond.stunned = true; add("Prone, Incapacitated hoverer", hover);
  const held = spawn(s, "goblin-warrior", "Held", { q: 0, r: 2 }); held.pos = { q: 0, r: 2, z: 20 };
  s.effects.push({ id: "fx-held", name: "Reverse Gravity", parts: [{ target: held.id, held: { q: 0, r: 2, z: 20 } }] }); add("held by Reverse Gravity", held);
  const moved = spawn(s, "goblin-warrior", "Moved", { q: 0, r: 3 }); moved.pos = { q: 0, r: 3, z: 20 };
  s.effects.push({ id: "fx-moved", name: "Reverse Gravity", parts: [{ target: moved.id, held: { q: 0, r: 4, z: 20 } }] }); add("moved off its hold", moved);
  const griffon = spawn(s, "griffon", "Griffon", { q: -1, r: 3 }), rider = spawn(s, "goblin-warrior", "Rider", { q: -2, r: 3 });
  griffon.pos = { q: -1, r: 3, z: 10 }; rider.pos = { ...griffon.pos }; rider.riding = { on: griffon.id, controlled: true, size: "large" }; griffon.rider = rider.id;
  add("rider of a flying mount", rider);
  const apart = spawn(s, "goblin-warrior", "Apart", { q: -2, r: 4 }); apart.riding = { on: griffon.id, controlled: true, size: "large" }; add("not its mount's rider", apart);
  const winged = spawn(s, "goblin-warrior", "Winged", { q: -3, r: 4 });
  Object.assign(winged, { spells: ["fly"], slots: { 3: 1 }, slotsMax: { 3: 1 }, spellcasting: { ability: "int" } });
  ok(apply(s, { type: "cast", actor: winged.id, spell: "fly", target: winged.id }, DM));
  add("under the Fly spell", s.entities[winged.id]);
  const truth = { "walker on the loft": false, flyer: true, "Prone flyer": false, "dead flyer": false, "flyer at 0 Hit Points": false, "Prone, Incapacitated hoverer": true, "held by Reverse Gravity": true,
    "moved off its hold": false, "rider of a flying mount": true, "not its mount's rider": false, "under the Fly spell": true };
  for (const [label, e] of cases) {
    const x = s.entities[e.id];
    assert.equal(aloft(s, x), truth[label], `aloft: ${label}`);
    assert.equal(aloftIn(s, x), aloft(s, x), `aloftIn: ${label}`);
  }
});
