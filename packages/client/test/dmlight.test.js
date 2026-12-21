// #2013 (sight.md, Decision 7): the DM's desk draws the lights creatures carry, on a table of the rule `light` and only there.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as aimrange.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'dmlight-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { newGame } = await imp('shared/scenario.js');
const { gridOf } = await imp('shared/grid.js');
const { view } = await imp('shared/view.js');
const { THEMES } = await imp('themes.js');
const B = await imp('three-build.js');

function world(rule = 'light') {
  const s = newGame(7), e = s.entities.fighter;
  s.settings.sight = rule;
  e.light = { bright: 20, dim: 20, item: 'torch' };
  return { s, e, G: gridOf(s.map) };
}
const ask = (s, o = {}) => B.deskLights({ map: s.map, sight: s.sight, entities: s.entities, settings: s.settings, ...o });

test('the desk under Light lists each creature that carries a light, with its radii', () => {
  const { s, e } = world();
  const ls = ask(s);
  assert.deepEqual(ls.map((l) => [l.id, l.bright, l.dim]), [[e.id, 20, 20]]);
});

test('under any other sight rule nothing is listed', () => {
  for (const rule of ['off', 'rooms', null]) assert.deepEqual(ask(world(rule).s), [], String(rule));
});

test('a player (the view carries `sight`) is listed nothing, though the settings say Light', () => {
  const { s } = world();
  assert.deepEqual(ask(s, { sight: { light: {}, now: {} } }), []);
  const v = view(s, { role: 'player', userId: 'ana' });
  assert.deepEqual(B.deskLights({ map: v.map, sight: v.sight, entities: v.entities, settings: v.settings }), []);
});

test('a creature with no light, a dead or an away bearer, and a level above the ceiling are not listed', () => {
  const { s, e } = world();
  const other = Object.values(s.entities).find((x) => x.id !== e.id && x.pos);
  assert.ok(!ask(s).some((l) => l.id === other.id));
  e.dead = true; assert.deepEqual(ask(s), []);
  e.dead = false; e.away = true; assert.deepEqual(ask(s), []);
  e.away = false; assert.equal(ask(s).length, 1);
  assert.deepEqual(ask(s, { ceiling: -1000 }), []);
  e.light = { bright: 0, dim: 0 }; assert.deepEqual(ask(s), []);
});

test('the rings: bright at its radius, dim at bright plus dim; a light with no bright part has one ring', () => {
  const { G } = world();
  const ft = Math.hypot(G.toWorld({ q: 1, r: 0 }).x - G.toWorld({ q: 0, r: 0 }).x, G.toWorld({ q: 1, r: 0 }).z - G.toWorld({ q: 0, r: 0 }).z) / 5;
  const two = B.deskRings({ bright: 20, dim: 20 }, G);
  assert.deepEqual(two.map((r) => r.kind), ['bright', 'dim']);
  assert.ok(Math.abs(two[0].r - 20 * ft) < 1e-9 && Math.abs(two[1].r - 40 * ft) < 1e-9);
  assert.deepEqual(B.deskRings({ bright: 0, dim: 10 }, G).map((r) => r.kind), ['dim']);
});

test('every theme builds a light: the rings and a flame, the dim ring fainter, all about the origin', () => {
  const { s, e, G } = world();
  const l = ask(s)[0];
  for (const th of Object.values(THEMES)) {
    const b = B.buildDeskLight({ ...l, ...e }, { theme: th, G, torch: th.torch ?? B.WARM });
    assert.ok(b.count > 0 && b.d.every(Number.isFinite), th.name);
    const alphas = new Set();
    for (let i = 0; i < b.d.length; i += 10) if (b.d[i + 1] < 0.1) alphas.add(b.d[i + 9]);
    assert.ok(alphas.has(0.6) && alphas.has(0.34), 'two floor rings of different strength');
    let top = 0; for (let i = 1; i < b.d.length; i += 10) top = Math.max(top, b.d[i]);
    assert.ok(top > B.pawnHeight(th, e, G), 'the flame is over the head');
  }
});

test('the signature changes when a light does, and not otherwise', () => {
  const { s, e } = world();
  const a = B.deskSig(ask(s));
  assert.equal(B.deskSig(ask(s)), a);
  e.light = { bright: 5, dim: 5 };
  assert.notEqual(B.deskSig(ask(s)), a);
});
