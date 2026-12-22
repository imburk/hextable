// KT50 (#2053): the Pit trap's creature "must leap clear or fall in" (content/srd52/objects.js). One that makes the save leaps clear: it is put back on the hex it stepped onto the lid from, and its move
// stops there; that hex taken, on the nearest free hex beside the pit; with none, it stays and the DM is told. The Hidden Pit has no save and is as it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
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

test("Undo puts it all back", () => {
  const s = world(), h = createHistory();
  const was = JSON.stringify(s), before = mark(s), action = { type: "move", actor: "fighter", to: { q: 1, r: 0 } };
  const r = ok(apply(s, action, PAT));
  h.record(before, s, describeStep(action, r.events, before, s));
  h.undo(s);
  assert.equal(JSON.stringify(s), was);
});
