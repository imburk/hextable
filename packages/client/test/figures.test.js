// #2111: the shapes themselves: their budget of triangles, their box, their colours. How they look is a person's to judge (a contact sheet in the pull request).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'figures-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['bodyplans.js', 'figures.js', 'three-build.js', 'floors.js', 'themes.js']) cpSync(join(here, '..', f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const F = await load('figures.js'), B = await load('three-build.js');
const { planOf, PLANS } = await load('bodyplans.js');
const { THEMES } = await load('themes.js');
const { CONTENT } = await load('shared/content/index.js');
const { SQUARE } = await load('shared/grid.js');
const look = (id) => CONTENT.monsters[id] ?? CONTENT.summons[id], th = THEMES.classic;
const box = (b) => { let r = 0, h = 0, lo = Infinity; for (let i = 0; i < b.d.length; i += 10) { r = Math.max(r, Math.abs(b.d[i]), Math.abs(b.d[i + 2])); h = Math.max(h, b.d[i + 1]); lo = Math.min(lo, b.d[i + 1]); } return { r, h, lo }; };

test('every shape is within the budget of triangles, its box fits its size, and every number is a number', () => {
  assert.equal(F.BUDGET, 1000);
  let sum = 0, n = 0;
  for (const [id, m] of Object.entries(CONTENT.monsters)) {
    const b = F.makeFigure(planOf(id, look), { size: m.size, side: 'foe' }, th), g = B.girth(m), { r, h, lo } = box(b);
    assert.ok(b.d.every(Number.isFinite), `${id}: a number that is not one`);
    assert.ok(b.count / 3 <= F.BUDGET, `${id}: ${b.count / 3} triangles`);
    assert.ok(r <= F.REACH * g + 1e-6 && h <= F.TOP * g + 1e-6 && lo >= 0, `${id}: reach ${(r / g).toFixed(2)}, top ${(h / g).toFixed(2)}, lowest ${lo}`);
    assert.ok(h >= 0.4 * g, `${id} is ${(h / g).toFixed(2)} tall: nothing to see or to tap`);
    sum += b.count / 3; n++;
  }
  assert.ok(sum / n < 600, `${Math.round(sum / n)} triangles on average`);
});
test('it stands on the pawn\'s own disc in its side\'s colour, on hexes and on squares', () => {
  const spec = planOf('wolf', look), foe = F.makeFigure(spec, { size: 'medium', side: 'foe' }, th), pal = F.makeFigure(spec, { size: 'medium', side: 'party' }, th), n = 10 * 6;
  assert.deepEqual(foe.d.slice(n + 6, n + 9), th.sides.foe); assert.deepEqual(pal.d.slice(n + 6, n + 9), th.sides.party);
  assert.deepEqual(foe.d.slice(-10), pal.d.slice(-10), 'the shape on it is the same');
  assert.ok(box(F.makeFigure(spec, { size: 'large', side: 'foe' }, th, SQUARE)).r > box(F.makeFigure(spec, { size: 'large', side: 'foe' }, th)).r, 'a Large one on squares is drawn wider');
});
test('a dead one is grey, and its shape is the one it had', () => {
  const spec = planOf('adult-red-dragon', look), e = { size: 'huge', side: 'foe' }, live = F.makeFigure(spec, e, th), dead = F.makeFigure(spec, { ...e, dead: true }, th), grey = (d, i) => d[i + 6] === d[i + 7] && d[i + 7] === d[i + 8];
  assert.equal(live.count, dead.count); let red = 0; for (let i = 3000; i < live.d.length; i += 10) { if (!grey(live.d, i)) red++; assert.ok(grey(dead.d, i), `vertex ${i / 10} of the dead one`); }
  assert.ok(red > 500);
});
test('creatures that look alike share a key; side, size, death, colour and plan each make another', () => {
  const k = (id, e) => F.figureKey(planOf(id, look), { side: 'foe', size: 'medium', ...e });
  assert.equal(k('wolf'), k('wolf', { name: 'Fang', hp: 3 }));
  assert.equal(new Set([k('wolf'), k('wolf', { side: 'party' }), k('wolf', { size: 'large' }), k('wolf', { dead: true }), k('winter-wolf'), k('zombie')]).size, 6);
});
test('every theme draws every plan', () => {
  for (const t of Object.values(THEMES)) for (const p of PLANS) { const id = Object.keys(CONTENT.monsters).find((i) => planOf(i, look).plan === p); assert.ok(F.makeFigure(planOf(id, look), { size: 'medium', side: 'foe' }, t).count > 0, `${t.name}: ${p}`); }
});
test('lay(): upright it is where a pawn is; on its side or sunk it stays over its own space', () => {
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  const beast = F.fallOf({ plan: 'beast' }), ooze = F.fallOf({ plan: 'ooze' });
  assert.ok(near(B.lay(beast, 1, 2, 3, 0.7, 0), B.model(1, 2, 3, 0.7, 0))); assert.ok(near(B.lay(ooze, 1, 2, 3, 0.7, 0), B.model(1, 2, 3, 0.7, 0)));
  const at = (m, p) => [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]), back = at(B.lay(beast, 0, 0, 0, 0.7, 1.45), [0, 0.6, 0]);
  assert.ok(Math.hypot(back[0], back[2]) < 0.35 && back[1] < 0.5, `a wolf's back, down: ${back}`);
  const top = at(B.lay(ooze, 0, 0, 0, 0, 1.45), [0, 1, 0]); assert.ok(top[1] < 0.5 && Math.abs(top[0]) < 1e-9);
  assert.equal(F.fallOf({ plan: 'humanoid' }), null, 'a person falls as a pawn does');
});
