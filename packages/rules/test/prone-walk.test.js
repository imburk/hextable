// #2098 (KT54 small thing 3): outside a fight a Prone creature that walks stands up first (no movement is counted there to pay for it); it used to walk about with the Prone badge
// until the start of its turn in the next fight, attacked with Advantage meanwhile. In a fight nothing changes: it stands by `stand`, or at the start of its turn.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { inFight } from "../src/engine.js";
import { newMap } from "../src/map.js";
import * as H from "../src/hex.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
const FLOOR = H.range({ q: 0, r: 0 }, 8).map(H.col);
// Pat's fighter at 0,0, Prone, on a stone floor with no foes; the rest of the party out of the way.
function scene() {
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: Object.fromEntries(FLOOR.map((k) => [k, { t: "stone" }])) }] }) });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  for (const [id, q, r] of [["rogue", -3, 0], ["cleric", -3, -1], ["wizard", -4, 0]]) must(s, { type: "place", actor: id, to: { q, r } });
  must(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  s.entities.fighter.cond.prone = {};
  return s;
}
const stoodFirst = (events, id) => {
  const stood = events.findIndex((e) => e.type === "stood" && e.id === id), moved = events.findIndex((e) => e.type === "moved" && e.id === id);
  assert.ok(stood >= 0 && moved >= 0 && stood < moved, `${id} stands before it moves`);
};

test("outside a fight a Prone creature that walks stands up first", () => {
  const s = scene();
  const r = must(s, { type: "move", actor: "fighter", to: { q: 2, r: 0 } }, PAT);
  assert.equal(s.entities.fighter.cond.prone, undefined);
  assert.equal(s.entities.fighter.pos.q, 2);
  stoodFirst(r.events, "fighter");
  assert.equal(r.events.filter((e) => e.type === "stood").length, 1);
});

test("a Prone follower that comes after its leader stands up too", () => {
  const s = scene();
  delete s.entities.fighter.cond.prone;
  must(s, { type: "place", actor: "rogue", to: { q: -1, r: 0 } });
  must(s, { type: "follow", actor: "rogue", leader: "fighter" });
  s.entities.rogue.cond.prone = {};
  const r = must(s, { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, PAT);
  assert.equal(s.entities.rogue.cond.prone, undefined);
  stoodFirst(r.events, "rogue");
});

test("a move that is refused leaves it Prone", () => {
  const s = scene();
  const before = JSON.stringify(s);
  assert.equal(apply(s, { type: "move", actor: "fighter", to: { q: 40, r: 0 } }, PAT).ok, false);
  assert.equal(JSON.stringify(s), before);
});

test("in a fight walking does not stand it up", () => {
  const s = scene();
  s.entities.fighter.cond = {};
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 } });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  for (let i = 0; i < 8 && s.encounter.order[s.encounter.turn].id !== "fighter"; i++) must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id });
  assert.ok(inFight(s, "fighter"));
  s.entities.fighter.cond.prone = {};
  const r = must(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT);
  assert.ok(s.entities.fighter.cond.prone);
  assert.ok(!r.events.some((e) => e.type === "stood"));
});
