// #1336: Mirror Image (`duplicates` on attack.received). Three duplicates; each hit on the caster rolls a d6 for each one left, and on any 3 or higher one is hit
// instead and destroyed; at none the spell ends. A Blinded attacker, or one with Blindsight or Truesight, is not fooled.
// Docs: docs/specs/rules-expansion.md, "Build notes: #1336". Every cast and attack goes through apply(); the dice are the game's seeded ones.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const def = SPELLS["mirror-image"].def;
const lint = (d) => lintEntry("spells", d, { strict: false });
const json = (s) => JSON.stringify(s);

// A wizard at (0,0) with an Armor Class of 1 who has cast Mirror Image, and goblin "A" next to it; no fight begun.
function scene(seed, { cast = true } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -16; q <= 16; q++) for (let r = -12; r <= 12; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -8, 0], ["rogue", -8, 2], ["cleric", 0, 8]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const all = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9, 7: 9, 8: 9, 9: 9 };
  Object.assign(s.entities.wizard, { slots: { ...all }, slotsMax: { ...all }, hp: 900, maxHp: 900, ac: 1 });
  s.entities.wizard.spells.push("mirror-image");
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "A" }, DM));
  const a = Object.values(s.entities).find((x) => x.name === "A");
  a.hp = a.maxHp = 900;
  if (cast) ok(apply(s, { type: "cast", actor: "wizard", spell: "mirror-image", slot: 2 }, DM));
  return { s, a };
}
const left = (s) => s.effects.find((x) => x.spell === "mirror-image")?.parts[0].modifier.value;
// One attack by A at the wizard (a fight is begun once, and turns passed until it is A's).
function swing(sc) {
  const { s, a } = sc;
  if (!s.encounter) ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
  for (let i = 0; i < 40 && current(s) !== a.id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), a.id);
  const events = ok(apply(s, { type: "act", actor: a.id, action: "scimitar", target: "wizard" }, DM)).events;
  ok(apply(s, { type: "endTurn", actor: a.id }, DM));
  return events;
}
const turned = (ev) => ev.find((x) => x.type === "note" && x.rolls);
const rolled = (ev) => ev.find((x) => x.type === "attack");
// The first seed whose first swing satisfies `want`.
function find(want, opts, prep = () => {}) {
  for (let seed = 1; seed <= 300; seed++) { const sc = scene(seed, opts); prep(sc); const ev = swing(sc); if (want(ev, sc)) return { ev, sc, seed }; }
  assert.fail("no seed of 300 gave the case");
}
const struck = (ev) => ev.some((x) => x.type === "damage" && x.target === "wizard");

test("the entry reads: auto, one modifier step, no manual part", () => {
  assert.equal(def.tier, "auto");
  assert.deepEqual(lint(def), []);
  assert.deepEqual(def.effects, [{ modifier: { on: "attack.received", op: "duplicates", value: 3 } }]);
  assert.match(JSON.stringify(readEntry("spell", def, {})), /3 illusory duplicates/);
});

test("the linter holds `duplicates` to what it is", () => {
  const mk = (m) => ({ ...def, effects: [{ modifier: { ...def.effects[0].modifier, ...m } }] });
  assert.deepEqual(lint(mk({})), []);
  assert.match(lint(mk({ on: "attack.roll" })).join(), /on attack\.received/);
  assert.match(lint(mk({ value: 0 })).join(), /how many/);
  assert.match(lint(mk({ value: "3" })).join(), /how many/);
  assert.match(lint(mk({ uses: 1 })).join(), /no `uses`/);
});

test("the cast gives three duplicates and nothing else; no dice are rolled for it", () => {
  const { s } = scene(5);
  assert.equal(left(s), 3);
  assert.equal(s.effects.filter((x) => x.spell === "mirror-image").length, 1);
});

test("a hit with a 3 or higher turned aside: no damage, one duplicate gone, the dice are told", () => {
  const { ev, sc } = find((e) => rolled(e).total > 1 && turned(e), {});
  assert.equal(rolled(ev).hit, false);
  assert.equal(rolled(ev).turned, "Mirror Image");
  assert.ok(!struck(ev), "the hit did nothing to the caster");
  assert.equal(left(sc.s), 2);
  const t = turned(ev);
  assert.equal(t.rolls.length, 3);
  assert.ok(t.rolls.some((r) => r >= 3));
  assert.equal(t.left, 2);
  assert.equal(t.id, "wizard");
  assert.equal(t.actor, sc.a.id);
});

test("a hit on which every d6 is a 1 or 2 lands on the caster, and the count stays", () => {
  const { ev, sc } = find((e) => rolled(e).hit, {});
  assert.ok(struck(ev), "the hit landed");
  assert.equal(left(sc.s), 3);
  assert.equal(turned(ev), undefined);
});

test("the count goes down hit by hit, fewer dice each time, and none left ends the spell", () => {
  const sc = scene(11);
  let guard = 0, last = 3;
  while (left(sc.s) !== undefined && guard++ < 200) {
    const n = left(sc.s), ev = swing(sc), t = turned(ev);
    if (t) { assert.equal(t.rolls.length, n); assert.equal(t.left, n - 1); last = n; }
    for (const x of sc.s.effects) assert.ok(x.spell !== "mirror-image" || left(sc.s) >= 1);
  }
  assert.ok(guard < 200);
  assert.equal(last, 1, "the last duplicate was hit with one die");
  assert.equal(sc.s.effects.some((x) => x.spell === "mirror-image"), false, "the effect ended");
  for (let i = 0; i < 20 && sc.s.entities.wizard.hp === 900; i++) swing(sc);
  assert.equal(sc.s.entities.wizard.hp < 900, true, "later hits land");
});

test("the ending is told: the effect ends in the same action as the hit that destroys the last duplicate", () => {
  const sc = scene(11);
  let seen = null;
  for (let i = 0; i < 200 && !seen; i++) { const ev = swing(sc); if (turned(ev)?.left === 0) seen = ev; }
  assert.ok(seen, "the last duplicate went");
  assert.ok(seen.some((x) => x.type === "effectEnd"));
  assert.ok(seen.findIndex((x) => x.type === "effectEnd") > seen.findIndex((x) => x.type === "attack"));
});

for (const [label, prep] of [
  ["Blinded", ({ a }) => { a.cond = { ...a.cond, blinded: {} }; }],
  ["Blindsight", ({ a }) => { a.senses = { ...a.senses, blindsight: 10 }; }],
  ["Truesight", ({ a }) => { a.senses = { ...a.senses, truesight: 10 }; }],
]) test(`an attacker that is ${label} is not fooled: no dice, no note, the hit lands, the count stays`, () => {
  const sc = scene(3); prep(sc);
  let hit = null;
  for (let i = 0; i < 12 && !hit; i++) { const ev = swing(sc); assert.equal(turned(ev), undefined); if (rolled(ev)?.hit) hit = ev; }
  assert.ok(hit && struck(hit));
  assert.equal(left(sc.s), 3);
});

test("a spell cast with no Mirror Image rolls no extra dice: the same seed gives the same first attack roll", () => {
  const a = scene(9, { cast: false }), b = scene(9);
  assert.deepEqual(rolled(swing(a)).rolls, rolled(swing(b)).rolls);
});

test("undo and redo put the count back", () => {
  const { seed } = find((e) => turned(e), {});
  const { s, a } = scene(seed), h = createHistory();
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
  for (let i = 0; i < 40 && current(s) !== a.id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const act = { type: "act", actor: a.id, action: "scimitar", target: "wizard" };
  const start = json(s), b = mark(s), r = ok(apply(s, act, DM));
  h.record(b, s, describeStep(act, r.events, b, s));
  assert.equal(left(s), 2);
  const end = json(s);
  h.undo(s);
  assert.equal(json(s), start, "undo");
  assert.equal(left(s), 3);
  h.redo(s);
  assert.equal(json(s), end, "redo");
});

test("a rejected action changes nothing: an attack by a creature that is not up, or at no target", () => {
  const sc = scene(4);
  const before = json(sc.s);
  const r = apply(sc.s, { type: "act", actor: sc.a.id, action: "scimitar", target: "nobody" }, DM);
  assert.equal(r.ok, false);
  assert.equal(json(sc.s), before);
  assert.equal(left(sc.s), 3);
});
