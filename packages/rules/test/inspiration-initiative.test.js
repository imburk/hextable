// Heroic Inspiration on Initiative, on an attack at a wall, and `always` on a secret-DC check (#1319, DEBT T170).
// Initiative is a Dexterity check, a D20 Test: under `ask` the reroll is offered on any roll (there is no DC, so nothing "fails"); under `always` there is no failure to reroll, so the roll stands.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { INSPIRATION, mayAskInspired } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" };
const P = { role: "player", userId: "u1" };
const P2 = { role: "player", userId: "u2" };
const ok = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 };
const fighter = { name: "Fi", class: "fighter", level: 1, abilities: A, skills: [], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
// One or two heroes of two players, with Heroic Inspiration; a goblin close by. No fight yet.
function field(seed, how = "ask", two = false) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  s.settings.autoEngage = false;
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  const ids = two ? ["hero", "hero2"] : ["hero"];
  ids.forEach((id, i) => {
    s.entities[id] = makeEntity(derive({ ...fighter, name: id }).record, { id, kind: "pc", side: "party", pos: { q: i * 2, r: 0, z: 0 } });
    Object.assign(s.entities[id], { owner: i ? "u2" : "u1", ownerName: i ? "Sam" : "Pat", inspired: true });
    ok(s, { type: "reactions", actor: id, set: { [INSPIRATION]: how } }, i ? P2 : P);
  });
  s.foeId = ok(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 } }).events[0].id;
  return s;
}
const start = (s) => apply(s, { type: "startEncounter", center: { q: 0, r: 0 } }, DM);
const react = (s, take, ctx = P) => apply(s, { type: "react", prompt: s.pending.n, take }, ctx);
const startOf = (r) => r.events.find((e) => e.type === "encounterStart");
const sortedDesc = (order) => { const o = order.map((x) => x.init); assert.deepEqual(o, [...o].sort((x, y) => y - x), "sorted"); };

test("ask: the fight's start stops to offer the reroll on any Initiative roll; the question names the roll and no DC", () => {
  for (let n = 1; n < 12; n++) {
    const s = field(n);
    const r = start(s);
    assert.ok(r.ok && s.pending, "asked");
    assert.equal(s.pending.ask.roll, "initiative");
    assert.equal(s.pending.ask.dc, undefined);
    assert.ok(!s.encounter, "the fight has not started: the state is as before the action");
    assert.equal(s.pending.ask.options.length, 1);
  }
});
test("ask: keeping the roll starts the fight with it; rerolling spends the Inspiration, uses the new d20 and sorts the order after it", () => {
  let changed = 0;
  for (let n = 1; n < 40; n++) {
    const keep = field(n); start(keep);
    const kept = react(keep, null); assert.ok(kept.ok, kept.error);
    assert.equal(keep.entities.hero.inspired, true);
    const kd = startOf(kept).order.find((o) => o.id === "hero");
    const roll = field(n); start(roll);
    const g = react(roll, INSPIRATION); assert.ok(g.ok, g.error);
    assert.equal(roll.entities.hero.inspired, undefined, "spent");
    const e = startOf(g), nd = e.order.find((o) => o.id === "hero");
    assert.ok(g.events.some((x) => x.type === "inspired" && x.id === "hero" && /Initiative/.test(x.why)));
    sortedDesc(e.order);
    if (nd.init !== kd.init) changed++;
  }
  assert.ok(changed > 0, "the reroll changed the Initiative on some seeds");
});
test("never and always: no question, the roll stands, the Inspiration is kept (always: Initiative has no failure to reroll)", () => {
  for (const how of ["never", "always"]) for (let n = 1; n < 30; n++) {
    const s = field(n, how); const r = start(s);
    assert.ok(r.ok, r.error); assert.equal(s.pending, undefined); assert.equal(s.entities.hero.inspired, true); assert.ok(s.encounter);
  }
});
test("two inspired creatures are asked one after another; each paused re-run replays the earlier answers", () => {
  for (let n = 1; n < 12; n++) {
    const s = field(n, "ask", true);
    start(s);
    assert.equal(s.pending.ask.reactor, "hero");
    const a1 = react(s, INSPIRATION, P); assert.ok(a1.ok, a1.error);
    assert.ok(s.pending, "the second is asked next");
    assert.equal(s.pending.ask.reactor, "hero2");
    assert.equal(s.pending.answers.length, 1, "the first answer is kept for the re-run");
    assert.equal(s.entities.hero.inspired, true, "nothing is applied while it waits");
    const a2 = react(s, null, P2); assert.ok(a2.ok, a2.error);
    assert.equal(s.pending, undefined);
    assert.equal(s.entities.hero.inspired, undefined, "the first answer was replayed");
    assert.equal(s.entities.hero2.inspired, true, "the second kept");
    sortedDesc(startOf(a2).order);
    const t = field(n, "ask", true); start(t); react(t, null, P); const b = react(t, INSPIRATION, P2); assert.ok(b.ok, b.error);
    assert.equal(t.entities.hero.inspired, true); assert.equal(t.entities.hero2.inspired, undefined);
    sortedDesc(startOf(b).order);
  }
});
test("a DM's creature with Inspiration that joins a running fight asks the DM (a negative number: nobody else is counted)", () => {
  const s = field(4, "never");
  ok(s, { type: "startEncounter", center: { q: 0, r: 0 } });
  const id = ok(s, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 } }).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { inspired: true, reactions: { [INSPIRATION]: "ask" } });
  ok(s, { type: "place", actor: id, to: { q: 1, r: 2 } });
  assert.ok(s.pending, "the DM is asked");
  assert.equal(s.pending.ask.reactor, id); assert.equal(s.pending.ask.roll, "initiative");
  assert.ok(s.pending.n < 0, "a question to the DM alone has a negative number");
  ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION });
  assert.equal(s.entities[id].inspired, undefined);
  assert.ok(s.encounter.order.some((o) => o.id === id));
});

// ---- the attack at a wall (hitWall) ----
function wallField(n, how) {
  const s = newGame(n);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(s, { type: "place", actor: id, to: { q, r } });
  s.entities.wizard.spells.push("wall-of-stone");
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  ok(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
  Object.assign(s.entities.fighter, { owner: "u1", ownerName: "Pat", inspired: true });
  ok(s, { type: "reactions", actor: "fighter", set: { [INSPIRATION]: how } }, P);
  return s;
}
const hitWall = { type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "longsword" };
test("an attack at a wall: ask offers the reroll on any roll, as an attack's; keeping or rerolling both go on", () => {
  for (let n = 1; n < 10; n++) {
    const s = wallField(n, "ask");
    const r = apply(s, hitWall, P);
    assert.ok(r.ok, r.error); assert.ok(s.pending, "asked"); assert.equal(s.pending.ask.roll, "attack");
    const was = s.pending.ask.rolled;
    const t = structuredClone(s);
    const kept = react(s, null); assert.ok(kept.ok, kept.error);
    assert.equal(kept.events.find((e) => e.type === "attack").nat, was);
    assert.equal(s.entities.fighter.inspired, true);
    const g = react(t, INSPIRATION); assert.ok(g.ok, g.error);
    assert.equal(t.entities.fighter.inspired, undefined);
    assert.ok(g.events.some((e) => e.type === "inspired" && /attack roll/.test(e.why)));
  }
});
test("an attack at a wall: always rerolls a miss against a panel without asking, never a hit; never makes no offer", () => {
  let spent = 0, kept = 0;
  for (let n = 1; n < 40; n++) {
    const s = wallField(n, "always"); const r = apply(s, hitWall, P);
    assert.ok(r.ok, r.error); assert.equal(s.pending, undefined);
    if (s.entities.fighter.inspired) kept++; else spent++;
    const none = wallField(n, "never"); apply(none, hitWall, P); assert.equal(none.pending, undefined); assert.equal(none.entities.fighter.inspired, true);
  }
  assert.ok(spent > 0 && kept > 0);
});

// ---- `always` on a secret-DC check ----
test("always: a secret-DC check asks now, on every roll, so a reroll tells nothing", () => {
  for (const dc of [5, 30]) for (let n = 1; n < 8; n++) {
    const s = field(n, "always");
    const r = apply(s, { type: "check", actor: "hero", skill: "athletics", dc }, DM);
    assert.ok(r.ok, r.error); assert.ok(s.pending, "asked under always"); assert.equal(s.pending.ask.roll, "check");
    assert.ok(!/fail|pass|succe/i.test(JSON.stringify(s.pending.ask)));
  }
});
test("always still never asks on an attack, a save, a hide check or Initiative", () => {
  for (let n = 1; n < 25; n++) {
    const s = field(n, "always");
    delete s.entities[s.foeId]; const c = apply(s, { type: "hide", actor: "hero" }, P); assert.ok(c.ok, c.error); assert.equal(s.pending, undefined);
    const w = wallField(n, "always"); apply(w, hitWall, P); assert.equal(w.pending, undefined);
    const t = field(n, "always"); start(t); assert.equal(t.pending, undefined);
  }
});
test("mayAskInspired counts `always` (a secret check may ask) and not `never`", () => {
  assert.equal(mayAskInspired(field(1, "always")), true);
  assert.equal(mayAskInspired(field(1, "ask")), true);
  assert.equal(mayAskInspired(field(1, "never")), false);
});
