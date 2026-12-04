// An open Short Rest (#1238): the DM calls it with `open: true`; while it is open a player spends their own hero's Hit Point Dice one at a time (`spendHitDie`),
// and it closes on `closeRest`, a fight, a Long Rest, time passing, or another Short Rest.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { playerView } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const P = { role: "player", userId: "u1" };
const Q = { role: "player", userId: "u2" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (r, re) => { assert.equal(r.ok, false, "was refused"); if (re) assert.match(r.error, re); return r; };

function game() {
  const s = newGame(5);
  Object.assign(s.entities.fighter, { owner: "u1", ownerName: "Pat", hd: 3, hp: 3 });
  Object.assign(s.entities.rogue, { owner: "u2", ownerName: "Sam" });
  return s;
}

test("a Short Rest without `open` is as it was: nothing stays open, and a player cannot spend", () => {
  const s = game();
  ok(apply(s, { type: "shortRest" }, DM));
  assert.equal(s.restOpen, undefined);
  bad(apply(s, { type: "spendHitDie", id: "fighter" }, P), /No rest is open/);
});

test("`open: true` keeps the rest open for the party who rested and are up", () => {
  const s = game();
  s.entities.cleric.hp = 0;
  const r = ok(apply(s, { type: "shortRest", open: true }, DM));
  assert.deepEqual(s.restOpen.ids.sort(), ["fighter", "rogue", "wizard"].sort(), "the cleric at 0 Hit Points is not named");
  assert.ok(r.events.some((e) => e.type === "rest" && e.short));
  bad(apply(s, { type: "shortRest", open: "yes" }, DM));
  assert.equal(s.clock, game().clock + 60, "one hour, once");
});

test("a rejected open Short Rest leaves nothing open", () => {
  const s = game();
  bad(apply(s, { type: "shortRest", open: true, spend: { fighter: 9 } }, DM), /Hit Point Dice left/);
  assert.equal(s.restOpen, undefined);
  bad(apply(s, { type: "shortRest", open: true }, P), /Only the DM/);
  assert.equal(s.restOpen, undefined);
});

test("a player spends one die at a time on their own hero: the roll, the heal and the count", () => {
  const s = game();
  ok(apply(s, { type: "shortRest", open: true }, DM));
  const f = s.entities.fighter, hp = f.hp;
  const r = ok(apply(s, { type: "spendHitDie", id: "fighter" }, P));
  assert.equal(f.hd, 2, "one die spent, not more");
  const h = r.events.find((e) => e.type === "heal");
  assert.ok(h && h.target === "fighter" && h.by === "fighter" && f.hp > hp && f.hp === hp + h.amount, JSON.stringify(h));
  assert.equal(r.events.filter((e) => e.type === "heal").length, 1);
  ok(apply(s, { type: "spendHitDie", id: "fighter" }, DM));
  assert.equal(f.hd, 1, "the DM may spend for a hero too");
  assert.deepEqual(s.restOpen.ids.includes("fighter"), true, "the rest stays open while dice are left");
});

test("it is the same die and heal as the DM's `spend`", () => {
  const a = game(), b = game();
  ok(apply(a, { type: "shortRest", open: true }, DM));
  ok(apply(a, { type: "spendHitDie", id: "fighter" }, P));
  ok(apply(b, { type: "shortRest", spend: { fighter: 1 } }, DM));
  assert.equal(a.entities.fighter.hp, b.entities.fighter.hp);
  assert.equal(a.entities.fighter.hd, b.entities.fighter.hd);
});

test("refused: another player's hero, no dice left, 0 Hit Points, no rest open, a creature not named", () => {
  const s = game();
  bad(apply(s, { type: "spendHitDie", id: "fighter" }, P), /No rest is open/);
  ok(apply(s, { type: "shortRest", open: true }, DM));
  const before = structuredClone(s);
  bad(apply(s, { type: "spendHitDie", id: "rogue" }, P), /isn't yours/);
  bad(apply(s, { type: "spendHitDie", id: "nobody" }, P), /No such creature/);
  bad(apply(s, { type: "spendHitDie", id: ["fighter"] }, P));
  bad(apply(s, { type: "spendHitDie" }, P));
  s.entities.rogue.hd = 0;
  bad(apply(s, { type: "spendHitDie", id: "rogue" }, Q), /0 Hit Point Dice left/);
  s.entities.rogue.hd = 1;
  s.entities.rogue.hp = 0;
  bad(apply(s, { type: "spendHitDie", id: "rogue" }, Q), /0 Hit Points/);
  s.entities.rogue.hp = 10;
  s.entities.m1.hd = 2;                                                    // a foe is not one that rested
  bad(apply(s, { type: "spendHitDie", id: "m1" }, DM), /isn't resting/);
  bad(apply(s, { type: "spendHitDie", id: "m1" }, P), /No such creature|isn't yours/);
  assert.equal(s.entities.fighter.hd, before.entities.fighter.hd);
  ok(apply(s, { type: "spendHitDie", id: "fighter" }, P));
  ok(apply(s, { type: "spendHitDie", id: "fighter" }, P));
  ok(apply(s, { type: "spendHitDie", id: "fighter" }, P));
  bad(apply(s, { type: "spendHitDie", id: "fighter" }, P), /0 Hit Point Dice left/);
});

test("a refused spend changes nothing, the dice included", () => {
  const s = game();
  ok(apply(s, { type: "shortRest", open: true }, DM));
  const was = JSON.stringify(s);
  bad(apply(s, { type: "spendHitDie", id: "rogue" }, P));
  assert.equal(JSON.stringify(s), was);
});

test("it closes on closeRest (the DM's), a fight, a Long Rest, time passing and another Short Rest", () => {
  const open = () => { const s = game(); ok(apply(s, { type: "shortRest", open: true }, DM)); return s; };
  let s = open();
  bad(apply(s, { type: "closeRest" }, P), /Only the DM/);
  ok(apply(s, { type: "closeRest" }, DM));
  assert.equal(s.restOpen, undefined);
  bad(apply(s, { type: "closeRest" }, DM), /No rest is open/);
  bad(apply(s, { type: "spendHitDie", id: "fighter" }, P), /No rest is open/);
  s = open(); ok(apply(s, { type: "startEncounter", center: { q: -7, r: 2 }, radius: 3 }, DM));
  assert.equal(s.restOpen, undefined, "a fight");
  s = open(); ok(apply(s, { type: "rest" }, DM));
  assert.equal(s.restOpen, undefined, "a Long Rest");
  s = open(); ok(apply(s, { type: "advanceTime", minutes: 10 }, DM));
  assert.equal(s.restOpen, undefined, "time");
  s = open(); ok(apply(s, { type: "shortRest" }, DM));
  assert.equal(s.restOpen, undefined, "another Short Rest that is not open");
  s = open(); s.entities.rogue.hp = 0; ok(apply(s, { type: "shortRest", open: true, ids: ["fighter"] }, DM));
  assert.deepEqual(s.restOpen.ids, ["fighter"], "another open one names its own");
});

test("a player is sent who may still spend, and never a creature they do not know of", () => {
  const s = game();
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 3 }, name: "Ghost", hidden: true }, DM));
  const ghost = Object.values(s.entities).find((e) => e.name === "Ghost").id;
  ok(apply(s, { type: "shortRest", open: true, ids: ["fighter", ghost] }, DM));
  assert.ok(s.restOpen.ids.includes(ghost), "the DM's state names it");
  assert.deepEqual(playerView(s).restOpen, { ids: ["fighter"] });
  bad(apply(s, { type: "spendHitDie", id: ghost }, P), /^No such creature\.$/);
  assert.equal(playerView(game()).restOpen, undefined, "nothing open, nothing sent");
});

test("a casting of a minute closes it (the clock moves, `timePasses`); a malformed `restOpen` is no rest", () => {
  const s = game();
  s.entities.cleric.spells.push("identify");
  ok(apply(s, { type: "shortRest", open: true }, DM));
  const was = s.clock;
  ok(apply(s, { type: "cast", actor: "cleric", spell: "identify", slot: 1 }, DM));
  assert.equal(s.clock, was + 1);
  assert.equal(s.restOpen, undefined, "a minute of casting ends the open rest");
  s.restOpen = { ids: "fighter" };
  bad(apply(s, { type: "spendHitDie", id: "fighter" }, P), /No rest is open/);
  assert.equal(playerView(s).restOpen, undefined);
});
