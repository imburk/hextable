// "Fight here" on a map drawn now, and called from a scene (docs/specs/travel.md, Decision 7; #2229, DEBT T424 (1) and (3)): the engine takes what the chooser sends.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as packages/client/test/fighthere.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { riverPack } from './fixtures/world-pack.js';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'fight-drawn-'));
mkdirSync(join(tmp, 'shared'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
const client = join(here, '../../client');
for (const f of readdirSync(client).filter((n) => n.endsWith('.js'))) cpSync(join(client, f), join(tmp, f));
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (p) => import(pathToFileURL(join(tmp, p)));
const FH = await load('fighthere.js');
const { blankMap } = await load('editor.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { indexOf, nodeMapOf, fillMap } = await load('shared/worldpack.js');

function inScene() {
  const pack = riverPack(), s = newGame({});
  const ok = (a) => { const r = apply(s, a.type === 'worldIndex' ? a : fillMap(s, a, pack), { role: 'dm', userId: 'dm', nodeMap: (id) => nodeMapOf(s, id, pack) }); assert.ok(r.ok, `${a.type}: ${r.error}`); };
  ok({ type: 'worldIndex', index: indexOf(pack, 'a'.repeat(64)) });
  ok({ type: 'loadMap', node: 'port' });
  ok({ type: 'nodeAdd', node: { name: 'The council', kind: 'scene', parent: 'port' } });
  ok({ type: 'loadMap', node: Object.keys(s.world.nodes).find((id) => s.world.nodes[id].name === 'The council') });
  return { s, ok };
}

for (const { grid, key } of FH.DRAWN_ROWS) {
  test(`a scene: "Fight here" on a blank ${grid} map drawn now sets the foes down and starts no fight`, () => {
    const { s, ok } = inScene();
    assert.equal(key, `drawn:${grid}`);
    const a = FH.fightAction({ kind: 'drawn', map: blankMap(grid) }, { foes: [{ monster: 'wolf', count: 1 }], shown: 1 });
    assert.equal(a.start, false);
    ok(a);
    assert.ok(s.world.nodes[s.place].site);
    assert.equal(!!s.encounter, false);
    assert.equal(s.map.grid ?? 'hex', grid);
    assert.equal(Object.values(s.entities).filter((e) => e.side !== 'party').length, 1);
  });
}

test('a map drawn now keeps "Keep them hidden", and says nothing of starting with no foes', () => {
  const entry = { kind: 'drawn', map: blankMap('hex') };
  const hidden = FH.fightAction(entry, { shown: 1, how: 'hidden' });
  assert.equal(hidden.hidden, true);
  assert.equal(hidden.start, undefined);
  assert.equal(FH.fightAction(entry, {}).start, undefined);
});
