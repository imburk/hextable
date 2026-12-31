// #2371: one tap of the tracker's "Damage ticked" or "Heal ticked" is one `harm` or `mend` with `who: [ids]`, so the DM's one Undo takes all of it back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { viewEvents, viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const KIM = { role: "player", userId: "kim" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const game = (s) => JSON.stringify({ ...s, timeline: null });

function table() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["fighter", "wizard", "cleric", "m1"].includes(id)) delete s.entities[id];
  s.settings.autoEngage = false;
  for (const [user, id, ctx] of [["kim", "fighter", KIM], ["pat", "cleric", PAT]]) ok(apply(s, { type: "claim", entity: id, user, userName: user }, ctx));
  for (const [id, q, r] of [["fighter", 0, 0], ["cleric", -2, 0], ["wizard", -4, 0], ["m1", 3, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 200;
  return s;
}
const hps = (s, ids) => ids.map((id) => s.entities[id].hp);
const ALL = ["fighter", "cleric", "wizard", "m1"];

test("harm and mend take a list, are one step, and give what one action a creature gives", () => {
  const one = table(), each = table();
  const history = createHistory(), was = mark(one), before = game(one);
  const action = { type: "harm", who: ALL, amount: 11 };
  const r = ok(apply(one, action, DM));
  history.record(was, one, describeStep(action, r.events, was, one));
  const singles = ALL.flatMap((actor) => ok(apply(each, { type: "harm", actor, amount: 11 }, DM)).events);
  assert.deepEqual(r.events, singles);
  assert.equal(game(one), game(each));
  for (const viewer of [KIM, PAT]) assert.deepEqual(viewEvents(r.events, one, viewer), viewEvents(singles, each, viewer));
  assert.deepEqual(hps(one, ALL), [189, 189, 189, 189]);
  assert.ok(history.undo(one), "one step");
  assert.deepEqual(hps(one, ALL), [200, 200, 200, 200]);
  assert.equal(history.undo(one), null, "and only one");
  assert.equal(before.includes('"hp":189'), false);
  ok(apply(one, { type: "harm", who: ALL, amount: 30 }, DM));
  ok(apply(one, { type: "mend", who: ["fighter", "m1"], amount: 10 }, DM));
  assert.deepEqual(hps(one, ALL), [180, 170, 170, 180]);
});

test("a list is checked for all before anything changes", () => {
  const s = table();
  s.entities.wizard.hp = 0; s.entities.wizard.dead = true;
  const before = game(s);
  for (const [a, why] of [
    [{ type: "harm", who: ["fighter", "wizard"], amount: 5 }, /is dead/],
    [{ type: "mend", who: ["fighter", "wizard"], amount: 5 }, /does not bring back the dead/],
    [{ type: "harm", who: ["fighter", "nothing"], amount: 5 }, /No such creature/],
    [{ type: "harm", who: ["fighter", "fighter"], amount: 5 }, /different creatures/],
    [{ type: "harm", who: [], amount: 5 }, /different creatures/],
    [{ type: "harm", actor: "m1", who: ["fighter"], amount: 5 }, /without `actor`/],
    [{ type: "harm", who: ["fighter", "m1"], amount: 0 }, /whole number/],
    [{ type: "mend", who: ["fighter"], amount: 5, revive: "yes" }, /true or false/],
  ]) {
    const r = apply(s, a, DM);
    assert.equal(r.ok, false, JSON.stringify(a));
    assert.match(r.error, why);
    assert.equal(game(s), before);
  }
  assert.match(apply(s, { type: "harm", who: ["fighter"], amount: 5 }, KIM).error, /Only the DM/);
});

test("`revive` raises the dead in the same action that heals the living, and not onto a creature standing on the body", () => {
  const s = table();
  s.entities.wizard.hp = 0; s.entities.wizard.dead = true;
  s.entities.fighter.hp = 100;
  const history = createHistory(), was = mark(s), action = { type: "mend", who: ["wizard", "fighter"], amount: 500, revive: true };
  const r = ok(apply(s, action, DM));
  history.record(was, s, describeStep(action, r.events, was, s));
  assert.deepEqual([s.entities.wizard.dead, s.entities.wizard.hp, s.entities.fighter.hp], [false, 200, 200]);
  history.undo(s);
  assert.deepEqual([s.entities.wizard.dead, s.entities.wizard.hp, s.entities.fighter.hp], [true, 0, 100]);
  s.entities.m1.pos = { ...s.entities.wizard.pos };
  const before = game(s);
  assert.match(apply(s, { type: "mend", who: ["fighter", "wizard"], amount: 5, revive: true }, DM).error, /stands where/);
  assert.equal(game(s), before);
});

// The cleric (Pat's) holds Shield of Faith on the fighter and has Heroic Inspiration: a hit on several that makes it fail its Concentration save stops to ask Pat about a reroll.
// (A roll inside the DM's own action is on the game's dice, so no question for outside dice can arise here yet: outside-dice.md, stages O1b and O1c.)
function concentrating() {
  const s = table();
  ok(apply(s, { type: "cast", actor: "cleric", spell: "shield-of-faith", target: "fighter" }, PAT));
  assert.ok(s.effects.some((f) => f.conc), "Shield of Faith is up");
  s.entities.cleric.inspired = true;
  return s;
}
const HIT = 36;      // DC 18: the game's die fails it (asserted by the question below)

test("a question in the middle of several: nothing is changed until it is answered, each is hit once, and it replays", () => {
  const run = () => {
    const s = concentrating(), history = createHistory();
    const step = (action, ctx) => { const was = mark(s), r = ok(apply(s, action, ctx)); history.record(was, s, describeStep(action, r.events, was, s)); return r; };
    const asked = step({ type: "harm", who: ["fighter", "cleric", "wizard"], amount: HIT }, DM);
    assert.deepEqual(asked.events.map((e) => e.type), ["reactionAsked"]);
    assert.deepEqual(hps(s, ["fighter", "cleric", "wizard"]), [200, 200, 200]);
    assert.equal(s.pending.ask.reactor, "cleric");
    assert.equal(s.pending.ask.of, "cleric");
    assert.equal(viewPrompt(s, PAT).of, undefined);
    assert.deepEqual(viewPrompt(s, KIM), { waiting: true, who: "cleric" });
    assert.match(apply(s, { type: "release", entity: "cleric" }, PAT).error, /waiting question/);
    const done = step({ type: "react", prompt: s.pending.n, take: null }, PAT);
    assert.equal(s.pending, undefined);
    assert.deepEqual(hps(s, ["fighter", "cleric", "wizard"]), [164, 164, 164]);
    assert.equal(done.events.filter((e) => e.type === "damage").length, 3);
    return { s, history };
  };
  const a = run(), b = run();
  assert.equal(game(a.s), game(b.s));
  a.history.undo(a.s);                      // goes back past the question, to before the tap
  assert.equal(a.s.pending, undefined);
  assert.deepEqual(hps(a.s, ["fighter", "cleric", "wizard"]), [200, 200, 200]);
});

test("a hidden creature named beside them changes nothing a player is told of the waiting question", () => {
  const s = concentrating();
  s.entities.m1.hidden = true;
  ok(apply(s, { type: "harm", who: ["m1", "cleric"], amount: HIT }, DM));
  const t = concentrating();
  t.entities.m1.hidden = true;
  ok(apply(t, { type: "harm", actor: "cleric", amount: HIT }, DM));
  assert.ok(s.pending && t.pending);
  assert.deepEqual(viewPrompt(s, KIM), { waiting: true, who: "cleric" });
  assert.deepEqual(viewPrompt(s, KIM), viewPrompt(t, KIM), "as with `actor`");
});

test("the step's line names those hit, or counts them past three; a player's names and counts only those they may know of", () => {
  const line = (action, hide = []) => {
    const s = table();
    for (const id of hide) s.entities[id].hidden = true;
    const was = mark(s), r = ok(apply(s, action, DM));
    return { ...describeStep(action, r.events, was, s), names: (ids) => ids.map((id) => s.entities[id].name) };
  };
  const two = line({ type: "harm", who: ["fighter", "cleric"], amount: 5 }), [f, c] = two.names(["fighter", "cleric"]);
  assert.equal(two.label, `${f} and ${c} took damage`);
  assert.equal(two.shown, `${f} and ${c} took damage`);
  assert.equal(line({ type: "mend", who: ["fighter", "cleric"], amount: 5 }).label, `${f} and ${c} were healed`);
  assert.equal(line({ type: "harm", who: ALL, amount: 5 }).label, "4 creatures took damage");
  const hid = line({ type: "harm", who: ALL, amount: 5 }, ["m1"]);
  assert.equal(hid.label, "4 creatures took damage", "the DM's line has all of them");
  assert.equal(hid.shown, line({ type: "harm", who: ["fighter", "cleric", "wizard"], amount: 5 }).shown, "a player's is as if the hidden one were not named");
  const one = line({ type: "harm", who: ["m1", "fighter"], amount: 5 }, ["m1"]);
  assert.equal(one.shown, `${f} took damage`);
  assert.equal(line({ type: "mend", who: ["m1", "fighter"], amount: 5 }, ["m1"]).shown, `${f} was healed`);
  assert.equal(line({ type: "harm", who: ["m1"], amount: 5 }, ["m1"]).shown, null);
  assert.equal(line({ type: "harm", actor: "fighter", amount: 5 }).label, `${f} took damage`, "one, as before");
});
