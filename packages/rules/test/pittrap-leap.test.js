// KT50 (#2053): the Pit trap's creature "must leap clear or fall in" (content/srd52/objects.js). One that makes the save leaps clear: it is put back on the hex it stepped onto the lid from, and its move
// stops there; that hex taken, on the nearest free hex beside the pit; with none, it stays and the DM is told. The Hidden Pit has no save and is as it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import * as H from "../src/hex.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const of = (r, type) => r.events.filter((e) => e.type === type);
const tiles = (n = 8) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));
const at = (e) => [e.pos.q, e.pos.r, e.pos.z];
const pit = (def = "pit-trap", dc = 1, q = 1, r = 0, id = "pit") => ({ id, def, level: "ground", at: { q, r }, state: "hidden", dc: { save: dc } });

// Pat's fighter at -2,0 and a pit at 1,0. `dc` 1 is always saved against, 40 never.
function world({ objects = [pit()], level = tiles() } = {}) {
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: level }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "setting", key: "passiveFind", value: "off" }, DM);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  let n = 0;
  for (const id of Object.keys(s.entities)) ok(apply(s, { type: "place", actor: id, to: id === "fighter" ? { q: -2, r: 0 } : { q: -6, r: n++ } }, DM));
  return s;
}
// A spell cast outside a fight starts one: cast it on the caster's turn, then end the fight (the area outlasts it).
function castInFight(s, a) {
  const p = s.entities[a.actor].pos, foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 6 } }, DM)).events[0].id;
  ok(apply(s, { type: "startEncounter", center: p, radius: 14 }, DM));
  for (let i = 0; i < 20 && current(s) !== a.actor; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, a, DM));
  ok(apply(s, { type: "endEncounter" }, DM));
  delete s.entities[foe];
}
const walk = (s, to = { q: 1, r: 0 }, who = "fighter", ctx = PAT) => ok(apply(s, { type: "move", actor: who, to }, ctx));

test("a saved creature leaps back to the hex it stepped from, the lid open, no fall and no damage", () => {
  const s = world(), hp = s.entities.fighter.hp;
  const r = walk(s);
  const walked = of(r, "moved").flatMap((e) => e.path).map((h) => [h.q, h.r]);
  assert.equal(of(r, "save")[0].success, true);
  assert.deepEqual(walked, [[-1, 0], [0, 0], [1, 0], [0, 0]], "onto the lid and back off it");
  assert.deepEqual(at(s.entities.fighter), [0, 0, 0]);
  assert.deepEqual(of(r, "note").map((e) => [e.id, e.why, e.text]), [["fighter", "leaptClear", `${s.entities.fighter.name} leaps clear of the pit.`]]);
  assert.equal(s.map.objects[0].state, "open");
  assert.equal(of(r, "fell").length, 0);
  assert.equal(s.entities.fighter.hp, hp);
  assert.ok(!s.entities.fighter.cond.prone);
  assert.equal(of(r, "manual").length, 0);
});

test("the rest of a planned path is not walked", () => {
  const s = world();
  const r = walk(s, { q: 4, r: 0 });
  assert.equal(H.dist(s.entities.fighter.pos, { q: 1, r: 0 }), 1);
  assert.ok(!of(r, "moved").some((e) => e.path.some((h) => h.q > 1)), "nothing past the pit was walked");
});

test("a failed save drops it as before, and the Hidden Pit, with no save, drops it as before", () => {
  for (const def of [pit("pit-trap", 40), pit("hidden-pit", 1)]) {
    const s = world({ objects: [def] });
    const r = walk(s);
    assert.equal(of(r, "fell").length, 1, def.def);
    assert.deepEqual(at(s.entities.fighter), [1, 0, -10]);
    assert.equal(of(r, "note").filter((e) => e.why === "leaptClear").length, 0);
  }
});

test("the hex it came from taken: the nearest free hex beside the pit, never an open pit", () => {
  // The fighter walks a corridor through an ally, so the hex before the lid is the ally's. The only other ways off the lid are the hexes beyond it.
  const level = Object.fromEntries([[-4, 0], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0], [-6, 0], [-6, 1], [-6, 2], [-6, 3]].map(([q, r]) => [H.col({ q, r }), { t: "stone" }]));
  const s = world({ level });
  const ally = Object.keys(s.entities).find((id) => id !== "fighter");
  s.entities[ally].pos = { q: 0, r: 0, z: 0 };
  const r = walk(s);
  assert.equal(of(r, "note").filter((e) => e.why === "leaptClear").length, 1);
  assert.deepEqual(at(s.entities.fighter), [2, 0, 0]);

  // The same with the hex beyond the pit an open pit: nowhere to go.
  const t = world({ level, objects: [pit(), { ...pit("pit-trap", 1, 2, 0, "other"), state: "open" }] });
  t.entities[ally].pos = { q: 0, r: 0, z: 0 };
  const rr = walk(t);
  assert.deepEqual(at(t.entities.fighter), [1, 0, 0], "it stays on the lid");
  assert.equal(of(rr, "fell").length, 0);
  assert.match(of(rr, "manual").find((e) => e.name === "Falling").text, /no free hex/);
});

test("a follower that leaps clear stops there and stops following", () => {
  const s = world({ objects: [{ ...pit(), at: { q: -1, r: 0 } }] });
  const ally = Object.keys(s.entities).find((id) => id !== "fighter");
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: ally, to: { q: -2, r: 0 } }, DM));
  s.entities[ally].follow = "fighter";
  const r = walk(s, { q: 3, r: 0 });
  assert.equal(of(r, "note").filter((e) => e.why === "leaptClear" && e.id === ally).length, 1);
  assert.ok(!s.entities[ally].follow);
  assert.deepEqual(at(s.entities[ally]), [-2, 0, 0]);
});

// (-2,0) to the pit at (1,0), past an ally on (0,0), which is where it would leap back to.
function past(extra) {
  const s = world({ objects: [pit(), ...extra] });
  const ally = Object.keys(s.entities).find((id) => id !== "fighter");
  s.entities[ally].pos = { q: 0, r: 0, z: 0 };
  return s;
}

test("a solid thing beside the pit is no place to leap to", () => {
  const free = past([]);
  walk(free);
  const first = { q: free.entities.fighter.pos.q, r: free.entities.fighter.pos.r };      // where it goes with nothing in the way
  for (const [def, state] of [["statue", "standing"], ["chest", "closed"], ["crate", "standing"]]) {
    const s = past([{ id: "thing", def, level: "ground", at: first, state }]);
    const r = walk(s);
    assert.equal(of(r, "note").filter((e) => e.why === "leaptClear").length, 1, def);
    assert.notDeepEqual([s.entities.fighter.pos.q, s.entities.fighter.pos.r], [first.q, first.r], `not on the ${def}`);
    assert.equal(H.dist(s.entities.fighter.pos, { q: 1, r: 0 }), 1);
  }
});

test("put into a lasting area, it goes off on it as on any creature forced there (Spike Growth on a step, Moonbeam on entering)", () => {
  const free = past([]);
  walk(free);
  const to = { q: free.entities.fighter.pos.q, r: free.entities.fighter.pos.r };
  for (const [spell, radius, type] of [["spike-growth", 4, "damage"], ["moonbeam", 1, "save"]]) {
    const s = past([]), w = s.entities.wizard;
    w.spells.push(spell);
    w.slots = { ...w.slots, 2: 1 };
    w.slotsMax = { ...w.slotsMax, 2: 1 };
    // An area that holds the place it will be put and no hex it walks to the lid.
    const centre = H.range(to, radius).find((c) => H.dist(c, to) === radius && [-2, -1, 0, 1].every((q) => H.dist(c, { q, r: 0 }) > radius));
    castInFight(s, { type: "cast", actor: "wizard", spell, hex: centre });
    const r = walk(s);
    assert.deepEqual([s.entities.fighter.pos.q, s.entities.fighter.pos.r], [to.q, to.r], spell);
    const seen = r.events.slice(r.events.findIndex((e) => e.why === "leaptClear"));
    assert.ok(seen.some((e) => e.type === type && (e.id === "fighter" || e.target === "fighter")), `${spell} goes off on it`);
  }
});

test("Undo puts it all back", () => {
  const s = world(), h = createHistory();
  const was = JSON.stringify(s), before = mark(s), action = { type: "move", actor: "fighter", to: { q: 1, r: 0 } };
  const r = ok(apply(s, action, PAT));
  h.record(before, s, describeStep(action, r.events, before, s));
  h.undo(s);
  assert.equal(JSON.stringify(s), was);
});
