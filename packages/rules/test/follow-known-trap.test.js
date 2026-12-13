// A column follower and a trap the party knows of (#1749, playtest E1). The leader's way keeps off a spotted trap (world.js `moveOptions` runs no way across one), and so does a follower's way; but
// the place a follower stopped at was chosen from every place it could stop, the trap's own cell among them (a walker may be sent onto a spotted trap on purpose), so with "Lead the party" in a
// column a follower walked onto the pit its leader had gone round. `march` (movement.js) now takes no stop that `peril` (world.js) calls one: a trap the party knows of, or a lasting zone it knows of,
// as the formation's places always were. A trap nobody has found is not known to anyone, and springs on a follower as on any walker.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// A passage two rows wide, columns -12 to 12: row 0 is (q,0), row 1 is (q,1). The party stands in a line on row 0, the fighter in front at `lead`, and is led in a column.
// `places`: where the four stand instead, fighter first.
function passage(traps, { lead = 3, shape = "column", places = null } = {}) {
  const tiles = {};
  for (let q = -12; q <= 12; q++) for (const r of [0, 1]) tiles[`${q},${r}`] = { t: "stone" };
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Passage", starts: [{ q: -12, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
    objects: traps.map(([q, r, def, state], i) => ({ id: `t${i}`, def, level: "ground", at: { q, r }, state })) }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = places ? { q: places[i][0], r: places[i][1], z: 0 } : { q: lead - i, r: 0, z: 0 }; });
  ok(apply(s, { type: "partyFollow", leader: "fighter", shape }, DM));
  return s;
}
const FOLLOWERS = ["rogue", "cleric", "wizard"];
const cell = (s, id) => `${s.entities[id].pos.q},${s.entities[id].pos.r}`;
const stepped = (r, id) => r.events.filter((e) => e.type === "moved" && e.id === id).flatMap((e) => e.path.map((p) => `${p.q},${p.r}`));
const wentOff = (r) => r.events.filter((e) => e.type === "triggered" || e.type === "fell").map((e) => `${e.type}:${e.id}`);

for (const [def, state] of [["pit-trap", "found"], ["pit-trap", "open"], ["spiked-pit", "found"], ["poisoned-darts", "found"]]) {
  for (const T of [5, 6, 7, 8]) {
    test(`a column led past a ${def} (${state}) at ${T},0: the leader goes round it, and no follower steps or stops on it`, () => {
      const s = passage([[T, 0, def, state]]);
      const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 11, r: 0 } }, PAT));
      assert.ok(!stepped(r, "fighter").includes(`${T},0`), "the leader's own way keeps off the trap");
      assert.deepEqual(wentOff(r), [], "nothing went off and nobody fell");
      for (const id of FOLLOWERS) {
        assert.ok(!stepped(r, id).includes(`${T},0`), `${id} did not step on it`);
        assert.notEqual(cell(s, id), `${T},0`, `${id} does not stand on it`);
        assert.equal(s.entities[id].follow, "fighter", `${id} still follows`);
        assert.ok(s.entities[id].pos.q >= T, `${id} came up with the leader, past the trap or beside it (at ${cell(s, id)})`);
      }
      assert.equal(s.map.objects[0].state, state, "the trap is as it was");
    });
  }
}

// What the playtest met. The column stands on row 1 with its leader at the west end, and the leader is sent back east through it. The follower behind the leader has to take a new place as the
// leader passes: the place it took was the open pit beside it (-8,0), the nearest free cell to the one in front, and it fell.
test("a leader turning back through its column: the follower that makes way does not take the open pit beside it as its place", () => {
  const s = passage([[-8, 0, "pit-trap", "open"]], { places: [[-11, 1], [-10, 1], [-9, 1], [-8, 1]] });
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 2, r: 1 } }, PAT));
  assert.deepEqual(wentOff(r), [], "nobody set the pit off or fell");
  for (const id of FOLLOWERS) {
    assert.ok(!stepped(r, id).includes("-8,0"), `${id} did not step on the pit`);
    assert.equal(s.entities[id].follow, "fighter");
  }
  assert.equal(cell(s, "fighter"), "2,1", "and the walk was not cut short");
});

test("a column led back and forth through a passage with four known pits never puts a follower on one", () => {
  const s = passage([[-1, 0, "pit-trap", "found"], [7, 0, "spiked-pit", "found"], [-8, 0, "pit-trap", "open"], [4, 1, "pit-trap", "found"]], { lead: 1 });
  for (const to of [{ q: 10, r: 0 }, { q: -11, r: 1 }, { q: 2, r: 1 }, { q: 11, r: 1 }, { q: -6, r: 0 }, { q: 9, r: 0 }]) {
    const r = ok(apply(s, { type: "move", actor: "fighter", to }, PAT));
    assert.deepEqual(wentOff(r), [], `on the way to ${to.q},${to.r}`);
    for (const id of FOLLOWERS) assert.ok(!["-1,0", "7,0", "-8,0", "4,1"].includes(cell(s, id)), `${id} stands on a pit at ${cell(s, id)}`);
  }
});

test("a pit nobody has found is known to no one: it springs under whoever steps on it, a follower as the leader", () => {
  const s = passage([[6, 1, "pit-trap", "hidden"]]);
  ok(apply(s, { type: "setting", key: "passiveFind", value: "off" }, DM));
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 6, r: 1 } }, PAT));
  assert.ok(wentOff(r).includes("triggered:fighter"), "the leader, sent there, sets it off");
});

test("a leader sent onto a known trap on purpose goes there alone: the column does not join it on the trap", () => {
  const s = passage([[7, 0, "pit-trap", "found"]]);
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 7, r: 0 } }, PAT));
  assert.ok(wentOff(r).includes("triggered:fighter"));
  for (const id of FOLLOWERS) assert.notEqual(cell(s, id), "7,0");
  assert.ok(!wentOff(r).some((x) => FOLLOWERS.some((id) => x.endsWith(`:${id}`))), "no follower set anything off");
});
