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
  // A creature of the DM's that the party sees: the wait alone.
  assert.deepEqual(changed((t) => { const foe = Object.values(t.entities).find((e) => e.side === "foe"); Object.assign(foe, { hidden: false }); t.settings.sight = "rooms"; t.pending.ask = { ...t.pending.ask, reactor: foe.id, trigger: "hit" }; }), { waiting: true });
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
