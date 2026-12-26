// #2204: the two levels stand at 30 and 0, not 0 and -30. These followers get past the open pits by climbing down beside the corridor and up again; under ground that is rock now (climb-rock.test.js).
// A column over pits (#1251): a follower who did not fall is never put on the level a fellow follower fell to, and a follower who fell
// does not climb 30 feet back up to the leader in one step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { derive } from "../src/derive.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const tiles = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));
// A corridor at z 0 (row r=0, q -8..8), over a wider cellar at z -30. Pits at the given columns; the leader starts at q 3, beyond them,
// and the followers behind it, so the followers' trail runs over the pits and the leader never touches one.
// The pits stand open but the last, which nobody has found (#1749): a follower no longer takes a pit the party knows of as its place in the column (movement.js `march`, world.js `peril`;
// follow-known-trap.test.js), so the follower these tests need to fall is the one whose place is the pit not found. Until #1749 all three were open and it stopped on an open one.
function world(pits, at = [3, -3, -4, -5, -6], drop = 30) {
  const s = newGame(8);
  const levels = [{ id: "ground", name: "Ground", z: drop, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 9).filter((h) => h.r === 0).map((h) => [H.col(h), { t: "stone" }])) }, { id: "cellar", name: "Cellar", z: 0, tiles: tiles(9) }];
  const objects = pits.map((q, i) => ({ id: `pit${i}`, def: "spiked-pit", level: "ground", at: { q, r: 0 }, state: i === pits.length - 1 ? "hidden" : "open", fall: Math.max(10, drop) }));
  ok(apply(s, { type: "loadMap", map: newMap({ id: "f", name: "Column", starts: [{ q: 0, r: 0 }], levels, objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  for (const i of ["fighter", "rogue", "cleric", "wizard"]) ok(apply(s, { type: "remove", actor: i }, DM));
  const ids = ["A", "B", "C", "D", "E"].map((n, k) => {
    const rec = derive({ name: n, class: "fighter", level: 10, abilities: { str: 16, dex: 12, con: 16, int: 10, wis: 12, cha: 10 }, skills: ["athletics"] }).record;
    ok(apply(s, { type: "addCharacter", record: rec, at: { q: at[k], r: 0, z: drop } }, DM));
    return Object.values(s.entities).find((e) => e.name === n).id;
  });
  ok(apply(s, { type: "partyFollow", leader: ids[0], shape: "column" }, DM));
  return { s, ids };
}
const fellIds = (r) => r.events.filter((e) => e.type === "fell").map((e) => e.id);

test("a follower behind one who fell is not put on the level below with no fall; it stops following", () => {
  const { s, ids } = world([2, 3, 4], [6, -3, -4, -5, -6]);
  const r = ok(apply(s, { type: "move", actor: ids[0], to: { q: 7, r: 0 } }, DM));
  const [, , C, D, E] = ids.map((i) => s.entities[i]);
  assert.deepEqual(fellIds(r), [D.id], "D stepped on a pit and fell");
  assert.equal(D.pos.z, 0);
  assert.equal(E.pos.z, 30, "E was not moved down to the cellar beside D");
  assert.equal(E.follow, undefined, "it could not keep up");
  assert.equal(E.hp, E.maxHp, "and no fall happened to it");
  assert.ok(r.events.some((x) => x.type === "follow" && x.id === E.id && x.why === "the way is perilous" && x.hazard === "Spiked Pit"), "told the way was perilous: the pit D fell into lies on it (#1766)");
  assert.equal(C.pos.z, 30);
});

test("followers who fell do not climb 30 feet back up on the leader's next move", () => {
  const { s, ids } = world([2, 3, 4], [6, -3, -4, -5, -6]);
  ok(apply(s, { type: "move", actor: ids[0], to: { q: 7, r: 0 } }, DM));
  const d = s.entities[ids[3]];
  assert.equal(d.pos.z, 0);
  assert.ok(d.cond.prone);
  const r = ok(apply(s, { type: "move", actor: ids[0], to: { q: 8, r: 0 } }, DM));
  assert.equal(d.pos.z, 0, "still in the pit");
  assert.equal(d.follow, undefined, "stopped following");
  assert.ok(!r.events.some((x) => x.type === "moved" && x.id === d.id));
});

test("a Prone follower on the leader's level still follows on foot", () => {
  const { s, ids } = world([], [3, -3, -4, -5, -6]);
  const C = s.entities[ids[2]];
  C.cond.prone = true;
  const r = ok(apply(s, { type: "move", actor: ids[0], to: { q: 6, r: 0 } }, DM));
  assert.ok(C.follow, "still following");
  assert.ok(r.events.some((x) => x.type === "moved" && x.id === C.id));
  assert.equal(C.pos.z, 30);
});

test("a follower that fell and then Stood does not climb back up on the leader's next move (W95 1)", () => {
  const { s, ids } = world([2, 3, 4], [6, -3, -4, -5, -6]);
  const r1 = ok(apply(s, { type: "move", actor: ids[0], to: { q: 7, r: 0 } }, DM));
  const d = s.entities[ids[3]];
  assert.ok(r1.events.some((x) => x.type === "follow" && x.id === d.id && x.leader === null && x.why === "fell"), "told when it fell");
  assert.equal(d.follow, undefined);
  ok(apply(s, { type: "stand", actor: d.id }, DM));
  assert.ok(!d.cond.prone, "stood up");
  const r2 = ok(apply(s, { type: "move", actor: ids[0], to: { q: 8, r: 0 } }, DM));
  assert.equal(d.pos.z, 0, "still in the pit");
  assert.ok(!r2.events.some((x) => x.type === "moved" && x.id === d.id));
});

test("a follower that drops only 5 feet keeps following", () => {
  const { s, ids } = world([2, 3, 4], [6, -3, -4, -5, -6], 5);
  for (const o of s.map.objects) o.fall = 5;          // the map linter allows 10 and up; a 5-foot drop is made by editing the loaded map
  const r = ok(apply(s, { type: "move", actor: ids[0], to: { q: 7, r: 0 } }, DM));
  const fell = r.events.filter((e) => e.type === "fell");
  assert.ok(fell.length && fell.every((e) => e.feet < 10), "a short drop happened");
  assert.ok(!r.events.some((x) => x.type === "follow" && x.why === "fell"));
  assert.ok(s.entities[ids[3]].follow, "still following");
});
