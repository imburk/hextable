// A floor is carried only FILL_REACH pieces from its own cell (floors.js): one that reaches the open air at a gate must not run on round the outside of a
// straight wall, from one sliver of a cell beyond the wall to the next. floors.js imports the rules as ./shared, so the test loads a copy laid beside them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'fillreach-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../floors.js'), join(tmp, 'floors.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const F = await import(pathToFileURL(join(tmp, 'floors.js')).href);
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')).href);
const { gridOf } = await import(pathToFileURL(join(tmp, 'shared/grid.js')).href);

test('a room behind a straight wall with a gate in it: outside the gate the floor is carried a piece or two along the wall and no further', () => {
  const m = newMap(), G = gridOf(m), ROWS = 21, GATE = 10;
  // Seven cells a row; the wall runs north to south through the middle of the zigzag at the room's east side, with a gap one row high (the gate), and three cells of grass outside the gate.
  for (let r = 0; r < ROWS; r++) for (let i = 0; i < 7; i++) m.levels[0].tiles[`${i - Math.floor(r / 2)},${r}`] = { t: 'stone' };
  const at = (k) => G.center({ q: +k.split(',')[0], r: +k.split(',')[1] });
  const east = Math.max(...Object.keys(m.levels[0].tiles).map((k) => at(k)[0])), X = east + 1.25;       // the odd rows reach 2.5 ft further east than the even ones: X is between
  for (let i = 7; i < 10; i++) m.levels[0].tiles[`${i - Math.floor(GATE / 2)},${GATE}`] = { t: 'grass' };
  const yg = at(`0,${GATE}`)[1], y0 = at('0,0')[1] - 4, y1 = at(`0,${ROWS - 1}`)[1] + 4;
  m.walls = [{ id: 'north', level: 'ground', kind: 'wall', a: [X, y0], b: [X, yg - 2.2] }, { id: 'south', level: 'ground', kind: 'wall', a: [X, yg + 2.2], b: [X, y1] }];
  const cells = F.buildFloors(m, { levels: ['ground'] }).levels[0].patches.flatMap((p) => p.cells.map((c) => ({ ...c, terrain: p.terrain })));
  const mid = (c) => c.poly.reduce((s, p) => [s[0] + p[0] / c.poly.length, s[1] + p[1] / c.poly.length], [0, 0]);
  const beyond = cells.filter((c) => mid(c)[0] > X + 0.05 && Math.abs(mid(c)[1] - yg) > 13.5);       // three rows from the gate: further than two pieces reach
  assert.equal(beyond.length, 0, `${beyond.length} pieces of floor lie outside the wall, away from the gate`);
  assert.ok(cells.filter((c) => c.fill && mid(c)[0] < X).length >= ROWS / 2 - 2, 'inside, the gaps beside the shorter rows are filled up to the wall');
  assert.ok(cells.some((c) => c.terrain === 'grass'), 'and the grass outside the gate is drawn');
});
