// A lasting spell's terrain (`fx.terrain`) is drawn: the cells and kinds it covers (pure, `terrainCells`), what `buildMist` makes of them on hexes and on squares, and when
// the renderer would rebuild it (`mistSig`). Laid out beside the rules as zone-look.test.js does. Drawing only: nothing here reads or changes a rule.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'terraindraw-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { THEMES } = await imp('themes.js');
const B = await imp('three-build.js');
const { newGame } = await imp('shared/scenario.js');
const { view } = await imp('shared/view.js');

const cells = (s, n = 3) => { const c = s.entities.fighter.pos; return Array.from({ length: n }, (_, i) => ({ q: c.q + 1 + i, r: c.r })); };
const fxOf = (s, terrain, extra = {}) => { const hs = cells(s); return { id: 'fx1', name: 'Mist', spell: 'fog-cloud', source: 'fighter', conc: true, lasts: '1 hour', until: null, parts: [],
  terrain: { area: { shape: 'sphere', size: 20 }, hexes: hs.map((h) => `${h.q},${h.r}`), origin: { ...hs[1], z: 0 }, ...terrain }, ...extra }; };
const withFx = (terrain, opt = {}, extra) => { const s = newGame(7, opt); return { ...s, effects: [fxOf(s, terrain, extra)] }; };
const mist = (s, theme = THEMES.classic) => Array.from(B.buildMist({ state: s, theme }).d);

test('kinds: what the spell does, Darkness over its own Heavily Obscured, nothing for a rule the picture has no look for', () => {
  assert.deepEqual(B.terrainKinds({ obscured: 'heavy' }), ['heavy']);
  assert.deepEqual(B.terrainKinds({ obscured: 'light' }), ['light']);
  assert.deepEqual(B.terrainKinds({ obscured: 'heavy', dark: true }), ['dark'], 'magical Darkness is drawn as Darkness, not also as fog');
  assert.deepEqual(B.terrainKinds({ difficult: true, obscured: 'heavy' }), ['heavy', 'difficult'], 'Sleet Storm is both');
  assert.deepEqual(B.terrainKinds({ difficult: 'foes' }), ['difficult']);
  assert.deepEqual(B.terrainKinds({ silence: true }), ['silence']);
  assert.deepEqual(B.terrainKinds({ globe: true }), []);
  assert.deepEqual(B.terrainKinds(undefined), []);
});

test('cells: the columns it was laid out on, each with the height it spans and whether it is on the edge', () => {
  const s = withFx({ obscured: 'heavy', gas: true }), tc = B.terrainCells(s, s.effects[0]);
  assert.deepEqual(tc.kinds, ['heavy']);
  assert.equal(tc.cells.length, 3);
  assert.ok(tc.cells.every((c) => c.rim), 'a line of three has no inside');
  const mid = tc.cells[1];
  assert.equal(mid.base, 0); assert.equal(mid.top, 20, 'a sphere of 20 ft is a dome 20 ft over its middle');
});

test('cells: a sphere is a dome, a cylinder is flat, the lid is capped, and a cell inside has no rim', () => {
  const s = newGame(7), c = s.entities.fighter.pos, G = { q: c.q + 2, r: c.r };
  const ring = (n) => { const out = [G]; for (let i = 1; i <= n; i++) { out.push({ q: G.q + i, r: G.r }, { q: G.q - i, r: G.r }, { q: G.q, r: G.r + i }, { q: G.q - i, r: G.r + i }, { q: G.q + i, r: G.r - i }, { q: G.q, r: G.r - i }); } return out; };
  const keys = [...new Set(ring(2).map((h) => `${h.q},${h.r}`))];
  const mk = (area) => { const fx = fxOf(s, { obscured: 'heavy', area, hexes: keys, origin: { ...G, z: 5 } }); return B.terrainCells({ ...s, effects: [fx] }, fx); };
  const dome = mk({ shape: 'sphere', size: 10 }), mid = dome.cells.find((x) => x.q === G.q && x.r === G.r), far = dome.cells.find((x) => x.q === G.q + 2 && x.r === G.r);
  assert.equal(mid.base, 5); assert.equal(mid.top, 15); assert.ok(far.top < mid.top, 'lower towards the edge of a sphere');
  assert.equal(mid.rim, false); assert.equal(far.rim, true);
  const cyl = mk({ shape: 'cylinder', size: 20, height: 20 });
  assert.ok(cyl.cells.every((x) => x.top === 25), 'a cylinder is as tall everywhere');
  assert.ok(mk({ shape: 'cylinder', size: 20, height: 300 }).cells.every((x) => x.top === 5 + B.TERRAIN_CAP), 'a tall one is capped');
  assert.ok(mk({ shape: 'cube', size: 15 }).cells.every((x) => x.top === 20));
});

test('cells: an effect with no terrain, a Globe, and an Emanation that follows a creature gone give nothing; one that follows a living creature is drawn round it', () => {
  const s = newGame(7), plain = { id: 'a', name: 'Bless', source: 'fighter' };
  assert.equal(B.terrainCells(s, plain), null);
  assert.equal(B.terrainCells({ ...s, effects: [] }, fxOf(s, { globe: true })), null);
  const follow = fxOf(s, { difficult: 'foes', hexes: [], follows: 'fighter', area: { shape: 'emanation', size: 10 } });
  const tc = B.terrainCells(s, follow);
  assert.ok(tc.cells.length >= 7 && tc.cells.some((c) => c.q === s.entities.fighter.pos.q && c.r === s.entities.fighter.pos.r));
  assert.equal(B.terrainCells({ ...s, entities: { ...s.entities, fighter: { ...s.entities.fighter, dead: true } } }, follow), null);
  assert.equal(B.terrainCells(s, fxOf(s, { obscured: 'heavy', hexes: [] })), null, 'no cells and no one to follow: nothing');
});

test('each kind is drawn, and each is drawn differently, on hexes and on squares', () => {
  for (const opt of [{}, { grid: 'square' }]) {
    const empty = mist({ ...newGame(7, opt), effects: [] });
    assert.equal(empty.length, 0, 'no terrain, no triangles');
    const draws = Object.fromEntries(Object.entries({ heavy: { obscured: 'heavy' }, light: { obscured: 'light' }, dark: { obscured: 'heavy', dark: true }, difficult: { difficult: true }, silence: { silence: true } })
      .map(([k, t]) => [k, mist(withFx(t, opt))]));
    for (const [k, d] of Object.entries(draws)) assert.ok(d.length > 0 && d.length % 10 === 0, `${k} is drawn (${opt.grid ?? 'hex'})`);
    for (const a of Object.keys(draws)) for (const b of Object.keys(draws)) if (a < b) assert.notDeepEqual(draws[a], draws[b], `${a} and ${b} do not look alike`);
    assert.ok(draws.dark.length > 0 && Math.max(...draws.dark.filter((_, i) => i % 10 === 9)) >= 0.7, 'Darkness is the heaviest veil');
    const both = mist(withFx({ obscured: 'heavy', difficult: true }, opt));
    assert.ok(both.length > draws.heavy.length && both.length > draws.difficult.length, 'Sleet Storm shows its veil and its bars');
  }
});

test('a cell that is both a zone and terrain shows both: the overlay still draws the zone, the mist the terrain', () => {
  const s = withFx({ obscured: 'heavy' }), hs = cells(s);
  const zone = { area: { shape: 'sphere', size: 5 }, hexes: hs.map((h) => `${h.q},${h.r}`), origin: { ...hs[0], z: 0 }, look: 'fire' };
  const both = { ...s, effects: [{ ...s.effects[0], zone }] };
  const base = { area: [], range: [], targets: [], allies: [], selected: null, turn: null, move: [] };
  const over = (st) => Array.from(B.buildOverlay({ state: st, hl: base, theme: THEMES.classic }).d);
  assert.ok(over(both).length > over({ ...s, effects: [] }).length, 'the zone is in the overlay');
  assert.deepEqual(mist(both), mist(s), 'and the terrain is drawn the same with or without it');
});

test('each theme draws it, in its own colours', () => {
  const s = withFx({ obscured: 'heavy' });
  const looks = Object.entries(THEMES).map(([k, th]) => { assert.ok(th.terrain?.fog && th.terrain.dark && th.terrain.hatch && th.terrain.hush, `${k} has terrain colours`); return mist(s, th); });
  assert.ok(looks.every((d) => d.length === looks[0].length), 'the same shapes');
  assert.notDeepEqual(looks[0], looks[1]);
});

test('a player is sent the same shape and sees it drawn (follows and source scrubbed)', () => {
  const s = withFx({ obscured: 'heavy', difficult: true }); s.entities.fighter.owner = 'pat';
  const sent = { ...s, effects: s.effects.map(({ source, ...fx }) => ({ ...fx, terrain: { ...fx.terrain } })) };
  assert.deepEqual(mist(sent), mist(s));
  assert.ok(view(s, { role: 'player', userId: 'pat' }).entities, 'the view still builds');
});

test('the signature changes when the picture must, and not when it need not', () => {
  const s = withFx({ obscured: 'heavy' }), th = THEMES.classic, sig = B.mistSig(s, th);
  assert.equal(B.mistSig({ ...s, effects: [] }, th), '', 'no terrain, no signature');
  assert.equal(B.mistSig({ ...s, clock: 999, round: 7 }, th), sig, 'the clock and the round are not in it');
  assert.equal(B.mistSig({ ...s, effects: [{ ...s.effects[0], until: 4, lasts: '5 rounds' }] }, th), sig, 'a duration is not in it');
  assert.notEqual(B.mistSig(withFx({ obscured: 'light' }), th), sig);
  assert.notEqual(B.mistSig(withFx({ obscured: 'heavy', difficult: true }), th), sig);
  const moved = withFx({ obscured: 'heavy' }); moved.effects[0].terrain.hexes = moved.effects[0].terrain.hexes.slice(1);
  assert.notEqual(B.mistSig(moved, th), sig, 'a moved or shrunk area');
  assert.notEqual(B.mistSig(s, THEMES.sunlit), sig, 'another theme');
});
