// Prompts, stage P3 (docs/specs/prompts.md, "What each viewer is sent"; #2326): what a player is sent about the wait tells nothing of a question put to the DM about a creature of
// the DM's. Two worlds through the table server: in one, a dragon the party does not know of fails a save and the DM is asked about Legendary Resistance, and takes ten minutes over
// it; in the other there is no dragon and the same ten minutes pass. Then Pat's fighter fails a save, is told how long its question waits, and lets it lapse. Pat and Sam must be
// sent the same bytes: no time, no notice, no count that moved. The time is the test's own, so nothing waits.
// Tried without the guard: with `tellClock` (tables.js) telling every member of a running clock, the twin fails on the frame Sam is sent for Pat's question.
import assert from "node:assert/strict";
import { test } from "node:test";
import { die } from "../../rules/src/rng.js";
import { unknown } from "../../rules/src/vision.js";
import { fakeTime } from "./fake-time.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const spawn = (w) => { w.must({ type: "spawn", monster: "adult-black-dragon", at: { q: -9, r: 0 }, name: "Lurker", hidden: true }); const o = byName(w, "Lurker"); w.lurker = o.id; return o; };

// The hidden thing is the creature, alive or dead; the other world has none (gone).
for (const who of ["alive", "dead"]) test(`the time left tells a player nothing of a question put to the DM about a creature of the DM's (${who})`, () => {
  let time = null;
  const res = twin({
    players: ["Pat", "Sam"],
    tables: () => { time = fakeTime(); return { now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer }; },
    setup: (w) => {
      w.time = time;
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "setting", key: "autoEngage", value: false });
      s.entities.fighter.owner = w.ids.Pat; s.entities.fighter.ownerName = "Pat";
    },
    steps: [
      // The hidden creature's own question: the DM's alone (dead: no save is rolled for it, the DM alone hears the refusal).
      { by: "dm", allowError: true, act: (w) => ({ type: "reactions", actor: w.lurker, set: { "legendary-resistance": "ask" } }) },
      (w) => { w.rngBefore = structuredClone(w.state.rng); },
      { by: "dm", allowError: true, act: (w) => ({ type: "save", who: w.lurker, ability: "wis", dc: 40 }) },
      (w) => { w.dmAsked = w.state.pending ? structuredClone(w.state.pending) : null; w.timers = w.time.timers; w.time.pass(600_000); w.still = w.state.pending?.n ?? null; },
      { by: "Pat", send: { t: "sync" } },
      { by: "Sam", send: { t: "sync" } },
      { by: "dm", allowError: true, act: (w) => ({ type: "react", prompt: w.state.pending?.n ?? -999, take: null }) },
      // The hidden save drew its d20 from the table's seed (DEBT T238, not this stage's): a world with no save burns the same die.
      (w) => { if (!w.dmAsked) die(w.state, 20); w.state.entities.fighter.inspired = true; },
      { by: "dm", act: { type: "save", who: "fighter", ability: "dex", dc: 40 } },
      (w) => { w.mine = w.state.pending.n; w.time.pass(20_000); },
      { by: "Pat", send: { t: "sync" } },
      { by: "Sam", send: { t: "sync" } },
      (w) => { w.time.pass(40_000); assert.equal(w.state.pending, undefined, "it lapsed"); },
    ],
  }, {
    hide: (w) => {
      const o = spawn(w);
      if (who === "dead") { o.hp = 0; o.dead = true; }
      assert.ok(unknown(w.state, o), "the party does not know of it");
    },
    plain: (w) => { delete w.state.entities[spawn(w).id]; },
  });
  const { hidden, plain } = res;
  // The hidden case happened: with the dragon alive the DM was asked, no clock ran over it, and ten minutes later the question still waited.
  assert.equal(!!hidden.w.dmAsked, who === "alive");
  if (who === "alive") {
    assert.ok(hidden.w.dmAsked.n < 0 && hidden.w.dmAsked.ask.reactor === hidden.w.lurker);
    assert.deepEqual(hidden.w.timers, []);
    assert.equal(hidden.w.still, hidden.w.dmAsked.n);
    assert.ok(!hidden.raw.dm.some((m) => m.t === "diceClock" && m.n === hidden.w.dmAsked.n), "the DM is told of no time for it either");
  }
  assert.equal(plain.w.dmAsked, null);
  for (const world of [hidden, plain]) {
    const told = world.raw.Pat.filter((m) => m.t === "diceClock");
    assert.ok(told.length >= 2 && told.every((m) => m.n === world.w.mine && m.wait === 60), JSON.stringify(told));
    assert.deepEqual([told[0].left, told.at(-1).left], [60, 40]);
    assert.deepEqual(world.raw.Sam.filter((m) => m.t === "diceClock"), []);
  }
});
