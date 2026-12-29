// Dancing Lights drawn (#2300): the orb hangs over its space and is wide enough to read on a phone, stands aside of a creature that shares its space, and the sheet of triangles stays small.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'lamps-draw-'));
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !p.endsWith('test') });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
const B = await import(pathToFileURL(join(tmp, 'three-build.js')).href);
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')).href);
const { THEMES } = await import(pathToFileURL(join(tmp, 'themes.js')).href);

const map = newMap({ id: 'm', name: 'M', starts: [{ q: 0, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'stone' } } }] });
const scene = (form, entities = {}) => ({ map, entities, effects: [{ id: 'f1', lamps: { form, list: [{ n: 1, q: 0, r: 0, z: 0 }] } }] });
// The vertices above the floor (the ring and the pool lie on it): [x, y, z, ...] per vertex, ten numbers each.
function hung(s) {
  const d = B.buildMist({ state: s, theme: THEMES.classic }).d, out = [], floor = B.stand(map, { q: 0, r: 0 }).y;
  for (let i = 0; i < d.length; i += 10) if (d[i + 1] > floor + 0.2) out.push({ x: d[i], y: d[i + 1], z: d[i + 2] });
  return { out, triangles: d.length / 30 };
}
const span = (list, k) => [Math.min(...list.map((v) => v[k])), Math.max(...list.map((v) => v[k]))];

test('an orb hangs over its space, more than a third of a hex wide, and a few hundred triangles at most', () => {
  const { out, triangles } = hung(scene(false)), [x0, x1] = span(out, 'x'), [y0, y1] = span(out, 'y');
  assert.ok(x1 - x0 >= 1.1, `width ${x1 - x0}`);
  assert.ok((y0 + y1) / 2 - B.stand(map, { q: 0, r: 0 }).y >= 3.5 * B.UNIT, `middle ${(y0 + y1) / 2}`);
  assert.ok(Math.abs((x0 + x1) / 2) < 1e-6, 'over the middle of an empty space');
  assert.ok(triangles < 200, `${triangles} triangles`);
});

test('the one form is taller than an orb', () => {
  const tall = (f) => { const [a, b] = span(hung(scene(f)).out, 'y'); return b - a; };
  assert.ok(tall(true) > 1.8 * tall(false));
});

test('a creature in the space moves the light aside, and the drawing is rebuilt when one steps in', () => {
  const there = { a: { id: 'a', pos: { q: 0, r: 0, z: 0 } } }, [x0, x1] = span(hung(scene(false, there)).out, 'x');
  assert.ok((x0 + x1) / 2 > 0.5);
  assert.notEqual(B.mistSig(scene(false), THEMES.classic), B.mistSig(scene(false, there), THEMES.classic));
  assert.equal(B.lampShared(scene(false, { a: { ...there.a, dead: true } }), { q: 0, r: 0 }), false);
});
