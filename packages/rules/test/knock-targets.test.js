// Knock aimed at an object on another level (#2102, 4; dress rehearsal 2026-12-24, minor 5). At an iron door in the cellars, Knock was offered a locked case on the ground floor 30 ft above, behind
// stone, "25 ft" away: the distance was the map's alone, and nothing asked whether a floor stood between. The engine's `aimObject` (engine/world.js) measures in three dimensions by the table's rule for
// height (space.js `gap`) and does not see through a floor (space.js `floorBetween`). An object on the caster's own level, in the clear, is aimed at as before.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };

// Two whole floors, the cellar 30 ft under the ground. A locked door on each: on the cellar at 3,0 (15 ft from the wizard) and on the ground at 5,0 (25 ft across, 30 ft up).
function cellars() {
  const ground = {}, cellar = {};
  for (let q = -6; q <= 6; q++) for (let r = -4; r <= 4; r++) { ground[`${q},${r}`] = { t: "stone" }; cellar[`${q},${r}`] = { t: "stone" }; }
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "c", name: "Cellars", starts: [{ q: 0, r: 2 }],
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }, { id: "cellar", name: "Cellar", z: -30, tiles: cellar }],
    objects: [
      { id: "iron", def: "door-wooden", level: "cellar", at: { q: 3, r: 0 }, edge: 0, state: "locked", name: "Iron door" },
      { id: "case", def: "door-wooden", level: "ground", at: { q: 5, r: 0 }, edge: 0, state: "locked", name: "Upstairs door" },
    ] }) });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  must(s, { type: "setting", key: "autoEngage", value: false });
  const wiz = s.entities.wizard;
  Object.assign(wiz, { owner: "pat", ownerName: "Pat" });
  if (!wiz.spells.includes("knock")) wiz.spells.push("knock");
  wiz.pos = { q: 0, r: 0, z: -30 };
  wiz.slots = { ...wiz.slots, 2: 1 };                    // a level 2 slot for the spell (the test is of the aim, not the caster's level)
  return s;
}

test("Knock is not aimed at a locked thing on the floor above, behind the floor between", () => {
  const s = cellars(), before = JSON.stringify(s);
  const r = apply(s, { type: "cast", actor: "wizard", spell: "knock", object: "case" }, PAT);
  assert.equal(r.ok, false);
  assert.match(r.error, /can't see the upstairs door from here/);
  assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
});

test("a thing on the floor above out of range by height is refused by its distance in three dimensions", () => {
  const s = cellars();
  s.entities.wizard.pos = { q: 5, r: -1, z: -30 };       // right under it: 5 ft across, 30 ft up
  s.map.levels[1].z = -70;                               // the cellar 70 ft down: out of Knock's 60 ft
  s.entities.wizard.pos.z = -70;
  const r = apply(s, { type: "cast", actor: "wizard", spell: "knock", object: "case" }, PAT);
  assert.equal(r.ok, false);
  assert.match(r.error, /is 70 ft away\. Knock reaches 60 ft/);
});

test("Knock on a locked door on the caster's own level, in the clear, is cast as before", () => {
  const s = cellars();
  const r = must(s, { type: "cast", actor: "wizard", spell: "knock", object: "iron" }, PAT);
  assert.notEqual(s.map.objects[0].state, "locked");
  const note = r.events.find((e) => e.type === "manual" && e.name === "Knock");
  assert.ok(note, "the DM's note");
  assert.ok(!note.text.startsWith("Knock:"), `the note does not say the spell's name again after it (#2102, 5): ${note.text}`);
});
