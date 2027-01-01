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
const { gridWords } = await imp('tablecontrols.js');
const { gridOf } = await imp('shared/grid.js');
const HEX = gridOf({}), SQUARE = gridOf({ grid: 'square' });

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
  assert.match(app, /if \(!AT\.callFight\(\)\) setMode\(\{ kind: 'encounter' \}\); else \{ atlasAway = null;/);
});

test('DM tools forgets its place in the list once the menu is shut', () => {
  const d = src('drawer.js');
  assert.doesNotMatch(d, /want !== 'dm'/, 'looking at another page of the open menu keeps the place, as on every page (#2021; smoke drawer)');
  assert.match(d, /scrolls\.set\(shownKey, scroller\(\)\.scrollTop\); forgetDM\(\); el\.hidden/);
  assert.match(d, /const forgetDM = \(\) => \{ for \(const k of scrolls\.keys\(\)\) if \(k\.startsWith\('dm\/'\)\) scrolls\.delete\(k\); \};/);
});

test('an attack line says the die and the total, with Advantage, a natural 20 and a natural 1', () => {
  const app = src('app.js'), body = app.slice(app.indexOf("    case 'attack': {\n      const how ="), app.indexOf("    case 'damage': return ["));
  const words = new Function('n', 'behind', 'wallTarget', 'wallResult', 'foeHow', `return (ev) => { switch (ev.type) { ${body} } };`)((id) => id, () => '', () => '', () => '', () => '');
  const line = (more) => words({ type: 'attack', actor: 'Brenna', target: 'Goblin', name: 'Longsword', rolls: [10], nat: 10, total: 15, hit: true, ...more })[0].split(': ')[1];
  assert.equal(line(), 'rolls 10, 15 in all. Hit.');
  assert.equal(line({ ac: 16, hit: false }), 'rolls 10, 15 in all vs AC 16. Miss.');
  assert.equal(line({ rolls: [4, 15], nat: 15, total: 20, mode: 'adv', why: ['hidden'] }), 'rolls 4 and 15 with Advantage (hidden), keeps 15, 20 in all. Hit.');
  assert.equal(line({ rolls: [20], nat: 20, total: 25, crit: true }), 'rolls a natural 20, 25 in all. Critical hit!');
  assert.equal(line({ rolls: [1], nat: 1, total: 6, hit: false }), 'rolls a natural 1, 6 in all. Miss.');
});

test('on squares the hints and the taps that move say square', () => {
  assert.equal(gridWords('Tap a hex to move. Walk 10 ft to the lit hex.', SQUARE), 'Tap a square to move. Walk 10 ft to the lit square.');
  assert.equal(gridWords('Tap a hex to move. Cast Hex.', HEX), 'Tap a hex to move. Cast Hex.');
  assert.equal(gridWords('Hex: tap a creature', SQUARE), 'Hex: tap a creature', 'the spell keeps its name');
  const app = src('app.js');
  assert.match(app, /if \(hint\) hint = gridWords\(hint, gridOf\(S\.map\)\);/);
  assert.doesNotMatch(app, /(?<!gridWords\()' ?Tap (a|another) hex( to move)?\./);
});
