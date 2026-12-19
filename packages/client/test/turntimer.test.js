// #1819 (3): the turn timer says what it is the first time it shows on a device, is quiet in colour, and can be switched off in Settings for that device.
// waiting.js drawn against a stand-in for the page, laid beside the rules as ./shared the way the page has them (as waiting.test.js does).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'turntimer-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const W = await import(pathToFileURL(join(tmp, 'waiting.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const DM = { role: 'dm', userId: 'dm' };

function fight() {
  const s = newGame(7), foe = Object.values(s.entities).find((e) => e.side === 'foe');
  assert.ok(apply(s, { type: 'startEncounter', center: foe.pos, radius: 14 }, DM).ok);
  return s;
}
// A stand-in page: elements are plain objects, the body a list; the interval is not started.
function page(s, store = {}, onPrefs = true) {
  const made = [], body = { classList: { toggle() {}, remove() {}, contains: () => false }, append: (...els) => made.push(...els) };
  const el = () => ({ hidden: false, textContent: '', dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, setAttribute() {}, append() {} });
  const was = { document: globalThis.document, setInterval: globalThis.setInterval };
  globalThis.document = { createElement: el, body, getElementById: () => null };
  globalThis.setInterval = () => 0;
  let t = 1000;
  const prefs = onPrefs ? { get: (k) => store[k], set: (k, v) => { store[k] = v; } } : undefined;
  const w = W.initWaiting({ state: () => s, isDM: () => true, plays: () => false, skip() {}, note: null, now: () => t, prefs });
  globalThis.setInterval = was.setInterval;      // the stand-in page stays up: refresh() draws into it
  const [note, why] = made;
  return { w, note, why, store, at: (ms) => { t = 1000 + ms; w.refresh(); } };
}

test('the first time the timer shows on a device it says what it is; the next time it does not', () => {
  const s = fight(), p = page(s);
  p.at(0);
  assert.equal(p.note.hidden, true, 'no timer before the turn has gone long');
  p.at(W.SLOW_MS + 5000);
  assert.equal(p.note.hidden, false);
  assert.match(p.note.textContent, / · 0:50$/, 'the timer words are as they were: nothing added to them');
  assert.equal(p.why.hidden, false);
  assert.equal(p.why.textContent, 'Counts up so the table can see who is thinking. Nothing happens when it gets long.');
  assert.equal(W.TIMER_WHY, p.why.textContent);
  assert.equal(p.store['hextable.turnTimerTold'], true, 'kept on this device');
  p.at(W.SLOW_MS + 9000);
  assert.equal(p.why.hidden, false, 'it stays up with the timer');
  // The next turn: the timer is gone, then comes back on a long turn.
  s.encounter.turn = (s.encounter.turn + 1) % s.encounter.order.length;
  p.at(W.SLOW_MS + 9100);
  assert.equal(p.note.hidden, true);
  assert.equal(p.why.hidden, true);
  p.at(W.SLOW_MS * 2 + 20000);
  assert.equal(p.note.hidden, false, 'a long turn shows the timer again');
  assert.equal(p.why.hidden, true, 'and does not say again what it is');
});

test('a device that was told before is not told again', () => {
  const p = page(fight(), { 'hextable.turnTimerTold': true });
  p.at(0); p.at(W.SLOW_MS + 1000);
  assert.equal(p.note.hidden, false);
  assert.equal(p.why.hidden, true);
});

test('switched off in Settings, the timer never shows, and nothing is said about it', () => {
  const p = page(fight(), { 'hextable.turnTimer': false });
  p.at(0); p.at(W.SLOW_MS * 3);
  assert.equal(p.note.hidden, true);
  assert.equal(p.why.hidden, true);
  assert.notEqual(p.store['hextable.turnTimerTold'], true, 'it was never shown, so it was never explained');
});

test('with no storage the timer still shows, and says what it is once', () => {
  const p = page(fight(), {}, false);
  p.at(0); p.at(W.SLOW_MS + 1000);
  assert.equal(p.note.hidden, false); assert.equal(p.why.hidden, false);
});

test('the timer is quiet: its long-turn state has no accent colour and no animation; Settings has the switch for this device only', () => {
  const css = readFileSync(join(here, '../waiting.css'), 'utf8');
  const nudge = css.split('\n').filter((l) => /nudge/.test(l)).join('\n');
  assert.doesNotMatch(nudge, /var\(--accent\)|animation|@keyframes/);
  assert.doesNotMatch(css, /@keyframes wait-nudge/);
  const html = readFileSync(join(here, '../index.html'), 'utf8'), set = readFileSync(join(here, '../settings.js'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(html, /id="set-turntimer"/);
  assert.match(set, /prefs\.get\('hextable\.turnTimer'\) !== false/);
  assert.match(set, /prefs\.set\('hextable\.turnTimer', ev\.target\.checked\)/);
  assert.match(app, /initWaiting\(\{[^\n]*prefs \}\)/, 'the page gives the timer its preferences');
});
