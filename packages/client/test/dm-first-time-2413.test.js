// #2413: the DM's tools the first time (third play test, findings 1 to 4). app.js needs a page, so its wiring is read from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, cpSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, so the test lays the two side by side, as givepanel.test.js does.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'dm-first-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (f) => !/[\\/](test|vendor|shared)$/.test(f) });
const imp = (f) => import(pathToFileURL(join(tmp, f)).href);
const { spawnHint, pinWords } = await imp('givepanel.js');

const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('a tool that asks for a tap puts the atlas away, brings it back, and says which pin', () => {
  const world = { nodes: { n: { kind: 'nav', pins: [{ id: 'p', name: 'Bridgewick' }, { id: 'q', name: 'Ford' }] } }, at: { a: 'p', b: 'p' } };
  const s = { place: 'n', map: { holding: true }, world, entities: { a: { id: 'a', side: 'party' }, b: { id: 'b', side: 'party' } } };
  assert.equal(spawnHint('Goblin Warrior', '', pinWords(s)), 'Tap hexes to add Goblin Warrior at Bridgewick. Cancel when done');
  assert.equal(pinWords(s, 'a'), ' at Bridgewick');
  assert.equal(pinWords({ ...s, world: { ...world, at: { a: 'p', b: 'q' } } }), '', 'a split party: no pin is claimed');
  assert.equal(pinWords({ ...s, map: {} }), '', 'a battle map');
  const app = src('app.js');
  assert.match(app, /function setMode\(m\) \{ if \(atlasTapMode\(m\)\) atlasPutAway\(\);/);
  assert.match(app, /AT\.sync\(\);\n\s*atlasBack\(\);/);
  assert.match(app, /if \(!AT\.callFight\(\)\) return setMode\(\{ kind: 'encounter' \}\)/);
});

test('DM tools forgets its place in the list when it is left', () => {
  const d = src('drawer.js');
  assert.match(d, /if \(want !== 'dm'\) forgetDM\(\);/);
  assert.match(d, /scrolls\.set\(shownKey, scroller\(\)\.scrollTop\); forgetDM\(\); el\.hidden/);
  assert.match(d, /const forgetDM = \(\) => \{ for \(const k of scrolls\.keys\(\)\) if \(k\.startsWith\('dm\/'\)\) scrolls\.delete\(k\); \};/);
});
