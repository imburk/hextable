// #1910: the log line of an attack that a reaction turned says so ("Miss: Shield turned it."), read from app.js's own source (the page cannot be imported).
// `ward` is set by the engine only for a hit that a reaction raised the Armor Class over, and the view sends it with that reaction; a line says what it is sent and no more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { foeHow } from '../hints.js';       // #2355: the case says a foe's reasons with it

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../app.js'), 'utf8');
const caseSrc = src.match(/case 'attack': \{[\s\S]*?\n    \}/)?.[0];
assert.ok(caseSrc, 'app.js has the attack case of words()');
const words = new Function('n', 'behind', 'wallTarget', 'wallResult', 'foeHow', `return (ev) => { switch (ev.type) { ${caseSrc} } };`)((id) => id[0].toUpperCase() + id.slice(1), () => '', () => 'a wall', () => 'Hit.', foeHow);

const mine = { type: 'attack', actor: 'zaarth', target: 'goblin', name: 'Longsword', rolls: [12], nat: 12, total: 17, ac: 22, mode: 'normal', why: [], hit: false, crit: false };
const theirs = { type: 'attack', actor: 'goblin', target: 'zaarth', name: 'Scimitar', mode: 'normal', why: [], hit: false, crit: false, ac: 18 };

test('a miss that a reaction turned says which, for a roll shown and for one behind the screen', () => {
  assert.equal(words({ ...mine, ward: 'Shield' })[0], 'Zaarth attacks Goblin with Longsword: rolls 12, 17 in all vs AC 22. Miss: Shield turned it.');
  assert.equal(words({ ...theirs, ward: 'Shield' })[0], 'Goblin attacks Zaarth with Scimitar. Miss: Shield turned it.');
});
test('with no `ward` (a plain miss, an event from before, a hit) the line is as it was', () => {
  assert.equal(words(mine)[0], 'Zaarth attacks Goblin with Longsword: rolls 12, 17 in all vs AC 22. Miss.');
  assert.equal(words(theirs)[0], 'Goblin attacks Zaarth with Scimitar. Miss.');
  assert.equal(words({ ...theirs, hit: true, ward: 'Shield' })[0], 'Goblin attacks Zaarth with Scimitar. Hit.');
  assert.equal(words({ ...theirs, ward: 7 })[0], 'Goblin attacks Zaarth with Scimitar. Miss.');
});
