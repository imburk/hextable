// What a timeline step costs to describe (#1401, DEBT T180; the same finding as #1391's, C1 of the Fable review): `describeStep` asks
// `classify` about each creature a step names and then asks `viewEvents` what players hear, and under the `los` and `light` sight
// rules each of those worked out the party's sight again. A step is now described under `withPartyView`, as a view is. This counts
// how many times the signature is worked out for one step, and checks that nothing is held past it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { describeStep } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import * as vision from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const BOUND = 1;      // the party's sight once, however many creatures the step names

function table(rule) {
  const s = newGame(7);
  assert.ok(apply(s, { type: "setting", key: "sight", value: rule }, DM).ok);
  const f = s.entities.fighter.pos, ids = [];
  for (let i = 0; i < 60 && ids.length < 3; i++) {       // three goblins in plain sight of the party, so each is asked about
    const r = apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: f.q + 1 + (i % 3), r: f.r + Math.floor(i / 3) - 3 } }, DM);
    if (r.ok) ids.push(r.events[0].id);
  }
  assert.equal(ids.length, 3);
  return { s, ids };
}

for (const rule of ["los", "light"]) {
  test(`describing a step that names three creatures under ${rule} works out the party's sight once`, () => {
    const { s, ids } = table(rule);
    const before = structuredClone(s);
    const events = [{ type: "damage", target: ids[0], amount: 1, hb: { c1: "u1", c2: "u2", c3: "u3" } }];
    const a = vision.counts.signatures;
    const out = describeStep({ type: "attack", actor: ids[1], target: ids[0], entity: ids[2] }, events, before, s);
    const n = vision.counts.signatures - a;
    assert.equal(out.label, "Goblin Warrior 5 attacked Goblin Warrior 4");
    assert.equal(typeof out.shown, "string", "players are told of it: all three are in sight");
    assert.ok(n >= 1 && n <= BOUND, `${n} signatures`);
  });

  test(`a step's description under ${rule} leaves nothing held: a change to the state is seen by the next call`, () => {
    const { s, ids } = table(rule);
    const before = structuredClone(s), act = { type: "attack", actor: ids[1], target: ids[0] }, events = [{ type: "damage", target: ids[0], amount: 1 }];
    assert.equal(typeof describeStep(act, events, before, s).shown, "string");
    const was = vision.partyView(s);
    assert.equal(vision.partyView(s), was);
    s.entities[ids[0]].pos = { ...s.entities[ids[0]].pos, q: s.entities[ids[0]].pos.q + 1 };
    assert.notEqual(vision.partyView(s), was, "the sight is worked out again once the state changed");
    s.entities[ids[0]].hidden = true;
    assert.equal(describeStep(act, events, before, s).shown, null, "the next call sees the change: a hidden creature is not named to players");
  });
}

test("a step's description that throws leaves nothing held", () => {
  const { s, ids } = table("los");
  const was = vision.partyView(s);
  assert.throws(() => describeStep({ type: "attack", actor: ids[1], target: ids[0] }, null, structuredClone(s), s));
  s.entities[ids[0]].pos = { q: 99, r: 99, z: 0 };
  assert.notEqual(vision.partyView(s), was);
});
