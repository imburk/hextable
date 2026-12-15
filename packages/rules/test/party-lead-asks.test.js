// #1811: a player leads only those who agreed. Their own characters and companions fall in behind them, those already following them stay,
// and every other party member who could have followed is left as they are and named in one `followAsked` event. The DM's lead is unchanged.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const field = () => newMap({ id: "field", name: "Open field", starts: [{ q: 0, r: 0 }],
  levels: [{ id: "ground", name: "Ground", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 14).map((h) => [H.col(h), { t: "stone" }])) }] });
const PLACES = { fighter: [0, 0], rogue: [-1, 0], cleric: [-2, 1], wizard: [-2, 0] };

// Pat plays the fighter; the rogue is nobody's (the DM's); the cleric is Sam's; the wizard is nobody's.
function game() {
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "claim", entity: "cleric", user: "sam", userName: "Sam" }, SAM));
  for (const [id, [q, r]] of Object.entries(PLACES)) s.entities[id].pos = { q, r, z: 0 };
  return s;
}
const follows = (s) => Object.fromEntries(["fighter", "rogue", "cleric", "wizard"].map((id) => [id, s.entities[id].follow ?? null]));

test("a player's lead takes their own characters and asks the others, who are left as they are", () => {
  const s = game();
  s.entities.rogue.owner = "pat";                                       // a second hero of Pat's
  const mine = (id) => JSON.stringify([s.entities[id].follow, s.entities[id].march, s.entities[id].pos]);
  const [c, w] = [mine("cleric"), mine("wizard")];
  const r = ok(apply(s, { type: "partyFollow", leader: "fighter" }, PAT));
  assert.deepEqual(follows(s), { fighter: null, rogue: "fighter", cleric: null, wizard: null });
  assert.deepEqual(r.events.filter((e) => e.type === "follow"), [{ type: "follow", id: "rogue", leader: "fighter" }]);
  assert.deepEqual(r.events.filter((e) => e.type === "followAsked"), [{ type: "followAsked", leader: "fighter", ids: ["cleric", "wizard"] }]);
  assert.equal(mine("cleric"), c, "an asked hero keeps their follow, march and place");
  assert.equal(mine("wizard"), w);
  assert.equal(s.entities.cleric.formation, undefined);
  assert.deepEqual(Object.keys(s.entities.fighter.formation.slots), ["rogue"], "the formation is the one of those who fell in");
});

test("a companion of the leader's player falls in, as their own heroes do", () => {
  const s = game();
  const pet = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 } }, DM)).events[0].id;
  ok(apply(s, { type: "bond", actor: pet, to: "fighter", kind: "pet" }, DM));
  assert.equal(s.entities[pet].side, "party");
  const r = ok(apply(s, { type: "partyFollow", leader: "fighter" }, PAT));
  assert.equal(s.entities[pet].follow, "fighter");
  assert.deepEqual(r.events.find((e) => e.type === "followAsked").ids, ["rogue", "cleric", "wizard"]);
  // Another player's companion is asked, not taken.
  const s2 = game(), pet2 = ok(apply(s2, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 } }, DM)).events[0].id;
  ok(apply(s2, { type: "bond", actor: pet2, to: "cleric", kind: "pet" }, DM));
  ok(apply(s2, { type: "partyFollow", leader: "fighter" }, PAT));
  assert.equal(s2.entities[pet2].follow, undefined);
});

test("those already following the leader stay, and are not asked again", () => {
  const s = game();
  ok(apply(s, { type: "follow", actor: "cleric", leader: "fighter" }, SAM));          // Sam agreed already
  const r = ok(apply(s, { type: "partyFollow", leader: "fighter" }, PAT));
  assert.deepEqual(follows(s), { fighter: null, rogue: null, cleric: "fighter", wizard: null });
  assert.deepEqual(r.events.find((e) => e.type === "followAsked").ids, ["rogue", "wizard"]);
  assert.equal(r.events.some((e) => e.type === "follow"), false, "nobody new fell in");
  // Everyone has agreed or follows: nobody is asked, nothing is left out.
  s.entities.rogue.owner = "pat"; s.entities.wizard.owner = "pat";
  const r2 = ok(apply(s, { type: "partyFollow", leader: "fighter" }, PAT));
  assert.equal(r2.events.some((e) => e.type === "followAsked"), false);
  assert.deepEqual(follows(s), { fighter: null, rogue: "fighter", cleric: "fighter", wizard: "fighter" });
});

test("nobody falls in and somebody is asked: not a refusal; a leader who followed another stops", () => {
  const s = game();
  ok(apply(s, { type: "follow", actor: "fighter", leader: "rogue" }, PAT));
  const r = ok(apply(s, { type: "partyFollow", leader: "fighter" }, PAT));
  assert.equal(s.entities.fighter.follow, undefined, "the leader stopped following");
  assert.deepEqual(r.events.filter((e) => e.type === "followAsked"), [{ type: "followAsked", leader: "fighter", ids: ["rogue", "cleric", "wizard"] }]);
  assert.deepEqual(follows(s), { fighter: null, rogue: null, cleric: null, wizard: null });
  assert.equal(s.entities.fighter.formation, undefined, "no formation for nobody");
  // Asking again is the same: asking is not a state.
  ok(apply(s, { type: "partyFollow", leader: "fighter" }, PAT));
});

test("a fight, a stranger's character and a party of one are refused as before", () => {
  const s = game();
  assert.match(apply(s, { type: "partyFollow", leader: "rogue" }, PAT).error, /isn't yours to control/);
  assert.match(apply(s, { type: "partyFollow", leader: "fighter", shape: "blob" }, PAT).error, /No such formation/);
  const lone = game();
  for (const id of ["rogue", "cleric", "wizard"]) ok(apply(lone, { type: "remove", actor: id }, DM));
  assert.match(apply(lone, { type: "partyFollow", leader: "fighter" }, PAT).error, /nobody to follow/);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 } }, DM));
  const before = JSON.stringify(s);
  assert.match(apply(s, { type: "partyFollow", leader: "fighter" }, PAT).error, /middle of a fight/);
  assert.equal(JSON.stringify(s), before);
});

test("the DM's lead is unchanged: everyone falls in, nobody is asked", () => {
  const s = game();
  const r = ok(apply(s, { type: "partyFollow", leader: "fighter" }, DM));
  assert.deepEqual(follows(s), { fighter: null, rogue: "fighter", cleric: "fighter", wizard: "fighter" });
  assert.equal(r.events.some((e) => e.type === "followAsked"), false);
  const t = game();
  ok(apply(t, { type: "partyFollow", leader: "rogue" }, DM));                       // the DM may lead with a hero nobody plays
  assert.deepEqual(follows(t), { fighter: "rogue", rogue: null, cleric: "rogue", wizard: "rogue" });
});

test("the event reaches every player, and the log says who was asked", () => {
  const s = game();
  const before = mark(s), h = createHistory();
  const act = { type: "partyFollow", leader: "fighter" };
  const r = ok(apply(s, act, PAT));
  for (const who of [DM, PAT, SAM]) assert.deepEqual(viewEvents(r.events, s, who).filter((e) => e.type === "followAsked"), [{ type: "followAsked", leader: "fighter", ids: ["rogue", "cleric", "wizard"] }]);
  const named = (id) => s.entities[id].name;
  h.record(before, s, describeStep(act, r.events, before, s));
  assert.deepEqual(h.list(), [`${named("fighter")} asked ${named("rogue")}, ${named("cleric")} and ${named("wizard")} to follow`]);
  assert.equal(view(s, SAM).entities.rogue.follow, undefined);
});

test("an asked hero's own player answers with follow, and the lead then holds", () => {
  const s = game();
  ok(apply(s, { type: "partyFollow", leader: "fighter" }, PAT));
  ok(apply(s, { type: "follow", actor: "cleric", leader: "fighter" }, SAM));
  assert.match(apply(s, { type: "follow", actor: "wizard", leader: "fighter" }, SAM).error, /isn't yours to control/);
  ok(apply(s, { type: "follow", actor: "wizard", leader: "fighter" }, DM));       // the DM answers for a hero nobody plays
  assert.deepEqual(follows(s), { fighter: null, rogue: null, cleric: "fighter", wizard: "fighter" });
});

test("a mount of the leader's player that carries another player's hero stays with its rider", () => {
  const s = game();
  const pony = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 } }, DM)).events[0].id;
  ok(apply(s, { type: "bond", actor: pony, to: "fighter", kind: "pet" }, DM));
  const rides = (id) => { s.entities[id].riding = { on: pony, controlled: true, size: "small" }; s.entities[pony].rider = id; };
  rides("cleric");                                                      // Sam's hero rides Pat's pony
  ok(apply(s, { type: "partyFollow", leader: "fighter" }, PAT));
  assert.equal(s.entities[pony].follow ?? null, null, "Sam was not asked, so the pony stays");
});
