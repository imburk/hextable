// #2103 (KT55): the client's minor findings. The pure rules are imported; the style sheets and the page's wiring are read as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onFigure, foeFigure, pastWayWords, PAST_FAR_WORDS, otherStorey } from '../tilepick.js';

const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('the difference line of a smite has its own row in every compact card', () => {
  const css = src('reactionprompt.css');
  assert.match(css, /#rp\.rp-low \.rp-cost\.rp-diff \{ grid-area: diff; \}/);
  const areas = [...css.matchAll(/grid-template-areas: ([^;}]+)/g)].map((m) => m[1]).filter((a) => a.includes('cost'));
  assert.ok(areas.length >= 5);
  for (const a of areas) assert.ok(a.includes('diff'), a);
});

// A figure 60 px tall: its finger is 22 px either side, its drawn width 18.
const hero = { x: 100, y: 200, head: { x: 100, y: 140 }, r: 22 };
const foe = { x: 112, y: 170, head: { x: 112, y: 110 }, r: 22 };
const bodies = { hero, foe };
const tap = (at, picked = 'hero', extra = {}) => foeFigure(picked, { along: ['hero'], under: ['hero', 'foe'], at, body: (id) => bodies[id], foe: (id) => id === 'foe', ...extra });

test('with nothing armed a tap on a foe figure behind the hero is the foe', () => {
  assert.equal(tap([112, 125]), 'foe', 'on the foe above the hero');
  assert.equal(tap([122, 160]), 'foe', 'beside the hero, on the foe');
});
test('the hero keeps its feet and trunk, and a tap on no foe figure', () => {
  assert.equal(tap([105, 185]), 'hero', 'the lower half of the hero, though the foe is drawn there too');
  assert.equal(tap([80, 150]), 'hero', 'in the margin, away from the foe');
  assert.equal(tap([112, 125], 'foe'), 'foe');
  assert.equal(tap([112, 125], null), null);
  assert.equal(tap([112, 125], 'hero', { foe: () => false }), 'hero', 'a friend behind is not taken');
  assert.equal(onFigure([112, 125], null), false);
});

test('a tap past the shown floor names a way only where it is between', () => {
  const ways = [{ id: 'door', name: 'Cell door 2', spots: [{ x: 100, y: 100 }] }];
  assert.equal(pastWayWords(ways, { at: [120, 100], between: () => true }), 'You have not seen past the cell door 2. Ask the DM.');
  assert.equal(pastWayWords(ways, { at: [120, 100], between: () => false }), PAST_FAR_WORDS);
  assert.equal(pastWayWords(ways, { at: [900, 900], between: () => false }), '', 'no open way near: the other words');
  const two = [...ways, { id: 'gate', name: 'Gate', spots: [{ x: 200, y: 100 }] }];
  assert.equal(pastWayWords(two, { at: [110, 100], between: (w) => w.id === 'gate' }), 'You have not seen past the gate. Ask the DM.', 'the one between, not the nearer one');
  assert.match(src('app.js'), /pastWayWords\(ways, \{ at, between: \(w\) => wayBetween\(e, at, w\.id\) \}\)/);
});

test('a raised portcullis takes no tap that met no tile', () => {
  assert.match(src('objectcard.js'), /d\.connects \|\| openDoor\(d, o\) \|\|/);
});

test('the DM looks at the fight when it starts on another storey', () => {
  const at = (z) => ({ pos: { q: 0, r: 0, z } });
  assert.equal(otherStorey(at(-30), at(0)), true);
  assert.equal(otherStorey(at(0), at(5)), false);
  assert.equal(otherStorey(null, at(0)), true);
  assert.equal(otherStorey(at(0), null), false);
  assert.match(src('app.js'), /ev\.type === 'encounterStart' && isDM\(\) && followTurn\(\)\) lookAtFight\(\)/);
});

test('the join bar stands clear of a menu column, and the Turns head does not run its words together', () => {
  assert.match(src('style.css'), /body\.menu-out\[data-menu-shape="columns"\]\[data-menu-wide="yes"\]\[data-drawer="left"\] :is\(#hint, #join\) \{ left: calc\(50% \+ var\(--join-col\) \/ 2\);/);
  assert.match(src('tracker.js'), /<span id="tr-turn"><\/span> <span id="tr-clock">/);
  assert.match(src('style.css'), /#tr-turn:not\(:empty\) \{ margin-right: 10px; \}/);
});

test('the open sheet is drawn again on the update that changes an item count', () => {
  assert.match(src('app.js'), /D\.isOpen && D\.tab === 'sheet' && events\.some\(\(ev\) => \(ev\.type === 'gear' \|\| ev\.type === 'item'\) && ev\.id === selId\)\) refresh\(\);/);
});

test('the hint bar stands clear of a menu column on either side', () => {
  for (const [side, sign] of [['left', '+'], ['right', '-']]) assert.ok(src('style.css').includes(`[data-drawer="${side}"] :is(#hint, #join) { left: calc(50% ${sign} var(--join-col) / 2); max-width: calc(100% - var(--join-col) - 24px); }`), side);
});

test('the lobby takes the lost-link bar down', () => {
  const body = src('app.js').match(/\nfunction showLobby\([\s\S]*?\n\}/)[0];
  assert.match(body, /classList\.remove\('offline'\); \$\('offline-bar'\)\.hidden = true; \$\('offline-why'\)\.hidden = true;/);
});
