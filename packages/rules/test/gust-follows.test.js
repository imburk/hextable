// A Line that goes with its caster (#1189, DEBT T160 (1); docs/specs/rules-expansion.md, "Build notes: a Line that goes with its caster (#1189)"): Gust of Wind's Line "blasts from you", so it is laid out again from where the
// caster stands, in its direction, whenever the caster's place changes, and a Bonus Action on a later turn names a new direction. Every test casts through apply(); a creature in the Line is made to save by the zone at the end of its turn.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, moveOptions } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);

function field() {
  const tiles = {};
  for (let q = -14; q <= 20; q++) for (let r = -14; r <= 14; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
// The wizard at (0,0) with Gust of Wind, the cleric beside it with Thunderwave; goblins (that fail every Strength save, 5000 hit points) where the test says. A fight is on.
function yard(goblins = {}, fight = true) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard" && id !== "cleric") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 2: 6 }, slotsMax: { 2: 6 }, hp: 500, maxHp: 500 });
  Object.assign(s.entities.cleric, { pos: { q: -1, r: 1, z: 0 }, slots: { 1: 6 }, slotsMax: { 1: 6 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("gust-of-wind");
  s.entities.wizard.abil.str = 1; 
  const ids = {};
  for (const [name, [q, r]] of Object.entries(goblins)) {
    const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 9 } }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[id], { pos: { q, r, z: 0 }, hp: 5000, maxHp: 5000 }); s.entities[id].abil.str = 1; ids[name] = id;
  }
  if (fight) { ok(apply(s, { type: "startEncounter", center: { q: 4, r: 0 }, radius: 14 }, DM)); turnOf(s, "wizard"); }
  return { s, ids };
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const gust = (s, hex = { q: 1, r: 0 }) => ok(apply(s, { type: "cast", actor: "wizard", spell: "gust-of-wind", slot: 2, hex }, DM));
const fx = (s) => effectsOf(s).find((x) => x.spell === "gust-of-wind");
const lineHas = (s, q, r) => fx(s).zone.hexes.includes(`${q},${r}`);
const costTo = (s, id, q, r) => [...moveOptions(s, s.entities[id]).values()].find((v) => v.h.q === q && v.h.r === r)?.cost;
const turn = (s, hex, actor = "wizard", extra = {}) => apply(s, { type: "again", actor, effect: fx(s).id, hex, ...extra }, DM);
// The goblin takes its turn: the zone's events at its end, and whether it was made to save.
function endsTurn(s, id) {
  turnOf(s, id);
  const r = ok(apply(s, { type: "endTurn", actor: id }, DM));
  return r.events.some((e) => e.type === "zone" && e.id === id);
}

test("the entry says the Line goes with its caster, lints, and reads", () => {
  const d = SPELLS["gust-of-wind"].def;
  assert.equal(d.zone.anchor, "caster");
  assert.deepEqual(d.again, { time: "bonus", turn: true });
  assert.equal(d.tier, "assist");
  assert.deepEqual(lintEntry("spells", d).filter((x) => /zone|again|terrain/.test(String(x))), []);
  assert.match(readEntry("spells", d, { pack: "t" }).lines.join(" "), /goes with its caster/);
  assert.match(readEntry("spells", d, { pack: "t" }).lines.join(" "), /new direction/);
  const lint = (zone, extra = {}) => lintEntry("spells", { ...structuredClone(d), id: "hb-t-x", name: "X", source: "homebrew:t", checked: false, zone, ...extra }, { strict: true, pack: "t" }).join("|");
  assert.equal(lint({ on: ["turnEnd"], atCast: true, anchor: "caster" }), "");
  assert.match(lint({ on: ["turnEnd"], anchor: "wall" }), /zone\.anchor/);
  assert.match(lint({ on: ["turnEnd"], anchor: "caster" }, { duration: "instant", concentration: false }), /zone\.anchor|again/);
  assert.match(lint({ on: ["turnEnd"], anchor: "caster" }, { target: { area: { shape: "sphere", size: 20 } }, range: 60 }), /zone\.anchor/);
  assert.match(lint({ on: ["turnEnd"] }), /again\.turn/, "turning needs the anchor");
  assert.match(lint({ on: ["turnEnd"], anchor: "caster" }, { again: { time: "action", turn: true } }), /again\.turn/);
});

test("the caster walks and the Line goes with it: one now in it saves at its turn's end, one left behind does not", () => {
  const { s, ids } = yard({ behind: [6, 0], ahead: [6, 3] });
  gust(s);
  for (const k of ["behind", "ahead"]) { const g = s.entities[ids[k]]; g.pos = { ...g.pos, q: 6, z: 0 }; }       // the cast pushed them; put them back for the test
  assert.ok(lineHas(s, 6, 0) && !lineHas(s, 6, 3));
  assert.deepEqual(fx(s).zone.origin, { q: 0, r: 0, z: 0 });
  const ev = ok(apply(s, { type: "move", actor: "wizard", to: { q: 0, r: 3 } }, DM)).events;
  assert.deepEqual(s.entities.wizard.pos, { q: 0, r: 3, z: 0 });
  assert.ok(ev.some((e) => e.type === "zoneMoved" && e.fx === fx(s).id), "the table is told the Line moved");
  assert.ok(lineHas(s, 6, 3), "the goblin that was beside it is in it now");
  assert.ok(!lineHas(s, 6, 0), "the one it left behind is out");
  assert.deepEqual(fx(s).zone.origin, { q: 0, r: 3, z: 0 });
  assert.deepEqual(fx(s).terrain.origin, { q: 0, r: 3, z: 0 });
  assert.deepEqual(fx(s).terrain.hexes, fx(s).zone.hexes, "the ground the spell changes is the same Line");
  assert.equal(endsTurn(s, ids.behind), false, "out of the Line: no save");
  assert.equal(endsTurn(s, ids.ahead), true, "in the Line: the save");
});

test("the movement cost toward the caster follows the Line", () => {
  const { s, ids } = yard({ a: [6, 0], b: [6, 3] });
  gust(s);
  for (const k of ["a", "b"]) s.entities[ids[k]].pos = { q: 6, r: k === "a" ? 0 : 3, z: 0 };
  ok(apply(s, { type: "move", actor: "wizard", to: { q: 0, r: 3 } }, DM));
  turnOf(s, ids.a);
  assert.equal(costTo(s, ids.a, 5, 0), 5, "a is out of the Line now: a step toward the caster costs the plain 5");
  turnOf(s, ids.b);
  assert.equal(costTo(s, ids.b, 5, 3), 10, "b is in it: double toward the caster");
  assert.equal(costTo(s, ids.b, 7, 3), 5, "and away from it the plain cost");
});

test("the Bonus Action turns the Line; refused on the turn of the cast, with no Bonus Action left, or from someone else; a refusal changes nothing", () => {
  const { s, ids } = yard({ g: [0, 6] });
  gust(s);
  s.entities[ids.g].pos = { q: 0, r: 6, z: 0 };
  const before = json(s);
  let r = turn(s, { q: 0, r: 5 });
  assert.equal(r.ok, false); assert.match(r.error, /cast this turn/); assert.equal(json(s), before, "the turn of the cast");
  turnOf(s, ids.g); turnOf(s, "wizard");
  s.encounter.budget.bonus = 0;
  const spent = json(s);
  r = turn(s, { q: 0, r: 5 });
  assert.equal(r.ok, false); assert.match(r.error, /Bonus Action/); assert.equal(json(s), spent, "no Bonus Action left");
  s.encounter.budget.bonus = 1;
  r = turn(s, { q: 0, r: 0 });
  assert.equal(r.ok, false); assert.match(r.error, /direction/);
  r = turn(s, undefined);
  assert.equal(r.ok, false); assert.match(r.error, /direction/);
  r = apply(s, { type: "again", actor: "wizard", effect: fx(s).id, hex: { q: 0, r: 5 }, target: "cleric" }, DM);
  assert.equal(r.ok, false); assert.match(r.error, /leave out/);
  r = apply(s, { type: "again", actor: "cleric", effect: fx(s).id, hex: { q: 0, r: 5 } }, DM);
  assert.equal(r.ok, false, "someone other than the caster"); assert.match(r.error, /isn't/);
  assert.ok(lineHas(s, 6, 0) && !lineHas(s, 0, 6), "nothing moved");
  const act = ok(turn(s, { q: 0, r: 5 })).events;
  assert.ok(act.some((e) => e.type === "act" && e.action === "again:gust-of-wind"));
  assert.equal(s.encounter.budget.bonus, 0, "the Bonus Action is spent");
  assert.ok(lineHas(s, 0, 6) && !lineHas(s, 6, 0), "the Line now runs south from the caster");
  assert.equal(endsTurn(s, ids.g), true, "the goblin now in the Line saves at its turn's end");
});

test("a turned Line keeps its direction when the caster walks on", () => {
  const { s } = yard({ far: [10, 3] });
  gust(s);
  turnOf(s, "cleric"); turnOf(s, "wizard");
  ok(turn(s, { q: 0, r: 1 }));
  assert.ok(lineHas(s, 0, 6) && !lineHas(s, 6, 0));
  ok(apply(s, { type: "move", actor: "wizard", to: { q: 3, r: 0 } }, DM));
  assert.ok(lineHas(s, 3, 6) && !lineHas(s, 0, 6), "still south, from (3,0)");
});

test("a push of the caster moves the Line", () => {
  const { s } = yard({ far: [10, 3] });
  gust(s);
  const was = s.entities.wizard.pos.q + "," + s.entities.wizard.pos.r;
  turnOf(s, "cleric");
  s.entities.cleric.pos = { q: -1, r: 0, z: 0 };
  s.entities.wizard.abil.dex = 1;
  ok(apply(s, { type: "attack", actor: "cleric", attack: "unarmed-strike", option: "shove", shove: "push", target: "wizard" }, DM));
  const w = s.entities.wizard.pos;
  assert.notEqual(`${w.q},${w.r}`, was, "the wizard was pushed");
  assert.deepEqual(fx(s).zone.origin, { q: w.q, r: w.r, z: 0 });
  assert.ok(lineHas(s, w.q + 4, w.r), "the Line runs east from where it landed");
});

test("the DM placing the caster moves the Line; the Line ends with the spell", () => {
  const { s, ids } = yard({ a: [6, 0] });
  gust(s);
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -4, r: 5 } }, DM));
  assert.ok(lineHas(s, 2, 5) && !lineHas(s, 6, 0));
  assert.deepEqual(fx(s).terrain.origin, { q: -4, r: 5, z: 0 });
  ok(apply(s, { type: "endEffect", effect: fx(s).id }, DM));
  assert.equal(fx(s), undefined, "the Line ends with the spell");
  s.entities[ids.a].pos = { q: 6, r: 0, z: 0 };
  turnOf(s, ids.a);
  assert.equal(costTo(s, ids.a, 5, 0), 5, "and costs nothing");
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));      // nothing to follow, and nothing breaks
});

test("a hidden caster's Line is not moved or turned for the players: the DM is told, once for each place", () => {
  const { s, ids } = yard({ ghost: [8, 0], far: [10, 3] });
  const g = ids.ghost, gh = s.entities[g];
  // The wizard casts it, then the Line is handed to the goblin and the goblin is hidden (a foe the party does not know of that holds a Gust of Wind: a monster casting it would reveal itself).
  gust(s, { q: 1, r: 0 });
  const line = fx(s);
  gh.pos = { q: 8, r: 0, z: 0 }; line.source = g; line.line.at = { ...gh.pos }; line.line.dir = { q: -1, r: 0 };
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 8, r: 1 } }, DM));
  gh.hidden = true;
  const first = [...line.zone.hexes];
  turnOf(s, g);
  const ev = ok(apply(s, { type: "place", actor: g, to: { q: 8, r: 6 } }, DM)).events;
  assert.deepEqual(line.zone.hexes, first, "the Line the players were shown stays");
  assert.ok(!ev.some((e) => e.type === "zoneMoved"));
  assert.equal(ev.filter((e) => e.type === "manual" && e.partial && /moved while hiding/.test(e.text)).length, 1, "the DM is told");
  const again = ok(apply(s, { type: "place", actor: g, to: { q: 8, r: 6 } }, DM)).events;
  assert.equal(again.filter((e) => e.type === "manual" && /moved while hiding/.test(e.text)).length, 0, "once for the place");
  // the DM turns it for the ghost: nothing is moved, nothing said but the note
  const t = ok(apply(s, { type: "again", actor: g, effect: line.id, hex: { q: 8, r: 7 } }, DM)).events;
  assert.deepEqual(line.zone.hexes, first);
  assert.ok(!t.some((e) => e.type === "zoneMoved" || e.type === "act"));
  assert.ok(t.some((e) => e.type === "manual" && /turned the Line while hiding/.test(e.text)));
  assert.equal(s.encounter.budget.bonus, 0, "the Bonus Action is spent all the same");
  // seen at last: the next move lays it out, with the direction it was turned to
  gh.hidden = false;
  const seen = ok(apply(s, { type: "place", actor: g, to: { q: 8, r: 2 } }, DM)).events;
  assert.ok(seen.some((e) => e.type === "zoneMoved"));
  assert.ok(line.zone.hexes.includes("8,-3") === false && line.zone.hexes.includes("8,8"), "it points south from (8,2)");
});

test("a Line turned while its caster hid is laid out again once the caster is seen, though it stands still; until then the DM is told of each save and charge judged on the old Line", () => {
  const { s, ids } = yard({ ghost: [8, 0], in: [3, 0], far: [10, 3] });
  const g = ids.ghost, gh = s.entities[g];
  gust(s, { q: 1, r: 0 });
  const line = fx(s);
  gh.pos = { q: 8, r: 0, z: 0 }; line.source = g; line.line.at = { ...gh.pos }; line.line.dir = { q: -1, r: 0 };
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 8, r: 1 } }, DM));
  line.zone.hexes = ["3,0", "4,0", "5,0", "6,0"]; line.terrain.hexes = [...line.zone.hexes];       // the Line as it was last shown, west of the ghost
  s.entities[ids.in].pos = { q: 3, r: 0, z: 0 };
  gh.hidden = true;
  turnOf(s, g);
  const t = ok(apply(s, { type: "again", actor: g, effect: line.id, hex: { q: 8, r: 3 } }, DM)).events;
  assert.ok(t.some((e) => e.type === "manual" && /turned the Line while hiding/.test(e.text)));
  assert.ok(line.line.stale, "the Line the engine judges is marked stale");
  ok(apply(s, { type: "endTurn", actor: g }, DM));
  turnOf(s, ids.in);
  const mv = ok(apply(s, { type: "move", actor: ids.in, to: { q: 4, r: 0 } }, DM)).events;
  assert.ok(mv.some((e) => e.type === "manual" && e.partial && /charged on the Line/.test(e.text)), "a step charged on the stale Line");
  const end = ok(apply(s, { type: "endTurn", actor: ids.in }, DM)).events;
  assert.ok(end.some((e) => e.type === "manual" && e.partial && /judged on the Line as the players were last shown/.test(e.text)), "a save judged on it");
  // seen, standing still: the next look lays it out, in the direction it was turned to
  gh.hidden = false;
  const seen = ok(apply(s, { type: "place", actor: g, to: { ...gh.pos } }, DM)).events;
  assert.ok(seen.some((e) => e.type === "zoneMoved"));
  assert.ok(!line.line.stale);
  assert.ok(line.zone.hexes.includes("8,8") && !line.zone.hexes.includes("3,0"), "it points south from where the caster stood still");
});

test("a Line that cannot be laid out from the caster's new place stays where it was and the DM is told", () => {
  const { s } = yard({ far: [10, 3] });
  gust(s, { q: 1, r: 0 });
  const first = [...fx(s).zone.hexes];
  const r = ok(apply(s, { type: "place", actor: "wizard", to: { q: 20, r: 0 } }, DM)).events;
  assert.ok(r.some((e) => e.type === "manual" && e.partial && /could not be laid out/.test(e.text)));
  const ev = ok(apply(s, { type: "place", actor: "wizard", to: { q: 20, r: 0 } }, DM)).events;
  assert.deepEqual(fx(s).zone.hexes, first, "not emptied");
  assert.deepEqual(fx(s).terrain.hexes, first);
  assert.equal(ev.filter((e) => e.type === "manual").length, 0, "told once for the place");
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 5, r: 0 } }, DM));
  assert.ok(lineHas(s, 9, 0) && !fx(s).line.stale, "it comes back when the caster moves where it can");
});
