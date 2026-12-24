// The name a door was given (#1749, playtest E1). A map's maker names a door for the room behind it ("Great hall doors", "Vault door"), and a door is sent as soon as a cell on one side of
// it is, so the players standing in a yard were sent the names of every room that opens off it. The name is told to players only once every cell the door touches is shown (vision.js
// `nameSent`): in the map they are sent (view-map.js), in the lines about it (view-events.js) and in what a refusal says to a player (engine/world.js `toldName`, `nameFor`). Until then it
// is the name of its kind. The DM is sent, and told, the name it was given. The twin is in packages/server/test/twin-worlds.test.js ("a door's name").
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { nameSent, sentName } from "../src/vision.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
const no = (s, a, ctx = PAT) => { const before = JSON.stringify(s), r = apply(s, a, ctx); assert.equal(r.ok, false, "it should have been refused"); assert.equal(JSON.stringify(s), before, "a refusal changes nothing"); return r.error; };
const CELLS = H.range({ q: 0, r: 0 }, 6);
// The hall is the cells of column 0 and west of it; east of them is a room the party has not been shown, "The treasury". The wall between runs down every cell side between column 0 and
// column 1 but the one the door stands on (0,0 to 1,0). The door is named for the room behind it. `extra`: more objects.
function scene({ state = "locked", extra = [], sight = "rooms" } = {}) {
  const G = gridOf({ grid: "hex" }), tiles = Object.fromEntries(CELLS.map((h) => [H.col(h), { t: "stone" }]));
  const walls = CELLS.filter((h) => h.q === 0).flatMap((h) => [0, 1].filter((edge) => !(h.r === 0 && edge === 0)).map((edge) => G.edgeSegment(h, edge))).map((seg, i) => ({ id: `e${i}`, level: "ground", kind: "wall", a: seg[0], b: seg[1] }));
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls,
    objects: [{ id: "dx", def: "door-wooden", level: "ground", at: { q: 0, r: 0 }, edge: 0, state, key: "Iron key", name: "Treasury door" }, ...extra],
    regions: [{ id: "east", name: "The treasury", level: "ground", hexes: CELLS.filter((h) => h.q >= 1).map(H.col), revealed: false }] }) });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  if (sight !== "rooms") must(s, { type: "setting", key: "sight", value: sight });
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const id of ["rogue", "fighter", "wizard"]) Object.assign(s.entities[id], { owner: "pat", ownerName: "Pat" });      // Pat plays three of them
  for (const [id, q, r] of [["rogue", 0, 0], ["fighter", -4, 0], ["cleric", -1, 0], ["wizard", -2, 0]]) must(s, { type: "place", actor: id, to: { q, r } });
  for (const g of ["Iron key", "Thieves' Tools"]) if (!s.entities.rogue.gear.includes(g)) s.entities.rogue.gear.push(g);
  assert.equal(s.map.regions[0].revealed, false, "the room behind the door is not revealed");
  return s;
}
const sentDoor = (s, viewer = PAT, id = "dx") => view(s, viewer).map.objects.find((o) => o.id === id);

for (const sight of ["rooms", "los", "light"]) {
  test(`a door named for the room behind it is sent to players with no name until that room is revealed, and with it after (${sight})`, () => {
    const s = scene({ sight });
    const d = sentDoor(s);
    assert.ok(d, "the door of the room they stand in is sent");
    assert.equal(d.name, undefined, "but not the name it was given");
    assert.deepEqual({ def: d.def, state: d.state, key: d.key, edge: d.edge }, { def: "door-wooden", state: "locked", key: "Iron key", edge: 0 }, "the rest of it is sent as before");
    assert.equal(sentDoor(s, DM).name, "Treasury door", "the DM is sent the name");
    assert.equal(nameSent(s.map, s.map.objects[0]), false);
    assert.equal(sentName(s.map, s.map.objects[0]), "Wooden door");
    must(s, { type: "revealRegion", region: "east" });
    assert.equal(sentDoor(s).name, "Treasury door", "once the room is revealed the door is sent by its name");
    assert.equal(sentName(s.map, s.map.objects[0]), "Treasury door");
  });
}

test("a named door between two cells they are shown, a door on the map's edge, and a named thing in one cell are sent by name as before", () => {
  const s = scene({ extra: [
    { id: "inner", def: "door-wooden", level: "ground", at: { q: -3, r: 0 }, edge: 3, state: "closed", name: "Pantry door" },                 // both sides in the hall
    { id: "edge", def: "door-wooden", level: "ground", at: { q: -6, r: 0 }, edge: 3, state: "closed", name: "Postern" },                      // nothing beyond it: the map ends
    { id: "bust", def: "statue", level: "ground", at: { q: -2, r: 2 }, state: "standing", name: "Bust of the founder" },
    { id: "far", def: "door-wooden", level: "ground", at: { q: 3, r: 0 }, edge: 0, state: "closed", name: "Strongroom door" },                // wholly in the room not revealed
  ] });
  assert.equal(sentDoor(s, PAT, "inner").name, "Pantry door");
  assert.equal(sentDoor(s, PAT, "edge").name, "Postern");
  assert.equal(sentDoor(s, PAT, "bust").name, "Bust of the founder");
  assert.equal(sentDoor(s, PAT, "far"), undefined, "a door wholly inside a room not revealed is not sent at all, as before");
});

test("a refusal names the door to a player by its kind, and to the DM by the name it was given", () => {
  const s = scene();
  assert.equal(no(s, { type: "use", actor: "rogue", object: "dx", verb: "open" }), "The wooden door is locked.");
  assert.equal(no(s, { type: "use", actor: "rogue", object: "dx", verb: "open" }, DM), "The treasury door is locked.");
  assert.equal(no(s, { type: "use", actor: "fighter", object: "dx", verb: "unlock" }), "Brenna is too far from the wooden door.");
  assert.equal(no(s, { type: "use", actor: "fighter", object: "dx", verb: "unlock" }, DM), "Brenna is too far from the treasury door.");
  assert.equal(no(s, { type: "use", actor: "rogue", object: "dx", verb: "close" }), "The wooden door is locked.");
  // A spell aimed at it (Knock, world.js `aimObject`).
  const wiz = s.entities.wizard;
  if (!wiz.spells.includes("knock")) wiz.spells.push("knock");
  wiz.cond.blinded = { source: null };
  assert.equal(no(s, { type: "cast", actor: "wizard", spell: "knock", object: "dx" }), `${wiz.name} is Blinded and can't see the wooden door.`);
  assert.equal(no(s, { type: "cast", actor: "wizard", spell: "knock", object: "dx" }, DM), `${wiz.name} is Blinded and can't see the treasury door.`);
  must(s, { type: "revealRegion", region: "east" });
  assert.equal(no(s, { type: "use", actor: "rogue", object: "dx", verb: "open" }), "The treasury door is locked.", "once the room is revealed a player is told by its name too");
});

test("in a fight, a move the door bars is refused to a player as the wooden door in the way", () => {
  // The cell beyond the door (1,0) is one they are shown here, and the door is traced, so it also touches the cells at its ends: 1,-1 is in the room not revealed, and the name is withheld.
  const s = scene({ state: "closed" }), seg = gridOf({ grid: "hex" }).edgeSegment({ q: 0, r: 0 }, 0), d = s.map.objects.find((o) => o.id === "dx");
  delete d.edge; d.seg = { a: seg[0], b: seg[1] };
  s.map.regions[0].hexes = s.map.regions[0].hexes.filter((k) => k !== "1,0");
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 5 } });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  for (let i = 0; i < 12 && current(s) !== "rogue"; i++) must(s, { type: "endTurn", actor: current(s) });
  assert.equal(current(s), "rogue");
  for (const g of s.map.regions) g.revealed = false;          // the fight's start showed the room: it is one the party has not explored
  assert.equal(sentDoor(s).name, undefined, "the door is sent with no name");
  const name = s.entities.rogue.name, left = s.encounter.budget.move;
  assert.equal(no(s, { type: "move", actor: "rogue", to: { q: 1, r: 0 } }), `Too far. ${name} has ${left} ft of movement left. The wooden door is in the way.`);
  assert.equal(no(s, { type: "move", actor: "rogue", to: { q: 1, r: 0 } }, DM), `Too far. ${name} has ${left} ft of movement left. The treasury door is in the way.`);
});

test("the lines about the door are told to players by its kind's name, and to the DM by the name it was given", () => {
  const s = scene();
  const r = must(s, { type: "use", actor: "rogue", object: "dx", verb: "unlock" }, PAT);
  const dmLine = r.events.find((e) => e.type === "object"), patLine = viewEvents(r.events, s, PAT).find((e) => e.type === "object");
  assert.equal(dmLine.name, "Treasury door");
  assert.equal(viewEvents(r.events, s, DM).find((e) => e.type === "object").name, "Treasury door");
  assert.deepEqual({ name: patLine.name, state: patLine.state, object: patLine.object }, { name: "Wooden door", state: "closed", object: "dx" });
  must(s, { type: "use", actor: "rogue", object: "dx", verb: "lock" }, PAT);
  // A check made at the door says what it was made at; `object` (which door) is the DM's field.
  const pick = must(s, { type: "use", actor: "rogue", object: "dx", verb: "pick" }, PAT);
  const dmCheck = pick.events.find((e) => e.type === "check"), patCheck = viewEvents(pick.events, s, PAT).find((e) => e.type === "check");
  assert.deepEqual({ what: dmCheck.what, object: dmCheck.object }, { what: "Pick the lock: Treasury door", object: "dx" });
  assert.equal(patCheck.what, "Pick the lock: Wooden door");
  assert.equal(patCheck.object, undefined);
  assert.equal(patCheck.total, dmCheck.total, "the roll itself is told as before");
  // Read again once the room is revealed, the same lines keep the name they were told by when they happened (#2102, 5: one name for a door in all the lines of a try); lines after the reveal give its name.
  must(s, { type: "revealRegion", region: "east" });
  assert.equal(viewEvents(r.events, s, PAT).find((e) => e.type === "object").name, "Wooden door");
  assert.equal(viewEvents(pick.events, s, PAT).find((e) => e.type === "check").what, "Pick the lock: Wooden door");
  const after = must(s, { type: "use", actor: "rogue", object: "dx", verb: s.map.objects[0].state === "locked" ? "unlock" : "lock" }, PAT);
  assert.equal(viewEvents(after.events, s, PAT).find((e) => e.type === "object").name, "Treasury door");
});

// #2102, 5 (dress rehearsal 2026-12-24, small things 1 and 2): the tries at a door and the line of the one that worked give it one name; a note to the DM in brackets in a map name is not told to players.
test("the failed tries and the try that breaks a door open give players one name for it, and a bracketed note to the DM is never told", () => {
  const s = scene({ state: "locked" });
  s.map.objects[0].name = "Iron door (the keeper's key opens it)";
  s.map.objects[0].dc = { force: 1 };          // the force succeeds at once
  const r = must(s, { type: "use", actor: "rogue", object: "dx", verb: "force" }, PAT);
  assert.equal(s.map.objects[0].state, "broken");
  const pat = viewEvents(r.events, s, PAT);
  assert.equal(pat.find((e) => e.type === "check").what, "Force open: Wooden door", "the check names it as players were told it then");
  assert.equal(pat.find((e) => e.type === "object").name, "Wooden door", "and so does the line of the door broken open, though the open door showed the room");
  assert.ok(pat.every((e) => e.unnamed === undefined), "the stamp is never sent");
  assert.equal(s.map.regions[0].revealed, true, "breaking it open showed the room behind it");
  const later = must(s, { type: "setObject", object: "dx", state: "closed" }, DM);
  assert.equal(viewEvents(later.events, s, PAT).find((e) => e.type === "object").name, "Iron door", "once named, players are told the name without the DM's note");
  assert.ok(!JSON.stringify(viewEvents(later.events, s, PAT)).includes("keeper"), "the note in brackets is not sent");
  assert.equal(sentDoor(s).name, "Iron door", "nor in the map players are sent");
  assert.equal(sentDoor(s, DM).name, "Iron door (the keeper's key opens it)", "the DM keeps it");
  assert.equal(no(s, { type: "use", actor: "fighter", object: "dx", verb: "close" }), "Brenna is too far from the iron door.", "a refusal tells the same name");
  s.map.objects[0].name = "Cell door 2";
  assert.equal(no(s, { type: "use", actor: "fighter", object: "dx", verb: "close" }), "Brenna is too far from Cell door 2.", "a proper name (a number in it) is not lowercased");
});
