// #2380: the log's words for what a spell used up. hints.js is pure; what app.js does with it is read from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { goneWords, spentCoinWords } from '../hints.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('a material is said to be used up, never as what is left or no longer had', () => {
  const ev = { type: 'gear', id: 'h', item: 'Diamond Dust (100 GP)', why: 'spell', taken: true };
  assert.equal(goneWords('Ilya', ev), 'Ilya used up Diamond Dust (100 GP).');
  assert.equal(goneWords('Ilya', ev, '', 1), 'Ilya used up Diamond Dust (100 GP).', 'whatever the screen counts');
});

test('coins a spell used up have words', () => {
  assert.equal(spentCoinWords('Ilya', { type: 'coins', id: 'h', why: 'spell', taken: { cp: 2 }, spell: 'Gentle Repose' }), 'Ilya used 2 CP for Gentle Repose.');
  assert.match(app, /case 'coins': \{ if \(ev\.why === 'spell'\) return \[spentCoinWords\(n\(ev\.id\), ev\)\];/);
});
