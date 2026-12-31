// "Make one for me" (#2384): what the preview draws and what the screen says. mapmaker.js imports the rules as `./shared`, so the client is copied beside them in a temporary folder.
// The screen itself is checked by the smoke pass `mapgen`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'mapmaker-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { previewShapes, drawPreview, aboutMap, firstSeed, nextSeed, makeMap, KINDS, SIZES, GRIDS } = await import(pathToFileURL(join(tmp, 'mapmaker.js')));
const { generateMap, MAP_KINDS, MAP_SIZES } = await import(pathToFileURL(join(tmp, 'shared/mapgen.js')));

test('the choices are the generator’s own', () => {
  assert.deepEqual(KINDS.map(([v]) => v), MAP_KINDS);
  assert.deepEqual(SIZES.map(([v, words]) => [v, Number.parseInt(words, 10)]), Object.entries(MAP_SIZES));
  assert.deepEqual(GRIDS.map(([v]) => v).sort(), ['hex', 'square']);
});

test('the whole map is drawn inside the picture, from the document', () => {
  for (const kind of MAP_KINDS) for (const [grid] of GRIDS) for (const [w, h] of [[340, 250], [720, 380]]) {
    const map = generateMap({ kind, size: 'large', grid, seed: 4 }), before = JSON.stringify(map), s = previewShapes(map, w, h);
    assert.equal(JSON.stringify(map), before);
    assert.equal(s.cells.length, Object.keys(map.levels[0].tiles).length);
    assert.equal(s.walls.length, map.walls.length);
    assert.equal(s.doors.length + s.things.length, map.objects.length);
    assert.equal(s.labels.length, 8);
    const points = [...s.cells.flatMap((c) => c.points), ...s.walls.flat(), ...s.doors.flat(), ...s.starts];
    assert.ok(points.every(([x, y]) => x >= -0.5 && x <= w + 0.5 && y >= -0.5 && y <= h + 0.5), `${kind} ${grid} ${w}`);
  }
});

test('the picture is painted with a canvas context, and the words count the rooms and doors', () => {
  const calls = [], ctx = new Proxy({}, { get: (t, k) => t[k] ?? ((...a) => calls.push([k, a])), set: (t, k, v) => ((t[k] = v), true) });
  const map = generateMap({ size: 'small', grid: 'square', seed: 2 });
  drawPreview(ctx, previewShapes(map, 300, 200), 300, 200);
  assert.ok(calls.filter(([k]) => k === 'fill').length >= Object.keys(map.levels[0].tiles).length);
  assert.match(aboutMap(map), /^3 rooms on squares, 3 closed doors\./);
  assert.match(aboutMap(generateMap({ kind: 'cave', grid: 'hex', seed: 2 })), /^5 chambers on hexes\. No creatures/);
});

test('"Another" takes the next seed', () => {
  assert.equal(firstSeed(() => 0), 1);
  assert.equal(nextSeed(41), 42);
});

test('a seed no map can be made from is passed over for the next one', () => {
  let seed = 1;
  const made = makeMap({ kind: 'cave' }, () => seed, () => { seed++; }, (o) => { if (o.seed < 4) throw new Error('No map could be made from that seed.'); return o; });
  assert.deepEqual(made, { kind: 'cave', seed: 4 });
  assert.throws(() => makeMap({}, () => 1, () => {}, () => { throw new Error('never'); }), /never/);
});
