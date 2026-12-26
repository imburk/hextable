// What the page does with the homebrew controls (docs/specs/homebrew.md, B15): a pack that is off, or a table whose Homebrew is off, is read by
// the DM's page and kept out of the game; a waiting person's line; the take-down address in About, as text.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hbcontrols-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { createPackStore } = await load('packmanager.js');
const { homebrewLine } = await load('waiting.js');
const { aboutHTML } = await load('about.js');
const { SPELLS } = await load('shared/content/index.js');
const { hashOf } = await load('shared/content/packs.js');

const SAMPLE = JSON.parse(readFileSync(join(here, '../../rules/test/fixtures/sample-pack.json'), 'utf8'));
const SPELL = 'hb-sample-ember-dart';

test('the DM\'s page keeps the data of a pack that is off, and keeps the pack out of the game', () => {
  const store = createPackStore({ ask: () => {}, isDM: () => true }), hash = hashOf(SAMPLE);
  const listed = { id: 'sample', name: 'Sample Pack', version: 1, hash };
  try {
    store.packs({ packs: [{ ...listed, enabled: false }] });
    store.packData({ id: 'sample', version: 1, hash, data: SAMPLE });
    assert.equal(SPELLS[SPELL], undefined, 'off: not in the lookups');
    assert.equal(store.list()[0].off, true);
    assert.ok(store.docOf('sample'), 'but read');
    store.packs({ packs: [listed] });
    assert.ok(SPELLS[SPELL], 'switched on');
    store.packs({ packs: [listed], homebrew: false });
    assert.equal(SPELLS[SPELL], undefined, 'the table\'s setting is off');
    assert.equal(store.info().off, true);
    store.packs({ packs: [listed], notice: 'The host removed a homebrew pack.' });
    assert.ok(SPELLS[SPELL]);
    assert.equal(store.info().notice, 'The host removed a homebrew pack.');
  } finally { store.clear(); }
});

test('the line for someone waiting says a count and nothing else, and nothing at all for none', () => {
  assert.equal(homebrewLine(1), 'This table uses homebrew: 1 pack');
  assert.equal(homebrewLine(3), 'This table uses homebrew: 3 packs');
  for (const n of [0, undefined, null, -1, '2', 1.5]) assert.equal(homebrewLine(n), '');
});

test('About shows the operator\'s address as text, or says there is none', () => {
  assert.equal(aboutHTML({ stateVersion: 1 }).includes('ab-contact'), false, 'not until the server has answered');
  assert.match(aboutHTML({ contact: '' }), /This server gives no address for take-down requests\./);
  const html = aboutHTML({ contact: 'me@example.org https://x.example <img src=x>' });
  assert.ok(html.includes('me@example.org https://x.example &lt;img src=x&gt;'), 'escaped, and no link made');
  assert.equal(html.includes('href="https://x.example"'), false);
});
