// #1735, the phone pass: DM tools > Creatures is short bars with one section open at a time (spawnfind.js mountFolds), and a finder's results stay above
// a phone's keyboard (listRoom, scrollNeed, keyboardUp). The page as written (index.html) must still hold every control it held.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FOLDS, FOLD_FALLBACK, mountFolds, keyboardUp, listRoom, scrollNeed, MIN_ROOM } from '../spawnfind.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../drawer.css', import.meta.url), 'utf8');
const screenHtml = (() => { const a = html.indexOf('<div class="sec-screen" id="dm-sec-creatures"'); const b = html.indexOf('<div class="sec-screen"', a + 10); assert.ok(a > 0 && b > a); return html.slice(a, b); })();

// A page as small as mountFolds needs: elements with classes, children, `before`, attributes, `hidden`, and a MutationObserver that is told by hand.
class El {
  constructor(tag, id = '') { this.tag = tag; this.id = id; this.children = []; this.parent = null; this.attrs = {}; this.dataset = {}; this.hidden = false; this.className = ''; this.cls = new Set(); this.textContent = ''; this.classList = { add: (c) => this.cls.add(c), contains: (c) => this.cls.has(c), toggle: (c, on) => (on ? this.cls.add(c) : this.cls.delete(c)) }; }
  setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k]; }
  append(...n) { for (const x of n) { x.parent = this; this.children.push(x); } }
  before(x) { const i = this.parent.children.indexOf(this); x.parent = this.parent; this.parent.children.splice(i, 0, x); }
  querySelector(sel) { const m = sel.match(/^:scope > #([\w-]+)$/); return m ? this.children.find((c) => c.id === m[1]) ?? null : null; }
  get ownerDocument() { return { createElement: (t) => new El(t) }; }
}
const observers = [];
globalThis.MutationObserver = class { constructor(fn) { this.fn = fn; observers.push(this); } observe(el) { this.el = el; } };
const screenOf = (hide = []) => { const s = new El('div', 'dm-sec-creatures'); for (const d of FOLDS) { const e = new El('section', d.id); e.hidden = hide.includes(d.key); s.append(e); } return s; };
const bars = (s) => s.children.filter((c) => c.className === 'fold-bar');
const openKeys = (s) => bars(s).filter((b) => b.attrs['aria-expanded'] === 'true').map((b) => b.dataset.fold);

test('the Creatures screen of index.html holds every section a fold is made for, as its direct children, and no control was taken out', () => {
  for (const d of FOLDS) assert.match(screenHtml, new RegExp(`\\n  <section id="${d.id}"`), `${d.id} is a section of the screen`);
  // the ids of the screen as they were before the folds (#1735): none may go
  for (const id of ['dm-spawn', 'dm-hidden', 'dm-cond', 'dm-cond-set', 'dm-cond-clear', 'dm-place', 'dm-hide', 'dm-remove', 'dm-fly', 'dm-size', 'dm-rest', 'dm-rest-all', 'dm-remove-sure', 'dm-remove-yes', 'dm-remove-no', 'dm-refresh-party', 'dm-legendary', 'dm-chars', 'dm-characters', 'dm-characters-text', 'dm-level-set', 'dm-give', 'dm-askroll', 'dm-qe']) assert.ok(screenHtml.includes(`id="${id}"`), id);
  assert.equal(new Set(FOLDS.map((d) => d.key)).size, FOLDS.length);
});

test('opening the screen shows the bars and no section; one tap opens one and shuts the other', () => {
  const s = screenOf(), f = mountFolds(s);
  assert.deepEqual(bars(s).map((b) => b.dataset.fold), FOLDS.map((d) => d.key));
  assert.equal(bars(s).length, 7);
  assert.deepEqual(openKeys(s), []);
  assert.equal(f.current, '');
  f.open('give'); assert.deepEqual(openKeys(s), ['give']);
  bars(s)[2].onclick(); assert.deepEqual(openKeys(s), ['creatures'], 'a second bar opens and the first shuts');
  assert.equal(s.children.filter((c) => c.cls.has('open')).length, 1);
  assert.equal(s.children.find((c) => c.cls.has('open')).id, 'dm-creatures-box');
  bars(s)[2].onclick(); assert.deepEqual(openKeys(s), [], 'the open bar shuts by a second tap');
  for (const b of bars(s)) assert.equal(b.attrs['aria-controls'], FOLDS.find((d) => d.key === b.dataset.fold).id);
});

test('a bar is put before its section, and mounting twice changes nothing', () => {
  const s = screenOf(), f = mountFolds(s);
  s.children.forEach((c, i) => { if (c.cls.has('fold-sec')) assert.equal(s.children[i - 1].className, 'fold-bar'); });
  const n = s.children.length;
  assert.equal(mountFolds(s), f); assert.equal(s.children.length, n);
});

test('a section the table has no use for has no bar, and what stands in for it is opened', () => {
  const s = screenOf(['chars', 'bring']), f = mountFolds(s);
  assert.deepEqual(bars(s).filter((b) => !b.hidden).map((b) => b.dataset.fold), ['give', 'askroll', 'creatures', 'legendary', 'qe']);
  assert.equal(f.open('chars'), 'qe'); assert.equal(FOLD_FALLBACK.chars, 'qe'); assert.deepEqual(openKeys(s), ['qe']);
  assert.equal(f.open('bring'), '', 'a hidden section with nothing to stand in for it opens nothing');
  assert.equal(f.open('nope'), '');
  // the section shows up later (a table is joined): its bar follows, and one that goes while open is shut
  f.open('qe'); const chars = s.children.find((c) => c.id === 'dm-chars-box'), bar = bars(s).find((b) => b.dataset.fold === 'chars');
  chars.hidden = false; observers.find((o) => o.el === chars).fn(); assert.equal(bar.hidden, false);
  f.open('chars'); chars.hidden = true; observers.find((o) => o.el === chars).fn(); assert.equal(bar.hidden, true); assert.equal(f.current, '');
});

test('the style sheet shows the open section only, every section on one page, and never a hidden one', () => {
  assert.match(css, /\.sec-screen\.folds > \.fold-sec:not\(\.open\) \{ display: none; \}/);
  assert.match(css, /#dm\[data-sec="all"\] \.sec-screen\.folds > \.fold-sec:not\(\[hidden\]\) \{ display: block;/);
  assert.match(css, /#dm\[data-sec="all"\] \.sec-screen\.folds > \.fold-bar \{ display: none; \}/);
  assert.match(css, /\.sec-screen\.folds > \.fold-bar \{[^}]*min-height: 48px/, 'a bar is at least 44 px for a finger');
});

test('a keyboard is up when the visible window is clearly shorter than the window', () => {
  assert.equal(keyboardUp({ innerHeight: 844, vvHeight: 844 }), false);
  assert.equal(keyboardUp({ innerHeight: 844, vvHeight: 800 }), false, 'a browser bar is not a keyboard');
  assert.equal(keyboardUp({ innerHeight: 844, vvHeight: 520 }), true);
});

test('the list gets the room from its top to the bottom of what is seen, never under the least', () => {
  assert.equal(listRoom({ listTop: 200, viewTop: 0, viewHeight: 500 }), 292);
  assert.equal(listRoom({ listTop: 200, viewTop: 100, viewHeight: 500 }), 392, 'the visible window may be scrolled down (offsetTop)');
  assert.equal(listRoom({ listTop: 480, viewTop: 0, viewHeight: 500 }), MIN_ROOM, 'a list at the very bottom still gets the least');
});

test('the page scrolls only as far as shows a few rows, and never takes the box off the top', () => {
  assert.equal(scrollNeed({ listTop: 200, boxTop: 150, viewTop: 0, viewHeight: 500 }), 0, 'rows already in view');
  const n = scrollNeed({ listTop: 480, boxTop: 430, viewTop: 0, viewHeight: 500 });
  assert.ok(n > 0 && n <= 430 - 4 && 480 - n + Math.min(MIN_ROOM, 500 / 3) <= 500 - 8 + 1, `scrolled ${n}`);
  assert.equal(scrollNeed({ listTop: 900, boxTop: 60, viewTop: 0, viewHeight: 400 }), 56, 'the box stays 4 px from the top');
  assert.equal(scrollNeed({ listTop: 900, boxTop: 2, viewTop: 0, viewHeight: 400 }), 0);
});
