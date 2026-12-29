// The DM is told when a player offers a character (#2109, item 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { offerItems } from '../firststeps.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const nameOf = (id) => ({ u1: 'Ana' })[id];

test('an offer raises the count by one and says who offers whom, with a way in', () => {
  assert.deepEqual(offerItems(undefined, nameOf), []); assert.deepEqual(offerItems([], nameOf), []);
  const one = offerItems([{ user: 'u1', sheet: { name: 'Wim' } }], nameOf, () => 'level 3 Wizard');
  assert.deepEqual(one, [{ text: 'Ana offers a character: Wim, level 3 Wizard', short: 'Ana offers Wim', label: 'Read', act: 'offer:u1' }]);
  assert.equal(offerItems([{ user: 'u1', sheet: { name: 'Wim' } }, { user: 'gone', sheet: {} }], nameOf)[1].text, 'Someone who left offers a character: a character');
  assert.equal(offerItems([null, {}, { user: 'u1' }], nameOf).length, 0, 'half an offer is none');
});

test('both badges count it, the list has its button, and the button opens the offer\'s own row', () => {
  assert.match(app, /if \(isDM\(\)\) \{\n[^\n]*\n    items\.push\(\.\.\.offersWait\(\)\);/, 'under "Waiting for you", the DM\'s alone');
  assert.match(app, /const owed = lb\.pending\.length \+ [^\n]* \+ offersWait\(\)\.length \+ TD\.due\(\);/);
  assert.match(app, /else if \(kind === 'offer'\) openOffer\(id\);/);
  assert.match(app, /const tap = \(b\) => `<button type="button" data-wait="\$\{esc\(b\.act\)\}">\$\{esc\(b\.label\)\}<\/button>`;/, 'the way in is escaped');
  assert.match(app, /<span>\$\{esc\(i\.text\)\}\$\{i\.left \?/, 'a player\'s words are escaped');       // #2299: a send-off's countdown follows them
});
