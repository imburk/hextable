// Sacred Flame and cover (#1749, playtest E1). SRD 5.2.1: "The target must succeed on a Dexterity saving throw or take 1d8 Radiant damage. The target gains no benefit from Half Cover or
// Three-Quarters Cover for this save." Any other Dexterity save against a spell is helped by cover against where the effect comes from (sight.test.js). The vocabulary has no word for
// it, so effects.js names the spell (`SAVES_PAST_COVER`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { SAVES_PAST_COVER } from "../src/effects.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { coverOf } from "../src/sight.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// An open stone floor with whatever walls are given; the cleric (Pat's) at 0,0 on its turn in a fight.
function floor(walls = []) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(31);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "f", name: "Floor", starts: [{ q: -5, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "claim", entity: "cleric", user: "pat", userName: "Pat" }, PAT));
  for (const [id, q, r] of [["cleric", 0, 0], ["rogue", -5, 2], ["fighter", -5, 3], ["wizard", 0, 1]]) s.entities[id].pos = { q, r, z: 0 };
  const add = (q, r) => s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id];
  return { s, add };
}
const fightAs = (s, id) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM)); while (current(s) !== id) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); };
const all = (s) => Object.values(s.entities);
const rail = { id: "rail", level: "ground", a: [1.25, -100], b: [1.25, 100], kind: "rail" };       // a low wall just east of hex 0,0: cover, and no bar to sight

test("the SRD's wording is what the engine names", () => {
  assert.deepEqual([...SAVES_PAST_COVER], ["sacred-flame"]);
});

test("Sacred Flame: a target behind Half Cover (a creature in the line) makes its Dexterity save with no cover", () => {
  const { s, add } = floor(), far = add(3, 0), between = add(1, 0);
  assert.equal(coverOf(s, s.entities.cleric, far, all(s)), "half", "the scene gives the target Half Cover from the caster");
  assert.ok(between);
  fightAs(s, "cleric");
  const cast = ok(apply(s, { type: "cast", actor: "cleric", spell: "sacred-flame", target: far.id }, PAT));
  const save = cast.events.find((e) => e.type === "save" && e.id === far.id);
  assert.ok(save, "the target made the save");
  assert.equal(save.abil, "dex");
  assert.equal(save.cover, undefined, "no cover is counted for this save");
  assert.equal(save.bonus, 2, "its Dexterity save bonus alone (+2)");
  assert.equal(save.total, save.roll + 2);
  assert.ok(!cast.events.some((e) => e.type === "manual" && e.name === "Cover"), "and the DM is sent no note about cover");
  assert.equal(viewEvents(cast.events, s, PAT).find((e) => e.type === "save" && e.id === far.id).cover, undefined, "nor is a player told of any");
});

test("Sacred Flame: a target behind a low wall (cover from the map) makes its save with no cover; Burning Hands at the same target still counts it", () => {
  const { s, add } = floor([rail]), gob = add(1, 0);
  const cover = coverOf(s, s.entities.cleric, gob, all(s));
  assert.ok(["half", "threeQuarters"].includes(cover), `the wall gives cover (${cover})`);
  fightAs(s, "cleric");
  const cast = ok(apply(s, { type: "cast", actor: "cleric", spell: "sacred-flame", target: gob.id }, PAT));
  const save = cast.events.find((e) => e.type === "save" && e.id === gob.id);
  assert.equal(save.cover, undefined);
  assert.equal(save.total, save.roll + 2);
  // The control: another spell's Dexterity save from the same side of the wall is helped by it, as before.
  if (gob.hp <= 0) return;
  s.entities.wizard.pos = { q: 0, r: 0, z: 0 }; s.entities.cleric.pos = { q: 0, r: 1, z: 0 };
  while (current(s) !== "wizard") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const burn = ok(apply(s, { type: "cast", actor: "wizard", spell: "burning-hands", hex: { q: 1, r: 0 } }, DM));
  const other = burn.events.find((e) => e.type === "save" && e.id === gob.id);
  assert.equal(other.cover, cover, "Burning Hands' save has the cover");
});
