// Aiming Dispel Magic at a place (issue #1097): which spells' areas cover a tapped place in the player's own view, and the words.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'placeaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { SPELLS } = await imp('shared/content/index.js');
const { isPlaceSpell, coveringAt, litCells, placeWords } = await imp('placeaim.js');
const { newGame } = await imp('shared/scenario.js');

test('only the spell that may name a place is a place spell', () => {
  assert.equal(isPlaceSpell(SPELLS['dispel-magic']), true);
  assert.equal(isPlaceSpell(SPELLS.knock), false);
  assert.equal(isPlaceSpell(SPELLS.bless), false);
  assert.equal(isPlaceSpell(null), false);
});

test('the lasting spells covering a place are the ones whose zone holds it', () => {
  const S = newGame(7);
  S.effects = [
    { id: 'fx1', name: 'Moonbeam', spell: 'moonbeam', parts: [], zone: { area: { shape: 'sphere', size: 5 }, hexes: ['1,1', '2,1'] } },
    { id: 'fx2', name: 'Web', spell: 'web', parts: [], zone: { area: { shape: 'cube', size: 20 }, hexes: ['5,5'] } },
    { id: 'fx3', name: 'Bless', spell: 'bless', parts: [{ target: 'x' }] },
    { id: 'fx4', name: 'Glyph', spell: 'glyph_of_warding', parts: [{ glyph: ['g'] }], zone: { area: { shape: 'sphere', size: 5 }, hexes: ['1,1'] } },
  ];
  const c = coveringAt(S, { q: 1, r: 1 });
  assert.deepEqual(c.map((x) => x.name), ['Moonbeam']);
  assert.equal(litCells(c).length, 2);
  assert.deepEqual(coveringAt(S, { q: 9, r: 9 }), []);
  assert.deepEqual(coveringAt(S, null), []);
});

test('the words say what lies there, or that nothing the player can see does', () => {
  assert.match(placeWords('Dispel Magic', [{ name: 'Web', cells: [] }]), /where Web reaches/);
  assert.match(placeWords('Dispel Magic', [{ name: 'Web' }, { name: 'Moonbeam' }]), /Web, Moonbeam reach/);
  assert.match(placeWords('Dispel Magic', []), /no lasting spell you can see/);
});
