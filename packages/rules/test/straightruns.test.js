// straightRuns (walls.js; docs/specs/buildings-look.md, Decision 1, stage B1): zigzag walls along a hex axis become straight ones, and no step between neighbouring hexes answers differently.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as H from '../src/hex.js';
import { lintMap, newMap } from '../src/map.js';
import { barriers, edgeSegment, objectHexes, straightRuns } from '../src/walls.js';

const RADIUS = 14;
// A sixth of a turn about the middle, `n` times.
const turn = (h, n) => { let { q, r } = h; for (let i = 0; i < n; i++) [q, r] = [-r, q + r]; return { q, r }; };
// The sides between row `row` and row `row + 1`, west to east from the cell `q0`: `count` of them, two to a cell, turned `n` sixths. Each is { at, edge }.
function zigzag(row, q0, count, n = 0) {
  return Array.from({ length: count }, (_, i) => {
    const at = { q: q0 + Math.ceil(i / 2), r: row }, to = { q: at.q + (i % 2 ? -1 : 0), r: row + 1 };
    const a = turn(at, n), b = turn(to, n);
    return { at: a, edge: H.DIRS.findIndex(([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r) };
  });
}
function builder() {
  const walls = [], objects = [], seen = new Set();
  let id = 0;
  const claim = (level, s) => {
    const mid = edgeSegment(s.at, s.edge).reduce((m, p) => [m[0] + p[0] / 2, m[1] + p[1] / 2], [0, 0]);
    const key = `${level}|${mid[0].toFixed(2)},${mid[1].toFixed(2)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  return {
    walls, objects,
    // One wall record to a side. `round` traces it as a module's file would, to three decimals.
    wall(level, s, kind = 'wall', round = false) {
      if (!claim(level, s)) return null;
      const [a, b] = edgeSegment(s.at, s.edge).map((p) => (round ? p.map((v) => Math.round(v * 1000) / 1000) : p));
      walls.push({ id: `w${++id}`, level, a, b, kind });
      return walls.at(-1);
    },
    door(level, s) {
      if (!claim(level, s)) return null;
      objects.push({ id: `d${++id}`, def: 'door-wooden', level, at: s.at, edge: s.edge, state: 'closed' });
      return objects.at(-1);
    },
    line(level, a, b, kind = 'wall') { walls.push({ id: `w${++id}`, level, a, b, kind }); return walls.at(-1); },
  };
}
function mapOf(walls, objects) {
  const tiles = () => Object.fromEntries(H.range({ q: 0, r: 0 }, RADIUS).map((h) => [H.col(h), { t: 'stone' }]));
  return newMap({ id: 'keep', name: 'A generated keep', levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: tiles() }, { id: 'upper', name: 'Upper', z: 10, tiles: tiles() }], walls, objects, starts: [{ q: 0, r: 0 }] });
}
// Every step from every hex to each of its six neighbours, on every level, for every list barriers keeps.
function answers(map) {
  const B = barriers(map), out = [];
  for (const l of map.levels) for (const h of H.range({ q: 0, r: 0 }, RADIUS)) for (const n of H.neighbors(h)) for (const what of ['move', 'sight', 'both', 'tall', 'low']) {
    if (B.blocked(l.id, h, n, what)) out.push(`${l.id} ${H.col(h)}>${H.col(n)} ${what}`);
  }
  return out;
}
function same(walls, objects, note = '') {
  const given = JSON.stringify([walls, objects]), after = straightRuns(walls, objects);
  assert.equal(JSON.stringify([walls, objects]), given, `the input was changed ${note}`);
  for (const state of ['closed', 'open']) {                       // open: a wall left across a door would show
    const set = (list) => mapOf(list, (list === after.walls ? after.objects : objects).map((o) => ({ ...o, state })));
    const was = answers(set(walls)), now = answers(set(after.walls));
    assert.ok(was.length, `nothing was blocked ${note}`);
    assert.deepEqual(now, was, `doors ${state} ${note}`);
  }
  return after;
}
const lengthOf = (w) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
// Degrees from east, 0 to 180.
const angleOf = (w) => ((Math.round((Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI) % 180) + 180) % 180;
// A wall square across the rows: vertical sides joined by slanted ones, never four on one axis.
function upright(q, r0, rows) {
  const out = [];
  for (let i = 0; i < rows; i++) {
    const r = r0 + i, west = { q: q - Math.floor(i / 2), r };
    out.push({ at: west, edge: 0 });                               // the east side of the cell
    if (i < rows - 1) out.push(i % 2 ? { at: west, edge: 5 } : { at: { q: west.q + 1, r }, edge: 4 });      // and the slant down to the next row's
  }
  return out;
}

test('zigzags along all three axes, a door on each, become straight walls; barriers do not change', () => {
  const g = builder();
  for (const [level, row] of [['ground', 6], ['upper', 3]]) for (const n of [0, 1, 2]) {
    zigzag(row, -8, 13, n).forEach((s, i) => (i === 6 ? g.door(level, s) : g.wall(level, s, i === 3 ? 'window' : 'wall', n === 1)));
  }
  const stays = upright(9, -5, 9).map((s) => g.wall('ground', s));
  assert.ok(stays.every(Boolean));
  const after = same(g.walls, g.objects);
  for (const w of stays) assert.ok(after.walls.includes(w), `${w.id} of the upright wall was touched`);
  assert.equal(after.merged.length, 6 * 12);
  // Each run: wall, window, wall, the door's gap, wall; all on its axis, with no short pieces since nothing meets them.
  assert.equal(after.walls.length, stays.length + 6 * 4);
  const straight = after.walls.filter((w) => !stays.includes(w));
  assert.deepEqual(straight.map(angleOf), [0, 0, 0, 0, 60, 60, 60, 60, 120, 120, 120, 120, 0, 0, 0, 0, 60, 60, 60, 60, 120, 120, 120, 120]);
  assert.deepEqual(straight.slice(0, 4).map((w) => [w.kind, Math.round(lengthOf(w) * 10) / 10]), [['wall', 7.5], ['window', 2.5], ['wall', 5], ['wall', 15]]);
  assert.deepEqual(after.objects.map(angleOfDoor), [0, 60, 120, 0, 60, 120]);
  for (const [i, d] of after.objects.entries()) {
    const was = g.objects[i];
    assert.equal(d.edge, was.edge);
    assert.ok(Math.abs(Math.hypot(d.seg.b[0] - d.seg.a[0], d.seg.b[1] - d.seg.a[1]) - 2.5) < 0.001);
    assert.deepEqual(objectHexes(d).map(H.col).sort(), objectHexes(was).map(H.col).sort(), `${d.id} touches other hexes`);
  }
  assert.deepEqual(lintMap(mapOf(after.walls, after.objects)), []);
  const twice = straightRuns(after.walls, after.objects);
  assert.deepEqual([twice.walls, twice.objects, twice.merged], [after.walls, after.objects, []]);
});
const angleOfDoor = (d) => angleOf(d.seg);

test('a room joins its corners, and what meets a run stays joined to it', () => {
  const g = builder();
  // A hexagon of six runs round the middle, then walls that branch off it and one traced to a corner.
  for (const n of [0, 1, 2, 3, 4, 5]) zigzag(5, -5, 11, n).forEach((s) => g.wall('ground', s));
  const branch = [{ at: { q: -2, r: 6 }, edge: 0 }, { at: { q: -2, r: 7 }, edge: 1 }].map((s) => g.wall('ground', s, 'curtain'));
  assert.ok(branch.every(Boolean));
  const traced = g.line('ground', edgeSegment({ q: 1, r: 5 }, 5)[0], [6, 40]);
  const after = same(g.walls, g.objects);
  assert.ok(after.walls.includes(traced) && branch.every((w) => after.walls.includes(w)));
  assert.ok(after.walls.length < g.walls.length / 3, `${after.walls.length} of ${g.walls.length}`);
  // No end is left hanging: every end of the new list meets another wall.
  const loose = after.walls.filter((w) => w !== traced && !branch.includes(w)).flatMap((w) => [w.a, w.b]).filter((p) => after.walls.filter((w) => near(p, w)).length < 2);
  assert.deepEqual(loose, []);
  assert.deepEqual(lintMap(mapOf(after.walls, after.objects)), []);
});
const near = (p, w) => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], t = Math.max(0, Math.min(1, ((p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - w.a[0] - t * dx, p[1] - w.a[1] - t * dy) < 0.01;
};

test('what is not a plain hex side is left as it is', () => {
  const g = builder();
  zigzag(0, -3, 8).forEach((s) => g.wall('ground', s));
  const hit = g.walls.map((w) => ({ ...w, hp: 10 }));
  assert.deepEqual(straightRuns(hit).walls, hit);
  const short = g.walls.slice(0, 3);
  assert.deepEqual(straightRuns(short), { walls: short, objects: [], merged: [] });
  const doubled = [...g.walls, ...g.walls.map((w) => ({ ...w, id: `${w.id}x`, kind: 'curtain' }))];
  assert.deepEqual(straightRuns(doubled).walls, doubled);
});

test('barriers do not change on many random maps of runs, doors and loose sides', () => {
  let seed = 2064;
  const roll = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const KINDS = ['wall', 'wall', 'wall', 'window', 'rail', 'curtain'];
  let merged = 0, doors = 0;
  for (let m = 0; m < 12; m++) {
    const g = builder();
    const put = (level, s) => (roll(9) === 0 ? g.door(level, s) : g.wall(level, s, KINDS[roll(KINDS.length)]));
    for (const level of ['ground', 'upper']) {
      for (let k = 0; k < 12; k++) zigzag(roll(13) - 7, roll(13) - 8, 1 + roll(12), roll(6)).forEach((s) => put(level, s));
      for (let k = 0; k < 25; k++) put(level, { at: turn({ q: roll(7), r: roll(5) }, roll(6)), edge: roll(6) });
    }
    const after = same(g.walls, g.objects, `on map ${m}`);
    merged += after.merged.length;
    doors += after.objects.filter((o) => o.seg).length;
  }
  assert.ok(merged > 400 && doors > 10, `${merged} merged, ${doors} doors`);
});

test('straightening one level and then another takes no id used on the other level (review of #2064)', async () => {
  const { straightenMap } = await import('../src/map.js');
  const g = builder();
  for (const level of ['ground', 'upper']) for (const n of [0, 1, 2, 3, 4, 5]) zigzag(5, -5, 11, n).forEach((s) => g.wall(level, s));
  const doc = mapOf(g.walls, g.objects);
  const ground = straightenMap(doc, { level: 'ground' });
  assert.ok(ground.map.walls.some((w) => /^j\d+$/.test(w.id)), 'the room joins its corners with short pieces');
  const both = straightenMap(ground.map, { level: 'upper' });
  // The editor sends the second as `unwall` and `wall` ops by id (packages/client/editor.js #straighten): a reused id would take a ground wall away.
  const byId = new Map(ground.map.walls.map((w) => [w.id, w]));
  for (const w of ground.map.walls) if (w.level === 'upper' && !both.map.walls.some((x) => x.id === w.id)) byId.delete(w.id);
  for (const w of both.map.walls) if (w.level === 'upper') byId.set(w.id, w);
  const edited = [...byId.values()];
  const count = (list, level) => list.filter((w) => w.level === level).length;
  assert.equal(count(edited, 'ground'), count(ground.map.walls, 'ground'));
  assert.equal(edited.length, both.map.walls.length);
  const ids = both.map.walls.map((w) => w.id);
  assert.equal(new Set(ids).size, ids.length, 'every wall id is used once');
  assert.deepEqual(lintMap(both.map), []);
  assert.deepEqual(lintMap(straightenMap(doc).map), []);
});
