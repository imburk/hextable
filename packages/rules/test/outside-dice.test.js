// Outside dice, stage O1a (docs/specs/outside-dice.md): the mechanism, for rolls in a player's own action. Every "Done when" of the row is a test here, but the canary over real
// messages and the twin with a hidden creature, which are played through the table server (packages/server/test/outside-dice.test.js, twin-outside-dice.test.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { performance } from "node:perf_hooks";
import { aiStep } from "../src/ai.js";
import { derive } from "../src/derive.js";
import { ACTION_TYPES, apply, current, makeEntity, SETTINGS, SETTING_TEXT } from "../src/engine.js";
import { watchShadow } from "../src/engine/shared.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { migrate, VERSION } from "../src/migrate.js";
import { mayAsk, WHILE_WAITING } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents, viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const KIM = { role: "player", userId: "kim" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "it should have been refused"); if (re) assert.match(r.error, re); };
const KINDS = ["attack", "damage", "check", "heal", "extra"];

// The die the game set aside for the question that waits, in the order of its parts (engine/shared.js `watchShadow`: for these tests alone; it is in no state, event or view).
let SHADOW = null;
watchShadow((faces) => { SHADOW = faces; });
const count = (q) => q.parts.reduce((n, p) => n + p.n, 0);
const answer = (s, faces, ctx, from = "typed") => apply(s, { type: "roll", prompt: s.pending?.n, faces, from }, ctx);
const take = (s, ctx) => apply(s, { type: "roll", prompt: s.pending?.n, game: true }, ctx);
// Answers every question for dice that an action asks, with the game's own faces (`faces`) or by taking the game's dice (`take`); gives the last result and the questions asked.
function settle(s, r, how = "faces") {
  const asked = [];
  while (r.ok && s.pending?.ask.kind === "dice") {
    const q = structuredClone(s.pending.ask), ctx = q.to === "dm" ? DM : { role: "player", userId: q.to };
    assert.equal(SHADOW.length, count(q), "the question asks for the dice the game set aside");
    asked.push({ ...q, shadow: [...SHADOW] });
    r = ok(how === "take" ? take(s, ctx) : answer(s, SHADOW, ctx));
  }
  return { r, asked };
}

// The fighter (Kim's) beside one goblin, the wizard (Pat's) well away, on open grass; with `outside`, the table lets players roll and the fighter rolls every kind of this stage.
function field({ outside = true, seed = 7, keep = ["fighter", "wizard", "m1"] } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!keep.includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  ok(apply(s, { type: "claim", entity: "fighter", user: "kim", userName: "Kim" }, KIM));
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -4, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  if (outside) {
    ok(apply(s, { type: "setting", key: "outsideDice", value: "players" }, DM));
    ok(apply(s, { type: "diceFrom", actor: "fighter", kinds: KINDS }, KIM));
  }
  return s;
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const swing = (s, ctx = KIM) => apply(s, { type: "attack", actor: "fighter", target: "m1", attack: "longsword" }, ctx);
// A table at the fighter's turn in a fight, and the same table with the game's dice only: the two are the same game but for the rule and the fighter's choice.
function pair(opts = {}) {
  const make = (outside) => { const s = field({ ...opts, outside }); fight(s); turnOf(s, "fighter"); return s; };
  return [make(true), make(false)];
}
// The game without what the rule itself adds: the rule, each creature's choice of dice, the count of questions and the record.
const game = (s) => {
  const c = structuredClone({ ...s, timeline: null, asked: null });
  delete c.settings.outsideDice;
  for (const e of Object.values(c.entities)) delete e.dice;
  return JSON.stringify(c);
};
// Events without the marks and the question's own events.
const plain = (evs) => evs.filter((e) => !["diceAsked", "diceAnswered", "diceLapsed"].includes(e.type)).map(({ outside, ...e }) => e);
const marks = (evs) => evs.filter((e) => e.outside).map((e) => e.outside);

// ---------- the twin run (Decision 3) ----------

// A whole fight played by the brains, the party's heroes sent as their players. In one world every hero rolls its own dice and every question is answered with the faces the
// game set aside, or by taking the game's dice; in the other the table has the game's dice only. Action for action, the two must give the same events and the same game.
function twinFight(grid, seed, how) {
  const world = (outside) => {
    const s = newGame(seed, grid === "square" ? { grid: "square" } : {});
    const heroes = Object.values(s.entities).filter((e) => e.side === "party" && e.kind === "pc");
    heroes.forEach((e, i) => ok(apply(s, { type: "claim", entity: e.id, user: `u${i}`, userName: `U${i}` }, { role: "player", userId: `u${i}` })));
    if (outside) { ok(apply(s, { type: "setting", key: "outsideDice", value: "players" }, DM)); for (const e of heroes) ok(apply(s, { type: "diceFrom", actor: e.id, kinds: KINDS }, DM)); }
    return s;
  };
  const a = world(false), b = world(true), kinds = {};
  let asked = 0, marked = 0;
  const both = (action, ctx) => {
    const ra = apply(a, action, ctx), first = apply(b, action, ctx), { r: rb, asked: qs } = settle(b, first, how);
    asked += qs.length;
    for (const q of qs) kinds[q.rollKind] = (kinds[q.rollKind] ?? 0) + 1;
    assert.equal(rb.ok, ra.ok, `${action.type}: ${ra.error ?? rb.error}`);
    if (ra.ok) {
      assert.deepEqual(plain(rb.events), ra.events, `the events of ${JSON.stringify(action)}`);
      marked += marks(rb.events).length;
      for (const m of marks(rb.events)) assert.deepEqual(m, how === "take" ? { took: "player" } : { from: "typed", by: "player" });
    }
    assert.equal(game(b), game(a), `the game after ${JSON.stringify(action)}`);
    return ra;
  };
  const foe = Object.values(a.entities).find((e) => e.side !== "party");
  ok(both({ type: "startEncounter", center: { q: foe.pos.q, r: foe.pos.r }, radius: 12 }, DM));
  for (let i = 0; i < 400 && a.encounter; i++) {
    const id = current(a), e = a.entities[id], act = aiStep(a, id) ?? { type: "endTurn", actor: id };
    if (!both(act, e.owner ? { role: "player", userId: e.owner } : DM).ok) both({ type: "endTurn", actor: id }, DM);
  }
  assert.equal(a.encounter, null, "the fight was fought to its end");
  assert.equal(JSON.stringify(a.rng), JSON.stringify(b.rng), "the dice seed stands where it would have");
  return { asked, marked, kinds };
}

for (const grid of ["hex", "square"]) {
  test(`twin run on ${grid}: every outside answer equal to the game's own faces gives the same fight as the game's dice, but for the marks`, () => {
    let all = 0;
    const kinds = {};
    for (const seed of [3, 7, 11]) { const t = twinFight(grid, seed, "faces"); all += t.asked; assert.ok(t.marked >= t.asked - 2 && t.marked > 0); for (const [k, n] of Object.entries(t.kinds)) kinds[k] = (kinds[k] ?? 0) + n; }
    assert.ok(all >= 30, `the fights asked ${all} questions`);
    assert.ok(kinds.attack > 5 && kinds.damage > 5 && kinds.heal > 0, `attack rolls, damage and healing were asked for: ${JSON.stringify(kinds)}`);
  });
  test(`twin run on ${grid}: taking the game's dice at every question changes no roll`, () => {
    let all = 0;
    for (const seed of [3, 7, 11]) all += twinFight(grid, seed, "take").asked;
    assert.ok(all >= 30);
  });
}

// ---------- the question and the answer ----------

test("a player's attack stops for its d20 and again for its damage; the faces sent decide the roll and the engine works out the rest", () => {
  const [s] = pair();
  const r = ok(swing(s));
  assert.deepEqual(r.events.map((e) => e.type), ["diceAsked"]);
  const q = r.events[0].ask;
  assert.deepEqual({ kind: q.kind, roller: q.roller, rollKind: q.rollKind, label: q.label, parts: q.parts, keep: q.keep, crit: q.crit, against: q.against, to: q.to },
    { kind: "dice", roller: "fighter", rollKind: "attack", label: "Longsword attack", parts: [{ n: 1, sides: 20 }], keep: null, crit: false, against: "m1", to: "kim" });
  assert.equal(q.bonus, s.entities.fighter.attacks.find((x) => x.id === "longsword").bonus);
  assert.equal(s.pending.n, 1);
  assert.equal(s.entities.m1.hp, 500, "nothing has happened yet");
  // A forged outcome sent with the answer is not read: the engine works it out from the faces (review point 1).
  const hit = ok(apply(s, { type: "roll", prompt: 1, faces: [20], from: "typed", total: 1, hit: false, success: false, amount: 999, crit: false }, KIM));
  const dmg = hit.events[0].ask;
  assert.equal(dmg.rollKind, "damage"); assert.equal(dmg.label, "Longsword damage");
  assert.deepEqual(dmg.parts, [{ n: 2, sides: 8 }], "a Critical Hit: the question asks for the doubled dice");
  assert.equal(dmg.crit, true);
  assert.deepEqual(dmg.sofar.map((e) => e.type), ["diceAnswered", "attack"]);
  assert.equal(dmg.sofar[1].nat, 20);
  const done = ok(answer(s, [8, 7], KIM, "camera"));
  assert.equal(s.pending, undefined);
  const atk = done.events.find((e) => e.type === "attack"), hurt = done.events.find((e) => e.type === "damage");
  assert.deepEqual([atk.nat, atk.hit, atk.crit, atk.outside], [20, true, true, { from: "typed", by: "player" }]);
  assert.deepEqual(hurt.dice.map((d) => d.value), [8, 7]);
  assert.equal(hurt.amount, 15 + hurt.bonus); assert.equal(s.entities.m1.hp, 500 - hurt.amount);
  assert.deepEqual(hurt.outside, { from: "camera", by: "player" });
  assert.deepEqual(done.events.filter((e) => e.type === "diceAnswered"), [{ type: "diceAnswered", n: 2, id: "fighter", from: "camera", by: "player" }]);
  // The record keeps the question, the answers and the marked rolls.
  for (const type of ["diceAsked", "diceAnswered", "attack", "damage"]) assert.ok(s.timeline.some((e) => e.type === type), type);
});

test("an answer with other faces changes exactly that roll's outcome", () => {
  const [s, twin] = pair();
  const off = ok(swing(twin));
  let r = ok(swing(s));
  // Find a seed's worth of game where the game's own d20 hits, so that there is damage to change.
  assert.ok(off.events.find((e) => e.type === "attack").hit, "the fixture's attack hits");
  r = ok(answer(s, SHADOW, KIM));
  const shadow = [...SHADOW], other = shadow.map((f) => (f % 8) + 1);
  r = ok(answer(s, other, KIM));
  const mine = r.events.find((e) => e.type === "damage"), theirs = off.events.find((e) => e.type === "damage");
  assert.deepEqual(theirs.dice.map((d) => d.value), shadow);
  assert.deepEqual(mine.dice.map((d) => d.value), other);
  assert.equal(mine.amount - theirs.amount, other[0] - shadow[0]);
  // Nothing else differs: the same game but for the goblin's Hit Points, and the same dice to come.
  assert.equal(JSON.stringify(s.rng), JSON.stringify(twin.rng));
  s.entities.m1.hp = twin.entities.m1.hp;
  assert.equal(game(s), game(twin));
  const rest = (evs) => plain(evs).map((e) => (e.type === "damage" ? { ...e, amount: 0, hp: 0, dice: [] } : e));
  assert.deepEqual(rest(r.events), rest(off.events));
});

test("a refused answer changes nothing and the question waits", () => {
  const [s] = pair();
  ok(swing(s)); ok(answer(s, [15], KIM));
  assert.deepEqual(s.pending.ask.parts, [{ n: 1, sides: 8 }]);
  const before = JSON.stringify(s), n = s.pending.n;
  const roll = (x, ctx = KIM) => apply(s, { type: "roll", prompt: n, from: "typed", ...x }, ctx);
  no(roll({ faces: [3, 4] }), /needs 1 die: 1d8/);                    // the wrong count
  no(roll({ faces: [] }), /needs 1 die/);
  no(roll({ faces: [0] }), /A d8 shows 1 to 8/);
  no(roll({ faces: [9] }), /A d8 shows 1 to 8/);                      // a 9 on a d8
  no(roll({ faces: [2.5] }), /A d8 shows 1 to 8/);                    // not a whole number
  no(roll({ faces: ["3"] }), /A d8 shows 1 to 8/);
  no(roll({ faces: 3 }), /needs 1 die/);
  no(roll({ faces: [3], prompt: n - 1 }), /already been answered/);  // the wrong prompt
  no(roll({ faces: [3], prompt: n + 1 }), /already been answered/);
  no(roll({ faces: [3] }, PAT), /isn't yours to control/);             // another player's
  no(roll({ faces: [3] }, { role: "player" }), /isn't yours to control/);
  no(roll({ faces: [3], from: "verified" }), /Say where the dice came from/);
  no(roll({ faces: [3], from: undefined }), /Say where the dice came from/);
  no(roll({ faces: [3], from: "roller:" }), /Say where the dice came from/);
  no(roll({ faces: [3], from: "dm" }), /Only the DM enters dice as the DM/);
  no(roll({ faces: [3], game: true }), /not both/);                    // ambiguous (review point 1)
  no(roll({ game: false }), /not both/);
  no(roll({ faces: [3], rolls: -1 }), /count of rolls/);
  no(roll({ lapse: true }), /Only the table's clock/);                 // a player cannot let a roll lapse (review point 3)
  no(roll({ lapse: true }, DM), /Only the table's clock/);             // nor the DM by hand: the host's marker is not in a message
  no(apply(s, { type: "react", prompt: n, take: null }, KIM), /^No reaction is waiting for an answer\.$/);      // a question for dice is no reaction
  no(apply(s, { type: "diceOk", prompt: n, take: "accept" }, DM), /No dice have been sent/);
  no(apply(s, { type: "diceOk", prompt: n, take: "accept" }, KIM), /Only the DM/);
  no(apply(s, { type: "endTurn", actor: "fighter" }, KIM), /waiting for dice to be rolled/);
  no(apply(s, { type: "diceFrom", actor: "fighter", kinds: [] }, KIM), /waiting for dice to be rolled/);      // a choice of dice applies to the next question, never to one that waits
  assert.equal(JSON.stringify(s), before, "byte for byte as it was");
  assert.equal(s.pending.n, n);
  ok(roll({ faces: [3], from: "roller:dddice" }));
  assert.equal(s.pending, undefined);
  assert.deepEqual(s.timeline.findLast((e) => e.type === "damage").outside, { from: "roller:dddice", by: "player" });
});

test("a player may take the game's dice before sending, and gets the game's faces; after sending it is refused", () => {
  const [s, twin] = pair();
  const off = ok(swing(twin));
  ok(swing(s));
  const first = ok(take(s, KIM));                                       // the d20
  assert.deepEqual(first.events[0].ask.sofar[0], { type: "diceAnswered", n: 1, id: "fighter", took: "player", by: "player" });
  const n = s.pending.n, done = ok(answer(s, SHADOW, KIM));             // the damage, typed: the game's own faces
  assert.deepEqual(plain(done.events), off.events, "the roll is the one the game would have made");
  assert.deepEqual(done.events.find((e) => e.type === "attack").outside, { took: "player" });
  assert.equal(game(s), game(twin));
  // Sent is final (question 13): the question is gone, and there is nothing to take back.
  no(apply(s, { type: "roll", prompt: n, game: true }, KIM), /No roll is waiting/);
  s.encounter.budget.action = 1;
  ok(swing(s));
  no(apply(s, { type: "roll", prompt: n, game: true }, KIM), /already been answered/);
});

test("the DM may enter the faces for a player, or use the game's dice for the roll", () => {
  const [s, twin] = pair();
  const off = ok(swing(twin));
  ok(swing(s));
  ok(answer(s, [20], DM, "dm"));
  assert.deepEqual(s.pending.ask.sofar.find((e) => e.type === "attack").outside, { from: "dm", by: "dm" });
  const r = ok(take(s, DM));
  assert.deepEqual(r.events.find((e) => e.type === "damage").outside, { took: "dm" });
  assert.equal(r.events.find((e) => e.type === "attack").crit, true);
  void off;
});

// ---------- undo, redo, save and load (Decision 7) ----------

function act(s, h, action, ctx = DM) {
  const before = mark(s), res = apply(s, action, ctx);
  assert.ok(res.ok, `${action.type}: ${res.error}`);
  h.record(before, s, describeStep(action, res.events, before, s));
  return res;
}

test("undo of the answer gives the question back, and redo the same result", () => {
  const s = field(), h = createHistory();
  act(s, h, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  for (let i = 0; i < 20 && current(s) !== "fighter"; i++) act(s, h, { type: "endTurn", actor: current(s) });
  const start = JSON.stringify(s);
  act(s, h, { type: "attack", actor: "fighter", target: "m1", attack: "longsword" }, KIM);
  const q1 = JSON.stringify(s);
  act(s, h, { type: "roll", prompt: s.pending.n, faces: [19], from: "typed" }, KIM);
  const q2 = JSON.stringify(s);
  assert.equal(s.pending.ask.rollKind, "damage");
  act(s, h, { type: "roll", prompt: s.pending.n, faces: [5], from: "typed" }, KIM);
  const end = JSON.stringify(s);
  assert.equal(s.pending, undefined);
  const labels = h.list();                                              // the newest first
  assert.match(labels[0], /attacked .* \(.* rolled for Longsword damage \(outside\)\)$/);
  assert.match(labels[1], /rolled for Longsword attack \(outside\)\)$/);
  assert.match(labels[2], /attacked .* \(waiting for .*'s dice\)$/);
  // Undo of the answer: the damage question again, waiting, exactly as it was (the same number, and the same die behind it: the seed is as it was).
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), q2);
  assert.equal(s.pending.ask.rollKind, "damage");
  // Redo: the same answer back, and the action finishes the same way.
  assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), end);
  // Undo, then another answer: that is how the DM overrules a roll after the fact.
  assert.ok(h.undo(s));
  const other = ok(answer(s, [1], DM, "dm"));
  assert.equal(other.events.find((e) => e.type === "damage").dice[0].value, 1);
  // Further back, a question at a time, to before the action.
  const t = field(), g = createHistory();
  act(t, g, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  for (let i = 0; i < 20 && current(t) !== "fighter"; i++) act(t, g, { type: "endTurn", actor: current(t) });
  act(t, g, { type: "attack", actor: "fighter", target: "m1", attack: "longsword" }, KIM);
  act(t, g, { type: "roll", prompt: t.pending.n, faces: [19], from: "typed" }, KIM);
  act(t, g, { type: "roll", prompt: t.pending.n, faces: [5], from: "typed" }, KIM);
  assert.equal(JSON.stringify(t), end);
  assert.ok(g.undo(t)); assert.equal(JSON.stringify(t), q2);
  assert.ok(g.undo(t)); assert.equal(JSON.stringify(t), q1);
  assert.ok(g.undo(t)); assert.equal(JSON.stringify(t), start);
  for (let i = 0; i < 3; i++) assert.ok(g.redo(t));
  assert.equal(JSON.stringify(t), end);
});

test("a table saved while it waits for dice loads still waiting, and goes on the same", () => {
  const [s] = pair();
  ok(swing(s)); ok(answer(s, [19], KIM));
  const saved = JSON.stringify(s), loaded = migrate(JSON.parse(saved));
  assert.equal(loaded.version, VERSION); assert.equal(VERSION, 40);
  assert.equal(JSON.stringify(loaded), saved, "the migration changes nothing in a saved state");
  assert.deepEqual(viewPrompt(loaded, KIM), viewPrompt(s, KIM));
  ok(answer(s, [6], KIM)); ok(answer(loaded, [6], KIM));
  assert.equal(JSON.stringify(loaded), JSON.stringify(s));
  // A broken question is dropped on loading, as a broken reaction question is; a state of the version before loads unchanged but for the number.
  const bad = JSON.parse(saved); bad.pending.ask.parts = "2d6";
  assert.equal(migrate(bad).pending, undefined);
  const old = newGame(7), was = JSON.stringify(old);
  old.version = 38;
  assert.equal(JSON.stringify(migrate(old)), was);
});

// ---------- what is asked, and what stays the game's (Decision 5) ----------

test("Advantage asks for two d20s and keeps the higher; Bless's d4 is in the same question, named, of the kind `extra`", () => {
  const s = field({ keep: ["fighter", "wizard", "cleric", "m1"] });
  ok(apply(s, { type: "place", actor: "cleric", to: { q: -1, r: 0 } }, DM));
  s.entities.cleric.spells.push("bless");
  fight(s);
  turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "bless", targets: ["fighter"] }, DM));
  turnOf(s, "fighter");
  ok(apply(s, { type: "condition", actor: "m1", condition: "prone" }, DM));      // a Prone target within 5 feet: Advantage
  const r = ok(swing(s)), q = r.events[0].ask;
  assert.deepEqual(q.parts, [{ n: 2, sides: 20 }, { n: 1, sides: 4, name: "Bless" }]);
  assert.equal(q.keep, "high");
  const done = ok(answer(s, [2, 17, 3], KIM)), atk = (s.pending ? s.pending.ask.sofar : done.events).find((e) => e.type === "attack");
  assert.equal(atk.nat, 17); assert.deepEqual(atk.rolls, [2, 17]);
  assert.equal(atk.total, 17 + atk.bonus + 3);
  assert.deepEqual(atk.dice.map((d) => [d.sides, d.value, !!d.drop]), [[20, 2, true], [20, 17, false], [4, 3, false]]);
  // A creature that rolls its attacks but not the dice added to them is asked for the d20s only, and the game rolls the d4.
  const t = field({ keep: ["fighter", "wizard", "cleric", "m1"] });
  ok(apply(t, { type: "place", actor: "cleric", to: { q: -1, r: 0 } }, DM));
  t.entities.cleric.spells.push("bless");
  ok(apply(t, { type: "diceFrom", actor: "fighter", kinds: ["attack"] }, KIM));
  fight(t); turnOf(t, "cleric");
  ok(apply(t, { type: "cast", actor: "cleric", spell: "bless", targets: ["fighter"] }, DM));
  turnOf(t, "fighter");
  assert.deepEqual(ok(swing(t)).events[0].ask.parts, [{ n: 1, sides: 20 }]);
  const one = ok(answer(t, [12], KIM));
  assert.equal(t.pending, undefined, "damage is not a kind it rolls: the game rolled it");
  const a2 = one.events.find((e) => e.type === "attack");
  assert.equal(a2.dice.length, 2); assert.equal(a2.dice[0].value, 12);
  assert.deepEqual(a2.outside, { from: "typed", by: "player" });
  assert.equal(one.events.find((e) => e.type === "damage")?.outside, undefined);
});

test("Sneak Attack is a named part of the damage question", () => {
  const s = field({ keep: ["fighter", "wizard", "rogue", "m1"] });
  ok(apply(s, { type: "claim", entity: "rogue", user: "kim", userName: "Kim" }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 1, r: -1 } }, DM));
  ok(apply(s, { type: "diceFrom", actor: "rogue", kinds: ["attack", "damage"] }, KIM));
  fight(s); turnOf(s, "rogue");
  ok(apply(s, { type: "attack", actor: "rogue", target: "m1", attack: "shortsword" }, KIM));
  const r = ok(answer(s, [18], KIM));
  assert.deepEqual(r.events[0].ask.parts, [{ n: 1, sides: 6 }, { n: 1, sides: 6, name: "Sneak Attack" }], "the fighter stands beside the goblin");
  const done = ok(answer(s, [2, 6], KIM));
  assert.equal(done.events.find((e) => e.type === "damage").amount, 8 + done.events.find((e) => e.type === "damage").bonus);
});

test("a choice after a hit comes between the two questions for dice, and its dice are named in the damage question; the hit's trial run reads no answer", () => {
  const KA = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"],
    choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
  const ready = (hp) => {
    const s = field({ outside: false, keep: ["wizard", "fighter", "m1"] });
    s.entities.hero = makeEntity(derive(KA).record, { id: "hero", kind: "pc", side: "party", pos: { q: 1, r: -1, z: 0 }, owner: "pat" });
    Object.assign(s.entities.m1, { hp, maxHp: 500, ac: 1 });
    ok(apply(s, { type: "setting", key: "outsideDice", value: "players" }, DM));
    ok(apply(s, { type: "diceFrom", actor: "hero", kinds: ["attack", "damage"] }, PAT));
    ok(apply(s, { type: "hitChoices", actor: "hero", set: { "divine-smite": "ask" } }, PAT));
    fight(s); turnOf(s, "hero");
    return s;
  };
  const s = ready(500);
  assert.equal(ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT)).events[0].ask.rollKind, "attack");
  const asked = ok(answer(s, [15], PAT));
  assert.equal(asked.events[0].type, "reactionAsked");
  assert.equal(s.pending.ask.trigger, "ownHit");
  assert.equal(s.pending.ask.total, undefined, "the damage so far is not known before its dice are rolled");
  const dmg = ok(apply(s, { type: "react", prompt: s.pending.n, take: "divine-smite", slot: 1 }, PAT)).events[0].ask;
  assert.equal(dmg.rollKind, "damage");
  assert.deepEqual(dmg.parts, [{ n: 1, sides: 8 }, { n: 2, sides: 8, name: "Divine Smite" }]);
  assert.deepEqual(s.pending.answers.map((a) => (a.dice ? "dice" : a.take)), ["dice", "divine-smite"]);
  const done = ok(answer(s, [8, 1, 2], PAT)), hurt = done.events.filter((e) => e.type === "damage");
  assert.deepEqual(hurt.map((e) => e.dice.map((d) => d.value)), [[8], [1, 2]]);
  for (const e of hurt) assert.deepEqual(e.outside, { from: "typed", by: "player" });
  assert.equal(s.entities.hero.slots[1], 3, "one slot, spent once, however many times the action ran");
  // A foe the hit alone would put down is still asked about: the game cannot know the damage before its roller rolls it (DEBT T468 (2)).
  const t = ready(1);
  ok(apply(t, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT)); ok(answer(t, [15], PAT));
  assert.equal(t.pending.ask.trigger, "ownHit");
  // With the game's dice for damage the trial run works as ever: the hit alone ends it, and nothing is asked.
  const u = ready(1);
  ok(apply(u, { type: "diceFrom", actor: "hero", kinds: ["attack"] }, PAT));
  ok(apply(u, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT));
  const end = ok(answer(u, [15], PAT));
  assert.equal(u.pending, undefined); assert.ok(u.entities.m1.dead && end.events.some((e) => e.type === "damage"));
});

test("a spell's damage for an area is asked of the caster once; healing, Second Wind, a Hit Point Die, a check and Hide are asked; each is the game's roll when answered with the game's faces", () => {
  const two = (setup, action, ctx, kind, check) => {
    const make = (outside) => {
      const s = field({ outside, keep: ["fighter", "wizard", "cleric", "m1", "m2"] });
      ok(apply(s, { type: "claim", entity: "cleric", user: "kim", userName: "Kim" }, DM));
      if (outside) for (const id of ["wizard", "cleric"]) ok(apply(s, { type: "diceFrom", actor: id, kinds: KINDS }, DM));
      setup(s);
      return s;
    };
    const a = make(false), b = make(true), ra = ok(apply(a, action(a), ctx)), { r: rb, asked } = settle(b, apply(b, action(b), ctx));
    assert.ok(asked.length > 0 && asked.every((q) => q.rollKind === kind), `${action(b).type} asks for ${kind}: ${JSON.stringify(asked.map((q) => q.rollKind))}`);
    assert.deepEqual(plain(rb.events), ra.events);
    assert.deepEqual(JSON.parse(game(b)), JSON.parse(game(a)), action(b).type);
    check?.(asked, rb, b);
  };
  // Burning Hands over two goblins: one question, and both targets' events carry the same faces and the mark.
  two((s) => { ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 2 } }, DM)); ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 2 } }, DM)); ok(apply(s, { type: "place", actor: "m2", to: { q: 2, r: 2 } }, DM)); fight(s); turnOf(s, "wizard"); },
    () => ({ type: "cast", actor: "wizard", spell: "burning-hands", hex: { q: 1, r: 2 } }), PAT, "damage", (asked, r) => {
      assert.equal(asked.length, 1); assert.deepEqual(asked[0].parts, [{ n: 3, sides: 6 }]); assert.equal(asked[0].label, "Burning Hands damage");
      const hurt = r.events.filter((e) => e.type === "damage");
      assert.ok(hurt.length >= 2, "both goblins are in the cone");
      for (const e of hurt) { assert.deepEqual(e.dice, hurt[0].dice); assert.deepEqual(e.outside, { from: "typed", by: "player" }); }
    });
  // Cure Wounds: the caster's healing.
  two((s) => { ok(apply(s, { type: "place", actor: "cleric", to: { q: -1, r: 0 } }, DM)); s.entities.fighter.hp = 100; },
    () => ({ type: "cast", actor: "cleric", spell: "cure-wounds", target: "fighter" }), KIM, "heal", (asked, r) => {
      assert.deepEqual(asked[0].parts, [{ n: 2, sides: 8 }]); assert.equal(asked[0].label, "Cure Wounds healing");
      assert.deepEqual(r.events.find((e) => e.type === "heal").outside, { from: "typed", by: "player" });
    });
  // Second Wind, as the feature and as the older action.
  two((s) => { s.entities.fighter.hp = 100; }, () => ({ type: "feature", actor: "fighter", feature: "second-wind" }), KIM, "heal", (asked) => assert.deepEqual(asked[0].parts, [{ n: 1, sides: 10 }]));
  two((s) => { s.entities.fighter.hp = 100; s.entities.fighter.uses.secondWind = 1; fight(s); turnOf(s, "fighter"); }, () => ({ type: "secondWind", actor: "fighter" }), KIM, "heal", (asked) => { assert.equal(asked[0].label, "Second Wind"); assert.equal(asked[0].bonus, 1); });
  // A Hit Point Die at a Short Rest the DM left open.
  two((s) => { s.entities.fighter.hp = 100; ok(apply(s, { type: "shortRest", open: true }, DM)); }, () => ({ type: "spendHitDie", id: "fighter" }), KIM, "heal", (asked) => assert.deepEqual(asked[0].parts, [{ n: 1, sides: 10 }]));
  // A check the DM set a DC for: the question holds no DC, and the player's event neither.
  two(() => {}, () => ({ type: "check", actor: "fighter", skill: "athletics", dc: 23 }), DM, "check", (asked, r, s) => {
    assert.equal(asked[0].label, "Athletics check");
    assert.ok(!JSON.stringify(asked[0]).includes("23"), "no DC in the question");
    assert.ok(!JSON.stringify(viewEvents(r.events, s, KIM)).includes("23"));
    assert.deepEqual(r.events.find((e) => e.type === "check").outside, { from: "typed", by: "player" });
  });
  two(() => {}, () => ({ type: "check", actor: "fighter", ability: "wis" }), KIM, "check", (asked) => assert.equal(asked[0].label, "Wisdom check"));
  // Hide: the player's own Stealth check.
  two((s) => { delete s.entities.m1; delete s.entities.m2; }, () => ({ type: "hide", actor: "fighter" }), KIM, "check", (asked) => assert.equal(asked[0].label, "Stealth check"));
});

test("a Search's second d20 for Dim Light is never asked for: one d20 is, and the game keeps the other", () => {
  const [s, twin] = [field(), field({ outside: false })];
  const off = ok(apply(twin, { type: "search", actor: "fighter" }, KIM));
  const r = ok(apply(s, { type: "search", actor: "fighter" }, KIM)), q = r.events[0].ask;
  assert.deepEqual(q.parts, [{ n: 1, sides: 20 }]);
  assert.equal(q.keep, null); assert.equal(q.label, "Perception check");
  assert.equal(SHADOW.length, 1);
  const done = ok(answer(s, SHADOW, KIM));
  assert.deepEqual(plain(done.events), off.events);
  assert.equal(done.events.find((e) => e.type === "check").dice.length, 1, "the event shows one d20, as ever");
  // Two d20s were drawn all the same: the dice seed stands where the game's own Search left it.
  assert.equal(JSON.stringify(s.rng), JSON.stringify(twin.rng));
  assert.equal(game(s), game(twin));
  // With another face for the asked die, the kept die is still the game's: the seed moves the same.
  const t = field();
  ok(apply(t, { type: "search", actor: "fighter" }, KIM)); ok(answer(t, [SHADOW[0] === 20 ? 1 : 20], KIM));
  assert.equal(JSON.stringify(t.rng), JSON.stringify(twin.rng));
});

test("Luck: a d20 answered with a 1 is rolled again by its roller, in a question of its own; the game's own 1 never puts the second die in a question", () => {
  const lucky = (s) => { s.entities.fighter.feats.push({ id: "luck", name: "Luck", lucky: true }); };
  const [s] = pair(); lucky(s);
  const first = ok(swing(s)).events[0].ask;
  assert.deepEqual(first.parts, [{ n: 1, sides: 20 }]);
  const again = ok(answer(s, [1], KIM)).events[0].ask;
  assert.deepEqual(again.parts, [{ n: 1, sides: 20, name: "Luck" }]);
  assert.equal(again.rollKind, "attack"); assert.equal(again.cont, true);
  const r = ok(answer(s, [20], KIM));
  const atk = (s.pending ? s.pending.ask.sofar : r.events).find((e) => e.type === "attack");
  assert.equal(atk.nat, 20); assert.deepEqual(atk.luck, [{ name: "Luck", was: 1, now: 20 }]);
  // Over many seeds, whatever the game's own d20 showed, the first question is one d20 and the twin run holds.
  let ones = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const a = field({ outside: false, seed }), b = field({ seed }); lucky(a); lucky(b);
    fight(a); fight(b); turnOf(a, "fighter"); turnOf(b, "fighter");
    const ra = ok(swing(a)), { r: rb, asked } = settle(b, swing(b));
    assert.deepEqual(asked[0].parts, [{ n: 1, sides: 20 }]);
    if (ra.events.find((e) => e.type === "attack").luck) { ones++; assert.deepEqual(asked[1].parts, [{ n: 1, sides: 20, name: "Luck" }]); }
    assert.deepEqual(plain(rb.events), ra.events); assert.equal(game(b), game(a));
  }
  assert.ok(ones >= 1, "some seed's own d20 showed a 1");
});

test("what is not this stage's stays on the game's dice: Initiative, a save, an Opportunity Attack, a monster's roll, the DM's spend of a Hit Point Die", () => {
  const s = field({ keep: ["fighter", "wizard", "m1"] });
  ok(apply(s, { type: "diceFrom", actor: "fighter", kinds: ["attack", "damage", "save", "death", "check", "initiative", "heal", "extra"] }, KIM));
  fight(s);
  assert.equal(s.pending, undefined, "Initiative is rolled by the game (stage O1c)");
  turnOf(s, "m1");
  s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = 40;
  ok(apply(s, { type: "act", actor: "m1", action: "scimitar", target: "fighter" }, DM));
  assert.equal(s.pending, undefined, "a monster's attack asks nobody");
  // The goblin walks away from the fighter: the fighter's Opportunity Attack is inside the goblin's move, and is the game's (stage O1b).
  const r = ok(apply(s, { type: "move", actor: "m1", to: { q: 4, r: 0 } }, DM));
  assert.equal(s.pending, undefined);
  assert.ok(r.events.some((e) => e.type === "attack" && e.actor === "fighter" && !e.outside), "the Opportunity Attack was made with the game's dice");
  // A saving throw in the fighter's own turn (the DM calls for one) is the game's too.
  ok(apply(s, { type: "save", who: "fighter", ability: "dex", dc: 12 }, DM));
  assert.equal(s.pending, undefined);
});

// ---------- the table's rules and each creature's choice (Decision 1) ----------

test("the four rules are table settings with words; `diceFrom` sets a creature's kinds, and is refused where the table does not allow it", () => {
  assert.deepEqual([SETTINGS.outsideDice, SETTINGS.outsideWait, SETTINGS.outsideLapse, SETTINGS.outsideCheck], [["off", "players", "everyone"], [60, 30, 120, 0], ["game", "dm"], ["none", "dm"]]);
  for (const k of ["outsideDice", "outsideWait", "outsideLapse", "outsideCheck"]) for (const v of SETTINGS[k]) assert.equal(typeof SETTING_TEXT[k][v], "string", `${k}: ${v}`);
  assert.match(SETTING_TEXT.outsideDice.players, /cannot check a die it did not roll/);
  for (const t of ["roll", "diceOk", "diceFrom"]) assert.ok(ACTION_TYPES.includes(t));
  assert.ok(WHILE_WAITING.has("roll") && WHILE_WAITING.has("diceOk") && !WHILE_WAITING.has("diceFrom"));
  const s = field({ outside: false });
  assert.equal(mayAsk(s), false, "with the rule off no copy is taken for dice");
  no(apply(s, { type: "diceFrom", actor: "fighter", kinds: ["attack"] }, KIM), /This table uses the game's dice/);
  no(apply(s, { type: "setting", key: "outsideDice", value: "players" }, KIM), /Only the DM/);
  no(apply(s, { type: "setting", key: "outsideDice", value: "all" }, DM), /can be: off, players, everyone/);
  ok(apply(s, { type: "setting", key: "outsideDice", value: "players" }, DM));
  assert.equal(mayAsk(s), false, "nobody has chosen to roll yet");
  no(apply(s, { type: "diceFrom", actor: "fighter", kinds: ["attack"] }, PAT), /isn't yours to control/);
  no(apply(s, { type: "diceFrom", actor: "fighter", kinds: ["attack", "luck"] }, KIM), /Name the kinds of roll/);
  no(apply(s, { type: "diceFrom", actor: "fighter", kinds: ["attack", "attack"] }, KIM), /each once/);
  no(apply(s, { type: "diceFrom", actor: "fighter", kinds: "attack" }, KIM), /Name the kinds of roll/);
  no(apply(s, { type: "diceFrom", actor: "m1", kinds: ["attack"] }, DM), /not the DM's creatures/);
  const set = ok(apply(s, { type: "diceFrom", actor: "fighter", kinds: ["damage", "attack"] }, KIM));
  assert.deepEqual(s.entities.fighter.dice, { kinds: ["attack", "damage"] });
  assert.deepEqual(set.events, [{ type: "diceFrom", id: "fighter", kinds: ["attack", "damage"] }]);
  assert.equal(mayAsk(s), true);
  // Public: every player is sent the choice and the rules.
  assert.deepEqual(view(s, PAT).entities.fighter.dice, { kinds: ["attack", "damage"] });
  assert.equal(view(s, PAT).settings.outsideDice, "players");
  assert.deepEqual(viewEvents(set.events, s, PAT), [{ id: "fighter", kinds: ["attack", "damage"], type: "diceFrom" }]);
  // Turning the rule off does not clear the choice: it sleeps, and the game rolls.
  ok(apply(s, { type: "setting", key: "outsideDice", value: "off" }, DM));
  assert.deepEqual(s.entities.fighter.dice, { kinds: ["attack", "damage"] });
  assert.equal(mayAsk(s), false);
  fight(s); turnOf(s, "fighter");
  ok(swing(s)); assert.equal(s.pending, undefined);
  ok(apply(s, { type: "setting", key: "outsideDice", value: "players" }, DM));
  s.encounter.budget.action = 1;
  assert.equal(ok(swing(s)).events[0].type, "diceAsked");
  ok(take(s, KIM)); if (s.pending) ok(take(s, KIM));
  // An empty list, or null, goes back to the game's dice.
  ok(apply(s, { type: "diceFrom", actor: "fighter", kinds: null }, KIM));
  assert.equal(s.entities.fighter.dice, undefined);
});

test("`everyone`: the DM's creature asks the DM alone, and no player is told anything of the question", () => {
  const s = field({ outside: false });
  ok(apply(s, { type: "setting", key: "outsideDice", value: "everyone" }, DM));
  ok(apply(s, { type: "diceFrom", actor: "m1", kinds: ["attack", "damage"] }, DM));
  fight(s); turnOf(s, "m1");
  const r = ok(apply(s, { type: "act", actor: "m1", action: "scimitar", target: "fighter" }, DM));
  assert.equal(r.events[0].type, "diceAsked"); assert.equal(r.events[0].to, "dm");
  assert.ok(s.pending.n < 0, "numbered from the DM's own counter, which no player is sent");
  assert.equal(s.asked ?? 0, 0);
  for (const who of [KIM, PAT]) { assert.equal(viewPrompt(s, who), null); assert.deepEqual(viewEvents(r.events, s, who), []); }
  assert.equal(viewPrompt(s, DM).kind, "dice");
  // To a player the question is not there: the refusal is the one given when nothing waits, whatever number is guessed, and it names nobody.
  no(answer(s, [20], KIM), /^No roll is waiting for dice\.$/);
  no(apply(s, { type: "roll", prompt: -7, game: true }, KIM), /^No roll is waiting for dice\.$/);
  no(apply(s, { type: "endTurn", actor: "fighter" }, KIM), /waiting for a reaction to be answered/);      // as for any question put to the DM
  const hit = ok(answer(s, [20], DM, "dm"));
  assert.deepEqual(viewEvents(hit.events, s, KIM), []);
  const done = ok(answer(s, s.pending.ask.parts.flatMap((p) => Array(p.n).fill(1)), DM, "dm"));
  // The players are told the attack and the damage as any monster's: no faces, and no mark.
  const told = viewEvents(done.events, s, KIM);
  assert.ok(told.some((e) => e.type === "attack") && told.some((e) => e.type === "damage"));
  assert.ok(!JSON.stringify(told).includes("outside") && !JSON.stringify(told).includes("diceAnswered"));
});

test("`outsideCheck: 'dm'`: a player's dice wait for the DM, who accepts them, uses the game's dice, or asks again", () => {
  const start = () => { const [s] = pair(); ok(apply(s, { type: "setting", key: "outsideCheck", value: "dm" }, DM)); ok(swing(s)); return s; };
  let s = start();
  const held = ok(answer(s, [20], KIM));
  assert.deepEqual(held.events, [{ type: "diceAnswered", n: 1, id: "fighter", from: "typed", by: "player", held: true }]);
  assert.deepEqual(s.pending.ask.answer, { faces: [20], from: "typed", by: "player" });
  assert.equal(viewPrompt(s, KIM).sent, true);
  assert.ok(!JSON.stringify(viewPrompt(s, KIM)).includes("faces"));
  no(answer(s, [19], KIM), /Your dice are sent/);                       // sent is final for the player
  no(take(s, KIM), /Your dice are sent/);
  no(apply(s, { type: "diceOk", prompt: 1, take: "maybe" }, DM), /accept, game or again/);
  // Ask again: the same question, the same number, the answer cleared; the player may now take the game's dice.
  const again = ok(apply(s, { type: "diceOk", prompt: 1, take: "again" }, DM));
  assert.equal(again.events[0].type, "diceAsked"); assert.equal(again.events[0].n, 1); assert.equal(s.pending.ask.answer, undefined);
  assert.equal(viewEvents(again.events, s, KIM)[0].again, true);
  ok(answer(s, [20], KIM));
  // Accept: the action goes on with the faces sent.
  const on = ok(apply(s, { type: "diceOk", prompt: 1, take: "accept" }, DM));
  assert.equal(on.events[0].type, "diceAsked"); assert.equal(on.events[0].ask.rollKind, "damage");
  assert.deepEqual(on.events[0].ask.sofar.find((e) => e.type === "attack").outside, { from: "typed", by: "player" });
  // Use the game's dice instead: the roll is the game's, marked as the DM's take.
  s = start(); ok(answer(s, [20], KIM));
  const game_ = ok(apply(s, { type: "diceOk", prompt: 1, take: "game" }, DM));
  const atk = (game_.events[0].type === "diceAsked" ? game_.events[0].ask.sofar : game_.events).find((e) => e.type === "attack");
  assert.deepEqual(atk.outside, { took: "dm" });
  // The DM's own entry needs nobody's word.
  s = start();
  assert.deepEqual(ok(answer(s, [20], DM, "dm")).events[0].ask.sofar[0], { type: "diceAnswered", n: 1, id: "fighter", from: "dm", by: "dm" });
  assert.equal(s.pending.ask.rollKind, "damage");
});

test("a lapse is the host's alone: it takes the die the game set aside, or hands the question to the DM", () => {
  const HOST = { role: "dm", userId: "dm", host: true };
  const [s, twin] = pair();
  const off = ok(swing(twin));
  ok(swing(s));
  const lapsed = ok(apply(s, { type: "roll", prompt: 1, lapse: true }, HOST));
  assert.deepEqual(lapsed.events[0].ask.sofar[0], { type: "diceLapsed", n: 1, id: "fighter", how: "game" });      // the action went on to its next question, which quotes what came before
  const end = settle(s, lapsed, "take").r;
  assert.deepEqual(plain(end.events), off.events, "the game's roll, as at a table without outside dice");
  assert.deepEqual(end.events.find((e) => e.type === "attack").outside, { lapsed: "timeout" });
  assert.equal(game(s), game(twin));
  // `outsideLapse: 'dm'`: the question stays, put to the DM; the player is told the DM decides, and can no longer answer.
  const [t] = pair();
  ok(apply(t, { type: "setting", key: "outsideLapse", value: "dm" }, DM));
  ok(swing(t));
  const handed = ok(apply(t, { type: "roll", prompt: 1, lapse: true }, HOST));
  assert.deepEqual(handed.events, [{ type: "diceLapsed", n: 1, id: "fighter", how: "dm" }]);
  assert.equal(t.pending.n, 1); assert.equal(t.pending.ask.to, "dm");
  assert.deepEqual(viewPrompt(t, KIM), { n: 1, kind: "dice", roller: "fighter", label: "Longsword attack", dm: true });
  no(answer(t, [20], KIM), /The DM will decide this roll/);
  no(apply(t, { type: "roll", prompt: 1, lapse: true }, HOST), /the DM's to decide now/);
  ok(answer(t, [20], DM, "dm"));
});

// ---------- what each person is sent (Decision 6) ----------

test("the asked player gets the question; another player only that the table waits on that creature's dice; the DM everything but the die the game set aside", () => {
  const [s] = pair();
  const r = ok(swing(s));
  const mine = viewPrompt(s, KIM);
  assert.deepEqual(mine, { n: 1, kind: "dice", roller: "fighter", rollKind: "attack", label: "Longsword attack", bonus: mine.bonus, keep: null, crit: false, parts: [{ n: 1, sides: 20 }], against: "m1", sofar: [] });
  assert.deepEqual(viewPrompt(s, PAT), { waiting: true, on: "fighter" });
  assert.deepEqual(view(s, PAT).prompt, { waiting: true, on: "fighter" });
  assert.deepEqual(viewEvents(r.events, s, PAT), []);
  assert.deepEqual(viewEvents(r.events, s, KIM).map((e) => [e.type, e.n, e.ask.label]), [["diceAsked", 1, "Longsword attack"]]);
  const dm = viewPrompt(s, DM);
  assert.equal(dm.kind, "dice"); assert.deepEqual(dm.action, { type: "attack", actor: "fighter", target: "m1", attack: "longsword" });
  // The die the game set aside is in nothing that is kept or sent: not the question, the state, a view or an event. It is drawn again from the seed when the answer comes.
  const shadow = SHADOW[0], d20s = [];
  JSON.stringify([s.pending, r.events, viewPrompt(s, DM), viewPrompt(s, KIM)], (k, v) => { if (k === "value" || k === "nat" || k === "rolls" || k === "faces") d20s.push(v); return v; });
  assert.deepEqual(d20s, [], `no die is in the question (the game's was ${shadow})`);
  // After the answer the other player is sent the roll with its mark, as they are sent a party creature's rolls.
  ok(answer(s, [shadow === 20 ? 19 : 20], KIM));
  const done = ok(answer(s, s.pending.ask.parts.flatMap((p) => Array(p.n).fill(1)), KIM));
  const told = viewEvents(done.events, s, PAT);
  assert.deepEqual(told.find((e) => e.type === "attack").outside, { by: "player", from: "typed" });
  assert.deepEqual(told.find((e) => e.type === "damage").outside, { by: "player", from: "typed" });
  assert.deepEqual(told.find((e) => e.type === "diceAnswered"), { by: "player", from: "typed", id: "fighter", n: 2, type: "diceAnswered" });
  assert.ok(!JSON.stringify(viewEvents(s.timeline, s, PAT)).includes(`"value":${shadow},"sides":20`));
});

test("a question names nobody the party does not know of: the target and what came before go through the player's view", () => {
  const [s] = pair();
  ok(swing(s)); ok(answer(s, [20], KIM));
  // The goblin goes out of the party's knowledge while the damage question waits (the DM hides it): the question no longer names it, and what the action did to it is not told.
  s.entities.m1.hidden = true;
  const q = viewPrompt(s, KIM);
  assert.equal(q.against, undefined);
  assert.deepEqual(q.sofar.map((e) => e.type), ["diceAnswered"]);
  assert.ok(!JSON.stringify(q).includes("m1"));
  assert.deepEqual(viewPrompt(s, PAT), { waiting: true, on: "fighter" }, "the table still waits on the fighter's own roll, as everyone could see it began");
});

// ---------- the re-run cost (Risks) ----------

test("k questions in one action run it k + 1 times: measured, and reported", (t) => {
  // Scorching Ray from a level 5 slot at one goblin: six rays, each an attack roll and, on a hit, its damage. Every d20 is answered with a 20, so twelve questions.
  const make = (outside) => {
    const s = field({ outside, keep: ["fighter", "wizard", "m1"] });
    if (outside) ok(apply(s, { type: "diceFrom", actor: "wizard", kinds: KINDS }, DM));
    ok(apply(s, { type: "place", actor: "wizard", to: { q: -2, r: 0 } }, DM));
    s.entities.wizard.spells.push("scorching-ray");
    s.entities.wizard.slots = { ...s.entities.wizard.slots, 5: 1 }; s.entities.wizard.slotsMax = { ...s.entities.wizard.slotsMax, 5: 1 };
    fight(s); turnOf(s, "wizard");
    return s;
  };
  const cast = { type: "cast", actor: "wizard", spell: "scorching-ray", targets: Array(6).fill("m1"), slot: 5 };
  const time = (fn, n = 30) => { const t0 = performance.now(); for (let i = 0; i < n; i++) fn(); return (performance.now() - t0) / n; };
  let k = 0, runs = [];
  const base = time(() => { make(false); });
  const off = time(() => { ok(apply(make(false), cast, PAT)); }) - base;
  const on = time(() => {
    const s = make(true);
    k = 0; runs = [];
    let t0 = performance.now(), r = ok(apply(s, cast, PAT));
    runs.push(performance.now() - t0);
    while (s.pending) {
      k++;
      const q = s.pending.ask;
      t0 = performance.now();
      r = ok(answer(s, q.parts.flatMap((p) => Array(p.n).fill(p.sides === 20 ? 20 : 1)), PAT));
      runs.push(performance.now() - t0);
    }
    assert.equal(r.events.filter((e) => e.type === "attack" && e.crit).length, 6);
  }) - base;
  assert.equal(k, 12, "six attack rolls and six damage rolls, one question each");
  assert.equal(runs.length, k + 1);
  t.diagnostic(`re-run cost: one cast with k = ${k} dice questions took ${on.toFixed(2)} ms in all over ${k + 1} runs of the action (${(on / (k + 1)).toFixed(2)} ms a run on average; ${Math.max(...runs).toFixed(2)} ms for the longest run of the last, warm pass), against ${off.toFixed(2)} ms for the same cast with the game's dice`);
  assert.ok(on < 600, "twelve questions in one action cost well under a second of engine time in all");
});
