// #1848: the choice of the size of text and panels and of the edge margin, and the page measures that follow from it. Pure parts, in Node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SIZES, MARGINS, NARROW, sizesFor, sizeId, marginId, scaleOf, edgePx, inRoot, rectsArePage, scaleRect } from '../uiscale.js';

test('three sizes: Normal 1, Large 1.25, TV 1.5; and three margins: 0, 2.5 % and 5 %', () => {
  assert.deepEqual(SIZES.map((s) => [s.id, s.k]), [['normal', 1], ['large', 1.25], ['tv', 1.5]]);
  assert.deepEqual(MARGINS.map((m) => [m.id, m.frac]), [['none', 0], ['small', 0.025], ['large', 0.05]]);
});

test('below 600 px wide only Normal and Large are offered; from 600 all three', () => {
  assert.deepEqual(sizesFor(390).map((s) => s.id), ['normal', 'large']);
  assert.deepEqual(sizesFor(NARROW - 1).map((s) => s.id), ['normal', 'large']);
  assert.deepEqual(sizesFor(NARROW).map((s) => s.id), ['normal', 'large', 'tv']);
  assert.deepEqual(sizesFor(1920).map((s) => s.id), ['normal', 'large', 'tv']);
});

test('the size in force: a stored size this screen offers, else Large; an unknown or absent one is Normal', () => {
  assert.equal(sizeId('tv', 1920), 'tv');
  assert.equal(sizeId('tv', 390), 'large');
  assert.equal(sizeId('large', 390), 'large');
  assert.equal(sizeId(undefined, 1920), 'normal');
  assert.equal(sizeId(null, 390), 'normal');
  assert.equal(sizeId('huge', 1920), 'normal');
  assert.equal(scaleOf('tv'), 1.5); assert.equal(scaleOf('nope'), 1);
});

test('the margin: a stored one, else None; in pixels it is a share of the width at the sides and of the height at top and bottom', () => {
  assert.equal(marginId('large'), 'large'); assert.equal(marginId('x'), 'none'); assert.equal(marginId(undefined), 'none');
  assert.deepEqual(edgePx('none', 1920, 1080), { t: 0, r: 0, b: 0, l: 0 });
  assert.deepEqual(edgePx('small', 1920, 1080), { t: 27, r: 48, b: 27, l: 48 });
  assert.deepEqual(edgePx('large', 1920, 1080), { t: 54, r: 96, b: 54, l: 96 });
  assert.deepEqual(edgePx('bogus', 1920, 1080), { t: 0, r: 0, b: 0, l: 0 });
});

test('a length for a rule inside a zoomed root is the page length over the zoom', () => {
  assert.equal(inRoot(96, 1.5), 64); assert.equal(inRoot(48, 1), 48); assert.equal(inRoot(100, 1.25), 80); assert.equal(inRoot(10, 0), 10);
});

test('the probe: a 10 px box at zoom 2 reading 20 means rectangles are page pixels; reading 10 means they are the element\'s own', () => {
  assert.equal(rectsArePage(20), true); assert.equal(rectsArePage(10), false); assert.equal(rectsArePage(0), true);
  assert.deepEqual(scaleRect({ left: 10, top: 20, right: 110, bottom: 60, width: 100, height: 40 }, 1.5), { left: 15, top: 30, right: 165, bottom: 90, width: 150, height: 60 });
});

// The style sheet: Normal has no zoom rule that applies; the rule names its roots; no root is inside another.
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
test('the zoom rules apply only under data-ui large or tv, and never to the map, the labels layer, the dice canvas or the pings', () => {
  const rules = css.split('\n').join(' ').match(/body:is\(\[data-ui="large"\], \[data-ui="tv"\]\) :is\(([^)]*)\) \{ zoom: var\(--ui\); \}/);
  assert.ok(rules, 'one rule with the roots');
  const roots = rules[1].split(',').map((x) => x.trim());
  assert.ok(roots.length > 30);
  for (const bad of ['#gl', '#labels', '#dice', '#pings', 'body', 'html', '#menu-arc', '#arc']) assert.ok(!roots.includes(bad), `${bad} is not a root`);
  assert.ok(!/(^|\n)\s*(#hint|#drawer|\.panel)[^{]*\{[^}]*zoom:/.test(css.replace(/body:is[^\n]*\n[^\n]*\n[^\n]*\n/g, '')), 'no zoom outside the one rule');
});
test('--ui is 1 unless the body says otherwise; --safe-* are the phone\'s safe area or the margin, whichever is more', () => {
  assert.match(css, /--ui: 1;/); assert.match(css, /body\[data-ui="tv"\] \{ --ui: 1\.5; \}/); assert.match(css, /body\[data-ui="large"\] \{ --ui: 1\.25; \}/);
  assert.match(css, /--safe-t: max\(env\(safe-area-inset-top, 0px\), var\(--edge-t\)\)/);
  // #1852: every style sheet of the client reads it through --safe-* (inside a zoomed root) or --psafe-* (outside one); only the two definitions name env().
  for (const f of readdirSync(new URL('..', import.meta.url)).filter((x) => x.endsWith('.css'))) assert.ok(!/env\(safe-area-inset/.test(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/--p?safe-[trbl]: max\([^;]*;/g, '')), `${f} reads the safe area through --safe-*`);
});

test('placeCard keeps a card clear of the screen\'s own margin, and is what it was with none (#1852)', async () => {
  const { placeCard } = await import('../scrolltip.js');
  const a = { left: 1000, top: 1000, right: 1060, bottom: 1030 }, none = { t: 0, r: 0, b: 0, l: 0 };
  assert.deepEqual(placeCard(a, 340, 300, 1920, 1080), placeCard(a, 340, 300, 1920, 1080, 10, 12, none));
  const e = { t: 54, r: 96, b: 54, l: 96 }, p = placeCard({ left: 1900, top: 1070, right: 1910, bottom: 1078 }, 510, 400, 1920, 1080, 10, 12, e);
  assert.ok(p.left >= 96 + 12 && p.left + p.width <= 1920 - 96 - 12, JSON.stringify(p));
  assert.ok(p.top >= 54 + 12 && p.top + Math.min(400, p.maxH) <= 1080 - 54 - 12, JSON.stringify(p));
  assert.equal(p.maxH, 1080 - 108 - 24);
});
test('edgeNow is the margin in page pixels: the variables are over the zoom', async () => {
  const { edgeNow } = await import('../uiscale.js');
  const vars = { '--edge-t': '36px', '--edge-r': '64px', '--edge-b': '36px', '--edge-l': '64px' };
  const doc = { body: { dataset: { ui: 'tv' } }, documentElement: {}, defaultView: { getComputedStyle: () => ({ getPropertyValue: (n) => vars[n] ?? '' }) } };
  assert.deepEqual(edgeNow(doc), { t: 54, r: 96, b: 54, l: 96 });
  assert.deepEqual(edgeNow({ body: { dataset: {} }, documentElement: {}, defaultView: { getComputedStyle: () => ({ getPropertyValue: () => '' }) } }), { t: 0, r: 0, b: 0, l: 0 });
});
