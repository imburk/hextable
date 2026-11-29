// A lasting effect begun in a fight remembers whose turn it began on, and ends at the start of that creature's turn (#993, DEBT W76 (7)).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { startEffect, effectsOf } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { spellProfile } from "../src/effects.js";

const DM = { role: "dm", userId: "dm" };
function fight() {
  const s = newGame(5);
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const g = s.entities[apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 } }, DM).events[0].id];
  Object.assign(g, { hp: 500, maxHp: 500 });
  assert.ok(apply(s, { type: "startEncounter", center: s.entities.fighter.at ?? { q: 0, r: 0 }, radius: 8 }, DM).ok);
  return s;
}
const next = (s) => { const r = apply(s, { type: "endTurn", actor: current(s) }, DM); assert.ok(r.ok, r.error); };
const has = (s, fx) => effectsOf(s).includes(fx);
// Take turns until `pred`, returning how many rounds the effect lasted.
const upTo = (s, fx, pred) => { for (let i = 0; i < 400 && has(s, fx) && !pred(); i++) next(s); };
const order = (s) => s.encounter.order.map((o) => o.id);

test("a minute begun on the source's own turn ends at the start of its turn ten rounds on, and records that turn", () => {
  const s = fight(), src = current(s), r0 = s.encounter.round;
  const fx = startEffect(s, { name: "T", spell: "t", source: src, duration: "1 minute" });
  assert.deepEqual(fx.until, { enc: s.encounter.id, round: r0 + 10, turn: src });
  upTo(s, fx, () => s.encounter.round === r0 + 10 && current(s) === src);
  assert.equal(has(s, fx), false);
  assert.equal(s.encounter.round, r0 + 10); assert.equal(current(s), src);
});

test("a minute begun on another creature's turn lasts to that creature's turn in round now+10, not the source's", () => {
  const s = fight(), ids = order(s);
  const turnId = current(s), src = ids.find((i) => i !== turnId && ids.indexOf(i) > ids.indexOf(turnId)) ?? ids.find((i) => i !== turnId);
  assert.ok(src);
  const r0 = s.encounter.round;
  const fx = startEffect(s, { name: "T", spell: "t", source: src, duration: "1 minute" });
  assert.equal(fx.until.turn, turnId);
  // The source's turn in round now+10 comes before the turn it began on if the source is earlier in the order; check the end is at turnId either way.
  let sawSourceFirst = false;
  for (let i = 0; i < 400 && has(s, fx); i++) {
    if (s.encounter.round === r0 + 10 && current(s) === src && ids.indexOf(src) < ids.indexOf(turnId)) sawSourceFirst = true;
    next(s);
  }
  assert.equal(has(s, fx), false);
  assert.equal(current(s), turnId, "it ended at the start of the turn it began on");
  assert.equal(s.encounter.round, r0 + 10);
  if (ids.indexOf(src) < ids.indexOf(turnId)) assert.ok(sawSourceFirst, "the source's turn in that round came first and did not end it");
});

test("the source earlier in the order than the turn it began on: its turn in round now+10 does not end the effect (the early end)", () => {
  const s = fight(), ids = order(s);
  next(s);                                              // the second creature is up; the first is earlier in the order
  const turnId = current(s), src = ids[0], r0 = s.encounter.round;
  assert.notEqual(src, turnId);
  const fx = startEffect(s, { name: "T", spell: "t", source: src, duration: "1 minute" });
  for (let i = 0; i < 400 && !(s.encounter.round === r0 + 10 && current(s) === src); i++) next(s);
  assert.equal(has(s, fx), true, "still running at the source's turn start");
  upTo(s, fx, () => false);
  assert.equal(s.encounter.round, r0 + 10); assert.equal(current(s), turnId);
});

test("the creature whose turn it began on leaves the fight: the next round's start ends it", () => {
  const s = fight(), ids = order(s);
  next(s);
  const turnId = current(s), r0 = s.encounter.round;
  const fx = startEffect(s, { name: "T", spell: "t", source: ids[0], duration: "1 minute" });
  s.encounter.order = s.encounter.order.filter((o) => o.id !== turnId);
  s.encounter.turn = Math.min(s.encounter.turn, s.encounter.order.length - 1);
  for (let i = 0; i < 400 && has(s, fx); i++) next(s);
  assert.equal(has(s, fx), false);
  assert.ok(s.encounter.round >= r0 + 10);
});

test("a saved effect with no `turn` ends at its source's turn start, as before", () => {
  const s = fight(), ids = order(s);
  next(s);
  const src = ids[0], r0 = s.encounter.round;
  const fx = startEffect(s, { name: "T", spell: "t", source: src, duration: "1 minute" });
  delete fx.until.turn;
  for (let i = 0; i < 400 && has(s, fx); i++) next(s);
  assert.equal(current(s), src);
  assert.equal(s.encounter.round, r0 + 10);
});

test("no one up (no turn in the order): no `turn` is recorded and the source's turn ends it", () => {
  const s = fight(), src = current(s), enc = s.encounter, was = enc.turn;
  enc.turn = enc.order.length;                          // between turns
  const fx = startEffect(s, { name: "T", spell: "t", source: src, duration: "1 round" });
  enc.turn = was;
  assert.equal("turn" in fx.until, false);
});

test("players are sent `until` without `turn`", () => {
  const s = fight(), src = current(s);
  const fx = startEffect(s, { name: "T", spell: "t", source: src, duration: "1 minute" });
  fx.parts.push({ target: src, modifier: { on: "attack", op: "advantage" } });
  assert.ok(fx.until.turn);
  const v = view(s, { role: "player", userId: "pat" });
  const sent = (v.effects ?? []).find((e) => e.name === "T");
  assert.ok(sent, "the effect is sent");
  assert.deepEqual(Object.keys(sent.until).sort(), ["enc", "round"]);
});

test("a cast that lands first and then starts the fight (strikeFirst 'casts') is timed by the world clock, not the fight: no `turn`, and the fight does not change its end", () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  const g = s.entities[apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 } }, DM).events[0].id];
  Object.assign(g, { hp: 500, maxHp: 500 });
  const w = s.entities.wizard;
  for (const a of Object.keys(w.abil)) w.abil[a] = 1;
  w.saveProf = [];
  const def = { ...structuredClone(CONTENT.spells["fire-bolt"]), id: "t-slow993", higher: undefined, roll: undefined, level: 1, range: 60, duration: "1 minute", concentration: true,
    effects: [{ save: "wis", onFail: [{ condition: "restrained" }] }] };
  SPELLS[def.id] = spellProfile(def);
  Object.assign(g, { slots: { 1: 9 }, slotsMax: { 1: 9 }, spells: [def.id] });
  s.settings.strikeFirst = "casts";
  assert.equal(s.encounter, null);
  const clock = s.clock;
  const r = apply(s, { type: "cast", actor: g.id, spell: def.id, target: "wizard" }, DM);
  assert.ok(r.ok, r.error);
  assert.ok(s.encounter, "the cast started the fight");
  const [fx] = effectsOf(s);
  assert.deepEqual(fx.until, { clock: clock + 1 });
}  );
