// #2142: messages stay off the figures: toasts stand in a strip at the foot, "Your turn" in the top row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('a toast, red or not, is laid at the foot of the map and not at a height of the screen', () => {
  const css = read('style.css');
  const rules = css.split('\n').filter((l) => /^#toast(\.info)? \{/.test(l));
  assert.equal(rules.length, 2);
  assert.match(rules[0], /bottom: var\(--toast-bottom, /);
  assert.match(rules[0], /width: max-content/);
  for (const r of rules) assert.doesNotMatch(r, /top: \d+%|bottom: \d+%/);
  assert.match(read('app.js'), /if \(!el \|\| el\.hidden\) return;\n  toastStrip\(el\);/);
});

test('the turn banner stands in the top row', () => {
  assert.match(read('style.css'), /body > #turn-banner \{ top: max\(8px, var\(--safe-t\)\);/);
});
