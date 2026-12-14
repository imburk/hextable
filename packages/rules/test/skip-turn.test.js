// #1770: the DM's Skip turn (`endTurn` with `skip: true` on a creature a player plays) leaves a `skipped` event: who, and the round. The log says "The DM skipped X's turn".
// Not told: a turn the DM plays for its own creature, a turn the stand-in plays for a creature set aside, a companion on free orders ending its turn. Players are told by the name
// the party knows the creature by, and nothing of a creature it does not know of.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function fight() {
  const s = newGame(1);
  for (const id of ["wizard", "fighter", "cleric", "rogue"]) { s.entities[id].owner = "pat"; s.entities[id].ownerName = "Pat"; }
  ok(apply(s, { type: "startEncounter", center: s.entities.fighter.pos, radius: 30 }, DM));
  return s;
}
const until = (s, pick) => { for (let i = 0; i < 40 && !pick(s.entities[current(s)]); i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.ok(pick(s.entities[current(s)])); return current(s); };

test("the DM ending a player's turn says it was skipped; the player ending it, or the DM a foe's, does not", () => {
  const s = fight();
  const mine = until(s, (e) => e.owner === "pat");
  assert.equal(ok(apply(structuredClone(s), { type: "endTurn", actor: mine }, DM)).events.some((e) => e.type === "skipped"), false, "the DM's screen ending a turn it plays is no skip: only the Skip button says `skip`");
  const r = ok(apply(s, { type: "endTurn", actor: mine, skip: true }, DM));
  assert.deepEqual(r.events.filter((e) => e.type === "skipped"), [{ type: "skipped", id: mine, round: s.encounter.round }]);
  assert.ok(r.events.findIndex((e) => e.type === "skipped") < r.events.findIndex((e) => e.type === "turn"), "said before the next turn begins");
  const foe = until(s, (e) => e.side !== "party");
  assert.equal(ok(apply(s, { type: "endTurn", actor: foe, skip: true }, DM)).events.some((e) => e.type === "skipped"), false);
  const again = until(s, (e) => e.owner === "pat");
  assert.equal(ok(apply(s, { type: "endTurn", actor: again, skip: true }, PAT)).events.some((e) => e.type === "skipped"), false, "its own player ending it is no skip");
});

test("a turn the stand-in plays is not a skip", () => {
  const s = fight();
  const id = until(s, (e) => e.owner === "pat");
  s.entities[id].away = { how: "standIn" };
  assert.equal(ok(apply(s, { type: "endTurn", actor: id, skip: true }, DM)).events.some((e) => e.type === "skipped"), false);
});

test("a skip is told to a player by the name the party knows, and nothing is said of a creature it does not know of", () => {
  const s = fight();
  const id = until(s, (e) => e.owner === "pat");
  const ev = ok(apply(s, { type: "endTurn", actor: id, skip: true }, DM)).events;
  const told = viewEvents(ev, s, PAT).filter((e) => e.type === "skipped");
  assert.deepEqual(told, [{ type: "skipped", id, round: s.encounter.round }]);
  const foe = Object.values(s.entities).find((e) => e.side !== "party");
  const forced = [{ type: "skipped", id: foe.id, round: 1 }];
  assert.equal(viewEvents(forced, s, PAT).some((e) => e.type === "skipped"), true, "a foe the party sees is named as its turn is");
  s.entities[foe.id].hidden = true;
  assert.equal(viewEvents(forced, s, PAT).some((e) => e.type === "skipped"), false, "a creature the party does not know of is not named");
  assert.equal(viewEvents(forced, s, DM).length, 1, "the DM is told");
});
