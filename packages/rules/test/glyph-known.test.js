// Who knows a glyph (#984, DEBT W75 (2)(3)): a glyph is known by its caster's side and by everyone once it is found, so a creature of another side walks a hidden one and sets it off;
// and `peril` reads a glyph's own distance. Built to docs/specs/rules-expansion.md, C3 build notes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, moveOptions } from "../src/engine.js";
import { objectZ, peril } from "../src/engine/world.js";
import { aiStep } from "../src/ai.js";
import { newGame } from "../src/scenario.js";
import { col } from "../src/grid.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const globs = (s) => s.map.objects.filter((o) => o.def === "glyph");
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// A one-cell-wide corridor along r = 0 (q from -12 to 12); the wizard at -3, the others near it; no monsters yet.
function corridor() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = s.map.levels[0].tiles;
  for (const k of Object.keys(tiles)) delete tiles[k];
  for (let q = -12; q <= 12; q++) tiles[col({ q, r: 0 })] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q] of [["wizard", 0], ["fighter", -4], ["rogue", -5], ["cleric", -6]]) ok(apply(s, { type: "place", actor: id, to: { q, r: 0 } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 4: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 1 } });
  s.entities.wizard.spells.push("glyph-of-warding");
  return s;
}
const spawn = (s, monster, q, extra = {}) => { const id = ok(apply(s, { type: "spawn", monster, at: { q, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id; Object.assign(s.entities[id], { hp: 500, maxHp: 500, ac: 1, speed: 60, ...extra }); return id; };
// The party's glyph at (1, 0), cast by the wizard from (0, 0), who then steps back out of the way; `state` is what it is now.
function partyGlyph(state, more = {}) {
  const s = corridor();
  ok(apply(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, ...more }, DM));
  if (state !== "found") for (const o of globs(s)) o.state = state;      // a party cast is `found` by itself
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -3, r: 0 } }, DM));
  return s;
}
// What the AI does for `id` over one whole turn, each action sent through apply().
function turn(s, id) {
  const evs = [];
  for (let i = 0; i < 12; i++) {
    const a = aiStep(s, id);
    if (!a) break;
    const r = apply(s, a, DM);
    if (!r.ok) break;
    evs.push(...r.events);
    if (a.type === "endTurn") break;
  }
  return evs;
}
const fight = (s, id) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM)); turnOf(s, id); };

test("a monster the AI steers walks onto the party's glyph, as the engine makes it, and sets it off", () => {
  const s = partyGlyph("found");
  assert.ok(globs(s).every((o) => o.state === "found"), "the party knows its own glyph");
  const z = spawn(s, "zombie", 6);
  fight(s, z);
  const evs = turn(s, z);
  assert.ok(evs.some((e) => e.type === "effectEnd" || (e.type === "manual" && /glyph/i.test(e.text ?? "")) || e.type === "save" || e.type === "damage"), "the glyph went off");
  assert.ok(globs(s).every((o) => o.state === "spent"), "and is spent");
  assert.ok(s.entities[z].pos.q <= 1, "the zombie walked onto it");
});

test("a glyph of the zombie's own side that has been found is avoided: the zombie stops short of it", () => {
  const s = partyGlyph("found");
  s.effects.find((x) => x.glyph).glyph.src.side = "foe";
  const z = spawn(s, "zombie", 6);
  fight(s, z);
  const evs = turn(s, z);
  assert.ok(globs(s).every((o) => o.state === "found"), "not set off");
  assert.equal(s.entities[z].pos.q, 2, "and the zombie stopped beside it");
});

test("a monster's own side's hidden glyph is avoided by that side, and the party walks it as any cell", () => {
  const s = corridor();
  const g = spawn(s, "goblin-warrior", 1);
  Object.assign(s.entities[g], { spells: ["glyph-of-warding"], slots: { 4: 1 }, slotsMax: { 4: 1 }, level: 5 });
  ok(apply(s, { type: "cast", actor: g, spell: "glyph-of-warding", slot: 4, choice: "cold", at: { q: 2, r: 0 } }, DM));
  assert.ok(globs(s).every((o) => o.state === "hidden"));
  ok(apply(s, { type: "place", actor: g, to: { q: 10, r: 0 } }, DM));
  const z = spawn(s, "zombie", 6);
  const theirs = moveOptions(s, s.entities[z]), mine = moveOptions(s, s.entities.fighter);
  assert.ok(![...theirs.values()].some((v) => v.h.q <= 2), "no way runs across it for its own side");
  assert.ok([...mine.values()].some((v) => v.h.q > 2), "the party is not kept off a hidden monster glyph: it walks across");
  fight(s, z);
  turn(s, z);
  assert.ok(globs(s).every((o) => o.state === "hidden") && s.entities[z].pos.q > 2);
});

test("a party creature avoids its own party's glyph", () => {
  const s = partyGlyph("found");
  s.entities.fighter.pos = { q: 0, r: 0, z: 0 };
  const reach = moveOptions(s, s.entities.fighter);
  assert.ok(![...reach.values()].some((v) => v.h.q > 1), "nor pass across it");
});

test("peril reads the instance's distance of a near glyph", () => {
  const s = partyGlyph("found", { on: "near", feet: 10 });
  const f = s.entities.fighter;
  const at = (q) => ({ q, r: 0, z: objectZ(s, globs(s)[0]) });
  assert.equal(peril(s, f, at(1 - 2)), true, "10 feet from it");
  assert.equal(peril(s, f, at(1 - 3)), false, "15 feet from it");
  assert.equal(peril(s, f, at(1)), true, "on it");
});
