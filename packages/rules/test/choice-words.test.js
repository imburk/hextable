// The words around a choice after a roll (#2338; docs/specs/prompts.md, "Build notes: the words around a choice"): whom the others are told is choosing, and who is told that a time ran out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents, viewPrompt } from "../src/view-events.js";

const DM = { role: "dm" }, HOST = { role: "dm", userId: "server", host: true };
const PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
// Pat's fighter and Sam's rogue fail a save the DM calls for, each with Heroic Inspiration: two questions, one after the other.
function asked(who = "fighter", more = {}) {
  const s = newGame(5);
  Object.assign(s.entities.fighter, { inspired: true, owner: "pat", ownerName: "Pat" });
  Object.assign(s.entities.rogue, { inspired: true, owner: "sam", ownerName: "Sam" });
  const res = apply(s, { type: "save", who, ability: "dex", dc: 40, ...more }, DM);
  assert.ok(res.ok, res.error);
  assert.ok(s.pending);
  return { s, res };
}

test("the others are told who is choosing only for a player's creature of the party, at no check and no secret save", () => {
  const { s } = asked();
  assert.deepEqual(viewPrompt(s, SAM), { waiting: true, who: "fighter" });
  const changed = (f) => { const t = structuredClone(s); f(t); return viewPrompt(t, SAM); };
  assert.deepEqual(changed((t) => { delete t.entities.fighter.owner; }), { waiting: true }, "a hero nobody has claimed is the DM's");
  assert.deepEqual(changed((t) => { t.pending.ask.roll = "check"; }), { waiting: true });
  assert.deepEqual(changed((t) => { t.pending.action.secret = true; }), { waiting: true });
  // A creature of the DM's that the party sees, even one a player holds (a dominated foe): the wait alone.
  assert.deepEqual(changed((t) => { const foe = Object.values(t.entities).find((e) => e.side === "foe"); Object.assign(foe, { hidden: false, owner: 'pat' }); t.settings.sight = "rooms"; t.pending.ask = { ...t.pending.ask, reactor: foe.id, trigger: "hit" }; }), { waiting: true });
});

test("a secret save's card gives the others the plain words", () => {
  const { s } = asked("fighter", { secret: true });
  assert.deepEqual(viewPrompt(s, SAM), { waiting: true });
});

test("a time that ran out is told to the player asked and the DM alone, and is said when the next question follows at once", () => {
  const { s } = asked(["fighter", "rogue"]);
  const res = apply(s, { type: "react", prompt: s.pending.n, lapse: true }, HOST);
  assert.ok(res.ok, res.error);
  assert.equal(s.pending?.ask.reactor, "rogue", "the second question waits");
  assert.deepEqual(res.events.map((e) => e.type), ["reactionAnswered", "reactionAsked"]);
  const line = { type: "reactionAnswered", id: "fighter", by: "clock", trigger: "reroll" };
  assert.deepEqual(viewEvents(res.events, s, PAT), [line]);
  assert.ok(!viewEvents(res.events, s, SAM).some((e) => e.type === "reactionAnswered"), "the other player is not told");
  assert.ok(viewEvents(s.timeline, s, PAT).some((e) => e.type === "reactionAnswered" && e.by === "clock"), "and reads it back in the log");
  assert.ok(viewEvents(res.events, s, DM).some((e) => e.type === "reactionAnswered" && e.by === "clock"));
});

test("an answer given in time is nobody's news but the DM's", () => {
  const { s } = asked();
  const res = apply(s, { type: "react", prompt: s.pending.n, take: null }, PAT);
  assert.ok(res.ok, res.error);
  assert.ok(!viewEvents(res.events, s, PAT).some((e) => e.type === "reactionAnswered"));
});

// Pat's fighter swings at a goblin it stands beside, in a fight, with Heroic Inspiration; `ac` is the goblin's. A d20 that is no 1, so that Armor Class 1 is hit.
function swung(ac, more = () => {}) {
  for (let seed = 1; seed < 60; seed++) {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) if (!["fighter", "m1"].includes(id)) delete s.entities[id];
    for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
    s.settings.autoEngage = false;
    Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat", pos: { q: 0, r: 0, z: 0 } });
    Object.assign(s.entities.m1, { pos: { q: 1, r: 0, z: 0 }, ac, hp: 500, maxHp: 500 });
    const must = (a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
    must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
    for (let i = 0; i < 20 && s.encounter.order[s.encounter.turn].id !== "fighter"; i++) must({ type: "endTurn", actor: s.encounter.order[s.encounter.turn].id });
    must({ type: "inspire", actor: "fighter", on: true });
    more(s, must);
    const res = must({ type: "attack", actor: "fighter", target: "m1", attack: "longsword" }, PAT);
    if (s.pending?.ask.roll === "attack" && s.pending.ask.rolled > 1 && s.pending.ask.rolled < 20) return { s, res, must };
  }
  throw new Error("no seed asked about an ordinary d20");
}

test("an attack's card carries whom it is at and whether it hits, for a target the party knows of", () => {
  for (const [ac, hit] of [[1, true], [40, false]]) {
    const q = viewPrompt(swung(ac).s, PAT);
    assert.deepEqual([q.target, q.hit, q.attack], ["m1", hit, "Longsword"]);
  }
});

test("an attack's card says nothing of a target the party does not know of, nor the weapon beside it (#2343)", () => {
  const { s } = swung(1);
  Object.assign(s.entities.m1, { hidden: true });
  const q = viewPrompt(s, PAT);
  assert.ok(q.rolled, "the card is still asked");
  assert.deepEqual([q.target, q.hit, q.attack], [undefined, undefined, undefined]);
  assert.ok(!JSON.stringify(q).includes("m1"));
  assert.deepEqual(viewPrompt(s, SAM), { waiting: true, who: "fighter" }, "the others are told no more than before");
});

test("a lapsed reroll that leads straight to a question for dice still says the time ran out", () => {
  const { s } = swung(1, (g, must) => {
    must({ type: "setting", key: "outsideDice", value: "players" });
    must({ type: "diceFrom", actor: "fighter", kinds: ["damage"] });
  });
  const res = apply(s, { type: "react", prompt: s.pending.n, lapse: true }, HOST);
  assert.ok(res.ok, res.error);
  assert.equal(s.pending?.ask.kind, "dice", "the damage dice are asked for at once");
  assert.deepEqual(res.events.map((e) => e.type), ["reactionAnswered", "diceAsked"]);
  assert.deepEqual(viewEvents(res.events, s, PAT).filter((e) => e.type === "reactionAnswered"), [{ type: "reactionAnswered", id: "fighter", by: "clock", trigger: "reroll" }]);
  assert.ok(!viewEvents(res.events, s, SAM).some((e) => e.type === "reactionAnswered"));
});
