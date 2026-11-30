// Halfling Luck in the log (issue #1067, DEBT T123 (1)): every event that carries `luck` says so in its line, in words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { luckWords, withLuck } from '../luck.js';

const here = dirname(fileURLToPath(import.meta.url));

test('one reroll reads "Luck: rolled 1, rerolled 14."', () => {
  assert.equal(luckWords({ luck: [{ name: 'Luck', was: 1, now: 14 }] }), 'Luck: rolled 1, rerolled 14.');
});
test('each d20 rolled again has its own entry', () => {
  assert.equal(luckWords({ luck: [{ name: 'Luck', was: 1, now: 14 }, { name: 'Luck', was: 1, now: 1 }] }), 'Luck: rolled 1, rerolled 14; rolled 1, rerolled 1.');
});
test('no luck, an empty list or a malformed entry says nothing', () => {
  for (const ev of [{}, null, { luck: [] }, { luck: 'x' }, { luck: [{ was: 1 }] }, { luck: [{ was: 1, now: 99 }] }]) assert.equal(luckWords(ev), '');
});
test('the line keeps its class and kind and gains the sentence, for an attack, a save, a check and a death save', () => {
  const luck = [{ name: 'Luck', was: 1, now: 14 }];
  for (const type of ['attack', 'save', 'check', 'deathSave']) {
    const l = withLuck(['Pip rolls: 14.', 'bad', 'combat'], { type, luck });
    assert.deepEqual(l, ['Pip rolls: 14. Luck: rolled 1, rerolled 14.', 'bad', 'combat']);
  }
  const plain = ['Pip rolls: 14.', '', 'combat'];
  assert.equal(withLuck(plain, { type: 'check' }), plain);
  assert.equal(withLuck(null, { luck }), null);
});
test('the log reads every line through withLuck', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /import \{ luckWords, withLuck \} from '\.\/luck\.js'/);
  assert.match(app, /return d \? withLuck\(\[d\[0\], d\[1\] \|\| '', kindOf\(ev\)\], ev\) : null;/);
});
test("the start of a fight says each creature's Luck by name, from its entry in the order (#1070)", () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /ev\.order\.filter\(\(o\) => luckWords\(o\)\)\.map\(\(o\) => ` \$\{n\(o\.id\)\}: \$\{luckWords\(o\)\}`\)/);
  assert.equal(luckWords({ id: 'a', init: 15, luck: [{ name: 'Luck', was: 1, now: 12 }] }), 'Luck: rolled 1, rerolled 12.');
});
