// #1907: the one quiet line that says where to make the monsters' turns quicker (pace.js createRunWatch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRunWatch, LONG_RUN_MS, RUN_TIP, RUN_TIP_PREF, TIP_CARDS, tipYields } from '../pace.js';

const here = dirname(fileURLToPath(import.meta.url));
const foeRun = (extra = {}) => ({ encounter: { order: [{ id: 'g1' }, { id: 'h1' }], turn: 0, round: 1 }, entities: { g1: { side: 'foe' }, h1: { side: 'party' } }, ...extra });
const heroTurn = () => ({ encounter: { order: [{ id: 'g1' }, { id: 'h1' }], turn: 1, round: 1 }, entities: { g1: { side: 'foe' }, h1: { side: 'party' } } });
const clock = () => { let t = 0; return { now: () => t, to: (ms) => { t = ms; } }; };
const base = { dm: true, sends: true, hurry: false };

test('a run the DM watches for more than 15 s with no press is told of once', () => {
  const c = clock(), w = createRunWatch(c.now);
  assert.equal(w.see({ ...base, S: foeRun() }), false);
  c.to(LONG_RUN_MS); assert.equal(w.see({ ...base, S: foeRun() }), false, 'not yet: "more than"');
  c.to(LONG_RUN_MS + 1); assert.equal(w.see({ ...base, S: foeRun() }), true);
});

test('never to a player, nor to a screen that does not play the monsters', () => {
  const c = clock(), w = createRunWatch(c.now);
  w.see({ ...base, dm: false, S: foeRun() }); c.to(60000);
  assert.equal(w.see({ ...base, dm: false, S: foeRun() }), false);
  assert.equal(w.see({ ...base, sends: false, S: foeRun() }), false);
});

test('a Skip pressed in the run ends the offer for that run, not for the next', () => {
  const c = clock(), w = createRunWatch(c.now);
  w.see({ ...base, S: foeRun() }); c.to(5000);
  w.see({ ...base, hurry: true, S: foeRun() }); c.to(40000);
  assert.equal(w.see({ ...base, hurry: false, S: foeRun() }), false);
  w.see({ ...base, S: heroTurn() });
  c.to(41000); w.see({ ...base, S: foeRun() }); c.to(60000);
  assert.equal(w.see({ ...base, S: foeRun() }), true);
});

test('a hero\'s turn or a question starts the count again', () => {
  const c = clock(), w = createRunWatch(c.now);
  w.see({ ...base, S: foeRun() }); c.to(14000);
  w.see({ ...base, S: heroTurn() }); c.to(20000);
  assert.equal(w.see({ ...base, S: foeRun() }), false);
  c.to(34000); w.see({ ...base, S: foeRun({ prompt: { id: 1 } }) }); c.to(40000);
  assert.equal(w.see({ ...base, S: foeRun() }), false);
});

test('the line uses the true names, and app.js says it once, keeping it in wrapped storage', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  for (const name of ['DM tools', 'Undo and the pace', 'How fast the table plays out what happens']) { assert.ok(html.includes(name), name); assert.ok(RUN_TIP.includes(name), name); }
  assert.ok(html.includes('id="pace-wait" hidden aria-label="Playing: tap to skip">…</button>'), 'the button is the one called "…"');
  assert.match(RUN_TIP, /Tap the three dots \(…\) beside the die to skip them \(top right of a phone held sideways\)/);
  assert.match(RUN_TIP, /Menu \(top left\), DM tools, Undo and the pace, "How fast/);
  assert.match(app, /prefs\.set\(RUN_TIP_PREF, true\)/);
  assert.match(app, /if \(prefs\.get\(RUN_TIP_PREF\) === true\) return;/);
  assert.equal(RUN_TIP_PREF, 'hextable.skipTipTold');
});

// #1915 (the replay KT31 saw the line "twice, 0.6 s apart"): it was one toast. `toast()` runs `toastClear` 400 ms later, and that rewrote the toast's class attribute even with nothing to take off, which a watcher of the element counts as a second showing.
test('the line is toasted once, and toastClear writes nothing when it has nothing to take off', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.equal(app.match(/toast\(RUN_TIP,/g).length, 1, 'one place says it');
  assert.match(app, /if \(el\.classList\.contains\('clear-pick'\) \|\| el\.classList\.contains\('clear-pick-below'\)\) el\.classList\.remove\('clear-pick', 'clear-pick-below'\);/);
  assert.doesNotMatch(app, /^  el\.classList\.remove\('clear-pick', 'clear-pick-below'\);/m, 'no unconditional rewrite of the class');
});

// #2453: the tip stood over the top of the DM's reaction card.
test('the tip yields to a card that waits for an answer', () => {
  const none = () => false;
  assert.equal(tipYields(foeRun(), none), false);
  assert.equal(tipYields(foeRun({ pending: { n: 1 } }), none), true);
  assert.equal(tipYields(foeRun({ prompt: { n: 1 } }), none), true);
  for (const card of TIP_CARDS) assert.equal(tipYields(foeRun(), (id) => id === card), true, card);
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /if \(yields && !t\.hidden && t\.textContent === RUN_TIP\) t\.hidden = true;/);
});
