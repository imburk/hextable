// Heroic Inspiration on a Search with Hunter's Mark's find pair (#1371, DEBT T175 (3); docs/specs/rules-expansion.md, "Build notes: Heroic Inspiration and the find pair").
// SRD 5.2.1, Heroic Inspiration: "you can expend it to reroll any die immediately after rolling it, and you must use the new roll." A searcher that holds the mark rolled two d20s: the check's own, and the second, which
// counts only against the marked creature. The question offers either, in the shape of a roll with Advantage (`heroic-inspiration:0` and `:1`), and each option's name says which it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startEffect } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { INSPIRATION } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { viewEvents, viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const P = { role: "player", userId: "u1" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const checkOf = (r) => r.events.find((e) => e.type === "check" && e.search);
const FIRST = `${INSPIRATION}:0`, SECOND = `${INSPIRATION}:1`;
const GRIDS = ["hex", "square"];

// The wizard, which Pat (u1) runs, holds Hunter's Mark on goblin `a` and has Heroic Inspiration; goblin `b` is another creature. Both stand in plain view in a field in daylight, in a fight, on the wizard's turn.
// `mark: false` leaves the mark out (and spends what the cast spends); `prep(s)` runs before the cast.
function field(seed, { mark = true, grid = "hex", prep = null, how = null } = {}) {
  const s = newGame(seed, grid === "square" ? { grid } : {});
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 }, owner: "u1", ownerName: "Pat" });
  s.entities.wizard.spells.push("hunters-mark");
  const spawn = (q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e.id; };
  const a = spawn(3, 0), b = spawn(3, 2);
  if (prep) prep(s);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "wizard");
  if (mark) ok(apply(s, { type: "cast", actor: "wizard", spell: "hunters-mark", slot: 1, target: a }, DM));
  else { s.entities.wizard.slots[1]--; s.encounter.budget.bonus--; }
  s.entities.wizard.inspired = true;
  if (how) ok(apply(s, { type: "reactions", actor: "wizard", set: { [INSPIRATION]: how } }, P));
  return { s, a, b };
}
const search = (s) => ok(apply(s, { type: "search", actor: "wizard" }, P));
const answer = (s, take) => ok(apply(s, { type: "react", prompt: s.pending.n, take }, P));
// What the three answers make of the same search, each on its own copy: `kept` (the roll as first made), `first` and `second` (that d20 rerolled).
function three(w, set = () => {}) {
  const out = {};
  for (const [k, take] of [["kept", null], ["first", FIRST], ["second", SECOND]]) {
    const s = structuredClone(w.s);
    set(s);
    search(s);
    const r = answer(s, take);
    out[k] = { s, r, ev: checkOf(r) };
  }
  return out;
}
// The first seed whose three answers `want` accepts.
function seedWhere(want, opts = {}, set = () => {}) {
  for (let seed = 1; seed <= 200; seed++) {
    const w = field(seed, opts), t = three(w, set);
    if (want(t)) return { ...w, ...t, seed };
  }
  assert.fail("no seed gave the dice the test needs");
}

for (const grid of GRIDS) {
  test(`${grid}: a plain Search by a creature that holds the mark offers both d20s it rolled, and says which is which; without the mark it offers the one, as before`, () => {
    for (const seed of [2, 3, 5]) {
      const { s, a } = field(seed, { grid }), probe = three({ s }).kept.ev;
      assert.equal(probe.mode, undefined, "the check itself is a plain roll");
      assert.equal(probe.find.mode, "adv");
      const before = JSON.stringify({ e: s.entities, fx: s.effects });
      const r = search(s), q = s.pending?.ask;
      assert.ok(q, "the table waits");
      assert.equal(checkOf(r), undefined, "nothing is shown of the roll yet");
      assert.equal(JSON.stringify({ e: s.entities, fx: s.effects }), before, "an unanswered question changes nothing");
      assert.deepEqual([q.trigger, q.roll, q.reactor], ["reroll", "check", "wizard"]);
      assert.equal(q.rolled, probe.find.rolls[0], "the question's roll is the check's own d20");
      assert.equal(q.total, probe.total);
      assert.deepEqual(q.options.map((o) => o.reaction), [FIRST, SECOND], "the two options of a roll with two d20s");
      assert.equal(q.options[0].name, `Reroll the ${probe.find.rolls[0]} (the check's own d20)`);
      assert.equal(q.options[1].name, `Reroll the ${probe.find.rolls[1]} (the second d20, for Hunter's Mark: it counts only to find the marked creature)`);
      // What Pat is sent of it: the same two options and their words, and nothing that names the marked creature.
      const sent = viewPrompt(s, P);
      assert.deepEqual(sent.options, q.options.map((o) => ({ reaction: o.reaction, name: o.name })));
      assert.deepEqual([sent.roll, sent.rolled, sent.total], ["check", q.rolled, q.total]);
      for (const text of [JSON.stringify(q), JSON.stringify(sent)]) {
        assert.ok(!text.includes(a) && !/goblin/i.test(text), "the question names no creature");
        assert.ok(!/fail|pass|succe|found/i.test(text), "and says nothing of the result");
      }
      // Without the mark: one d20, asked as it always was, from the same dice.
      const plain = field(seed, { grid, mark: false });
      search(plain.s);
      assert.deepEqual(plain.s.pending.ask.options, [{ reaction: INSPIRATION, name: `Reroll the ${probe.find.rolls[0]}` }]);
      assert.deepEqual({ ...plain.s.pending.ask, options: null }, { ...q, options: null }, "the rest of the question is the same");
      assert.deepEqual(plain.s.rng, s.rng, "the same dice were used");
    }
  });

  test(`${grid}: rerolling the second d20 changes only the result against the marked creature, which the new roll may find`, () => {
    // The second d20 was the lower and its new roll is above the first: the mark's total rises, the check's does not move.
    const { a, b, kept, second, s } = seedWhere((t) => t.kept.ev.find.rolls[1] < t.kept.ev.find.rolls[0] && t.second.ev.find.rolls[1] > t.kept.ev.find.rolls[0], { grid });
    const [r1, r2] = kept.ev.find.rolls, now = second.ev.find.rolls[1], bonus = kept.ev.bonus;
    const { find, ...rest } = second.ev, { find: find0, ...rest0 } = kept.ev;
    assert.deepEqual(rest, rest0, "the check's own roll, total and dice are as they were");
    assert.deepEqual(find, { why: ["Hunter's Mark"], mode: "adv", roll: now, total: now + bonus, rolls: [r1, now] }, "the event carries the new pair and its total");
    assert.deepEqual(find0, { why: ["Hunter's Mark"], mode: "adv", roll: r1, total: r1 + bonus, rolls: [r1, r2] });
    assert.equal(second.s.entities.wizard.inspired, undefined, "spent");
    assert.equal(kept.s.entities.wizard.inspired, true, "keeping the roll spends nothing");
    assert.equal(second.s.pending, undefined);
    const told = second.r.events.find((e) => e.type === "inspired");
    assert.deepEqual(told, { type: "inspired", id: "wizard", on: false, why: `rerolled the second d20 of an ability check (Hunter's Mark): ${r2}, now ${now}` });
    assert.ok(!JSON.stringify(second.r.events).includes(a), "no event names the marked creature");
    // Both goblins hide with a DC only the new total reaches: the marked one is found by the new d20, the other is judged by the check's own; with the roll kept neither is.
    const hide = (st) => { st.entities[a].hiding = { dc: now + bonus }; st.entities[b].hiding = { dc: now + bonus }; };
    const t = three({ s }, hide);
    assert.equal(t.second.s.entities[a].hiding, undefined, "the marked creature is found by the new second d20");
    assert.ok(t.second.s.entities[b].hiding, "the other is not: the second d20 is no part of its check");
    assert.deepEqual(t.second.r.events.filter((e) => e.type === "unhidden").map((e) => e.id), [a]);
    assert.equal(t.second.ev.found, 1);
    assert.ok(t.kept.s.entities[a].hiding && t.kept.s.entities[b].hiding, "with the roll kept nothing is found");
    assert.equal(t.kept.ev.found, 0);
    // What Pat is sent of the reroll: the check with the new pair, as a search's check always is.
    const sent = viewEvents(second.r.events, second.s, P).find((e) => e.type === "check");
    assert.deepEqual(sent.find, find);
  });

  test(`${grid}: rerolling the first d20 changes the check, and the result against the marked creature by the same rule (the higher of the two)`, () => {
    // The first was the higher and its new roll is under the second: the check is the new d20, and the second now counts against the marked creature.
    const down = seedWhere((t) => t.kept.ev.find.rolls[0] > t.kept.ev.find.rolls[1] && t.first.ev.roll < t.kept.ev.find.rolls[1], { grid });
    const [r1, r2] = down.kept.ev.find.rolls, now = down.first.ev.roll, bonus = down.kept.ev.bonus;
    assert.notEqual(now, r1);
    assert.equal(down.first.ev.total, now + bonus, "the new d20 is the check");
    assert.deepEqual(down.first.ev.dice, [{ sides: 20, value: now }]);
    assert.deepEqual(down.first.ev.find, { why: ["Hunter's Mark"], mode: "adv", roll: r2, total: r2 + bonus, rolls: [now, r2] });
    assert.deepEqual(down.first.r.events.find((e) => e.type === "inspired"), { type: "inspired", id: "wizard", on: false, why: `rerolled an ability check: ${r1}, now ${now}` });
    assert.equal(down.first.s.entities.wizard.inspired, undefined, "spent");
    // The first was the lower and its new roll is above the second: both rise with it.
    const up = seedWhere((t) => t.kept.ev.find.rolls[0] < t.kept.ev.find.rolls[1] && t.first.ev.roll > t.kept.ev.find.rolls[1], { grid });
    assert.equal(up.first.ev.find.roll, up.first.ev.roll);
    assert.equal(up.first.ev.find.total, up.first.ev.total);
    assert.deepEqual(up.first.ev.find.rolls, [up.first.ev.roll, up.kept.ev.find.rolls[1]]);
    // A hidden creature without the mark is judged by the new first d20; the marked one by the higher.
    const hide = (st) => { st.entities[up.a].hiding = { dc: up.first.ev.total }; st.entities[up.b].hiding = { dc: up.first.ev.total }; };
    const t = three(up, hide);
    assert.equal(t.first.ev.found, 2);
    assert.equal(t.kept.ev.found, 0, "the roll as first made reached neither");
  });
}

test("either answer uses one d20 from the seed, so a game replays; an answer that was not offered is refused and changes nothing", () => {
  for (const seed of [2, 7]) {
    const w = field(seed), x = three(w), y = three(field(seed));
    for (const k of ["kept", "first", "second"]) {
      assert.deepEqual(y[k].r.events, x[k].r.events, `${k}: the same events from the same seed`);
      assert.equal(JSON.stringify(y[k].s), JSON.stringify(x[k].s), `${k}: and the same game`);
    }
    assert.deepEqual(x.first.s.rng, x.second.s.rng, "one new d20, whichever die it replaces");
    assert.notDeepEqual(x.kept.s.rng, x.first.s.rng);
    const s = w.s;
    search(s);
    const before = JSON.stringify(s);
    for (const take of [INSPIRATION, `${INSPIRATION}:2`, "shield"]) {
      const r = apply(s, { type: "react", prompt: s.pending.n, take }, P);
      assert.equal(r.ok, false, `${take} is not one of the two`);
      assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
    }
    const other = apply(s, { type: "react", prompt: s.pending.n, take: SECOND }, { role: "player", userId: "u2" });
    assert.equal(other.ok, false, "another player cannot answer");
    assert.equal(JSON.stringify(s), before);
    assert.deepEqual(checkOf(answer(s, SECOND)), x.second.ev);
  }
});

test("under `always` a Search asks, as it does without the mark, and offers the same two d20s; `never` asks nothing", () => {
  const w = field(3, { how: "always" });
  search(w.s);
  assert.deepEqual(w.s.pending.ask.options.map((o) => o.reaction), [FIRST, SECOND]);
  assert.equal(w.s.entities.wizard.inspired, true, "nothing is rerolled unasked");
  const n = field(3, { how: "never" }), r = search(n.s);
  assert.equal(n.s.pending, undefined);
  assert.ok(checkOf(r).find, "the roll stands");
});

// The check's own Advantage (laid as Enhance Ability lays it) or Disadvantage (Poisoned): nothing changes here. Its two d20s were offered before, there is nothing to tell apart, and the mark's total follows the new roll.
const owl = (s) => { const fx = startEffect(s, { name: "Owl's Wisdom", spell: "enhance-ability", source: "fighter", conc: false, duration: "1 hour", level: 2 }); fx.parts.push({ target: "wizard", modifier: { on: "check", op: "advantage", scope: { ability: "wis" } } }); };
const poison = (s) => { ok(apply(s, { type: "condition", actor: "wizard", condition: "poisoned" }, DM)); };
test("Advantage or Disadvantage on the check itself: its two d20s are offered as for any such roll, with no words added, and the mark's total follows the new roll", () => {
  for (const [mode, prep] of [["adv", owl], ["dis", poison]]) {
    for (const seed of [2, 3, 5, 8]) {
      const w = field(seed, { prep }), t = three(w), [r1, r2] = t.kept.ev.rolls, bonus = t.kept.ev.bonus;
      assert.equal(t.kept.ev.mode, mode);
      search(w.s);
      assert.deepEqual(w.s.pending.ask.options, [{ reaction: FIRST, name: `Reroll the ${r1}` }, { reaction: SECOND, name: `Reroll the ${r2}` }]);
      assert.equal(w.s.pending.ask.rolled, mode === "adv" ? Math.max(r1, r2) : Math.min(r1, r2));
      for (const [k, at] of [["first", 0], ["second", 1]]) {
        const ev = t[k].ev, now = ev.rolls[at], pair = at === 0 ? [now, r2] : [r1, now];
        assert.deepEqual(ev.rolls, pair);
        assert.equal(ev.roll, mode === "adv" ? Math.max(...pair) : Math.min(...pair));
        // With Advantage the mark adds nothing: the higher of the same two. With Disadvantage the two cancel for the marked creature: the first d20 alone.
        assert.deepEqual(ev.find, mode === "adv" ? { why: ["Hunter's Mark"], mode: "adv", roll: Math.max(...pair), total: Math.max(...pair) + bonus, rolls: pair } : { why: ["Hunter's Mark"], mode: "normal", roll: pair[0], total: pair[0] + bonus });
        assert.match(t[k].r.events.find((e) => e.type === "inspired").why, /^rerolled an ability check: /);
      }
    }
  }
});

// Dim Light: the second d20 is also the one Dim Light's Disadvantage reads, for a creature seen only dimly that the mark is not on. It is one die: its new roll stands there too. The marked creature seen dimly is still
// judged by the first d20 alone (the mark cancels the dimness), so there the new second d20 changes nothing for it.
test("in Dim Light the new second d20 stands wherever that die counts: the lower of the two for another creature seen dimly; the marked creature seen dimly keeps the first d20", () => {
  const dim = (s) => { ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM)); ok(apply(s, { type: "mapEdit", ops: [{ op: "level", level: { id: s.map.levels[0].id, light: "dim" } }] }, DM)); };
  // The second d20 was the lower; its new roll is above the first.
  const w = seedWhere((t) => t.kept.ev.find.rolls[1] < t.kept.ev.find.rolls[0] - 1 && t.second.ev.find.rolls[1] > t.kept.ev.find.rolls[0], { prep: dim });
  const [r1, r2] = w.kept.ev.find.rolls, now = w.second.ev.find.rolls[1], bonus = w.kept.ev.bonus;
  // The other creature, seen dimly: the lower of the two d20s, which was the old second and is now the first.
  let t = three(w, (s) => { s.entities[w.b].hiding = { dc: r1 + bonus }; s.entities[w.a].hiding = { dc: r1 + bonus + 1 }; });
  assert.ok(t.kept.s.entities[w.b].hiding, `kept: the lower d20 (${r2}) does not reach it`);
  assert.equal(t.second.s.entities[w.b].hiding, undefined, `the second d20 rerolled (${now}): the lower of the two is now the first (${r1})`);
  assert.ok(t.second.s.entities[w.a].hiding, "the marked creature seen dimly is judged by the first d20 alone, whatever the second is now");
  assert.equal(t.second.ev.find.total, now + bonus, "though the event tells the mark's pair as in any light");
  assert.equal(t.second.ev.total, r1 + bonus);
});
