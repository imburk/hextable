// #1451 (DEBT T211): the fall of a creature the party knows of is read on the floors players are sent (engine/resolve.js `fall`), so a level they are not sent (a loft in a room not revealed) neither stops it nor is the
// floor it lands on. The distance, the dice rolled, the dice drawn after it and every event but the DM's own `manual` notes are those of the same table with no such level; the DM alone is told where the real map
// differs. A creature the party does not know of falls on the real map. By the rules it lands on the loft: the engine settles it on the floor players are sent instead, and the DM settles where it ends up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { spellProfile } from "../src/effects.js";
import { apply, current } from "../src/engine.js";
import { fall } from "../src/engine/resolve.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view-events.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const CELLS = ["5,0", "6,0", "4,0", "5,1", "5,-1", "6,-1", "4,1"];
// An open field with a flyer (a flying sword that cannot hover, or a goblin if `monster` says so) `z` feet up over 5,0, and a loft 8 feet up over CELLS in a room not revealed (`loft`: "none", "hidden", "shown").
function table({ z = 18, loft = "hidden", monster = "animated-flying-sword", hide = false } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: [...CELLS, "3,0"], revealed: true });
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles: Object.fromEntries(CELLS.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: CELLS, revealed: loft === "shown" });
  }
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", { q: 0, r: 0 }], ["fighter", { q: 5, r: 5 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  must(s, { type: "spawn", monster, at: { q: 5, r: 0 }, name: "Foe" });
  const foe = Object.values(s.entities).find((e) => e.name === "Foe");
  foe.pos = { q: 5, r: 0, z };
  delete foe.hover;
  if (hide) foe.hidden = true;
  return { s, foe };
}
const knock = (s, foe) => must(s, { type: "condition", actor: foe.id, condition: "prone", on: true });
const told = (r) => r.events.filter((e) => e.type !== "manual");
const notes = (r) => r.events.filter((e) => e.type === "manual");
const fell = (r) => r.events.find((e) => e.type === "fell");

test("a foe the players are sent, knocked Prone 18 feet up over a loft not revealed, falls 18 feet as over bare ground: the same events, the same dice, and the DM alone is told", () => {
  const a = table(), b = table({ loft: "none" });
  const ra = knock(a.s, a.foe), rb = knock(b.s, b.foe);
  assert.equal(fell(rb).feet, 18);
  assert.equal(fell(ra).feet, 18, "not 10, onto the loft");
  assert.deepEqual(told(ra), told(rb), "every event but the DM's notes is as with no loft");
  assert.deepEqual(a.s.rng, b.s.rng, "the dice drawn are the same");
  assert.equal(a.foe.hp, b.foe.hp);
  assert.deepEqual(a.foe.pos, { q: 5, r: 0, z: 0 });
  assert.equal(notes(rb).length, 0);
  assert.equal(notes(ra).length, 1);
  assert.ok(/has not made out/.test(notes(ra)[0].text) && notes(ra)[0].partial === true, "a partial note for the DM");
});

test("the same at 38 feet (3d6 both ways) and with a loft shown: shown, it is a level they are sent and the foe lands on it", () => {
  const a = table({ z: 38 }), b = table({ z: 38, loft: "none" });
  assert.equal(fell(knock(a.s, a.foe)).feet, 38);
  assert.equal(fell(knock(b.s, b.foe)).feet, 38);
  assert.deepEqual(a.s.rng, b.s.rng);
  const c = table({ loft: "shown" }), r = knock(c.s, c.foe);
  assert.equal(fell(r).feet, 10);
  assert.equal(c.foe.pos.z, 8);
  assert.equal(notes(r).length, 0, "nothing to settle");
});

test("a foe the players are not sent (the DM hid it) falls on the real map, onto the loft, with no note", () => {
  const a = table({ hide: true }), r = knock(a.s, a.foe);
  assert.equal(fell(r).feet, 10);
  assert.equal(a.foe.pos.z, 8);
  assert.equal(notes(r).length, 0);
});

test("a creature of the party put in the air over a loft not revealed sees the room it is over, which is then revealed, and falls onto the loft the players are now sent", () => {
  const a = table(), r = must(a.s, { type: "place", actor: "wizard", to: { q: 6, r: 0, z: 18 } });
  assert.ok(r.events.some((e) => e.type === "region" && e.region === "loftroom"), "its room is revealed before it falls");
  assert.equal(fell(r).feet, 10);
  assert.equal(notes(r).length, 0, "nothing is hidden from the players, so nothing to settle");
});

test("a fall that no level interferes with has no note, and a fall onto the ground a loft does not cover is as before", () => {
  const a = table({ z: 18 }), b = table({ z: 18, loft: "none" });
  a.foe.pos = b.foe.pos = { q: 3, r: 0, z: 18 };
  assert.deepEqual(told(knock(a.s, a.foe)), told(knock(b.s, b.foe)));
  assert.equal(a.foe.pos.z, 0);
});

// A pit that reaches under the floor of a level not sent: the creature lands on the highest floor players are sent within its depth.
const tiles = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));
function pitWorld(mid) {
  const s = newGame(8);
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles(6) }, { id: "cellar", name: "Cellar", z: -40, tiles: tiles(6) }];
  if (mid) levels.push({ id: "mid", name: "Mid", z: -20, tiles: tiles(6) });
  const regions = mid ? [{ id: "midroom", name: "Mid", level: "mid", hexes: Object.keys(tiles(6)), revealed: false }] : [];
  must(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, regions, objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "open", fall: 60 }] }) });
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  must(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  must(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } });
  return s;
}
test("a pit 60 feet deep over a floor 20 feet down in a room not revealed drops a creature of the party to the cellar 40 feet down, as with no such floor", () => {
  const a = pitWorld(true), b = pitWorld(false);
  const ra = must(a, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT), rb = must(b, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT);
  assert.equal(fell(rb).feet, 40);
  assert.equal(fell(ra).feet, 40);
  assert.deepEqual(told(ra), told(rb));
  assert.deepEqual(a.rng, b.rng);
  assert.equal(a.entities.fighter.pos.z, -40);
  assert.equal(notes(ra).length, 1);
});

test("a creature of the party that falls into a pit over two floors in rooms not revealed lands on the highest of them, and the DM is told of nothing", () => {
  const s = newGame(8);
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles(6) }, { id: "a", name: "A", z: -20, tiles: tiles(6) }, { id: "b", name: "B", z: -30, tiles: tiles(6) }];
  const regions = ["a", "b"].map((l) => ({ id: `${l}room`, name: l, level: l, hexes: Object.keys(tiles(6)), revealed: false }));
  must(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, regions, objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "open", fall: 40 }] }) });
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  must(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  must(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } });
  const r = must(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT);
  assert.equal(s.entities.fighter.pos.z, -20);
  assert.equal(fell(r).feet, 20);
  assert.equal(notes(r).length, 0);
});

// The fall to the surface below (a fissure's, `fall(s, t, "surface", ev)`): read on the floors players are sent for a foe they are sent.
const surfaceFall = (a) => { a.foe.cond = { prone: true }; const ev = []; fall(a.s, a.foe, "surface", ev); return ev; };
test("a foe the players are sent, Prone 18 feet up over a loft not revealed, falls 18 feet to the surface below as over bare ground, and the DM alone is told", () => {
  const a = table(), b = table({ loft: "none" });
  const ea = surfaceFall(a), eb = surfaceFall(b);
  assert.equal(eb.find((e) => e.type === "fell").feet, 18);
  assert.equal(ea.find((e) => e.type === "fell").feet, 18, "not 10, onto the loft");
  assert.deepEqual(ea.filter((e) => e.type !== "manual"), eb.filter((e) => e.type !== "manual"));
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.equal(a.foe.pos.z, 0);
  assert.equal(ea.filter((e) => e.type === "manual").length, 1);
  const c = table({ hide: true }), ec = surfaceFall(c);
  assert.equal(ec.find((e) => e.type === "fell").feet, 10, "a foe the party does not know of falls on the real map");
  assert.equal(ec.filter((e) => e.type === "manual").length, 0);
});

// DEBT T214, left by #1452 and settled by #1455: a flyer level with the loft (8 feet, over bare ground) that is Prone is standing on the loft by the real map, so `unseenCreature` makes it unknown to the party
// as it is, and the fall to the surface let it stand there, where with no loft it drops 8 feet. Now `fall` asks the game as the action found it (engine/shared.js `FOUND`, the copy `apply` keeps for the
// length of one action), as the gravity pass does (resolve.js `comeDown`). That copy is only there inside `apply`, so this test, a `todo` that called `fall` by hand, now casts a spell that knocks its
// target Prone and drops it to the surface in one action (invented for the test, as vocab-gaps.test.js invents its own): the case the copy is for. More of it in `fall-dice-sent.test.js`.
const KNOCK = { id: "hb-fs-knock", name: "Fs knock", source: "homebrew:fs", level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 120, components: ["v", "s"], duration: "instant", concentration: false,
  ritual: false, target: { creature: { count: 1 } }, effects: [{ condition: "prone" }, { fall: "surface" }], tier: "auto", checked: false, text: "Invented for a test." };
assert.deepEqual(lintPack({ pack: { id: "fs", name: "fs", license: "x", attribution: "x" }, spells: [KNOCK] }), []);
SPELLS[KNOCK.id] = spellProfile(KNOCK);
const knockDown = (a) => {
  a.s.entities.wizard.spells.push(KNOCK.id);
  Object.assign(a.s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
  must(a.s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  for (let i = 0; i < 30 && current(a.s) !== "wizard"; i++) must(a.s, { type: "endTurn", actor: current(a.s) });
  return must(a.s, { type: "cast", actor: "wizard", spell: KNOCK.id, target: a.foe.id }).events;
};
test("a foe level with a loft not revealed, Prone, falls to the surface below 8 feet as over bare ground", () => {
  const a = table({ z: 8 }), b = table({ z: 8, loft: "none" });
  const ea = knockDown(a), eb = knockDown(b);
  assert.equal(eb.find((e) => e.type === "fell").feet, 8);
  assert.equal(ea.find((e) => e.type === "fell")?.feet, 8);
  assert.deepEqual(ea.filter((e) => e.type !== "manual"), eb.filter((e) => e.type !== "manual"));
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.equal(a.s.entities[a.foe.id].pos.z, 0);
});

// #2010: a fall through a map object names the object and the level landed on, to every screen that may know of them (view-events.js `fell`); the DM's own event has both always.
const tilesOf = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));
function gatePit({ light = false, depth = 30, feather = false, state = "hidden" } = {}) {
  const s = newGame(8);
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tilesOf(6), ...(light ? { light: "dark" } : {}) }, { id: "cellar", name: "Cellars", z: -depth, tiles: tilesOf(6) }];
  must(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state, fall: depth, name: "Gate pit 1" }] }) });
  must(s, { type: "setting", key: "autoEngage", value: false });
  if (light) must(s, { type: "setting", key: "sight", value: "light" });
  must(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  for (const [id, q, r] of [["fighter", 0, 0], ["wizard", -5, 3], ["rogue", -5, 4], ["cleric", -4, 4]]) must(s, { type: "place", actor: id, to: { q, r } });
  if (feather) {
    Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
    s.entities.wizard.spells.push("feather-fall");
    must(s, { type: "reactions", actor: "wizard", set: { "feather-fall": "always" } });
    must(s, { type: "place", actor: "wizard", to: { q: -2, r: 0 } });
  }
  return s;
}
const walkIn = (s) => must(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT);
const PLAYER = { role: "player", userId: "zed" };
const fellOf = (evs) => evs.find((e) => e.type === "fell");

test("a fall through a pit: the event names the pit and the level landed on; every screen that is sent the pit is told both, and the level's name is the one they are sent", () => {
  const s = gatePit();
  const r = walkIn(s);
  assert.deepEqual(fellOf(r.events), { type: "fell", id: "fighter", feet: 30, object: "pit", name: "Gate pit 1", level: "Cellars", levelId: "cellar" });
  assert.deepEqual(fellOf(viewEvents(r.events, s, PLAYER)), { type: "fell", id: "fighter", feet: 30, object: "pit", name: "Gate pit 1", level: "Cellars" });
  assert.deepEqual(fellOf(viewEvents(r.events, s, DM)), fellOf(r.events), "the DM is told what the engine said");
});

test("the same with Feather Fall slowing it: the slowed fall names the pit and the level as well (the rehearsal's case)", () => {
  const s = gatePit({ feather: true });
  const f = fellOf(walkIn(s).events);
  assert.equal(f.slowed, true);
  assert.equal(f.object, "pit");
  assert.equal(f.level, "Cellars");
});

test("a pit that is not sent is never named to a player, and the level only where it is sent; the dice and the other events are those of a fall through a pit that is sent", () => {
  const s = gatePit({ light: true });
  const r = walkIn(s);
  const told = viewEvents(r.events, s, PLAYER);
  assert.ok(!told.some((e) => e.type === "triggered" || e.type === "object"), "the hidden case happened: the pit is not in anyone's view");
  const f = fellOf(told);
  assert.ok(f, "the fall itself is told, as before");
  assert.equal(f.object, undefined);
  assert.equal(f.levelId, undefined, "the id of a level is never sent");
  assert.equal(f.name, undefined, "no name of the pit");
  assert.ok(!JSON.stringify(told).includes("Gate pit"), "nothing a player is sent says the word");
  // The level is told only where players are sent it: with the cellar's tiles taken out of what they are sent, the fall names none.
  const t = gatePit({ light: true });
  const u = walkIn(t);
  const lv = t.map.levels.find((l) => l.id === "cellar");
  t.map.regions.push({ id: "c", name: "Cellar", level: "cellar", hexes: Object.keys(lv.tiles), revealed: false });
  t.settings.sight = "rooms";
  const g = fellOf(viewEvents(u.events, t, PLAYER));
  assert.equal(g.level, undefined, "a level not sent is not named");
  assert.equal(g.levelId, undefined);
  assert.equal(g.feet, 30);
});

test("a fall that is not through an object carries neither (a spell's, a creature knocked out of the air)", () => {
  const a = table({ z: 18, loft: "none" });
  const r = knock(a.s, a.foe);
  const f = fell(r);
  assert.equal(f.object, undefined);
  assert.equal(f.level, undefined);
  assert.equal(f.name, undefined);
});

test("the 10 ft pit is one level: it names the pit and no level", () => {
  const s = gatePit({ depth: 30 });
  s.map.objects[0].fall = 10;
  const f = fellOf(walkIn(s).events);
  assert.equal(f.object, "pit");
  assert.equal(f.level, undefined, "it fell within its own level");
});
