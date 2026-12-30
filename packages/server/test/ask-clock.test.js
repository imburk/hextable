// The clock of a question put to a player that is not for dice: a reaction or a choice after a roll (docs/specs/prompts.md, "A player who is away", stage P3, #2326). A real table
// server with in-memory connections and timer functions that run only when the test says time has passed. The dice's clock is dice-clock.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerOf } from "../../rules/src/engine.js";
import { timedQuestion } from "../src/diceclock.js";
import { createTables } from "../src/tables.js";
import { fakeTime } from "./fake-time.js";

const client = (tables) => {
  const got = [], conn = { send(m) { got.push(structuredClone(m)); } }, session = tables.connect(conn);
  return { got, say: (m) => session.receive(m), leave: () => session.disconnect(), last: (t) => got.findLast((m) => m.t === t), clocks: () => got.filter((m) => m.t === "diceClock") };
};

// A DM and two players. Pat's fighter has Heroic Inspiration, so a save the DM calls for asks Pat.
function table(settings = {}) {
  const time = fakeTime(), journal = [];
  const spy = { setCap() {}, position: () => null, before: (t) => ({ t }), accepted: (_, line) => journal.push(["act", line.action.type, line.action.lapse === true]), restored: (_, kind) => journal.push([kind]), reset: (_, why) => journal.push(["break", why]), close() {} };
  const tables = createTables({ seed: () => 5, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, journal: spy });
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const seat = (name) => {
    const c = client(tables);
    c.say({ t: "join", code, name });
    Object.assign(c, { id: c.last("welcome").userId, token: c.last("welcome").token });
    dm.say({ t: "approve", userId: c.id, ok: true });
    return c;
  };
  const pat = seat("Pat"), sam = seat("Sam");
  const w = {
    time, tables, code, dm, pat, sam, journal,
    get state() { return tables.get(code).state; },
    get pending() { return tables.get(code).state.pending; },
    act(who, action) { const n = who.got.length; who.say({ t: "act", action }); return who.got.slice(n).find((m) => m.t === "error")?.error; },
    must(who, action) { const error = w.act(who, action); assert.equal(error, undefined, `${action.type}: ${error}`); },
    events: (who) => who.got.flatMap((m) => m.events ?? []),
    answered: () => w.events(dm).filter((e) => e.type === "reactionAnswered"),
    // Pat's fighter fails a save the DM calls for, and is asked about its Heroic Inspiration.
    ask() {
      w.state.entities.fighter.inspired = true;
      w.must(dm, { type: "save", who: "fighter", ability: "dex", dc: 40 });
      assert.equal(w.pending?.ask?.trigger, "reroll", "Pat is asked");
      assert.ok(w.pending.n > 0);
      return w.pending.n;
    },
  };
  for (const [key, value] of Object.entries(settings)) w.must(dm, { type: "setting", key, value });
  for (const [id, who, name] of [["fighter", pat, "Pat"], ["wizard", sam, "Sam"]]) { w.state.entities[id].owner = who.id; w.state.entities[id].ownerName = name; }
  return w;
}

test("which choice has a clock: one with a player's number about a creature a player still has, where askWait is not 0", () => {
  const q = (n, owner, askWait, ask = { reactor: "a", trigger: "reroll" }) => timedQuestion({ pending: { n, ask }, entities: { a: { id: "a", ...(owner && { owner }) } }, settings: { ...(askWait !== undefined && { askWait }), outsideWait: 0 } }, ownerOf);
  assert.deepEqual(q(4, "u1"), { n: 4, seconds: 60 });
  assert.deepEqual(q(4, "u1", 120), { n: 4, seconds: 120 }, "not the dice's wait");
  assert.equal(q(4, "u1", 0), null);
  assert.equal(q(-4, "u1"), null, "the DM's own number");
  assert.equal(q(4, null), null, "nobody has the creature any more: it waits for the DM");
  assert.equal(q(4, "u1", 60, { reactor: "gone", trigger: "reroll" }), null);
});

test("the DM and the player asked are told the time left, and nobody else; at askWait the roll stands and nothing is spent", () => {
  const w = table(), n = w.ask();
  for (const who of [w.dm, w.pat]) assert.deepEqual(who.clocks(), [{ t: "diceClock", n, left: 60, wait: 60 }]);
  assert.deepEqual(w.sam.clocks(), []);
  w.time.pass(20_000);
  w.pat.say({ t: "sync" });
  w.sam.say({ t: "sync" });
  assert.deepEqual(w.pat.clocks().at(-1), { t: "diceClock", n, left: 40, wait: 60 }, "told again with a whole view");
  assert.deepEqual(w.sam.clocks(), []);
  w.time.pass(39_999);
  assert.equal(w.pending?.n, n, "not a moment before");
  w.time.pass(1);
  assert.equal(w.pending, undefined);
  assert.equal(w.state.entities.fighter.inspired, true, "Let it stand: nothing spent");
  assert.deepEqual(w.answered(), [{ ...w.answered()[0], id: "fighter", n, take: null, by: "clock" }]);
  assert.ok(w.events(w.dm).some((e) => e.type === "save"), "the save went through");
  assert.deepEqual(w.journal.at(-1), ["break", "lapse"]);
  assert.deepEqual(w.time.timers, []);
});

test("nobody can send a lapse: not the player asked, not another, not the DM", () => {
  const w = table(), n = w.ask();
  const before = JSON.stringify(w.state);
  for (const who of [w.pat, w.sam, w.dm]) for (const prompt of [n, n + 1]) assert.match(w.act(who, { type: "react", prompt, lapse: true }), /Only the table's clock/);
  assert.equal(JSON.stringify(w.state), before);
  assert.deepEqual(w.time.timers, [60_000], "and no refusal buys time");
});

test("askWait 30 and 120 are the wait; 0 never lapses and tells nobody of a time", () => {
  for (const askWait of [30, 120]) {
    const w = table({ askWait });
    w.ask();
    w.time.pass(askWait * 1000 - 1);
    assert.ok(w.pending);
    w.time.pass(1);
    assert.equal(w.pending, undefined);
  }
  const w = table({ askWait: 0 });
  w.ask();
  assert.deepEqual(w.time.timers, []);
  w.time.pass(3_600_000);
  assert.ok(w.pending);
  assert.deepEqual([...w.dm.clocks(), ...w.pat.clocks()], []);
});

test("an answer drops the clock; an absent player's still runs; undo takes a lapsed action back, and asked again it has a full wait", () => {
  const w = table();
  let n = w.ask();
  w.must(w.pat, { type: "react", prompt: n, take: null });
  assert.deepEqual(w.time.timers, []);
  n = w.ask();
  w.pat.leave();
  w.time.pass(60_000);
  assert.equal(w.pending, undefined);
  // Undo of an answered choice goes back past its questions, to before the action (history.js, #2026), for a lapse as for a player's answer; the question asked again has a full wait.
  w.dm.say({ t: "undo" });
  assert.equal(w.pending, undefined);
  assert.deepEqual(w.time.timers, []);
  w.ask();
  assert.deepEqual(w.time.timers, [60_000]);
});

test("a creature the DM takes from its player while its question waits has no clock: the question is the DM's", () => {
  const w = table(), n = w.ask();
  w.must(w.dm, { type: "release", entity: "fighter" });
  assert.deepEqual(w.time.timers, []);
  w.time.pass(600_000);
  assert.equal(w.pending?.n, n);
  w.must(w.dm, { type: "react", prompt: n, take: null });
});
