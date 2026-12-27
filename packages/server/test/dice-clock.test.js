// Outside dice, stage O2 (docs/specs/outside-dice.md, Decision 4; #2238): the server's clock for a question about dice. A real table server with in-memory connections, and
// timer functions that run only when the test says time has passed, so nothing here waits.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { watchShadow } from "../../rules/src/engine/shared.js";
import { replayGame } from "../../../scripts/replay.mjs";
import { createJournal } from "../src/journal.js";
import { createDiceClock, timedQuestion } from "../src/diceclock.js";
import { createTables } from "../src/tables.js";
import { fakeTime } from "./fake-time.js";

const client = (tables) => {
  const got = [], conn = { send(m) { got.push(structuredClone(m)); } }, session = tables.connect(conn);
  return { got, say: (m) => session.receive(m), leave: () => session.disconnect(), last: (t) => got.findLast((m) => m.t === t), clocks: () => got.filter((m) => m.t === "diceClock") };
};

// A table of a DM and two players; Pat's fighter rolls its own attacks, damage and checks; a goblin beside it that nothing kills.
function table({ options = {}, players = "players", settings = {} } = {}) {
  const time = fakeTime(), saved = new Map(), journal = [];
  const spy = { setCap() {}, position: () => null, before: (t) => ({ t }), accepted: (_, line) => journal.push(["act", line.action.type, line.action.lapse === true]), restored: (_, kind) => journal.push([kind]), reset: (_, why) => journal.push(["break", why]), close() {} };
  const opts = { seed: () => 5, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, journal: spy, save: (t) => saved.set(t.code, JSON.stringify(t)), ...options };
  const tables = createTables(opts);
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code, token = dm.last("welcome").token;
  const seat = (name) => {
    const c = client(tables);
    c.say({ t: "join", code, name });
    Object.assign(c, { id: c.last("welcome").userId, token: c.last("welcome").token });
    dm.say({ t: "approve", userId: c.id, ok: true });
    return c;
  };
  const pat = seat("Pat"), sam = seat("Sam");
  const w = {
    time, tables, opts, code, token, dm, pat, sam, saved, journal, everyone: [dm, pat, sam],
    get state() { return tables.get(code).state; },
    get pending() { return tables.get(code).state.pending; },
    // Send; what was refused is returned.
    act(who, action) { const n = who.got.length; who.say({ t: "act", action }); return who.got.slice(n).find((m) => m.t === "error")?.error; },
    must(who, action) { const error = w.act(who, action); assert.equal(error, undefined, `${action.type}: ${error}`); },
    events: (who) => who.got.flatMap((m) => m.events ?? []),
  };
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map = structuredClone(s.map);
  w.must(dm, { type: "setting", key: "autoEngage", value: false });
  w.must(dm, { type: "setting", key: "outsideDice", value: players });
  for (const [key, value] of Object.entries(settings)) w.must(dm, { type: "setting", key, value });
  for (const [id, who, name] of [["fighter", pat, "Pat"], ["wizard", sam, "Sam"]]) { s.entities[id].owner = who.id; s.entities[id].ownerName = name; }
  w.must(dm, { type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  w.must(dm, { type: "place", actor: "wizard", to: { q: -3, r: 0 } });
  w.must(pat, { type: "diceFrom", actor: "fighter", kinds: ["attack", "damage", "check"] });
  return w;
}
const check = { type: "check", actor: "fighter", skill: "athletics" };
// Pat's check is waiting for its d20.
const asked = (w) => { w.must(w.pat, check); assert.equal(w.pending?.ask?.kind, "dice", "a question for dice"); return w.pending.n; };
const lapsed = (w, who = w.pat) => w.events(who).filter((e) => e.type === "diceLapsed");
function fight(w) {
  w.must(w.dm, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
  const goblin = Object.values(w.state.entities).find((e) => e.name === "Seen");
  Object.assign(goblin, { hp: 500, maxHp: 500, ac: -40 });
  w.must(w.dm, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  for (let i = 0; i < 30 && current(w.state) !== "fighter"; i++) w.must(w.dm, { type: "endTurn", actor: current(w.state) });
  assert.equal(current(w.state), "fighter");
  return { type: "attack", actor: "fighter", attack: "longsword", target: goblin.id };
}

test("which question has a clock: a dice question put to a player, with no dice of theirs held for the DM, where the wait is not 0", () => {
  const q = (ask, settings = {}) => timedQuestion({ pending: { n: 3, ask }, settings });
  assert.deepEqual(q({ kind: "dice", to: "u1" }), { n: 3, seconds: 60 });
  assert.deepEqual(q({ kind: "dice", to: "u1" }, { outsideWait: 30 }), { n: 3, seconds: 30 });
  assert.equal(q({ kind: "dice", to: "u1" }, { outsideWait: 0 }), null);
  assert.equal(q({ kind: "dice", to: "dm" }), null);
  assert.equal(q({ kind: "dice", to: "u1", answer: { faces: [4] } }), null);
  assert.equal(q({ reactor: "e1", to: "u1" }), null, "a reaction has no clock");
  assert.equal(timedQuestion({ settings: {} }), null);
});

test("the module: the same question keeps its timer, another wait or number renews it, a timer that ran out is not armed again, a drop clears it", () => {
  const time = fakeTime(), ran = [];
  const clock = createDiceClock({ lapse: (code, n) => ran.push([code, n]), now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer });
  const state = (n, outsideWait) => ({ pending: { n, ask: { kind: "dice", to: "u1" } }, settings: { ...(outsideWait !== undefined && { outsideWait }) } });
  clock.sync("A", state(1));
  time.pass(20_000);
  clock.sync("A", state(1));
  assert.deepEqual(time.timers, [40_000], "the same question: not renewed");
  assert.deepEqual([clock.running("A").left, clock.running("A").wait], [40, 60]);
  clock.sync("A", state(1, 120));
  assert.deepEqual(time.timers, [120_000], "another wait: renewed");
  clock.sync("A", state(2, 120));
  time.pass(100_000);
  clock.sync("A", state(1, 120));
  assert.deepEqual(time.timers, [120_000], "another question: renewed");
  clock.sync("A", state(1, 0));
  assert.deepEqual(time.timers, [], "a wait of 0: dropped");
  clock.sync("A", state(1));
  clock.sync("B", state(1));
  clock.drop("A");
  time.pass(60_000);
  assert.deepEqual(ran, [["B", 1]]);
  clock.sync("B", state(1));
  assert.deepEqual(time.timers, [], "what ran out is not timed again");
  assert.equal(clock.running("B"), null);
  clock.sync("B", { settings: {} });
  assert.equal(clock.has("B"), false);
});

test("a question lapses after outsideWait and takes the die the game had set aside; not a moment before", () => {
  for (const [wait, settings] of [[60, {}], [30, { outsideWait: 30 }], [120, { outsideWait: 120 }]]) {
    let shadow = null;
    watchShadow((faces) => { shadow = [...faces]; });
    try {
      const w = table({ settings });
      const n = asked(w);
      w.time.pass(wait * 1000 - 1);
      assert.equal(w.pending?.n, n, `still waiting just before ${wait} s`);
      w.time.pass(1);
      assert.equal(w.pending, undefined, `lapsed at ${wait} s`);
      const roll = w.events(w.sam).find((e) => e.type === "check");
      assert.deepEqual(roll.dice.map((d) => d.value), shadow, "the die set aside is the roll");
      assert.deepEqual(roll.outside, { lapsed: "timeout" });
      assert.deepEqual(lapsed(w).map((e) => [e.n, e.how]), [[n, "game"]]);
      assert.equal(w.pat.last("update").patch?.prompt ?? null, null, "Pat's card closes");
      assert.deepEqual(w.time.timers, []);
    } finally { watchShadow(null); }
  }
});

test("outsideLapse: dm hands the question to the DM, with no further clock", () => {
  const w = table({ settings: { outsideLapse: "dm" } });
  const n = asked(w);
  w.time.pass(60_000);
  assert.equal(w.pending.n, n);
  assert.equal(w.pending.ask.to, "dm");
  assert.deepEqual(w.time.timers, []);
  assert.deepEqual(lapsed(w, w.dm).map((e) => e.how), ["dm"]);
  w.time.pass(3_600_000);
  assert.equal(w.pending.ask.to, "dm", "and it waits for the DM for as long as it takes");
  w.must(w.dm, { type: "roll", prompt: n, faces: [9], from: "dm" });
  assert.equal(w.pending, undefined);
});

test("outsideWait: 0 never lapses, and tells nobody of a time", () => {
  const w = table({ settings: { outsideWait: 0 } });
  const n = asked(w);
  assert.deepEqual(w.time.timers, []);
  w.time.pass(24 * 3_600_000);
  assert.equal(w.pending.n, n);
  for (const who of w.everyone) assert.deepEqual(who.clocks(), []);
});

test("ctx.host is the server's alone: nothing a DM or a player sends lets a roll lapse, and trying leaves the clock as it was", () => {
  const w = table();
  const n = asked(w);
  w.time.pass(10_000);
  const before = JSON.stringify(w.state);
  const lapse = { type: "roll", prompt: n, lapse: true };
  for (const who of w.everyone) {
    for (const message of [{ t: "act", action: lapse }, { t: "act", action: { ...lapse, ctx: { host: true, role: "dm" }, host: true }, ctx: { host: true, role: "dm" }, host: true }, { t: "act", action: lapse, role: "dm", userId: "server" }]) {
      const k = who.got.length;
      who.say(message);
      assert.match(who.got[k]?.error ?? "", /Only the table's clock lets a roll lapse|isn't yours|No roll is waiting/, "refused");
      assert.equal(who.got.length, k + 1, "and nothing else is sent");
    }
  }
  assert.equal(JSON.stringify(w.state), before);
  assert.deepEqual(w.time.timers, [50_000]);
});

test("an answer drops the clock; a refused answer and talk leave it running; the next question of the same action has a full wait", () => {
  const w = table();
  const attack = fight(w);
  w.must(w.pat, attack);
  const n = w.pending.n;
  w.time.pass(40_000);
  assert.match(w.act(w.pat, { type: "roll", prompt: n, faces: [99], from: "typed" }), /d20 shows/);
  w.must(w.sam, { type: "say", text: "Come on." });
  assert.deepEqual(w.time.timers, [20_000], "neither a refusal nor talk buys time");
  w.must(w.pat, { type: "roll", prompt: n, faces: [15], from: "typed" });
  assert.equal(w.pending.ask.rollKind, "damage");
  assert.notEqual(w.pending.n, n);
  assert.deepEqual(w.time.timers, [60_000], "a new question, a new clock");
  w.must(w.pat, { type: "roll", prompt: w.pending.n, faces: [4], from: "typed" });
  assert.equal(w.pending, undefined);
  assert.deepEqual(w.time.timers, []);
  w.time.pass(3_600_000);
  assert.deepEqual(lapsed(w, w.dm), []);
});

test("a chain of questions lapses one at a time, each after its own wait, and still does with nobody connected", () => {
  const w = table();
  w.must(w.pat, fight(w));
  w.time.pass(60_000);
  assert.equal(w.pending.ask.rollKind, "damage", "the attack's die lapsed; the hit asks for its damage");
  assert.deepEqual(w.time.timers, [60_000]);
  for (const c of w.everyone) c.leave();
  w.time.pass(60_000);
  assert.equal(w.pending, undefined);
  assert.deepEqual(w.time.timers, []);
});

test("undo gives the question back with a full wait; redo and undo of the asking step drop it; rewind withdraws a waiting one", () => {
  const w = table();
  const n = asked(w);
  w.must(w.pat, { type: "roll", prompt: n, faces: [11], from: "typed" });
  w.time.pass(5_000);
  w.dm.say({ t: "undo" });
  assert.equal(w.pending.n, n);
  assert.deepEqual(w.time.timers, [60_000], "undo of the answer: the question, and a full wait");
  assert.deepEqual(w.pat.clocks().at(-1), { t: "diceClock", n, left: 60, wait: 60 }, "and Pat is told of it");
  w.time.pass(5_000);
  w.dm.say({ t: "redo" });
  assert.equal(w.pending, undefined);
  assert.deepEqual(w.time.timers, []);
  w.dm.say({ t: "undo" });
  w.time.pass(50_000);
  w.dm.say({ t: "undo" });
  assert.equal(w.pending, undefined, "the asking step is taken back");
  assert.deepEqual(w.time.timers, []);
  w.dm.say({ t: "redo" });
  assert.deepEqual(w.time.timers, [60_000]);
  w.must(w.pat, { type: "roll", prompt: n, faces: [11], from: "typed" });
  // A rewind to the start of a fight while a question waits: the pinned state has none.
  const attack = fight(w);
  w.must(w.pat, attack);
  assert.equal(w.time.timers.length, 1);
  w.dm.say({ t: "rewind", to: "fight" });
  assert.equal(w.pending, undefined);
  assert.deepEqual(w.time.timers, []);
});

test("undo and redo of a step taken while a question waits leave the same question, with a full wait again", () => {
  const w = table();
  const n = asked(w);
  w.time.pass(10_000);
  w.must(w.dm, { type: "note", to: w.pat.id, text: "Roll it." });
  w.time.pass(10_000);
  assert.deepEqual(w.time.timers, [40_000], "the note buys no time");
  w.dm.say({ t: "undo" });
  assert.equal(w.pending?.n, n, "the question still waits");
  assert.deepEqual(w.time.timers, [60_000]);
  assert.deepEqual(w.pat.clocks().at(-1), { t: "diceClock", n, left: 60, wait: 60 });
  w.time.pass(25_000);
  w.dm.say({ t: "redo" });
  assert.equal(w.pending?.n, n);
  assert.deepEqual(w.time.timers, [60_000]);
});

test("a lapse is a step the DM can undo, and the question it gives back has a clock again; the journal gets no line for it", () => {
  const w = table();
  const n = asked(w);
  const lines = w.journal.length;
  w.time.pass(60_000);
  assert.deepEqual(w.journal.slice(lines), [["break", "lapse"]], "the journal's file is ended: a replay cannot send the lapse");
  assert.match(w.dm.last("undoable").undo[0], /lapsed/);
  w.dm.say({ t: "undo" });
  assert.equal(w.pending.n, n);
  assert.equal(w.pending.ask.to, w.pat.id);
  assert.deepEqual(w.time.timers, [60_000]);
  w.dm.say({ t: "redo" });
  assert.equal(w.pending, undefined);
  assert.deepEqual(w.time.timers, []);
});

test("outsideCheck: dm: dice held for the DM stop the clock, and Ask again starts a full one", () => {
  const w = table({ settings: { outsideCheck: "dm" } });
  const n = asked(w);
  w.time.pass(50_000);
  w.must(w.pat, { type: "roll", prompt: n, faces: [11], from: "typed" });
  assert.ok(w.pending.ask.answer);
  assert.deepEqual(w.time.timers, []);
  w.time.pass(3_600_000);
  assert.ok(w.pending.ask.answer, "the dice wait for the DM; no lapse takes them away");
  w.must(w.dm, { type: "diceOk", prompt: n, take: "again" });
  assert.deepEqual(w.time.timers, [60_000]);
  assert.deepEqual(w.pat.clocks().at(-1), { t: "diceClock", n, left: 60, wait: 60 });
  w.must(w.pat, { type: "roll", prompt: n, faces: [12], from: "typed" });
  w.must(w.dm, { type: "diceOk", prompt: n, take: "accept" });
  assert.deepEqual(w.time.timers, []);
});

test("a change of the setting: refused while a question waits, so the clock is as it was; a wait that has changed renews or drops it", () => {
  const w = table();
  asked(w);
  w.time.pass(10_000);
  assert.match(w.act(w.dm, { type: "setting", key: "outsideWait", value: 120 }), /waiting for dice/);
  assert.deepEqual(w.time.timers, [50_000]);
  // No action changes it while a question waits today; the clock follows whatever the state says after the next change.
  w.state.settings.outsideWait = 120;
  w.must(w.sam, { type: "say", text: "hm" });
  assert.deepEqual(w.time.timers, [120_000]);
  assert.equal(w.pat.clocks().at(-1).wait, 120);
  w.state.settings.outsideWait = 0;
  w.must(w.sam, { type: "say", text: "hm" });
  assert.deepEqual(w.time.timers, []);
});

test("the time left goes to the player asked and the DM, again with every whole view; to nobody else; a question put to the DM has no clock", () => {
  const w = table({ players: "everyone" });
  const n = asked(w);
  assert.deepEqual(w.pat.clocks(), [{ t: "diceClock", n, left: 60, wait: 60 }]);
  assert.deepEqual(w.dm.clocks(), [{ t: "diceClock", n, left: 60, wait: 60 }]);
  assert.deepEqual(w.sam.clocks(), []);
  assert.ok(w.pat.got.findIndex((m) => m.t === "diceClock") > w.pat.got.findIndex((m) => (m.events ?? []).some((e) => e.type === "diceAsked")), "after the question it belongs to");
  w.time.pass(17_500);
  w.must(w.sam, { type: "say", text: "hm" });
  assert.equal(w.pat.clocks().length, 1, "once for each timer");
  w.pat.say({ t: "sync" }); w.sam.say({ t: "sync" });
  assert.deepEqual(w.pat.clocks().at(-1), { t: "diceClock", n, left: 43, wait: 60 });
  const again = client(w.tables);
  again.say({ t: "resume", code: w.code, token: w.pat.token });
  assert.deepEqual(again.clocks(), [{ t: "diceClock", n, left: 43, wait: 60 }], "a second screen is told on sitting down");
  assert.deepEqual(w.sam.clocks(), []);
  w.must(w.pat, { type: "roll", prompt: n, game: true });
  // The DM's own creature, asked of the DM: no clock, and nothing of one to anyone.
  w.must(w.dm, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Theirs" });
  const theirs = Object.values(w.state.entities).find((e) => e.name === "Theirs").id;
  w.must(w.dm, { type: "diceFrom", actor: theirs, kinds: ["check"] });
  const counts = w.everyone.map((c) => c.clocks().length);
  w.must(w.dm, { type: "check", actor: theirs, skill: "stealth" });
  assert.equal(w.pending.ask.to, "dm");
  assert.deepEqual(w.time.timers, []);
  assert.deepEqual(w.everyone.map((c) => c.clocks().length), counts);
});

test("a table put away holds no timer; coming back, or after a restart, the question has a full wait", () => {
  const stored = new Map();
  const w = table({ options: { flushNow: () => true, evictMs: 1000, save: (t) => stored.set(t.code, JSON.stringify(t)), index: () => [], loadOne: (code) => JSON.parse(stored.get(code) ?? "null") } });
  const n = asked(w);
  for (const c of w.everyone) c.leave();
  w.time.pass(30_000);
  assert.deepEqual(w.tables.sweep().evicted, [w.code]);
  assert.deepEqual(w.time.timers, [], "no timer for a table that is put away");
  w.time.pass(3_600_000);
  assert.equal(JSON.parse(stored.get(w.code)).state.pending.n, n, "and nothing lapsed while it was");
  const back = client(w.tables);
  back.say({ t: "resume", code: w.code, token: w.pat.token });
  assert.deepEqual(w.time.timers, [60_000]);
  assert.deepEqual(back.clocks(), [{ t: "diceClock", n, left: 60, wait: 60 }]);
  w.time.pass(60_000);
  assert.equal(w.tables.get(w.code).state.pending, undefined);

  // A restart: another server over the same save. It starts no clock until somebody sits down.
  const v = table();
  const m = asked(v);
  v.time.pass(45_000);
  const time = fakeTime();
  const tables = createTables({ now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, load: () => [JSON.parse(v.saved.get(v.code))] });
  assert.deepEqual(time.timers, []);
  const dm = client(tables);
  dm.say({ t: "resume", code: v.code, token: v.token });
  assert.deepEqual(time.timers, [60_000]);
  assert.deepEqual(dm.clocks(), [{ t: "diceClock", n: m, left: 60, wait: 60 }]);
});

test("a lapse the engine cannot do leaves the table as it was, waiting for the DM, and is not tried over and over", () => {
  let broken = 0;
  const w = table({ options: { crashTest: (action) => { if (action.lapse) { broken++; throw new TypeError("test"); } } } });
  const n = asked(w);
  const before = JSON.stringify(w.state), said = console.error;
  console.error = () => {};
  try { w.time.pass(60_000); } finally { console.error = said; }
  assert.equal(broken, 1);
  assert.equal(JSON.stringify(w.state), before);
  w.must(w.sam, { type: "say", text: "hm" });
  w.time.pass(600_000);
  assert.equal(broken, 1);
  w.must(w.pat, { type: "roll", prompt: n, faces: [8], from: "typed" });
});

test("the real journal replays exactly across a lapse: the file before it and the one the next action begins", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-diceclock-"));
  try {
    // A table with nothing set up by hand, so that the journal holds all that was done to it.
    const time = fakeTime(), journal = createJournal({ dir });
    const tables = createTables({ seed: () => 5, key: () => "0123456789abcdef".repeat(4), now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, journal });
    const dm = client(tables);
    dm.say({ t: "host", name: "Dana" });
    const code = dm.last("welcome").code, pat = client(tables);
    pat.say({ t: "join", code, name: "Pat" });
    dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
    const must = (who, action) => { const n = who.got.length; who.say({ t: "act", action }); assert.equal(who.got.slice(n).find((m) => m.t === "error")?.error, undefined, action.type); };
    must(dm, { type: "setting", key: "outsideDice", value: "players" });
    must(pat, { type: "claim", entity: "fighter" });
    must(pat, { type: "diceFrom", actor: "fighter", kinds: ["check"] });
    must(pat, check);
    time.pass(60_000);
    assert.equal(tables.get(code).state.pending, undefined);
    must(pat, check);
    must(pat, { type: "roll", prompt: tables.get(code).state.pending.n, faces: [7], from: "typed" });
    await journal.idle();
    const read = (name) => readFileSync(join(dir, name), "utf8");
    const all = readdirSync(dir).sort();
    const files = all.filter((n) => n.endsWith(".jsonl")).map((name) => ({ name, text: read(name), loadSnapshot: (s) => JSON.parse(read(s)) }));
    const r = replayGame(JSON.parse(read(all.find((n) => n.endsWith(".snapshot.json")))), files);
    assert.equal(r.ok, true, JSON.stringify(r.diverged));
    assert.ok(files.some((f) => f.text.includes('"why":"lapse"')), "a file was ended for the lapse");
    assert.ok(!files.some((f) => f.text.includes('"lapse":true')), "and no line holds the lapse itself");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
