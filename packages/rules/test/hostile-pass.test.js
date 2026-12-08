// #1503 (DEBT T261 (3); the lead's ruling, as T260's: nothing is moved differently). A walker's ways are laid out past every creature the party does not know of (world.js `moveOptions`, `unknownTo`), so
// it may go through the space of one hostile to it, which the SRD forbids ("Moving around Other Creatures": but for an ally, an Incapacitated or Tiny creature, or a size two apart). The DM alone is
// told, once for a walk, naming each such creature (`passNote`); where the walk ends in such a space the note of the shared space says so instead (`sharedSpaceNote`).
// The twin is packages/server/test/twin-hostile-pass.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];

// Open grass with the party far to the west, all Pat's; a yard (revealed) west of column 4 and a room not revealed from column 4 on.
function field() {
  const s = newGame(5), lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  [{ q: -6, r: 0 }, { q: -6, r: -2 }, { q: -6, r: 2 }, { q: -6, r: 4 }].forEach((to, i) => { must(s, { type: "place", actor: PARTY[i], to }); s.entities[PARTY[i]].owner = "pat"; });
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < 4), revealed: true });
  s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= 4), revealed: false });
  return s;
}
// A creature players are not sent, put on `at` by hand. `o`: `who` ("alive", "dead", "nobody"), `hid` (the DM hid it; else it is unknown only for where it stands), `side` (a side of its own unless
// given), `monster`, `name`, and `set` (what else is put on it).
function lurk(s, at, o = {}) {
  const name = o.name ?? "Lurker";
  must(s, { type: "spawn", monster: o.monster ?? "goblin-warrior", at: { q: -9, r: 0 }, name, ...(o.hid ? { hidden: true } : {}) });
  const l = byName(s, name);
  l.pos = { ...hex(at), z: 0 };
  l.side = o.side ?? "neutral";
  Object.assign(l, o.set ?? {});
  if (o.who === "dead") { l.hp = 0; l.dead = true; }
  if (o.who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l), "the party does not know of it");
  return l;
}
const paths = (r, id) => r.events.filter((x) => x.type === "moved" && x.id === id).flatMap((x) => x.path.map(key));
const passes = (r) => r.events.filter((x) => x.type === "manual" && /moved through the space where/.test(x.text ?? ""));
const ends = (r) => r.events.filter((x) => x.type === "manual" && /ended its move in the space where/.test(x.text ?? ""));

// A goblin the party sees in the yard at 3,0, in a fight and on its turn, walked by the DM west along the row. `put(s)` places the creatures players are not sent, once the fight is on.
function known(put, to = "-1,0") {
  const s = field();
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Walker" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  const w = byName(s, "Walker");
  assert.equal(w.side, "foe");
  turnOf(s, w.id);
  put(s);
  assert.ok(!unknown(s, w), "the party sees the walker");
  const r = must(s, { type: "move", actor: w.id, to: hex(to) });
  return { s, r, w: byName(s, "Walker") };
}
const STRAIGHT = ["2,0", "1,0", "0,0", "-1,0"];

for (const who of ["alive", "dead", "nobody"]) test(`a goblin the party sees walks through the space of a creature hostile to it that the DM hid (${who}): the same walk, and the DM alone is told once`, () => {
  const { s, r, w } = known((s) => lurk(s, "1,0", { who, hid: true }));
  assert.deepEqual(paths(r, w.id), STRAIGHT, "it walks straight on, as with nobody there");
  assert.equal(ends(r).length, 0, "it ended in nobody's space");
  const n = passes(r);
  if (who !== "alive") return void assert.equal(n.length, 0);
  assert.equal(n.length, 1, "one note for the walk");
  assert.deepEqual({ type: n[0].type, actor: n[0].actor, name: n[0].name, partial: n[0].partial }, { type: "manual", actor: w.id, name: "Walker", partial: true });
  assert.equal(n[0].text, "Walker moved through the space where Lurker stands, which the party does not know of. The engine moved it as if that creature were not there, so the players learn nothing; by the rules it can't move through the space of a creature hostile to it, so the DM settles what comes of it.");
  assert.ok(byName(s, "Lurker").hidden && key(byName(s, "Lurker").pos) === "1,0", "the creature is as it was");
  assert.equal(viewEvents(r.events, s, PAT).filter((x) => x.type === "manual").length, 0, "Pat is sent no note");
  assert.ok(!JSON.stringify(viewEvents(r.events, s, PAT)).includes("Lurker"), "and nothing of the creature");
});
test("through the space of an ally the DM hid: no note (an ally's space may be passed through)", () => {
  const { r, w } = known((s) => lurk(s, "1,0", { hid: true, side: "foe" }));
  assert.deepEqual(paths(r, w.id), STRAIGHT);
  assert.equal(passes(r).length, 0);
});
test("through the space of a hostile creature two sizes larger (an Ogre the DM hid): no note", () => {
  const { s, r, w } = known((s) => lurk(s, "1,0", { hid: true, monster: "ogre", name: "Lurker" }));
  assert.equal(byName(s, "Lurker").size, "large");
  assert.equal(w.size, "small");
  assert.deepEqual(paths(r, w.id), STRAIGHT);
  assert.equal(passes(r).length, 0);
});
test("through the space of a hostile creature that is Tiny, or Incapacitated: no note", () => {
  const tiny = known((s) => lurk(s, "1,0", { hid: true, monster: "rat" }));
  assert.equal(byName(tiny.s, "Lurker").size, "tiny");
  assert.equal(passes(tiny.r).length, 0);
  const out = known((s) => lurk(s, "1,0", { hid: true, set: { cond: { incapacitated: {} } } }));
  assert.equal(passes(out.r).length, 0);
});
test("through two such spaces: one note that names both", () => {
  const { r, w } = known((s) => { lurk(s, "2,0", { hid: true }); lurk(s, "0,0", { hid: true, name: "Other", side: "other" }); });
  assert.deepEqual(paths(r, w.id), STRAIGHT);
  const n = passes(r);
  assert.equal(n.length, 1, "the note of an earlier step is taken back");
  assert.match(n[0].text, /^Walker moved through the space where Lurker and Other stand, which the party does not know of\. The engine moved it as if they were not there/);
});
test("a walk that ends in such a space is told of as ending there, not as passing through; one it passed on the way is told of as passed", () => {
  const end = known((s) => lurk(s, "-1,0", { hid: true }));
  assert.equal(key(end.w.pos), "-1,0");
  assert.equal(passes(end.r).length, 0, "it went through no space but the one it ended in");
  assert.equal(ends(end.r).length, 1);
  const both = known((s) => { lurk(s, "1,0", { hid: true }); lurk(s, "-1,0", { hid: true, name: "Other", side: "other" }); });
  assert.equal(passes(both.r).length, 1);
  assert.match(passes(both.r)[0].text, /the space where Lurker stands,/);
  assert.equal(ends(both.r).length, 1);
  assert.match(ends(both.r)[0].text, /the space where Other stands,/);
});
test("a second walk tells only of what it passed itself", () => {
  const { s, w } = known((s) => lurk(s, "1,0", { hid: true }), "0,0");
  lurk(s, "-1,0", { hid: true, name: "Other", side: "other" });
  const r = must(s, { type: "move", actor: w.id, to: hex("-2,0") });
  assert.deepEqual(paths(r, w.id), ["-1,0", "-2,0"]);
  assert.equal(passes(r).length, 1);
  assert.match(passes(r)[0].text, /the space where Other stands,/);
});

// A goblin the party does not know of (in the room at 6,0, outside a fight), walked by the DM into the yard: its ways too are laid out past the others the party does not know of (#1501). The
// creature stands in the room at 4,0, unknown for where it stands (one the DM hid there is found by the walk's own rule as a foe comes this close, movement.js `walk`).
function stranger(o, to = "1,0") {
  const s = field();
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Walker" });
  lurk(s, "4,0", o);
  const w = byName(s, "Walker");
  assert.ok(unknown(s, w), "the party does not know of the goblin in the room");
  const r = must(s, { type: "move", actor: w.id, to: hex(to) });
  return { s, r, w: byName(s, "Walker") };
}
for (const who of ["alive", "dead", "nobody"]) test(`a goblin the party does not know of walks out of a room through the space of a creature hostile to it that the party does not know of (${who}): the DM alone is told once`, () => {
  const { s, r, w } = stranger({ who });
  assert.deepEqual(paths(r, w.id), ["5,0", "4,0", "3,0", "2,0", "1,0"], "straight on, as with nobody there");
  const n = passes(r);
  if (who !== "alive") return void assert.equal(n.length, 0);
  assert.equal(n.length, 1);
  assert.match(n[0].text, /^Walker moved through the space where Lurker stands, which the party does not know of\./);
  assert.match(n[0].text, /by the rules it can't move through the space of a creature hostile to it, so the DM settles what comes of it\.$/);
  assert.equal(ends(r).length, 0);
  assert.ok(!JSON.stringify(viewEvents(r.events, s, PAT)).includes("Lurker"), "Pat is sent nothing of the creature");
});
test("a goblin the party does not know of: through an ally's space, no note; a walk that stops short of a hostile creature's space, none", () => {
  assert.equal(passes(stranger({ side: "foe" }).r).length, 0);
  const near = stranger({}, "5,0");
  assert.equal(key(near.w.pos), "5,0");
  assert.equal(passes(near.r).length, 0, "it has gone through nobody's space");
});
