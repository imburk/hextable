// The log's line for a follower left behind (#1766), read from app.js's own source (the page cannot be imported): the engine's own words for the cause, and the hazard when it is named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../app.js'), 'utf8');
const caseSrc = src.match(/^    case 'follow': .*$/m)?.[0];
assert.ok(caseSrc, "app.js has the 'follow' case");
const names = { rogue: 'Rogue', fighter: 'Fighter' };
const words = new Function('n', 'SHAPE_WORDS', `return (ev) => { switch (ev.type) { ${caseSrc} } };`)((id) => names[id], {});

test('a follower left behind: the line gives the cause the engine named, and the hazard when there is one', () => {
  const left = (extra) => words({ type: 'follow', id: 'rogue', leader: null, was: 'fighter', ...extra })[0];
  assert.equal(left({ why: 'too far to keep up' }), 'Rogue stops following Fighter: too far to keep up.');
  assert.equal(left({ why: 'not able to move' }), 'Rogue stops following Fighter: not able to move.');
  assert.equal(left({ why: 'the way is dangerous' }), 'Rogue stops following Fighter: the way is dangerous.');
  assert.equal(left({ why: 'the way is perilous', hazard: 'Poisoned Darts' }), 'Rogue stops following Fighter: the way is perilous (Poisoned Darts).');
});
test('the other follow lines are as they were', () => {
  const w = (ev) => words({ type: 'follow', id: 'rogue', ...ev })[0];
  assert.equal(w({ leader: 'fighter' }), 'Rogue follows Fighter.');
  assert.equal(w({ leader: null, was: 'fighter', why: 'fell' }), 'Rogue fell and stops following Fighter.');
  assert.equal(w({ leader: null, was: 'fighter' }), 'Rogue stops following Fighter.');
});
