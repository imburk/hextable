// The cast panel's words for Calm Emotions' two values (#1348): `choiceLabel` in app.js, read out of its source (app.js starts the whole client and cannot be imported).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../app.js'), 'utf8');
const line = (name) => src.split('\n').find((l) => l.startsWith(`const ${name} =`)) ?? assert.fail(`app.js has no "const ${name} ="`);
const choiceLabel = new Function(`${line('CALM_LABELS')}\n${line('choiceLabel')}\n${line('choiceWord')}\nreturn choiceLabel;`)();

test('the two calm values are shown with a short label each', () => {
  assert.equal(choiceLabel('calm', 'immunity'), 'Immunity (to Charmed and Frightened)');
  assert.match(choiceLabel('calm', 'indifference'), /^Indifference \(/);
});
test('other choices keep their words', () => {
  assert.equal(choiceLabel('ability', 'wis'), 'WIS');
  assert.equal(choiceLabel('curse', 'poor-health'), 'Poor health');
  assert.equal(choiceLabel('damageType', 'fire'), 'Fire');
  assert.equal(choiceLabel('calm', 'other'), 'Other');
});
