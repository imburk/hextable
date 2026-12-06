// What a player's view costs (#1391, finding C1 of the Fable review): under the `los` and `light` sight rules `partyView` compares a text
// signature of every creature on each call, and a view asks it once per creature, per field and per event id. The view now works it out once.
// A timing test is flaky on CI, so this counts how many times the signature is worked out for one view of the valley with 50 creatures.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { playerView, view, viewEvents } from "../src/view.js";
import * as vision from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };

function valley(rule, extra = 40) {
  const s = newGame(7);
  assert.ok(apply(s, { type: "setting", key: "sight", value: rule }, DM).ok);
  const st = s.map.starts?.[0] ?? { q: 0, r: 0 };
  let n = 0;
  for (let i = 0; i < 400 && n < extra; i++) if (apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: st.q + (i % 20) - 10, r: st.r + Math.floor(i / 20) - 10 } }, DM).ok) n++;
  assert.equal(n, extra);
  return s;
}
// How many signatures one call works out, the first time (cold) and again at once (warm).
const cost = (f) => { const a = vision.counts.signatures; f(); return vision.counts.signatures - a; };
const BOUND = 2;      // one to build the party's view; a little room, never a number that grows with the creatures

for (const rule of ["los", "light"]) {
  test(`one view of a table of 50 creatures under ${rule} works out the party's sight a bounded number of times`, () => {
    const s = valley(rule);
    assert.ok(Object.keys(s.entities).length >= 50);
    const events = Object.keys(s.entities).map((id) => ({ type: "damage", target: id, amount: 1 }));
    for (const warm of [false, true]) {
      if (warm) playerView(s);
      assert.ok(cost(() => playerView(s)) <= BOUND, `playerView (warm ${warm})`);
      assert.ok(cost(() => view(s, PAT)) <= BOUND, `view (warm ${warm})`);
      assert.ok(cost(() => viewEvents(events, s, PAT)) <= BOUND, `viewEvents (warm ${warm})`);
    }
  });
}

test("the party's sight is not kept past the view: a change to the state is seen by the next call", () => {
  const s = valley("los", 3);
  const goblin = Object.values(s.entities).find((e) => e.side !== "party");
  playerView(s);
  const was = vision.partyView(s);
  assert.equal(vision.partyView(s), was, "unchanged state: the same answer");
  goblin.pos = { ...goblin.pos, q: goblin.pos.q + 1 };
  assert.notEqual(vision.partyView(s), was, "the sight is worked out again once the state changed");
});

test("a view that throws leaves nothing held", () => {
  const s = valley("los", 3);
  const was = vision.partyView(s);
  assert.throws(() => vision.withPartyView(s, () => { vision.partyView(s); throw new Error("x"); }), /x/);
  const goblin = Object.values(s.entities).find((e) => e.side !== "party");
  goblin.pos = { ...goblin.pos, q: goblin.pos.q + 1 };
  assert.notEqual(vision.partyView(s), was);
});
