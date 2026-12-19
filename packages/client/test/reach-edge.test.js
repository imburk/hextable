// The reach edge and the cost of a space (docs/specs/player-screen.md, Decision 3, #1950): the sides of a reach that face out of it on hexes and squares, the edge and path the
// overlay draws for them, the theme's ink for the line and the faint fill, and the words at a space. Laid out beside the rules as costtints.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reachedge-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { THEMES } = await imp('themes.js');
const B = await imp('three-build.js');
const { reachWords, REACH_LEGEND } = await imp('actionpanel.js');
const { HEX, SQUARE } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');

const keys = (G, cells) => cells.map(([q, r]) => `${q},${r}`);
const sides = (G, cells) => B.reachSides(keys(G, cells), G);

test('a lone hex has its six sides on the edge, a lone square its four; each side once', () => {
  for (const [G, n] of [[HEX, 6], [SQUARE, 4]]) {
    const s = sides(G, [[3, 3]]);
    assert.equal(s.length, n);
    assert.deepEqual(s.map((x) => x.i).sort(), Array.from({ length: n }, (_, i) => i), 'every side of the cell, none twice');
  }
});

test('two touching cells share a side: it is not on the edge of either', () => {
  assert.equal(sides(HEX, [[0, 0], [1, 0]]).length, 10);
  assert.equal(sides(SQUARE, [[0, 0], [1, 0]]).length, 6);
  assert.equal(sides(SQUARE, [[0, 0], [1, 0], [0, 1], [1, 1]]).length, 8, 'a block of four squares has eight sides round it');
  assert.equal(sides(HEX, [[0, 0], ...HEX.neighbors({ q: 0, r: 0 }).map((n) => [n.q, n.r])]).length, 18, 'a hex and its six neighbours: 18 sides round the flower');
});

test('a hole in the reach is edged too: the cells round it face it', () => {
  const ring = HEX.neighbors({ q: 0, r: 0 }).map((n) => [n.q, n.r]);
  assert.equal(sides(HEX, ring).length, 24, 'six cells round a hole: each has four sides free, 18 on the outside and 6 on the hole');
});

test('the side of a cell faces the neighbour it names: the missing neighbour of a cell is across that side', () => {
  for (const G of [HEX, SQUARE]) {
    const sh = G.corners({ q: 0, r: 0 }), me = G.toWorld({ q: 0, r: 0 });
    for (const n of G.neighbors({ q: 0, r: 0 }).filter((m) => G.kind === 'hex' || m.q === 0 || m.r === 0)) {
      const have = [[0, 0], ...G.neighbors({ q: 0, r: 0 }).filter((m) => m.q !== n.q || m.r !== n.r).map((m) => [m.q, m.r])];
      const out = B.reachSides(have.map(([q, r]) => `${q},${r}`), G).filter((x) => x.k === '0,0');
      assert.equal(out.length, 1, `${G.kind}: one side of the middle cell is bare`);
      const a = sh[out[0].i], b = sh[(out[0].i + 1) % sh.length], w = G.toWorld(n), mid = [(a[0] + b[0]) / 2 - 0, (a[1] + b[1]) / 2 - 0];
      const toward = (w.x - me.x) * mid[0] + (w.z - me.z) * mid[1];
      assert.ok(toward > 0, `${G.kind}: the bare side of the middle cell is the one that faces the missing neighbour`);
    }
  }
});

test('every theme draws the edge in its ink at 80 %, and the walking fill is faint', () => {
  for (const [name, th] of Object.entries(THEMES)) {
    const ink = th.ui['--ink'], want = [1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16) / 255);
    assert.deepEqual(th.hl.edge.slice(0, 3), want, `${name}: the ink of the theme`);
    assert.equal(th.hl.edge[3], 0.8, `${name}: at 80 %`);
    assert.ok(th.hl.move[3] <= 0.42, `${name}: the fill leaves the ground showing`);
  }
  assert.equal(THEMES.classic.hl.move[3], 0.22, 'Classic: the fill is about 22 %');
});

const base = { area: [], range: [], targets: [], allies: [], selected: null, turn: null };
const rim = (s, hl, th = THEMES.classic) => B.buildOverlay({ state: s, hl: { ...base, ...hl }, theme: th }).rim;
const cols = (b) => { const out = new Set(); for (let i = 0; i < b.d.length; i += 10) out.add([6, 7, 8, 9].map((j) => Math.round(b.d[i + j] * 1000) / 1000).join()); return out; };

test('the overlay draws the edge round the reach on the map in the ink, and a path of dots only when it is given one', () => {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.kind === 'pc'), th = THEMES.classic;
  const cells = [0, 1, 2].map((n) => `${e.pos.q + n},${e.pos.r}`);
  assert.equal(rim(s, { move: [] }).count, 0, 'no reach, no edge');
  const one = rim(s, { move: cells.slice(0, 1) }), three = rim(s, { move: cells });
  assert.equal(one.count, 6 * 6, 'one strip (two triangles, six vertices) for each of the six sides of a lone hex');
  assert.equal(three.count, 14 * 6, 'a row of three hexes has 14 sides round it');
  assert.deepEqual([...cols(three)], [th.hl.edge.map((v) => Math.round(v * 1000) / 1000).join()], 'one colour, the ink');
  const walk = rim(s, { move: cells, path: [cells[0], cells[1], cells[2]] });
  assert.ok(walk.count > three.count, 'the path adds dots');
  assert.equal(rim(s, { move: cells, path: [cells[0]] }).count, three.count, 'a path of one place is no path');
});

test('the edge is a line the same on a square map', () => {
  const G = SQUARE, cells = [[0, 0], [1, 0], [2, 0]];
  assert.equal(B.reachSides(keys(G, cells), G).length, 8, 'a row of three squares: eight sides');
});

test('the words at a space: the cost and what is left; outside the reach, how far', () => {
  const S = { map: { grid: 'hex' } };
  assert.equal(reachWords(S, { cost: 15, most: 30, ft: 15 }), '15 ft · 15 left');
  assert.equal(reachWords(S, { cost: 0, most: 30, ft: 0 }), '0 ft · 30 left');
  assert.equal(reachWords(S, { cost: null, most: 30, ft: 40 }), 'Too far: 40 ft');
  assert.equal(reachWords(S, { cost: null, most: 30, ft: 20 }), "Can't stop there", 'within the feet but no place to stop');
  const sq = { map: { grid: 'square' } };
  assert.equal(reachWords(sq, { cost: 7.07, most: 30, ft: 7.07 }), '7 ft · 22 left', 'a square map counts whole feet, rounded down, as the engine says them');
  assert.equal(reachWords(S, { cost: 30, most: 30, ft: 30 }), '30 ft · 0 left');
});

test('the Move tab says what the edge is, with no Dash wording', () => {
  assert.equal(REACH_LEGEND, 'Solid edge: where you can walk this turn.');
  assert.ok(!/dash/i.test(REACH_LEGEND));
});
