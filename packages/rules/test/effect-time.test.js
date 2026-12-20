// T2 effect edit (#1975, docs/specs/rules-expansion.md, "Build notes: T2 effect edit"): the DM changes how long a lasting effect has left.
// `{ type: 'effectTime', effect, rounds }` for an effect the fight times, `{ ..., minutes }` for one the clock times.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { effectsOf, startEffect, ROUND } from "../src/durations.js";
import { zonesOf } from "../src/zones.js";
import { newGame } from "../src/scenario.js";
import { playerView, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PLAYER = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.ok(!r.ok, "expected a refusal"); assert.match(r.error, re); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 80 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const shield = (s) => effectsOf(s).find((x) => x.spell === "shield-of-faith");
const fight = (s) => ok(apply(s, { type: "startEncounter", center: s.entities.fighter.pos, radius: 30 }, DM));

// Outside a fight: the cleric's Shield of Faith on the fighter runs 10 minutes by the clock.
function outside() {
  const s = newGame(5);
  ok(apply(s, { type: "cast", actor: "cleric", spell: "shield-of-faith", targets: ["fighter"] }, DM));
  return s;
}
// In a fight: cast on the cleric's own turn, so that it is timed in rounds and ends at the start of the cleric's turn.
function inside() {
  const s = newGame(5);
  fight(s); turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "shield-of-faith", targets: ["fighter"] }, DM));
  return s;
}
// A refused action leaves the state as it was, to the byte.
const refused = (s, a, ctx, re) => { const was = JSON.stringify(s); no(apply(s, a, ctx), re); assert.equal(JSON.stringify(s), was); };

test("out of a fight: the DM lengthens and shortens by minutes from now, and the effect ends then", () => {
  const s = outside(), fx = shield(s), t0 = s.clock;
  assert.equal(fx.until.clock, t0 + 10);
  ok(apply(s, { type: "effectTime", effect: fx.id, minutes: 60 }, DM));
  assert.equal(shield(s).until.clock, t0 + 60);
  assert.equal(shield(s).lasts, "10 minutes");
  ok(apply(s, { type: "advanceTime", minutes: 30 }, DM));
  assert.ok(shield(s), "still running at 30 minutes");
  ok(apply(s, { type: "effectTime", effect: fx.id, minutes: 5 }, DM));     // from now: at 35 minutes
  assert.equal(shield(s).until.clock, t0 + 35);
  ok(apply(s, { type: "advanceTime", minutes: 4 }, DM));
  assert.ok(shield(s), "not yet");
  const r = ok(apply(s, { type: "advanceTime", minutes: 2 }, DM));
  assert.equal(shield(s), undefined);
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Shield of Faith"));
});

test("in a fight: the DM lengthens and shortens by rounds from now, and the effect ends at the start of its turn then", () => {
  const s = inside(), fx = shield(s), round = s.encounter.round;
  assert.equal(fx.until.enc, s.encounter.id);
  assert.equal(fx.until.round, round + 100);
  const turn = fx.until.turn;
  ok(apply(s, { type: "effectTime", effect: fx.id, rounds: 200 }, DM));
  assert.deepEqual(shield(s).until, { enc: s.encounter.id, round: round + 200, turn });
  ok(apply(s, { type: "effectTime", effect: fx.id, rounds: 2 }, DM));
  assert.deepEqual(shield(s).until, { enc: s.encounter.id, round: round + 2, turn });
  while (s.encounter.round < round + 2) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  turnOf(s, "cleric");
  assert.equal(shield(s), undefined, "ended at the start of the cleric's turn, two rounds on");
});

test("an effect timed by the clock while a fight is on is edited in minutes", () => {
  const s = outside(); fight(s);
  const fx = shield(s);
  assert.ok(fx.until.clock !== undefined);
  refused(s, { type: "effectTime", effect: fx.id, rounds: 3 }, DM, /timed in minutes/);
  ok(apply(s, { type: "effectTime", effect: fx.id, minutes: 3 }, DM));
  assert.equal(shield(s).until.clock, s.clock + 3);
});

test("refused, with the state unchanged: a player, an effect with no time, a value below 1 round, the wrong or no unit, a missing effect", () => {
  const s = inside(), fx = shield(s);
  refused(s, { type: "effectTime", effect: fx.id, rounds: 5 }, PLAYER, /Only the DM/);
  refused(s, { type: "effectTime", effect: "fx-nothing", rounds: 5 }, PLAYER, /Only the DM/);     // the same words whatever the id names
  refused(s, { type: "effectTime", effect: "fx-nothing", rounds: 5 }, DM, /No such effect/);
  for (const rounds of [0, -3, 1.5, "4", NaN, Infinity, 1e12]) refused(s, { type: "effectTime", effect: fx.id, rounds }, DM, /whole number of rounds|cannot last more/);
  refused(s, { type: "effectTime", effect: fx.id, minutes: 5 }, DM, /timed in rounds/);
  refused(s, { type: "effectTime", effect: fx.id, rounds: 5, minutes: 5 }, DM, /timed in rounds/);
  refused(s, { type: "effectTime", effect: fx.id }, DM, /timed in rounds/);
  fx.until = null;
  refused(s, { type: "effectTime", effect: fx.id, rounds: 5 }, DM, /no time to change/);
  const o = outside(), ox = shield(o);
  for (const minutes of [0, -1, ROUND / 2, NaN, Infinity, "10", 1e7]) refused(o, { type: "effectTime", effect: ox.id, minutes }, DM, /at least 1 round|cannot last more/);
  ok(apply(o, { type: "effectTime", effect: ox.id, minutes: ROUND }, DM));                 // exactly 1 round is allowed
  assert.equal(shield(o).until.clock, o.clock + ROUND);
});

test("an effect whose live parts all end on a turn boundary of their own has no time to change", () => {
  const s = inside(), fx = shield(s);
  for (const p of fx.parts) p.ends = { on: "turnEnd" };
  refused(s, { type: "effectTime", effect: fx.id, rounds: 5 }, DM, /turn boundaries of its own/);
  fx.parts.push({ target: "rogue", cond: "frightened" });                // one part with none of its own: the time governs it
  ok(apply(s, { type: "effectTime", effect: fx.id, rounds: 5 }, DM));
  assert.equal(shield(s).until.round, s.encounter.round + 5);
});

test("what players are told: the party's own effect says the time, one of a foe on a party creature does not, one of nobody's they know of is the DM's alone", () => {
  const s = inside(), fx = shield(s);
  const r = ok(apply(s, { type: "effectTime", effect: fx.id, rounds: 3 }, DM));
  const note = r.events.find((e) => e.type === "note");
  assert.equal(note.id, "cleric");
  assert.match(note.text, /3 rounds/);
  assert.deepEqual(viewEvents(r.events, s, PLAYER).filter((e) => e.type === "note").map((e) => e.text), [note.text]);

  const foe = startEffect(s, { name: "Dread", spell: "dread", source: "m1", conc: false, duration: "1 minute", here: true });
  foe.parts.push({ target: "fighter", cond: "frightened" });
  const r2 = ok(apply(s, { type: "effectTime", effect: foe.id, rounds: 4 }, DM));
  const n2 = viewEvents(r2.events, s, PLAYER).filter((e) => e.type === "note");
  assert.equal(n2.length, 1);
  assert.equal(n2[0].id, "fighter");
  assert.doesNotMatch(n2[0].text, /4|round/);
  assert.equal(foe.until.round, s.encounter.round + 4);

  const bare = startEffect(s, { name: "Murk", spell: "murk", source: "m1", conc: false, duration: "1 minute", here: true });
  const r3 = ok(apply(s, { type: "effectTime", effect: bare.id, rounds: 4 }, DM));
  assert.equal(r3.events.filter((e) => e.type === "note").length, 1);
  assert.equal(viewEvents(r3.events, s, PLAYER).filter((e) => e.type === "note").length, 0);
});

test("an effect the players are not sent is the DM's alone, even when its caster is the party's: a kid effect on a creature the party does not know of", () => {
  const s = inside();
  const kid = startEffect(s, { name: "Blindness", spell: "blindness", source: "cleric", conc: false, duration: "1 minute", here: true });
  kid.kid = true;
  kid.parts.push({ target: "m1", cond: "blinded" });
  s.entities.m1.hidden = true;
  const seen = () => JSON.stringify(playerView(s).effects);
  const before = seen();
  assert.ok(!before.includes("Blindness"), "players are not sent the effect");
  const r = ok(apply(s, { type: "effectTime", effect: kid.id, rounds: 5 }, DM));
  const notes = r.events.filter((e) => e.type === "note");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].hush, true);
  assert.equal(viewEvents(r.events, s, PLAYER).length, 0);
  assert.equal(seen(), before);
  assert.equal(kid.until.round, s.encounter.round + 5);
  kid.parts.push({ target: "fighter", cond: "blinded" });                      // once a party creature carries it, it is the party's to be told
  const r2 = ok(apply(s, { type: "effectTime", effect: kid.id, rounds: 6 }, DM));
  assert.equal(r2.events.find((e) => e.type === "note").hush, undefined);
  assert.match(viewEvents(r2.events, s, PLAYER).find((e) => e.type === "note").text, /end in 6 rounds/);
});

test("a glyph the party does not know of is the DM's alone", () => {
  const s = outside();
  const fx = shield(s);
  fx.parts.push({ target: "fighter", glyph: true });
  const r = ok(apply(s, { type: "effectTime", effect: fx.id, minutes: 7 }, DM));
  assert.equal(r.events.find((e) => e.type === "note").hush, true);
});

test("a Concentration spell: its zone goes with it when the new time runs out", () => {
  const s = newGame(5);
  Object.assign(s.entities.wizard, { slots: { 2: 2 }, slotsMax: { 2: 2 } });
  s.entities.wizard.spells.push("moonbeam");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: -8, r: 0 } }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "moonbeam"), round = s.encounter.round;
  assert.ok(fx.conc && fx.until.round === round + 10);
  assert.ok(fx.zone || fx.parts.some((p) => p.zone) || zonesOf(s).length, "it keeps a zone");
  ok(apply(s, { type: "effectTime", effect: fx.id, rounds: 2 }, DM));
  assert.equal(fx.until.round, round + 2);
  while (s.encounter.round < round + 2) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  turnOf(s, "wizard");
  assert.equal(effectsOf(s).find((x) => x.spell === "moonbeam"), undefined);
  assert.equal(zonesOf(s).length, 0, "the zone went with it");
});

test("an effect with some parts on a turn boundary of their own and some not: the time governs the others, and the first keep theirs", () => {
  const s = inside(), fx = shield(s);
  fx.parts[0].ends = { on: "turnStart", who: "nobody" };       // a turn boundary that never comes: the part keeps its own ending
  fx.parts.push({ target: "rogue", cond: "frightened" });
  ok(apply(s, { type: "effectTime", effect: fx.id, rounds: 1 }, DM));
  ok(apply(s, { type: "endTurn", actor: "cleric" }, DM));
  turnOf(s, "cleric");                                                          // the next round: the time ran out
  const left = effectsOf(s).find((x) => x.id === fx.id);
  assert.ok(left, "the part on its own boundary keeps the effect up");
  assert.equal(left.until, null);
  assert.ok(left.parts[1].ended && !left.parts[0].ended);
});
