// The road scene's title once a pin is shown on the way (packages/client/travel.js `roadTitle`; #2229, DEBT T425 (3)): read from what the reader is sent, so it names nothing they do not have.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as packages/client/test/fighthere.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'road-title-'));
mkdirSync(join(tmp, 'shared'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../../client/travel.js'), join(tmp, 'travel.js'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const { atlasOf, roadTitle } = await import(pathToFileURL(join(tmp, 'travel.js')));

// A player's view: one map with a road between two of its spots. `pins`: those they have been told of.
const player = (pins, route = { node: 'n1', from: { pin: 'a' }, to: { pin: 'b' } }) => atlasOf({
  atlas: { nodes: { n1: { id: 'n1', name: 'The vale', kind: 'nav', pins: pins.map(([id, name]) => ({ id, name, at: [0, 0] })) } }, routes: route ? [{ id: 'r1', mode: 'foot', ...route }] : [], markers: [] },
  journey: { route: 'r1', dir: 'to', done: 1, total: 4, travellers: [] },
}, false);

test('a pin shown on the way names the road', () => {
  assert.equal(roadTitle('On the road', player([['a', 'The gate'], ['b', 'Highfort']])), 'On the road to Highfort');
});
test('a pin they do not have, or a way they are not sent, leaves the title', () => {
  assert.equal(roadTitle('On the road', player([['a', 'The gate']])), null);
  assert.equal(roadTitle('On the road', player([['a', 'The gate']], null)), null);
});
test('a title that says where already, or another scene, is left', () => {
  const at = player([['a', 'The gate'], ['b', 'Highfort']]);
  assert.equal(roadTitle('On the road to Highfort', at), null);
  assert.equal(roadTitle('The council', at), null);
});
