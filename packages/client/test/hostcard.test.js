// The host card (hostcard.js, #1240): what it says from the table's code and lobby, and that the page wires it (the open-once flag, the DM tools' way back, the
// buttons and the sizes that keep it tappable), read from the sources since the card itself needs a page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hostWords } from '../hostcard.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('the card says the code, who waits, and who is seated', () => {
  const w = hostWords('ABC123', { pending: [{ id: 'u2', name: 'Pat' }, { id: 'u3', name: 'Quin' }], members: [{ id: 'dm', name: 'DM', role: 'dm', online: true }, { id: 'u1', name: 'Wren', role: 'player', online: false }] });
  assert.equal(w.code, 'ABC123');
  assert.deepEqual(w.pending, [{ id: 'u2', name: 'Pat' }, { id: 'u3', name: 'Quin' }]);
  assert.equal(w.says, '2 waiting to join');
  assert.deepEqual(w.seated, ['Wren (away)']);
});

test('with nobody waiting it says to give out the code, and a missing lobby is not an error', () => {
  assert.match(hostWords('ABC123', { pending: [], members: [] }).says, /Give your players this code/);
  assert.deepEqual(hostWords('X', undefined).pending, []);
});

test('the page opens it once when a table is hosted, and the DM tools bring it back', () => {
  const app = read('app.js');
  // #2304: a chosen map that cannot go is refused before anything is hosted, in the same guard as a missing name.
  assert.match(app, /\$\('lobby-host'\)\.onclick = \(\) => \{ if \(!SP\.needName\(\) \|\| mapRefused\(true\)\) return; hostFresh = true;/, 'hosting sets the flag');
  assert.match(app, /if \(hostFresh && !T\.solo && isDM\(\)\) HC\.open\(\);\s*hostFresh = false;/, 'the first state of a hosted table opens it, once');
  assert.match(app, /again\.id = 'dm-host-card'/, 'the table box has the way back');
  assert.match(app, /approve: \(id, yes\) => T\.approve\(id, yes\)/, 'Let in sends what the old rows sent');
});

test('its buttons are as big as a finger and it sits where the rest card does', () => {
  const css = read('quickentry.css');
  for (const sel of ['.host-copy', '.host-in', '.host-x']) assert.match(css.match(new RegExp(`\\${sel} \\{[^}]*\\}`))?.[0] ?? '', /min-height: (44|48)px/, sel);
  assert.match(css, /\.host-card \{ position: fixed; z-index: 13;/);
  assert.match(css, /\.host-code \{[^}]*font-size: 38px/, 'the code is large');
});

test('the rewards form keeps its buttons pinned in view (#1240)', () => {
  const css = read('conclusion.css');
  assert.match(css, /\.cc-actions \{ position: sticky; bottom: -16px;/);
  assert.match(css, /\.cc-card \{[^}]*overflow-y: auto/);
});
