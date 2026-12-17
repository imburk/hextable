// #1898: a monster with no attack from where it stands looks for a place to attack from (ai.js `closing`). Where it goes must say nothing of a creature the party does not know of:
// the Doppelganger the party sees stands behind a wall edge from the wizard, and its Unsettling Visage (a 30-foot emanation) is among the actions it may take from the place it picks. A goblin
// of its own side, hidden by the DM (alive, dead, or nobody), stands inside the emanation from that place: an ally in the emanation would keep it from the Visage (as `aim` has it), so a
// monster that counted the creature it does not know of would choose another place or another action. Every player must be sent the same bytes, and the moves must be the same.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { gridOf } from "../../rules/src/grid.js";
import { unknown } from "../../rules/src/vision.js";
import { twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
const AWAY = { q: -6, r: 0 };
const key = (h) => `${h.q},${h.r},${h.z ?? 0}`;
const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", { q: 3, r: 2 }], ["fighter", { q: -5, r: 5 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -3, r: 1 }]]) w.must({ type: "place", actor: id, to });
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) s.entities[id].owner = w.ids.Pat, s.entities[id].ownerName = "Pat";
  // The wall edge between the Doppelganger's cell and the wizard's.
  const G = gridOf(s.map), A = G.corners({ q: 2, r: 2 }, 1), B = G.corners({ q: 3, r: 2 }, 1), sh = A.filter((p) => B.some((q) => near(p, q)));
  s.map.walls.push({ id: "tw1", level: lv.id, a: sh[0], b: sh[1], kind: "wall" });
  w.must({ type: "spawn", monster: "doppelganger", at: { q: 2, r: 2 }, name: "Wing" });
  s.entities[byName(w, "Wing").id].hp = s.entities[byName(w, "Wing").id].maxHp = 500;
};
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: 3, r: 4, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in a fight");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const brain = {
  by: "dm", allowError: true,
  act: (w) => {
    const s = w.state, id = s.encounter ? current(s) : null;
    if (!id) return { type: "check", actor: "wizard", skill: "athletics" };
    return (s.entities[id].side === "party" ? null : aiStep(s, id)) ?? { type: "endTurn", actor: id };
  },
};
const track = (w) => { (w.where ??= []).push(key(byName(w, "Wing").pos)); };
const turns = (n) => Array.from({ length: n }, () => [brain, track]).flat();

for (const who of ["alive", "dead", "nobody"]) test(`a seen walker with no attack from where it stands picks its place and its action as with no creature it does not know of in its emanation (${who})`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); },
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 3, r: 2 }, radius: 8 } },
      ...turns(11),
      check,
    ],
  }, { hide: lurker(who), plain: burn, at: 2 });
  const h = res.hidden.w, p = res.plain.w;
  assert.deepEqual(h.where, p.where, "the foe went where it goes with no such creature");
  assert.ok(new Set(h.where).size > 1, "the foe moved (it did not stand beside the wall): the case happened");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
});
