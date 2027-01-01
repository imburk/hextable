// Turning a thing in the map editor (#2415): which things are offered Turn. The two buttons themselves are walked by scripts/smoke/editorbar.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'editorturn-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['editor.js', 'shopareas.js', 'symbols.js', 'esc.js']) cpSync(join(here, '..', f), join(tmp, f));
after(() => rmSync(tmp, { recursive: true, force: true }));
const { canTurn, sentTurns } = await import(pathToFileURL(join(tmp, 'editor.js')));
const { CONTENT } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));

test('Turn is offered for a thing in a cell, never for a door or a thing on a line', () => {
  assert.equal(canTurn(CONTENT.objects.chest, { at: { q: 0, r: 0 } }), true);
  assert.equal(canTurn(CONTENT.objects['door-wooden'], { at: { q: 0, r: 0 }, edge: 0 }), false);
  assert.equal(canTurn(CONTENT.objects['door-wooden'], { at: { q: 0, r: 0 }, seg: { a: [0, 0], b: [1, 1] } }), false);
  for (const def of Object.values(CONTENT.objects)) assert.equal(canTurn(def, {}), def.kind !== 'door', def.id);
});

test('at a table that answers late, what was sent stands until the map has answered with it or says something else', () => {
  let t = 0;
  const s = sentTurns({ clock: () => t });
  assert.equal(s.now('a', 0), 0);
  s.sent('a', 0, 60); assert.equal(s.now('a', 0), 60);
  s.sent('a', 0, 120);
  assert.equal(s.now('a', 0), 120);
  assert.equal(s.now('a', 60), 120, 'the first answer has come: the second press still stands');
  s.sent('a', 60, 180);                                          // and a third press builds on it
  assert.equal(s.now('a', 120), 180);
  assert.equal(s.now('a', 180), 180);
  assert.equal(s.now('a', 120), 120, 'answered: an Undo is read at once');
  assert.equal(s.now('b', 300), 300, 'another thing is its own');

  s.sent('a', 0, 60); s.sent('a', 0, 0);                         // Left, then Right
  assert.equal(s.now('a', 0), 0);
  assert.equal(s.now('a', 60), 0, 'the map said 0 before either answer: that answered nothing');
  assert.equal(s.now('a', 0), 0);

  s.sent('a', 0, 60); s.sent('a', 0, 120);
  assert.equal(s.now('a', 240), 240, 'something nobody here sent: another DM page');
  s.sent('a', 0, 60); s.sent('a', 0, 120);
  assert.equal(s.now('a', 120), 120, 'both answers at once');
  s.sent('a', 0, 60); t = 5000;
  assert.equal(s.now('a', 0), 0, 'never answered: it was refused');
});
