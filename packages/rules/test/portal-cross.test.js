// Teleportation Circle, Engine 2 (docs/specs/rules-expansion.md, C4; #963): the cast lays a portal and takes a minute, stepping in crosses the party
// whole or partly, the portal closes by its rules, a refusal changes nothing, and undo gives the game back.
import { col } from "../src/grid.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { loadWorld, indexOf, nodeMapOf, storedWorld } from "../src/worldpack.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { view } from "../src/view.js";
import { playerEntry, playerNode } from "../src/known.js";
import { arrivalSpots } from "../src/places.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);
function pack() {
  const p = riverPack();
  for (const [node, sigil] of [["tavern", "Sun over wave"], ["keep", "Three owls"]]) {
    const m = p.maps[p.nodes.find((n) => n.id === node).map];
    const at = m.starts[0];
    m.objects.push({ id: "ring", def: "teleportation-circle", at: { q: at.q, r: at.r }, level: "ground", state: "inscribed" });
    m.entries.push({ id: "circle", name: "The circle", kind: "circle", object: "ring", sigil });
    m.starts.push({ q: at.q, r: at.r, level: "ground", entry: "circle" });
  }
  return p;
}
// The party at the keep, the tavern parked behind it, the wizard (Pat's) knowing the tavern's sigil and able to cast the spell.
export function game() {
  const p = pack(), r = loadWorld(p);
  assert.ok(r.ok, r.problems?.join(" | "));
  const s = newGame({ seed: 3 });
  ok(apply(s, { type: "worldIndex", index: indexOf(storedWorld(r.pack, {}), r.hash) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "loadMap", node: "tavern", entry: "door", map: structuredClone(p.maps["tavern-map"]) }, DM));
  ok(apply(s, { type: "loadMap", node: "keep", entry: "gate", map: structuredClone(p.maps["keep-map"]) }, DM));
  const w = s.entities.wizard;
  Object.assign(w, { owner: "pat", level: 9, spells: [...w.spells, "teleportation-circle"], slots: { ...w.slots, 5: 2 }, slotsMax: { ...w.slotsMax, 5: 2 } });
  ok(apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -8, r: 3 } }, DM));
  return s;
}
export const cast = (s, extra = {}, ctx = DM) => apply(s, { type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "tavern", entry: "circle", at: { q: w(s).pos.q - 1, r: w(s).pos.r }, ...extra }, ctx);
const w = (s) => s.entities.wizard;
const portals = (s) => s.map.objects.filter((o) => o.def === "portal");

test("the cast lays portals on the ground, spends the slot, takes a minute and starts one lasting effect", () => {
  const s = game(), clock = s.clock, slots = w(s).slots[5];
  const r = ok(cast(s));
  assert.equal(w(s).slots[5], slots - 1);
  assert.equal(s.clock, clock + 1);
  assert.ok(r.events.some((e) => e.type === "time" && e.minutes === 1));
  assert.equal(portals(s).length, 1);
  const fx = s.effects.find((x) => x.portal);
  assert.ok(fx && fx.portal.node === "tavern" && fx.portal.entry === "circle" && fx.portal.src === "keep");
  assert.deepEqual(fx.parts.find((p) => p.portal).portal.ids, portals(s).map((o) => o.id));
  assert.equal(portals(s)[0].state, "open");
  assert.equal(s.crossing, undefined);
  // seven cells: a cell and its six neighbours
  const t = game(), p = w(t).pos;
  ok(cast(t, { at: { q: p.q - 1, r: p.r }, cells: [{ q: p.q - 2, r: p.r }, { q: p.q - 1, r: p.r + 1 }] }));
  assert.equal(portals(t).length, 3);
});

test("refusals come before anything is spent and change nothing", () => {
  const s = game();
  const bad = (extra, re, ctx = DM) => { const before = json(s); const r = cast(s, extra, ctx); assert.equal(r.ok, false); if (re) assert.match(r.error, re); assert.equal(json(s), before); };
  bad({ node: undefined }, /Name the circle/);
  bad({ entry: "door" }, /does not know the sigil/);
  bad({ at: undefined }, /Pick the cell/);
  bad({ at: { q: w(s).pos.q - 4, r: w(s).pos.r } }, /out of reach|no ground/);
  bad({ cells: [{ q: w(s).pos.q - 5, r: w(s).pos.r }] }, /touch the first/);
  bad({ node: "keep", entry: "circle" }, /does not know|in this place/);
  ok(apply(s, { type: "sigil", who: "wizard", node: "keep", entry: "circle" }, DM));
  bad({ node: "keep", entry: "circle" }, /in this place/);
  // a player names a place by the id they were given: a guess is a place that does not exist
  bad({ node: "pl9" }, /no such place/i, PAT);
  bad({ node: "tavern" }, /no such place/i, PAT);
  const t = game();
  t.entities.wizard.slots[5] = 0;
  const b = json(t); assert.equal(cast(t).ok, false); assert.equal(json(t), b);
});

test("a cast outside a world, or in a fight, is refused", () => {
  const s = newGame({ seed: 3 });
  Object.assign(w(s), { level: 9, spells: [...w(s).spells, "teleportation-circle"], slots: { 5: 2 }, slotsMax: { 5: 2 } });
  const before = json(s);
  assert.equal(apply(s, { type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "a", entry: "b", at: { q: 1, r: 0 } }, DM).ok, false);
  assert.equal(json(s), before);
  const g = game();
  ok(apply(g, { type: "startEncounter", center: w(g).pos, radius: 10 }, DM));
  assert.match(cast(g).error, /longer than a turn/);
});

test("stepping in takes the whole party to the circle, with the table", () => {
  const s = game();
  ok(cast(s));
  const o = portals(s)[0];
  // everyone else is put beside the portal, then walks in; the wizard stays on its feet and the portal stays open (a move into it)
  for (const [i, id] of ["fighter", "rogue", "cleric"].entries()) ok(apply(s, { type: "place", actor: id, to: { q: o.at.q - 1, r: o.at.r - i } }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: o.at }, DM));
  assert.equal(s.place, "tavern", "the table follows the party");
  assert.equal(s.crossing, undefined);
  assert.ok(s.entities.fighter && !s.entities.rogue, "only the one who stepped in went; the others are parked in the keep");
  assert.ok(s.parked.keep.entities.rogue && s.parked.keep.entities.wizard);
  assert.ok(s.parked.keep.effects.some((x) => x.portal), "the portal stays with its place");
  const ring = s.map.objects.find((x) => x.id === "ring"), f = s.entities.fighter;
  assert.ok(Math.max(Math.abs(f.pos.q - ring.at.q), Math.abs(f.pos.r - ring.at.r)) <= 2);
});

test("a companion goes with its master", () => {
  const s = game();
  ok(cast(s));
  const o = portals(s)[0];
  s.entities.rogue.bond = { to: "fighter", kind: "companion" };
  ok(apply(s, { type: "place", actor: "fighter", to: { q: o.at.q - 1, r: o.at.r } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: o.at.q - 2, r: o.at.r } }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: o.at }, DM));
  assert.ok(s.entities.fighter && s.entities.rogue);
});

test("the portal closes at the caster's next action that is not a move into it, and when the clock moves", () => {
  const s = game();
  ok(cast(s));
  assert.equal(portals(s).length, 1);
  ok(apply(s, { type: "search", actor: "fighter" }, DM));
  assert.equal(portals(s).length, 1, "another creature's action does not close it");
  ok(apply(s, { type: "search", actor: "wizard" }, DM));
  assert.equal(portals(s).length, 0);
  assert.ok(!s.effects.some((x) => x.portal));
  const t = game();
  ok(cast(t));
  ok(apply(t, { type: "advanceTime", minutes: 1 }, DM));
  assert.equal(portals(t).length, 0);
  const u = game();
  ok(cast(u));
  const fx = u.effects.find((x) => x.portal);
  ok(apply(u, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(portals(u).length, 0);
});

test("a fight beginning closes the portal, in play and in a parked place", () => {
  const s = game();
  ok(cast(s));
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: w(s).pos.q + 3, r: w(s).pos.r } }, DM));
  ok(apply(s, { type: "startEncounter", center: w(s).pos, radius: 12 }, DM));
  assert.ok(!s.effects.some((x) => x.portal));
  assert.equal(portals(s).length, 0);
  // the caster crossed first: its portal is in the parked keep and still closes
  const t = game();
  ok(cast(t));
  ok(apply(t, { type: "move", actor: "wizard", to: portals(t)[0].at }, DM));
  assert.equal(t.place, "tavern");
  assert.ok(t.parked.keep.effects.some((x) => x.portal));
  ok(apply(t, { type: "spawn", monster: "goblin-warrior", at: { q: t.entities.wizard.pos.q + 2, r: t.entities.wizard.pos.r } }, DM));
  ok(apply(t, { type: "startEncounter", center: t.entities.wizard.pos, radius: 12 }, DM));
  assert.ok(!t.parked.keep.effects.some((x) => x.portal));
  assert.ok(!t.parked.keep.map.objects.some((x) => x.def === "portal"));
});

test("a portal whose clock runs out in a parked place closes when the place comes back", () => {
  const s = game();
  ok(cast(s));
  ok(apply(s, { type: "move", actor: "wizard", to: portals(s)[0].at }, DM));
  ok(apply(s, { type: "advanceTime", minutes: 5 }, DM));
  ok(apply(s, { type: "goTo", node: "keep" }, DM));
  assert.ok(!s.effects.some((x) => x.portal));
  assert.equal(portals(s).length, 0);
});

test("a crossing that cannot be made is told to the DM alone and moves nobody", () => {
  const s = game();
  ok(cast(s));
  delete s.parked.tavern;           // as if the place had never been visited, with no map to bring
  const o = portals(s)[0];
  ok(apply(s, { type: "place", actor: "fighter", to: { q: o.at.q - 1, r: o.at.r } }, DM));
  const r = ok(apply(s, { type: "move", actor: "fighter", to: o.at }, DM));
  assert.equal(s.place, "keep");
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /could not be taken through/.test(e.text)));
  assert.equal(s.crossing, undefined);
});

test("undo gives the game back byte for byte, a crossing included; redo does it again", () => {
  const s = game(), h = createHistory(), start = json(s);
  const act = (a) => { const before = mark(s), r = ok(apply(s, a, DM)); h.record(before, s, describeStep(a, r.events, before, s)); return r; };
  act({ type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "tavern", entry: "circle", at: { q: -9, r: 3 } });
  const cast1 = json(s);
  act({ type: "move", actor: "wizard", to: { q: -9, r: 3 } });
  assert.equal(s.place, "tavern");
  const end = json(s);
  assert.ok(h.undo(s));
  assert.equal(json(s), cast1);
  assert.ok(h.undo(s));
  assert.equal(json(s), start);
  h.redo(s); h.redo(s);
  assert.equal(json(s), end);
});

test("a player is sent the portal object and nothing of where it leads", () => {
  const s = game();
  ok(cast(s, { node: playerNode(s, "tavern"), entry: playerEntry(s, "tavern", "circle") }, PAT));
  const v = json(view(s, { role: "player", userId: "pat" }));
  assert.ok(v.includes('"def":"portal"'), "the party sees its own portal");
  assert.ok(!json(view(s, { role: "player", userId: "pat" }).effects).includes("tavern"), "no effect names the place");
  assert.ok(!/"portal":\{[^}]*"(map|ids|node)"/.test(v), "no part of the effect names its place");
  assert.ok(!v.includes('"crossing"'));
});

test("a caster that crossed closes the portal it left behind by acting at the destination; a stayer then does not cross", () => {
  const s = game();
  ok(cast(s));
  const at = portals(s)[0].at;
  ok(apply(s, { type: "place", actor: "fighter", to: { q: at.q - 1, r: at.r } }, DM));
  ok(apply(s, { type: "move", actor: "wizard", to: at }, DM));
  assert.equal(s.place, "tavern");
  assert.ok(s.parked.keep.effects.some((x) => x.portal), "still open for a stayer");
  ok(apply(s, { type: "search", actor: "wizard" }, DM));
  assert.ok(!s.parked.keep.effects.some((x) => x.portal));
  assert.ok(!s.parked.keep.map.objects.some((o) => o.def === "portal"));
  assert.ok(s.parked.keep.entities.fighter);
  ok(apply(s, { type: "goTo", node: "keep" }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: at }, DM));
  assert.equal(s.place, "keep", "the stayer did not cross");
});

test("a rider and its mount cross together", () => {
  const s = game();
  ok(cast(s));
  const at = portals(s)[0].at;
  const r = ok(apply(s, { type: "spawn", monster: "warhorse", at: { q: at.q - 1, r: at.r } }, DM));
  const horse = r.events.find((e) => e.type === "spawned").id;
  s.entities[horse].side = "party";
  ok(apply(s, { type: "place", actor: "fighter", to: { q: at.q - 2, r: at.r } }, DM));
  // Mounting the Large horse puts the rider where the horse's space touches the portal: the pair is taken through as one.
  const out = ok(apply(s, { type: "mount", actor: "fighter", mount: horse }, DM));
  assert.equal(s.place, "tavern");
  const arrived = out.events.find((e) => e.type === "arrived");
  assert.deepEqual([...arrived.ids].sort(), ["fighter", horse].sort(), "the rider and its mount went together");
  assert.ok(s.entities.fighter && s.entities[horse]);
});

test("undo of the caster's act at the destination puts the parked portal back, byte for byte", () => {
  const s = game(), h = createHistory();
  const act = (a) => { const before = mark(s), r = ok(apply(s, a, DM)); h.record(before, s, describeStep(a, r.events, before, s)); return r; };
  act({ type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "tavern", entry: "circle", at: { q: -9, r: 3 } });
  act({ type: "move", actor: "wizard", to: { q: -9, r: 3 } });
  const before = json(s);
  assert.ok(s.parked.keep.effects.some((x) => x.portal));
  act({ type: "search", actor: "wizard" });
  assert.ok(!s.parked.keep.effects.some((x) => x.portal));
  assert.ok(h.undo(s));
  assert.equal(json(s), before);
  assert.ok(s.parked.keep.map.objects.some((o) => o.def === "portal"));
});

test("a place nobody has visited is crossed into with the map the transport lends (ctx.nodeMap), and asked for only when it is needed (#968)", () => {
  const stored = storedWorld(loadWorld(pack()).pack, {}), asked = [];
  const nodeMap = (id) => { asked.push(id); return nodeMapOf(s, id, stored); };
  const s = game();
  ok(cast(s));
  delete s.parked.tavern;           // nobody has visited it
  const o = portals(s)[0];
  ok(apply(s, { type: "place", actor: "fighter", to: { q: o.at.q - 1, r: o.at.r } }, DM));
  const r = ok(apply(s, { type: "move", actor: "fighter", to: o.at }, { ...DM, nodeMap }));
  assert.equal(s.place, "tavern");
  assert.deepEqual(asked, ["tavern"]);
  assert.ok(!r.events.some((e) => e.type === "manual" && e.partial));
  assert.equal(s.crossing, undefined);
  // A parked place is not asked for: its own record is the place.
  const t = game();
  ok(cast(t));
  const q = [], o2 = portals(t)[0];
  ok(apply(t, { type: "place", actor: "fighter", to: { q: o2.at.q - 1, r: o2.at.r } }, DM));
  ok(apply(t, { type: "move", actor: "fighter", to: o2.at }, { ...DM, nodeMap: (id) => { q.push(id); return undefined; } }));
  assert.equal(t.place, "tavern");
  assert.deepEqual(q, []);
});

test("a move that was held for a reaction answer and finished by `react` crosses into a place nobody has visited with the react call's nodeMap (#968)", () => {
  const stored = storedWorld(loadWorld(pack()).pack, {});
  const s = game();
  ok(cast(s));
  delete s.parked.tavern;
  const o = portals(s)[0];
  ok(apply(s, { type: "place", actor: "fighter", to: { q: o.at.q - 1, r: o.at.r } }, DM));
  // A question waiting under the move, as the engine leaves one when a reactor may answer (the walk is run again from its start when it is answered).
  s.asked = 1;
  s.pending = { n: 1, action: { type: "move", actor: "fighter", to: { ...o.at } }, ctx: { role: "dm", userId: "dm" }, answers: [], ask: { reactor: "wizard", options: [] } };
  const asked = [];
  const r = ok(apply(s, { type: "react", prompt: 1, take: null }, { ...DM, nodeMap: (id) => { asked.push(id); return nodeMapOf(s, id, stored); } }));
  assert.equal(s.place, "tavern");
  assert.deepEqual(asked, ["tavern"]);
  assert.ok(!r.events.some((e) => e.type === "manual" && e.partial));
  assert.equal(s.pending, undefined);
});

// #1332 (DEBT W78 (6)): a creature the party does not know of does not take a landing cell (the party shares it and the DM alone is told); one it knows of does (the party lands beside it).
function landWith(ghost, sight = null) {
  const s = game();
  if (sight) s.settings.sight = sight;
  ok(cast(s));
  if (ghost) {
    const g = { ...structuredClone(s.entities.fighter), id: "ghost", name: "Ghost", side: "foe", owner: undefined, ...ghost };
    const rec = s.parked.tavern, spot = arrivalSpots(rec.map, 7, "circle").spots[0];
    if (g.__crossed) { delete g.__crossed; rec.crossed = true; }
    rec.entities.ghost = Object.assign(g, { pos: { ...spot } });
    if (sight) { const lv = spot.level ?? rec.map.levels[0].id; ((rec.map.seen ??= {}).tiles ??= {})[lv] = [...(rec.map.seen.tiles[lv] ?? []), col(spot)]; }     // a tile the party remembers
  }
  const r = ok(apply(s, { type: "move", actor: "fighter", to: portals(s)[0].at }, DM));
  return { s, r, note: r.events.some((e) => e.type === "manual" && e.partial && /set down/.test(e.text ?? "")) };
}
test("a hidden creature on the far circle's first cell does not shift where the party lands, and the DM is told", () => {
  const plain = landWith(null), hid = landWith({ hidden: true });
  assert.deepEqual(hid.s.entities.fighter.pos, plain.s.entities.fighter.pos, "the party lands where it would with no one there");
  assert.deepEqual(hid.s.entities.fighter.pos, hid.s.entities.ghost.pos, "and shares the cell");
  assert.ok(hid.note && /Ghost stands where/.test(hid.r.events.find((e) => e.type === "manual" && /set down/.test(e.text ?? "")).text));
  assert.ok(!plain.note);
});
test("a creature that came into the far place after the party left it was never seen, and does not shift the landing either", () => {
  const plain = landWith(null);
  const s = game(); ok(cast(s));
  const rec = s.parked.tavern, spot = arrivalSpots(rec.map, 7, "circle").spots[0];
  rec.entities.ghost = { ...structuredClone(s.entities.fighter), id: "ghost", name: "Ghost", side: "foe", owner: undefined, pos: { ...spot } };
  rec.sinceOf = { ghost: rec.since + 1 };
  ok(apply(s, { type: "move", actor: "fighter", to: portals(s)[0].at }, DM));
  assert.deepEqual(s.entities.fighter.pos, plain.s.entities.fighter.pos);
});
test("a creature the party knows of, standing on the first cell, still takes it: the party lands beside it", () => {
  const plain = landWith(null), known = landWith({});
  assert.notDeepEqual(known.s.entities.fighter.pos, plain.s.entities.fighter.pos, "the party is shifted as before");
  assert.notDeepEqual(known.s.entities.fighter.pos, known.s.entities.ghost.pos);
  assert.ok(!known.note, "no note: nothing is shared");
});
test("under los and light the party remembers no creatures, so one standing on the first cell never shifts the landing (#1332, lead)", () => {
  for (const sight of ["los", "light"]) {
    const plain = landWith(null, sight), there = landWith({}, sight);
    assert.deepEqual(there.s.entities.fighter.pos, plain.s.entities.fighter.pos, sight);
    assert.ok(there.note, `${sight}: the DM is told`);
  }
});
test("a place made by creatures crossing alone holds nothing the party knows: one standing on the first cell does not shift the landing (#1332, review)", () => {
  const plain = landWith(null), there = landWith({ __crossed: true });
  assert.deepEqual(there.s.entities.fighter.pos, plain.s.entities.fighter.pos);
  assert.ok(there.note, "the DM is told");
});
