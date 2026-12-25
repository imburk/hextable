// What the atlas offers after the DM stops a journey, and what a player on the road is told (packages/client/travel.js; #2158). The client imports the rules as ./shared, so the test lays the two side by side.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'travel-halt-'));
mkdirSync(join(tmp, 'shared'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../travel.js'), join(tmp, 'travel.js'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (p) => import(pathToFileURL(join(tmp, p)));
const TR = await load('travel.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { view } = await load('shared/view.js');
const { indexOf, nodeMapOf, fillMap } = await load('shared/worldpack.js');
const { riverPack } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/world-pack.js')));

function game() {
  const pack = riverPack(), s = newGame({});
  const run = (a) => apply(s, a.type === 'worldIndex' ? a : fillMap(s, a, pack), { role: 'dm', userId: 'dm', nodeMap: (id) => nodeMapOf(s, id, pack) });
  const ok = (a) => { const r = run(a); assert.ok(r.ok, `${a.type}: ${r.error}`); };
  ok({ type: 'worldIndex', index: indexOf(pack, 'a'.repeat(64)) });
  ok({ type: 'loadMap', node: 'keep' });
  return { s, ok, run };
}

test('only the DM, and only on a stopped journey, sends travellers elsewhere; the engine takes them', () => {
  const g = game();
  g.ok({ type: 'journey', route: 'road' });
  assert.equal(TR.halted(TR.atlasOf(g.s, true), true), false);
  g.ok({ type: 'journeyEnd', arrive: false });
  assert.equal(TR.halted(TR.atlasOf(g.s, true), true), true);
  assert.equal(TR.halted(TR.atlasOf(view(g.s, { role: 'player', userId: 'u1' }), false) ?? { journey: null }, false), false);
  assert.equal(g.run({ type: 'goTo', node: 'keep' }).ok, false, 'the card offers loadMap, not goTo');
  g.ok({ type: 'loadMap', node: 'port' });
  assert.deepEqual([g.s.journey, g.s.place], [null, 'port']);
});

test('a player on a first journey is told they are on the road, and not where to', () => {
  const g = game();
  g.ok({ type: 'journey', route: 'road' });
  const p = view(g.s, { role: 'player', userId: 'u1' }), w = TR.awayWords(p.scene);
  assert.equal(p.journey, undefined);
  assert.equal(w.head, 'On the road');
  assert.match(w.text, /not on your map yet/);
  assert.doesNotMatch(`${w.head} ${w.text}`, /port/i);
});

test('a road to a known place is named from the scene; any other scene, or none, is not a road', () => {
  assert.equal(TR.awayWords({ title: 'On the road to The keep' }).head, 'On the way to The keep');
  for (const scene of [null, { title: 'The council' }]) assert.equal(TR.awayWords(scene).text, 'The party is somewhere that is not on this map.');
});
