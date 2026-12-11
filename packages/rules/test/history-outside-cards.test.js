// #1668 (DEBT T347, from #1607/#1609). The history reads who made a card of the DM's to-do tray exactly: it keeps, for each open card, the share of its count its own steps made,
// and a rewind takes back only that share. A card made outside history (the leave note, `release`) is the whole of its count outside; a note counted on it by a step is the history's.
// The share is kept in the history (in its steps and pins), never in the game, and the tray is never sent to a player.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { createHistory, mark } from "../src/history.js";
import { noteManual } from "../src/todo.js";
import { newGame } from "../src/scenario.js";
import { playerView } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const note = (s, name) => noteManual(s, { type: "manual", actor: null, name, text: `${name}: the DM runs it.` });
const names = (s) => (s.todo?.cards ?? []).map((c) => c.name);
const card = (s, name) => s.todo.cards.find((c) => c.name === name);
const tick = (s) => { s.clock = (s.clock ?? 0) + 1; };
// A step as the server records it: the change, then the step in the history.
function step(s, h, label, change) { const before = mark(s); change(); h.record(before, s, label); }
const done = (s, h, name) => step(s, h, "settled", () => ok(apply(s, { type: "todoDone", n: card(s, name).n }, DM)));
const pin = (s, h) => h.track({ type: "startEncounter" }, [{ type: "encounterStart" }], mark(s), s);
// A history that has read the tray, and a game with a card from before it.
function table() { const s = newGame(7), h = createHistory(); step(s, h, "first", () => tick(s)); return { s, h }; }
const numbersOk = (s) => {
  const ns = s.todo.cards.map((c) => c.n);
  assert.equal(new Set(ns).size, ns.length, "no two cards share a number");
  assert.ok(s.todo.n >= Math.max(0, ...ns, ...s.todo.cards.map((c) => c.up)), "the counter is above every number");
};

test("T347 (1): an outside card the DM settles and then undoes is still outside: a rewind carries it", () => {
  const { s, h } = table();
  pin(s, h);
  step(s, h, "made", () => note(s, "History card"));
  note(s, "Outside card");                                  // made outside history
  done(s, h, "Outside card");
  assert.deepEqual(names(s), ["History card"]);
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["History card", "Outside card"]);
  const was = JSON.stringify(s);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Outside card"], "the history's card went, the outside card stayed");
  numbersOk(s);
  // The rewind, its undo and its redo keep it, and so does a second rewind.
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), was, "byte for byte");
  assert.ok(h.redo(s));
  assert.deepEqual(names(s), ["Outside card"]);
  assert.ok(h.undo(s));
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Outside card"]);
});

test("T347 (1): the same when the card was settled and undone twice, and redone", () => {
  const { s, h } = table();
  pin(s, h);
  note(s, "Outside card");
  done(s, h, "Outside card");
  assert.ok(h.undo(s)); assert.ok(h.redo(s)); assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["Outside card"]);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Outside card"]);
});

test("T347 (2): an outside note that counts on a card the history made is carried, once, without the history's count", () => {
  const { s, h } = table();
  pin(s, h);
  step(s, h, "made", () => note(s, "Shared"));
  note(s, "Shared");                                        // the same words, outside: counts on the history's card
  assert.equal(card(s, "Shared").count, 2);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Shared"], "the outside note stayed");
  assert.equal(card(s, "Shared").count, undefined, "a count of one: only the outside share");
  numbersOk(s);
  // Two outside notes on it, one more by the history: the outside two stay.
  const t = table();
  pin(t.s, t.h);
  step(t.s, t.h, "made", () => note(t.s, "Shared"));
  note(t.s, "Shared"); note(t.s, "Shared");
  step(t.s, t.h, "made again", () => note(t.s, "Shared"));
  assert.equal(card(t.s, "Shared").count, 4);
  assert.ok(t.h.rewind(t.s, "fight"));
  assert.equal(card(t.s, "Shared").count, 2);
});

test("T347 (3a): a history note counted on an outside card is not carried in the outside card's count", () => {
  const { s, h } = table();
  pin(s, h);
  note(s, "Shared");                                        // outside, after the pin
  step(s, h, "made again", () => note(s, "Shared"));         // the history counts on it
  assert.equal(card(s, "Shared").count, 2);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Shared"]);
  assert.equal(card(s, "Shared").count, undefined, "the outside share is one");
  // An undo of the step that counted it gives the outside card back, and a rewind then carries it just the same.
  const t = table();
  pin(t.s, t.h);
  note(t.s, "Shared");
  step(t.s, t.h, "made again", () => note(t.s, "Shared"));
  assert.ok(t.h.undo(t.s));
  assert.equal(card(t.s, "Shared").count, undefined);
  assert.ok(t.h.rewind(t.s, "fight"));
  assert.equal(card(t.s, "Shared").count, undefined);
  assert.deepEqual(names(t.s), ["Shared"]);
});

test("T347 (3b): a history card the history settled and an undo put back, beside an outside card with the same words, is the history's", () => {
  const { s, h } = table();
  pin(s, h);
  step(s, h, "made", () => note(s, "Twin"));
  const historyN = card(s, "Twin").n;
  done(s, h, "Twin");
  note(s, "Twin");                                          // outside, the same words, while the first is settled
  const outsideN = card(s, "Twin").n;
  assert.notEqual(outsideN, historyN);
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["Twin", "Twin"], "both open");
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Twin"], "only the outside one");
  assert.equal(s.todo.cards[0].n, outsideN);
  numbersOk(s);
});

test("T347 (3b): the same where the outside card takes the number the history's card had", () => {
  const { s, h } = table();
  pin(s, h);
  step(s, h, "made", () => note(s, "Twin"));
  assert.ok(h.undo(s));                                      // the counter goes back: the next card has the same number
  note(s, "Twin");                                          // outside, the same words and number
  assert.ok(h.redo(s));                                      // the history's card comes back, the outside one is renumbered
  assert.equal(s.todo.cards.length, 2);
  numbersOk(s);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Twin"], "one of them: the outside one");
  numbersOk(s);
});

test("T347 (3c): a note made before the pin and again after it is one card on a rewind, not two", () => {
  // Outside before the pin, outside again after it (a count of two): the pin's card is the same card, and the later count is carried on it.
  const a = table();
  note(a.s, "L");
  pin(a.s, a.h);
  note(a.s, "L");
  step(a.s, a.h, "other", () => note(a.s, "History card"));
  assert.equal(card(a.s, "L").count, 2);
  assert.ok(a.h.rewind(a.s, "fight"));
  assert.deepEqual(names(a.s), ["L"], "one card");
  assert.equal(card(a.s, "L").count, 2, "the outside note made after the pin counts");
  // Outside before the pin, the history again after it: one card, as the pin had it.
  const b = table();
  note(b.s, "L");
  pin(b.s, b.h);
  step(b.s, b.h, "made again", () => note(b.s, "L"));
  assert.equal(card(b.s, "L").count, 2);
  assert.ok(b.h.rewind(b.s, "fight"));
  assert.deepEqual(names(b.s), ["L"]);
  assert.equal(card(b.s, "L").count, undefined);
  // The history before the pin and again after it: one card, as the pin had it.
  const c = table();
  step(c.s, c.h, "made", () => note(c.s, "L"));
  pin(c.s, c.h);
  step(c.s, c.h, "made again", () => note(c.s, "L"));
  assert.ok(c.h.rewind(c.s, "fight"));
  assert.deepEqual(names(c.s), ["L"]);
  assert.equal(card(c.s, "L").count, undefined);
  // And the rewind is undone and redone as it was.
  const before = JSON.stringify(c.s);
  assert.ok(c.h.undo(c.s));
  assert.equal(card(c.s, "L").count, 2);
  assert.ok(c.h.redo(c.s));
  assert.equal(JSON.stringify(c.s), before);
});

test("the history's reading is not in the game, and a player is sent no tray", () => {
  const { s, h } = table();
  step(s, h, "made", () => note(s, "History card"));
  note(s, "Outside card");
  step(s, h, "made", () => note(s, "Later"));
  assert.ok(h.undo(s)); assert.ok(h.redo(s));
  for (const c of s.todo.cards) assert.deepEqual(Object.keys(c).filter((k) => !["n", "up", "t", "kind", "actor", "name", "text", "ids", "waits", "partial", "count"].includes(k)), [], "no mark on a card");
  // A game played with no history reaches the same state.
  const plain = newGame(7);
  tick(plain); note(plain, "History card"); note(plain, "Outside card"); note(plain, "Later");
  assert.equal(JSON.stringify(s.todo), JSON.stringify(plain.todo));
  const seen = JSON.stringify(playerView(s));
  assert.ok(!seen.includes("Outside card") && !seen.includes('"todo"') && !seen.includes('"h"'), "a player is sent none of it");
});

test("a history dumped and restored keeps the reading: the outside cards are still carried", () => {
  const { s, h } = table();
  pin(s, h);
  step(s, h, "made", () => note(s, "History card"));
  note(s, "Outside card");
  done(s, h, "Outside card");
  assert.ok(h.undo(s));
  const d = JSON.parse(JSON.stringify(h.dump()));
  const t = structuredClone(s), back = createHistory();
  assert.equal(back.restore(d), true);
  assert.ok(back.rewind(t, "fight"));
  assert.deepEqual(names(t), ["Outside card"]);
  // A reading that is damaged is not kept, and refuses nothing else.
  for (const bad of [{ tray: [1], outside: [], reg: [{ n: "1" }] }, { tray: [1], outside: [], reg: "x" }]) {
    const x = JSON.parse(JSON.stringify(h.dump()));
    x.todo = bad;
    assert.equal(createHistory().restore(x), true);
  }
});

test("a history that never read the tray carries no card, as before", () => {
  const s = newGame(7), h = createHistory();
  pin(s, h);
  note(s, "Outside card");
  const was = JSON.stringify(s);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), []);
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), was);
});

// ---------- #1678 (DEBT T381): an undo takes the step's share off a card, and keeps the outside notes counted on it since ----------
// The notes counted under some words: summed over the cards that say them (a redo can bring back a card beside an outside one with the same words, DEBT T387).
const countOf = (s, name) => (s.todo?.cards ?? []).filter((x) => x.name === name).reduce((n, c) => n + (c.count ?? 1), 0);

test("T381: a step counts on an outside card, an outside note counts on it again: undo takes off the step's share only, redo puts it back", () => {
  const { s, h } = table();
  note(s, "Shared");                                        // outside: count 1
  step(s, h, "counted", () => note(s, "Shared"));            // the step's share: count 2
  tick(s); note(s, "Shared");                               // outside again: count 3
  assert.equal(countOf(s, "Shared"), 3);
  const before = JSON.stringify(s);
  assert.ok(h.undo(s));
  assert.equal(countOf(s, "Shared"), 2, "the outside notes stay: the first and the one counted since");
  assert.equal(s.todo.cards.length, 1);
  numbersOk(s);
  for (const c of s.todo.cards) assert.ok(!("h" in c), "no mark on a card");
  assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), before, "redo is the inverse, byte for byte");
  // And again from the redo.
  assert.ok(h.undo(s)); assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), before);
});

test("T381: a card the step made, with an outside note counted on it since, stays with the outside count", () => {
  const { s, h } = table();
  step(s, h, "made", () => note(s, "Fresh"));
  note(s, "Fresh");                                         // outside, the same words: counts on the history's card
  assert.equal(countOf(s, "Fresh"), 2);
  const before = JSON.stringify(s);
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["Fresh"], "the outside note is not lost");
  assert.equal(countOf(s, "Fresh"), 1);
  numbersOk(s);
  assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), before);
  // With no outside note it goes, as before.
  const t = table();
  step(t.s, t.h, "made", () => note(t.s, "Fresh"));
  assert.ok(t.h.undo(t.s));
  assert.deepEqual(names(t.s), []);
});

test("T381: with no outside note counted since, the card is put back whole, as before (its number, its time)", () => {
  const { s, h } = table();
  note(s, "Shared");
  const was = JSON.stringify(s);
  tick(s);
  const was2 = JSON.stringify(s);
  step(s, h, "counted", () => note(s, "Shared"));
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), was2);
  assert.notEqual(was2, was);
});

test("T381: an outside note counted between the undo and the redo stays, and redo puts back just the step's share", () => {
  const { s, h } = table();
  note(s, "Shared");
  step(s, h, "counted", () => note(s, "Shared"));
  assert.ok(h.undo(s));
  assert.equal(countOf(s, "Shared"), 1);
  note(s, "Shared");                                        // outside, with the step undone
  assert.equal(countOf(s, "Shared"), 2);
  assert.ok(h.redo(s));
  assert.equal(countOf(s, "Shared"), 3);
  assert.ok(h.undo(s));
  assert.equal(countOf(s, "Shared"), 2, "the outside two");
  numbersOk(s);
});

test("T381: a rewind after such an undo carries the outside notes only", () => {
  const { s, h } = table();
  pin(s, h);
  note(s, "Shared");
  step(s, h, "counted", () => note(s, "Shared"));
  note(s, "Shared");
  assert.ok(h.undo(s));
  assert.equal(countOf(s, "Shared"), 2);
  assert.ok(h.rewind(s, "fight"));
  assert.equal(countOf(s, "Shared"), 2, "two outside notes");
  assert.ok(h.undo(s));
  assert.equal(countOf(s, "Shared"), 2);
  assert.ok(h.redo(s));
  assert.equal(countOf(s, "Shared"), 2);
});

test("T381: the step's share is kept in a dump: a restored history takes it off the same way, and a damaged one is refused", () => {
  const { s, h } = table();
  note(s, "Shared");
  step(s, h, "counted", () => note(s, "Shared"));
  note(s, "Shared");
  const d = JSON.parse(JSON.stringify(h.dump()));
  const t = structuredClone(s), back = createHistory();
  assert.equal(back.restore(d), true);
  assert.ok(back.undo(t));
  assert.equal(countOf(t, "Shared"), 2);
  assert.ok(back.redo(t));
  assert.equal(countOf(t, "Shared"), 3);
  const bad = JSON.parse(JSON.stringify(h.dump()));
  const op = bad.undos.flatMap((x) => x.ops).find((o) => o.k);
  assert.ok(op?.k.by?.length, "the step holds what it changed");
  op.k.by[0].d = "1";
  assert.equal(createHistory().restore(bad), false);
  // A step from before this has no `by`: it puts the card back whole, as it did.
  const old = JSON.parse(JSON.stringify(h.dump()));
  for (const x of old.undos) for (const o of x.ops) if (o.k) delete o.k.by;
  const u = structuredClone(s), c = createHistory();
  assert.equal(c.restore(old), true);
  assert.ok(c.undo(u));
  assert.equal(countOf(u, "Shared"), 1);
});

// A seeded generator (the rules never use Math.random; neither does this test).
function gen(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test("T381: random sequences of steps, outside notes, undos and redos: the outside share is never lost, and undo-all then redo-all is exact", () => {
  const WORDS = ["A", "B", "C"];
  for (let seed = 1; seed <= 150; seed++) {
    const rnd = gen(seed), pick = (xs) => xs[Math.floor(rnd() * xs.length)];
    const s = newGame(7), h = createHistory();
    step(s, h, "first", () => tick(s));
    pin(s, h);
    const outside = { A: 0, B: 0, C: 0 };            // outside notes made, by words
    const steps = [[]], undone = [];                 // the model of the history: each step's notes, newest last (the first step is the tick `table()` made)
    const expect = () => {
      const want = { A: 0, B: 0, C: 0 };
      for (const w of WORDS) want[w] = outside[w];
      for (const st of steps) for (const w of st) want[w]++;
      return want;
    };
    const check = (what) => {
      const want = expect();
      for (const w of WORDS) assert.equal(countOf(s, w), want[w], `seed ${seed}, after ${what}: "${w}"`);
      assert.ok((s.todo?.cards ?? []).every((c) => WORDS.includes(c.name) && want[c.name] > 0), `seed ${seed}, after ${what}: no stray card`);
      if (s.todo) numbersOk(s);
      for (const c of s.todo?.cards ?? []) assert.ok(!("h" in c), "no mark");
    };
    for (let i = 0; i < 25; i++) {
      const r = rnd();
      if (r < 0.3) { const ws = rnd() < 0.7 ? [pick(WORDS)] : [pick(WORDS), pick(WORDS)]; step(s, h, "notes", () => { for (const w of ws) note(s, w); }); steps.push(ws); undone.length = 0; check("a step"); }
      else if (r < 0.5) { const w = pick(WORDS); tick(s); note(s, w); outside[w]++; check("an outside note"); }
      else if (r < 0.55) { step(s, h, "tick", () => tick(s)); steps.push([]); undone.length = 0; check("a tick step"); }
      else if (r < 0.8) { if (h.undo(s)) { undone.push(steps.pop()); check("an undo"); } }
      else if (h.redo(s)) { steps.push(undone.pop()); check("a redo"); }
    }
    // Undo everything and redo it all: nothing was changed from outside in between, so the game is exactly as it was.
    while (h.redo(s)) { steps.push(undone.pop()); check("redo to the end"); }
    const end = JSON.stringify(s);
    let n = 0;
    while (h.undo(s)) { undone.push(steps.pop()); n++; check("undo all"); }
    while (h.redo(s)) { steps.push(undone.pop()); check("redo all"); }
    assert.equal(JSON.stringify(s), end, `seed ${seed}: undo all and redo all is the same game (${n} steps)`);
    // The history's run equals a replay with no history: the same notes by words.
    const plain = newGame(7);
    tick(plain);
    for (const w of WORDS) for (let k = 0; k < expect()[w]; k++) note(plain, w);
    for (const w of WORDS) assert.equal(countOf(plain, w), countOf(s, w), `seed ${seed}: replay`);
    // A rewind to the pin takes the history's share and carries the outside notes.
    assert.ok(h.rewind(s, "fight"));
    for (const w of WORDS) assert.equal(countOf(s, w), outside[w], `seed ${seed}: the rewind carries the outside share of "${w}"`);
    if (s.todo) numbersOk(s);
  }
});
