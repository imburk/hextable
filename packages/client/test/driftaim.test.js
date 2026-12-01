// Making a cloud's drift (issue #1103): which clouds have a drift to make, and the spaces the engine would accept.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'driftaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { drifters, driftMode, driftAct, driftWords, driftCells } = await imp('driftaim.js');
const { gridOf, key } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');

const S = newGame(7), G = gridOf(S.map);
const caster = { id: 'c1', pos: { q: 0, r: 0, z: 0 } };
const cloud = (o = {}) => ({ id: 'fx1', name: 'Incendiary Cloud', source: 'c1', zone: { origin: { q: 3, r: 0, z: 0 }, drift: { feet: 10, choose: true }, due: true, ...o } });

test('a cloud is offered only to its caster, while a chosen drift is due', () => {
  S.effects = [cloud(), cloud({ due: undefined }), { ...cloud(), id: 'fx3', source: 'c2' }, { ...cloud(), id: 'fx4', zone: { origin: { q: 3, r: 0, z: 0 }, drift: { feet: 10 }, due: true } }];
  assert.deepEqual(drifters(S, caster), [{ id: 'fx1', name: 'Incendiary Cloud', feet: 10 }]);
  assert.deepEqual(drifters(S, { id: 'nobody' }), []);
  assert.deepEqual(drifters(S, undefined), []);
});

test('the lit spaces are exactly the drift away and none nearer the caster', () => {
  S.effects = [cloud()];
  const cells = driftCells(S, caster, driftMode(drifters(S, caster)[0]), G);
  assert.ok(cells.length > 0);
  const o = S.effects[0].zone.origin;
  for (const k of cells) {
    const [q, r] = k.split(',').map(Number);
    assert.equal(G.dist(o, { q, r }), 2, k);
    assert.ok(G.dist({ q, r }, caster.pos) >= G.dist(o, caster.pos), k);
  }
  assert.ok(cells.includes(key({ q: 5, r: 0 })), 'straight away from the caster');
  assert.ok(!cells.includes(key({ q: 1, r: 0 })), 'not toward the caster');
  assert.deepEqual(driftCells(S, caster, driftMode(drifters(S, caster)[0]), G, () => false), []);
  assert.deepEqual(driftCells(S, caster, { effect: 'gone' }, G), []);
});

test('the action and the words', () => {
  const m = driftMode({ id: 'fx1', name: 'Incendiary Cloud', feet: 10 });
  assert.deepEqual(driftAct('c1', m, { q: 5, r: 0, z: 0 }), { type: 'moveZone', actor: 'c1', effect: 'fx1', to: { q: 5, r: 0 }, drift: true });
  assert.match(driftWords('Incendiary Cloud', 10), /10 ft/);
});
