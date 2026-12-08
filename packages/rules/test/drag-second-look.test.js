// #1480 (DEBT T228): a probe of `dragCheck`'s second look (engine/movement.js). A party mover's drag is asked on the game without the creatures the party does not know of, then on the real one;
// where only the real one stops the pull, the creatures in the way are found (`bumped`) and the step is not taken. A creature that is not the party's is never asked that way (its `unseen` is null:
// its pull passes over those creatures, #1461), so the second look is the party drag's alone. The question was whether it can still find a held creature the party does not know of: it can.
// When no one creature in the way frees the pull by itself (two Tiny ones sharing the one cell the pull needs), every such creature within 5 feet of a held one is found, and a held creature the
// party does not know of is within 0 feet of itself. This pins what happens today; it was reported, not changed (what players are sent is as it was).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, U1 = { role: "player", userId: "u1" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SHEET = { name: "Fi", class: "fighter", level: 5, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 },
  skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons: [] };

// Open grass, no fight. The hero (u1's) at 0,0 holds a goblin at 2,0 with a 10-foot hold (`hidden`: the goblin has hidden); `rats` hidden rats share 1,0, the one cell the pull needs
// when the hero steps to -1,0. The step, and what became of each.
function step({ hidden, rats }) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(SHEET).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "u1" });
  const spawn = (monster, at) => { const id = ok(apply(s, { type: "spawn", monster, at }, DM)).events.find((e) => e.type === "spawned").id; Object.assign(s.entities[id], { hp: 500, maxHp: 500, ac: 1 }); return id; };
  const held = spawn("goblin-warrior", { q: 2, r: 0 });
  if (hidden) s.entities[held].hiding = { dc: 30 };
  (s.entities[held].cond.grappled ??= { source: "hero", holds: [] }).holds.push({ by: "hero", with: "hand", escape: 14, range: 10 });
  const ls = [];
  for (let i = 0; i < rats; i++) {
    const l = spawn("rat", { q: 5, r: -3 + i });
    s.entities[l].pos = { q: 1, r: 0, z: 0 };                         // Tiny: two share a hex
    s.entities[l].hiding = { dc: 30 };
    ls.push(l);
  }
  const r = ok(apply(s, { type: "move", actor: "hero", to: { q: -1, r: 0 } }, U1));
  const found = r.events.filter((e) => e.type === "unhidden").map((e) => e.id);
  return { s, r, held, ls, found, moved: s.entities.hero.pos.q === -1 };
}

test("with nothing in the way the hero steps and drags the hidden goblin it holds, and nobody is found", () => {
  const x = step({ hidden: true, rats: 0 });
  assert.ok(x.moved);
  assert.deepEqual(x.found, []);
  assert.ok(x.s.entities[x.held].hiding, "still hidden");
});

test("one hidden rat in the cell the pull needs: it alone frees the pull, so it alone is found; the held goblin stays hidden", () => {
  const x = step({ hidden: true, rats: 1 });
  assert.ok(!x.moved, "the step is not taken");
  assert.deepEqual(x.found, x.ls);
  assert.ok(x.s.entities[x.held].hiding, "the held goblin is not found");
});

test("the probe: two hidden rats sharing that cell, neither freeing it alone: the hidden goblin the hero holds is found with them", () => {
  const x = step({ hidden: true, rats: 2 });
  assert.ok(!x.moved, "the step is not taken");
  assert.deepEqual([...x.found].sort(), [x.held, ...x.ls].sort(), "found: both rats and the held goblin");
  assert.ok(!x.s.entities[x.held].hiding, "the held creature the party did not know of is found by the second look");
  // The same table with the goblin not hidden: the rats are found, as for any party drag.
  const y = step({ hidden: false, rats: 2 });
  assert.ok(!y.moved);
  assert.deepEqual([...y.found].sort(), [...y.ls].sort());
});
