// Outside dice, stage O2 (docs/specs/outside-dice.md, review points 7 and 10; #2238): what a player is sent about the wait tells nothing of a question put to the DM about a
// creature of the DM's. Two worlds through the table server: in one, a creature the DM hid rolls its own dice at the DM's hand, and the DM takes ten minutes over it; in the other
// there is no such creature and the same ten minutes pass. Then Pat's fighter is asked for a d20, is told how long it has, and lets it lapse. Pat must be sent the same bytes: no
// time, no notice, no count that moved, and the same clock on its own question. The time is the test's own, so nothing waits.
// Tried without the guards: with `timedQuestion` (diceclock.js) timing a question put to the DM, and `tellClock` (tables.js) telling every member of a running clock, the twin fails
// on the frame Pat is sent in the hidden world alone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { die } from "../../rules/src/rng.js";
import { unknown } from "../../rules/src/vision.js";
import { fakeTime } from "./fake-time.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AT = { q: -1, r: 0 }, AWAY = { q: -9, r: 0 };
const spawn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); const o = byName(w, "Lurker"); w.lurker = o.id; return o; };
const lurker = (who) => (w) => {
  const o = spawn(w);
  Object.assign(o, { pos: { ...AT, z: 0 }, side: "wild", dice: { kinds: ["check"] } });
  if (who === "dead") { o.hp = 0; o.dead = true; }
  assert.ok(unknown(w.state, o), "the party does not know of it");
};
const burn = (w) => { delete w.state.entities[spawn(w).id]; };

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
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      s.map.walls = []; s.map.objects = [];
      s.map = structuredClone(s.map);
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "outsideDice", value: "everyone" });
      s.entities.fighter.owner = w.ids.Pat; s.entities.fighter.ownerName = "Pat";
      w.must({ type: "place", actor: "fighter", to: { q: 0, r: 0 } });
    },
    steps: [
      { by: "Pat", act: { type: "diceFrom", actor: "fighter", kinds: ["check"] } },
      // The hidden creature's own roll: a question for the DM alone, or (dead, or none there) a refusal the DM alone hears.
      { by: "dm", allowError: true, act: (w) => ({ type: "check", actor: w.lurker, skill: "stealth" }) },
      (w) => { w.dmAsked = w.state.pending?.ask?.kind === "dice" ? structuredClone(w.state.pending) : null; w.timers = w.time.timers; w.time.pass(600_000); w.still = w.state.pending?.n ?? null; },
      { by: "Pat", send: { t: "sync" } },
      { by: "dm", send: { t: "sync" } },
      { by: "dm", allowError: true, act: (w) => ({ type: "roll", prompt: w.state.pending?.n ?? -1, faces: [11], from: "dm" }) },
      // The hidden creature's check drew its d20 from the table's seed (DEBT T238, not this stage's): a world with no check burns the same die.
      (w) => { if (!w.dmAsked) die(w.state, 20); },
      { by: "Pat", act: { type: "check", actor: "fighter", skill: "athletics" } },
      (w) => { w.mine = w.state.pending.n; w.time.pass(20_000); },
      { by: "Pat", send: { t: "sync" } },
      { by: "Sam", send: { t: "sync" } },
      (w) => { w.time.pass(40_000); assert.equal(w.state.pending, undefined, "it lapsed"); },
    ],
  }, { hide: lurker(who), plain: burn });
  const hidden = res.hidden, plain = res.plain;
  // The hidden case happened: with the creature alive the DM was asked for its dice, ran no clock over it, and ten minutes later the question still waited; dead, nothing was asked.
  assert.equal(!!hidden.w.dmAsked, who === "alive");
  if (who === "alive") {
    assert.ok(hidden.w.dmAsked.ask.to === "dm" && hidden.w.dmAsked.ask.roller === hidden.w.lurker);
    assert.deepEqual(hidden.w.timers, []);
    assert.equal(hidden.w.still, hidden.w.dmAsked.n);
    assert.ok(!hidden.raw.dm.some((m) => m.t === "diceClock" && m.n === hidden.w.dmAsked.n), "the DM is told of no time for it either");
  }
  assert.equal(plain.w.dmAsked, null);
  // What Pat was sent of the clock is its own question's, the same in both worlds.
  for (const world of [hidden, plain]) {
    const told = world.raw.Pat.filter((m) => m.t === "diceClock");
    assert.ok(told.length >= 2 && told.every((m) => m.n === world.w.mine && m.wait === 60), JSON.stringify(told));
    assert.deepEqual([told[0].left, told.at(-1).left], [60, 40], "on being asked, and again with a whole view twenty seconds later");
    assert.deepEqual(world.raw.Sam.filter((m) => m.t === "diceClock"), []);
  }
});
