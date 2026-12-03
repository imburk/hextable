// Following keeps to the walking rules (#1217): a follower is never put on a level it did not walk or fall to.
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
// A corridor of ground at z 0 (row r=0) with a 30 ft pit at 1,0, and a wider cellar at z -30: the cellar floor lies beside the
// corridor too, so a follower on the corridor edge could climb down to it.
function world(shape) {
  const s = newGame(8);
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 8).filter((h) => h.r === 0).map((h) => [H.col(h), { t: "stone" }])) }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles(8) }];
  const objects = [{ id: "pit", def: "spiked-pit", level: "ground", at: { q: 1, r: 0 }, state: "open", fall: 30 }];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "f", name: "Follow", starts: [{ q: -4, r: 0 }], levels, objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  for (const i of ["fighter", "rogue", "cleric", "wizard"]) ok(apply(s, { type: "remove", actor: i }, DM));
  const ids = ["A", "B", "C", "D"].map((n, k) => {
    const rec = derive({ name: n, class: "fighter", level: 10, abilities: { str: 16, dex: 12, con: 16, int: 10, wis: 12, cha: 10 }, skills: ["athletics"] }).record;
    ok(apply(s, { type: "addCharacter", record: rec, at: { q: -2 - k, r: 0, z: 0 } }, DM));
    return Object.values(s.entities).find((e) => e.name === n).id;
  });
  ok(apply(s, { type: "partyFollow", leader: ids[0], shape }, DM));
  return { s, ids };
}
const where = (s, ids) => ids.map((i) => s.entities[i].pos);

for (const shape of ["column", "pairs", "wedge", undefined]) {
  test(`the leader falls down a pit: followers who did not step on it stay where they are and stop following (${shape ?? "default"})`, () => {
    const { s, ids } = world(shape);
    const r = ok(apply(s, { type: "move", actor: ids[0], to: { q: 1, r: 0 } }, DM));
    assert.ok(r.events.some((e) => e.type === "fell" && e.id === ids[0]));
    assert.equal(s.entities[ids[0]].pos.z, -30);
    for (const i of ids.slice(1)) {
      assert.equal(s.entities[i].pos.z, 0, `${s.entities[i].name} stays at z 0`);
      assert.equal(s.entities[i].follow, undefined, "no longer following: it could not keep up");
      assert.equal(s.entities[i].hp, s.entities[i].maxHp, "unhurt, and no fall happened to it");
    }
    assert.ok(!r.events.some((e) => e.type === "fell" && e.id !== ids[0]));
    // The leader's next step does not lift anyone, and nobody drops through the floor either.
    const before = where(s, ids.slice(1)).map((p) => p.z);
    ok(apply(s, { type: "move", actor: ids[0], to: { q: 2, r: 0 } }, DM));
    assert.equal(s.entities[ids[0]].pos.z, -30);
    assert.deepEqual(where(s, ids.slice(1)).map((p) => p.z), before);
  });
}

test("a follower whose own step lands on the pit falls by the fall rules, with its own fell event", () => {
  const { s, ids } = world("column");
  const r = ok(apply(s, { type: "move", actor: ids[1], to: { q: 1, r: 0 } }, DM));
  const falls = r.events.filter((e) => e.type === "fell");
  assert.deepEqual(falls.map((e) => [e.id, e.feet]), [[ids[1], 30]]);
  assert.equal(s.entities[ids[1]].pos.z, -30);
  assert.ok(s.entities[ids[1]].hp < s.entities[ids[1]].maxHp);
});

for (const how of ["DM place", "own earlier action"]) {
  test(`a leader dropped to the cellar by an earlier action and then walking is not followed down (${how})`, () => {
    const { s, ids } = world("column");
    if (how === "DM place") ok(apply(s, { type: "place", actor: ids[0], to: { q: 2, r: 0, z: -30 } }, DM));
    else { ok(apply(s, { type: "move", actor: ids[0], to: { q: 1, r: 0 } }, DM)); for (const i of ids.slice(1)) assert.equal(s.entities[i].follow, undefined); }
    assert.equal(s.entities[ids[0]].pos.z, -30);
    const r = ok(apply(s, { type: "move", actor: ids[0], to: { q: 3, r: 0 } }, DM));
    assert.equal(s.entities[ids[0]].pos.z, -30);
    for (const i of ids.slice(1)) {
      assert.equal(s.entities[i].pos.z, 0, `${s.entities[i].name} stays at z 0`);
      assert.equal(s.entities[i].follow, undefined, "no longer following");
    }
    assert.ok(!r.events.some((e) => e.type === "fell"));
  });
}

test("a leader above its followers (they were left below by an earlier action) is still followed up, as before", () => {
  const { s, ids } = world("column");
  for (const [k, i] of ids.slice(1).entries()) ok(apply(s, { type: "place", actor: i, to: { q: -3 + k, r: 0, z: -30 } }, DM));
  assert.ok(ids.slice(1).every((i) => s.entities[i].pos.z === -30 && s.entities[i].follow));
  const r = ok(apply(s, { type: "move", actor: ids[0], to: { q: -1, r: 0 } }, DM));
  assert.ok(!r.events.some((e) => e.type === "follow" && e.why), "nobody is cut loose by the new rule");
  assert.ok(ids.slice(1).every((i) => s.entities[i].follow));
});

test("a creature the party does not know of on a follower's way never decides who keeps following", () => {
  const run = (hide) => {
    const { s, ids } = world("column");
    ok(apply(s, { type: "place", actor: ids[0], to: { q: 2, r: 0, z: -30 } }, DM));
    if (hide) {
      ok(apply(s, { type: "spawn", monster: "wolf", at: { q: -1, r: 0 }, hidden: true }, DM));
    }
    const r = apply(s, { type: "move", actor: ids[0], to: { q: 3, r: 0 } }, DM);
    return ids.slice(1).map((i) => [s.entities[i].pos.z, !!s.entities[i].follow]);
  };
  assert.deepEqual(run(true), run(false));
});
