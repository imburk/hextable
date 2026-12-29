import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// #2290: what a phone shows while aiming, and while the table waits.
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('no tap hint while the table waits for an answer', () => {
  const fn = app.match(/function tapHint\(e\) \{[\s\S]*?\n\}\n/)?.[0] ?? '';
  assert.ok(fn);
  const make = (S) => new Function('S', 'T', 'MOVE', 'mode', 'tapsFoes', 'up', `let tapNow = null; ${fn}; return tapHint;`)(S, {}, 'move', 'move', () => true, () => true);
  // `entities` is read only past the guard: a state with none shows the guard returned first.
  assert.equal(make({ prompt: { waiting: true } })({}), '');
  assert.equal(make({ pending: { kind: 'reaction' } })({}), '');
  assert.throws(() => make({})({}), TypeError);
});

test('the DM\'s strike offer and the first-steps line are put away too', () => {
  assert.match(app, /!hint && !owedUi && !S\.prompt && !S\.pending \? dmOffer\(\)/);
  assert.match(app, /!owedUi && !S\.prompt && !S\.pending && !llBlocked\(\)/);
});

test('a phone folds the cover list of an aimed spell behind one tap; a desk reads it in the line', () => {
  assert.match(app, /folds = !!cover && shortCard\(\)/);
  assert.match(app, /folds && !mode\.coverOpen \? '' : cover/);
  assert.match(app, /matchMedia\('\(max-width: 480px\), \(max-height: 500px\) and \(pointer: coarse\)'\)/);
});

test('the sheet leaves a strip of map while a spell is aimed on a phone', () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width: 480px\) \{ body\.spell-aim\[data-menu-shape="sheet"\]:not\(\.aim-fold\) #drawer/);
});
