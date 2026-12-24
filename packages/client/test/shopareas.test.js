// The shop areas of a map in the client (#2125, docs/specs/shops.md Decision 4 and 8): the lists the editor's brush sends pass the engine, the
// outline's sides on both grids, and which outlines a viewer has. The files are laid side by side as the build lays them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'shopareas-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..', 'shopareas.js'), join(tmp, 'shopareas.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { areasOf, areasSeen, boundary, brushArea, makeArea, middleOf, outlines, paintCells, removeArea, renameArea, rubOut, sentAreas } = await load('shopareas.js');
const { newMap, lintMap, EDITS } = await load('shared/map.js');

const tiles = (n, h) => { const o = {}; for (let q = 0; q < n; q++) for (let r = 0; r < n; r++) o[`${q},${r}`] = { t: 'stone', ...(h && q === 0 ? { h } : {}) }; return o; };
const mapOn = (grid, extra = {}) => newMap({ id: 'm', name: 'M', grid, starts: [{ q: 0, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: tiles(4, extra.h) }, { id: 'loft', name: 'Loft', z: 10, tiles: { '1,1': { t: 'stone' } } }] });
// The map after the engine's own `areas` edit, as the linter sees it.
const linted = (map, areas) => { const m = structuredClone(map); EDITS.areas(m, { areas }); return lintMap(m); };

for (const grid of ['hex', 'square']) {
  test(`${grid}: make, paint, rub out, rename and remove give whole lists the linter takes`, () => {
    const map = mapOn(grid), none = areasOf(map);
    const a = makeArea(map, none, { name: ' The Outfitter ', level: 'ground', cells: ['1,1', '1,1', '9,9'] });
    assert.deepEqual(a, { id: 'a-the-outfitter', areas: [{ id: 'a-the-outfitter', name: 'The Outfitter', level: 'ground', hexes: ['1,1'] }] });
    const b = makeArea(map, a.areas, { name: 'The Outfitter', level: 'loft', cells: ['1,1', '2,2'] });
    assert.equal(b.id, 'a-the-outfitter-2'); assert.deepEqual(b.areas[1].hexes, ['1,1']);
    const p = paintCells(map, b.areas, a.id, ['2,1', '1,1', '7,7']);
    assert.deepEqual(p[0].hexes, ['1,1', '2,1']); assert.deepEqual(p[1], b.areas[1]);
    assert.deepEqual(linted(map, p), []);
    assert.deepEqual(rubOut(p, a.id, ['1,1'])[0].hexes, ['2,1']);
    assert.deepEqual(rubOut(p, a.id, ['1,1', '2,1']).map((x) => x.id), [b.id], 'the last cell rubbed out takes the area with it');
    assert.equal(renameArea(p, a.id, 'Smith')[0].name, 'Smith'); assert.equal(renameArea(p, a.id, '  '), p);
    assert.deepEqual(removeArea(p, a.id).map((x) => x.id), [b.id]);
    assert.deepEqual(a.areas[0].hexes, ['1,1'], 'nothing given is changed');
  });
  test(`${grid}: the outline is every side that faces out, once`, () => {
    const map = mapOn(grid), n = grid === 'hex' ? 6 : 4;
    assert.equal(boundary(map, { level: 'ground', hexes: ['1,1'] }).length, n);
    assert.equal(boundary(map, { level: 'ground', hexes: ['1,1', '2,1'] }).length, 2 * n - 2);
    const sides = boundary(map, { level: 'ground', hexes: ['1,1', '2,1', '1,2', '2,2'] }), ends = new Map();
    for (const s of sides) for (const p of [s.a, s.b]) { const k = p.map((v) => (Math.round(v * 1000) / 1000 || 0).toFixed(3)).join(); ends.set(k, (ends.get(k) ?? 0) + 1); }
    assert.ok([...ends.values()].every((c) => c === 2), 'the sides close into a ring');
    // A side at the map's edge has no tile across it; one inside it names that tile and its height.
    const corner = boundary(mapOn(grid, { h: 5 }), { level: 'ground', hexes: ['1,0'] });
    assert.ok(corner.some((s) => !s.by)); assert.deepEqual(corner.find((s) => s.by?.q === 0 && s.by.r === 0).by, { q: 0, r: 0, z: 5 });
    assert.deepEqual(boundary(map, { level: 'nowhere', hexes: ['1,1'] }), []);
  });
}
test('a name and a tile are needed; an id a store still points at is not given again', () => {
  const map = mapOn('hex');
  assert.equal(makeArea(map, [], { name: ' ', level: 'ground', cells: ['1,1'] }), null);
  assert.equal(makeArea(map, [], { name: 'X', level: 'ground', cells: ['9,9'] }), null);
  assert.equal(makeArea(map, [], { name: 'Smith', level: 'ground', cells: ['1,1'] }, ['a-smith']).id, 'a-smith-2');
});
test('a stroke that starts in the area rubs out, any other paints; the engine takes both', () => {
  const map = mapOn('square'), a = makeArea(map, [], { name: 'Stall', level: 'ground', cells: ['1,1', '2,1'] });
  assert.deepEqual(brushArea(map, a.areas, a.id, ['2,1', '3,1'], '3,1')[0].hexes, ['1,1', '2,1', '3,1']);
  assert.deepEqual(linted(map, brushArea(map, a.areas, a.id, ['2,1', '3,1'], '3,1')), []);
  assert.deepEqual(brushArea(map, a.areas, a.id, ['2,1', '3,1'], '2,1')[0].hexes, ['1,1']);
});
test('a second stroke before the answer builds on the first; an undo or a refusal lets go of it', () => {
  let t = 0; const S = sentAreas({ wait: 1000, clock: () => t }), m = (areas) => ({ areas }), A = [{ id: 'a', hexes: ['1,1'] }], B = [{ id: 'a', hexes: ['1,1', '2,1'] }], C = [{ id: 'a', hexes: ['1,1', '2,1', '3,1'] }];
  assert.deepEqual(S.now(m(A)), A);
  S.sent(m(A), B); assert.deepEqual(S.now(m(A)), B);
  S.sent(m(A), C); assert.deepEqual(S.now(m(A)), C);
  assert.deepEqual(S.now(m(B)), C, 'the first answer has come, the second not');
  assert.deepEqual(S.now(m(C)), C); assert.deepEqual(S.now(m(A)), A, 'an undo after both');
  S.sent(m(A), B); t = 1001; assert.deepEqual(S.now(m(A)), A, 'refused: the map stands');
});

// ---------- who sees what ----------
const areas = [{ id: 'x', name: 'Stall one', level: 'ground', hexes: ['1,1'] }, { id: 'y', name: 'Stall two', level: 'ground', hexes: ['2,2'] }, { id: 'z', name: 'Empty', level: 'ground', hexes: ['3,3'] }];
const shop = (o) => ({ kind: 'store', shown: [], ...o });
test('the DM sees every area, dashed when no store in it is shown', () => {
  const s = { map: { ...mapOn('hex'), areas }, shops: [shop({ id: '1', name: 'The Outfitter', at: { area: 'x' }, shown: 'all' }), shop({ id: '2', name: 'Fence', at: { area: 'x' } }), shop({ id: '3', name: 'Smith', at: { area: 'y' } })] };
  assert.deepEqual(areasSeen(s, true).map((a) => [a.name, a.dashed]), [['The Outfitter, Fence (not shown)', false], ['Smith', true], ['Empty', true]]);
  assert.deepEqual(areasSeen(s, true).map((a) => a.shown), ['The Outfitter', undefined, undefined], 'and the name without the hidden store, for a DM who looks as the players do');
  s.shops[2].shown = ['u1']; assert.equal(areasSeen(s, true)[1].dashed, false);
  assert.equal(outlines(s, true).length, 3);
});
test('a player has only what the shops they were sent carry, and never a map\'s own list', () => {
  const s = { map: { ...mapOn('hex'), areas }, shops: [{ id: '1', kind: 'store', name: 'The Outfitter', area: { level: 'ground', hexes: ['1,1', '2,1'] } }, { id: '2', kind: 'store', name: 'Baker', area: { level: 'ground', hexes: ['2,1', '1,1'] } }, { id: '3', kind: 'store', name: 'No place' }] };
  assert.deepEqual(areasSeen(s, false).map((a) => [a.name, a.dashed]), [['The Outfitter, Baker', false]]);
  assert.deepEqual(areasSeen({ ...s, shops: [] }, false), []);
});
test('the middle of an area is one of its own cells, also when it bends round a hole', () => {
  for (const grid of ['hex', 'square']) {
    assert.deepEqual(middleOf(mapOn(grid), { hexes: ['0,1', '1,1', '2,1'] }), { q: 1, r: 1 });
    const ring = ['0,0', '1,0', '2,0', '0,1', '2,1', '0,2', '1,2', '2,2'], m = middleOf(mapOn(grid), { hexes: ring });
    assert.ok(ring.includes(`${m.q},${m.r}`));
  }
  assert.equal(middleOf(mapOn('hex'), { hexes: [] }), null);
});
test('nothing on a map with no areas, before a game, or while no map is in play', () => {
  assert.deepEqual(outlines(null, true), []); assert.deepEqual(outlines({ map: mapOn('hex') }, true), []); assert.deepEqual(outlines({ map: { ...mapOn('hex'), areas, holding: true } }, true), []);
});
