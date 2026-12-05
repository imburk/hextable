// The cast panel shows Calm Emotions' two values with a short label each (#1348); other choices keep the plain word.
// app.js is not importable (it starts the page), so the test reads the two lines that make the labels and runs them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../app.js'), 'utf8');
const lines = src.split('\n').filter((l) => /^const (CALM_LABELS|choiceLabel) /.test(l));
assert.equal(lines.length, 2, 'CALM_LABELS and choiceLabel are in app.js');
const choiceLabel = new Function(`${lines.join('\n')}\nreturn choiceLabel;`)();

test('the two calm values carry a label that says what they are', () => {
  assert.match(choiceLabel('calm', 'immunity'), /^Immunity .*Charmed and Frightened/);
  assert.match(choiceLabel('calm', 'indifference'), /^Indifference/);
});
test('other choices are as they were', () => {
  assert.equal(choiceLabel('ability', 'wis'), 'WIS');
  assert.equal(choiceLabel('curse', 'hit-point'), 'Hit point');
  assert.equal(choiceLabel('shape', 'passage'), 'Passage');
});
