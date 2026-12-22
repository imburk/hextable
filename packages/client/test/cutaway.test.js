// The cut-away by room and by run (docs/specs/buildings-look.md, Decision 2, stage B4) and walls drawn as runs (B3): floors.js `runsOf` (through
// buildFloors), `runCut`, `cutRuns`, `roomLook`. The rooms here are traced along hex sides, as every map is before its walls are straightened.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'cutaway-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../floors.js'), join(tmp, 'floors.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const F = await import(pathToFileURL(join(tmp, 'floors.js')).href);
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')).href);
const { edgeSegment, straightRuns } = await import(pathToFileURL(join(tmp, 'shared/walls.js')).href);
const { DIRS } = await import(pathToFileURL(join(tmp, 'shared/hex.js')).href);

// Three rooms on one level, every wall a hex side: A (west) and B (east) parted by a line square across the rows (x = q + r/2 = 6), C to the
// south of both along a row. Each tile carries its room in `room`; a wall stands on every side between two rooms or a room and nothing.
// A door (on its edge) between A and C, and a dais (a tile a foot up) in A.
function keep({ straight = false } = {}) {
  const m = newMap(), tiles = m.levels[0].tiles, label = new Map();
  for (let r = 0; r <= 7; r++) for (let q = -4; q <= 11; q++) {
    const x = q + r / 2;
    if (x < 0 || x >= 12) continue;
    const k = `${q},${r}`;
    tiles[k] = { t: 'stone', ...(k === '2,1' ? { h: 1 } : {}) };
    label.set(k, r >= 4 ? 'C' : x < 6 ? 'A' : 'B');
  }
  const walls = [], objects = [], seen = new Set();
  let door = false;
  for (const [k, room] of label) {
    const [q, r] = k.split(',').map(Number);
    DIRS.forEach(([dq, dr], d) => {
      const nk = `${q + dq},${r + dr}`, other = label.get(nk);
      if (other === room) return;
      const id = [k, nk].sort().join('|');
      if (seen.has(id)) return;
      seen.add(id);
      if (!door && room === 'A' && other === 'C' && q === 1) { door = true; objects.push({ id: 'door', def: 'door-wooden', level: 'ground', at: { q, r }, edge: d, state: 'closed' }); return; }
      const [a, b] = edgeSegment({ q, r }, d);
      walls.push({ id: `w${walls.length}`, level: 'ground', kind: 'wall', a, b });
    });
  }
  if (straight) { const s = straightRuns(walls, objects); m.walls = s.walls; m.objects = s.objects; } else { m.walls = walls; m.objects = objects; }
  return m;
}
const deg = Math.PI / 180;
const hero = { q: 2, r: 2, z: 0 };       // in room A

test('a wall traced along hex sides is drawn as runs: one per side of a room, posts only where runs meet', () => {
  const m = keep(), fl = F.buildFloors(m).levels[0];
  const faces = fl.walls.length, runs = fl.runs.length;
  assert.ok(faces > 80, `the rooms are traced in many hex sides (${faces})`);
  assert.ok(runs <= 16, `but are a few runs (${runs})`);
  if (!process.env.RUNS_DEBUG) for (const r of fl.runs) for (const f of fl.walls.filter((w) => w.run === r.id)) assert.ok(Math.abs(f.n[0] * r.n[0] + f.n[1] * r.n[1]) > 0.3, 'every face of a run faces about the way the run does');
  assert.ok(fl.walls.every((f) => f.run !== undefined), 'every face is in a run');
  assert.ok(fl.posts.length <= runs + 4, `a post only where runs meet (${fl.posts.length} posts)`);
  const joined = fl.walls.filter((f) => f.join.some((t) => t !== null));
  assert.ok(joined.length > faces / 2 && joined.every((f) => f.join.every((t) => t === null || (t > 0.2 && t < 1.01))), 'a zigzag\'s faces are mitred into each other');
  assert.ok(fl.runs.some((r) => r.keys.includes('o:door')), 'a door lies in its wall\'s run');
  if (process.env.RUNS_DEBUG) for (const r of fl.runs) console.log(r.id, r.keys.length, Math.min(...fl.walls.filter((w) => w.run === r.id).map((f) => Math.abs(f.n[0] * r.n[0] + f.n[1] * r.n[1]))).toFixed(2), fl.walls.filter((w) => w.run === r.id).map((f) => (Math.atan2(f.b[1] - f.a[1], f.b[0] - f.a[0]) * 180 / Math.PI).toFixed(0)).join(' '));
});

test('the rooms: a dais is in its room, a wall or a door parts two', () => {
  const fl = F.buildFloors(keep()).levels[0], rooms = new Set(fl.patches.map((p) => p.room));
  assert.equal(rooms.size, 3);
  const dais = fl.patches.find((p) => p.cells.some((c) => c.hex === '2,1' && !c.fill)), floor = fl.patches.find((p) => p.cells.some((c) => c.hex === '2,2' && !c.fill));
  assert.notEqual(dais.id, floor.id); assert.equal(dais.room, floor.room);
  const look = F.roomLook(keep(), [fl], hero);
  assert.equal(look.room, floor.room); assert.ok(look.width >= 5 && look.width <= 25);
});

test('turning the camera through 360 degrees round a room, each run changes state at most twice, and never one face at a time', () => {
  for (const straight of [false, true]) {
    const m = keep({ straight }), fl = F.buildFloors(m).levels[0], look = { ...F.roomLook(m, [fl], hero), reach: 60 };
    for (const lk of [look, null]) for (const from of [0, 37, 90, 200]) {
      const changes = new Map(), everCut = new Set();
      let prev = null, last = null;
      for (let d = from; d <= from + 360; d++) {       // one whole turn, a degree a step
        const r = F.cutRuns(fl.runs, d * deg, lk, prev);
        if (last) for (const run of fl.runs) if (last.has(run.id) !== r.cut.has(run.id)) changes.set(run.id, (changes.get(run.id) ?? 0) + 1);
        for (const id of r.cut) everCut.add(id);
        prev = r.state; last = r.cut;
        for (const run of fl.runs) assert.ok(run.keys.every((k) => r.keys.has(k)) || run.keys.every((k) => !r.keys.has(k)), 'a run is cut whole');
      }
      for (const [id, n] of changes) assert.ok(n <= 2, `${straight ? 'straight' : 'zigzag'} ${lk ? 'room' : 'facing'} from ${from}: run ${id} changed ${n} times in one turn`);
      assert.ok(everCut.size > 0 && changes.size > 0, 'the camera does open something');
    }
  }
});

test('the old cut by face made a saw of a zigzag wall; the cut by run does not', () => {
  const fl = F.buildFloors(keep()).levels[0];
  let saw = 0;
  for (let d = 0; d < 360; d += 2) {
    const toCam = [Math.sin(d * deg), Math.cos(d * deg)], cut = new Set([...F.cutaway(fl.walls, toCam)].map((i) => fl.walls[i].key));
    for (const r of fl.runs) if (r.keys.some((k) => cut.has(k)) && r.keys.some((k) => !cut.has(k))) saw++;
  }
  assert.ok(saw > 0, 'the face-by-face rule splits a run at some angle');
});

test('the room rule: the room\'s near walls and the walls between are low, the far walls and other rooms stand', () => {
  const m = keep(), fl = F.buildFloors(m).levels[0], look = { ...F.roomLook(m, [fl], hero), reach: 60 };
  const own = (r) => r.rooms.left.includes(look.room) || r.rooms.right.includes(look.room);
  const southYaw = 0;                                  // toCam = [0, 1]: the camera is to the south
  const r = F.cutRuns(fl.runs, southYaw, look);
  const ownRuns = fl.runs.filter(own);
  assert.ok(ownRuns.some((x) => r.cut.has(x.id)) && ownRuns.some((x) => !r.cut.has(x.id)), 'the room\'s walls toward the camera are low, the far ones stand');
  for (const x of ownRuns) if (r.cut.has(x.id)) assert.ok(x.mid[1] > look.centre[1] - 2, 'a cut wall of the room is on the camera\'s side');
  const far = fl.runs.filter((x) => !own(x) && Math.min(x.a[0], x.b[0]) > look.centre[0] + look.width + 2);
  assert.ok(far.length && far.every((x) => !r.cut.has(x.id)), 'a wall far off to the side stands full');
});

test('hysteresis: a small turn back and forth across where a run would flip never flickers it', () => {
  const m = keep(), fl = F.buildFloors(m).levels[0], look = { ...F.roomLook(m, [fl], hero), reach: 60 };
  for (const run of fl.runs) {
    let flip = null;
    for (let d = 0; d < 360 && flip === null; d++) if (F.runCut(run, d * deg, look) !== F.runCut(run, (d + 1) * deg, look)) flip = d + 0.5;
    if (flip === null) continue;
    let prev = F.cutRuns([run], (flip - 20) * deg, look).state;
    const start = prev.get(run.id);
    for (let i = 0; i < 40; i++) { const d = flip + (i % 2 ? 6 : -6); prev = F.cutRuns([run], d * deg, look, prev).state; assert.equal(prev.get(run.id), start, `run ${run.id} flickered at ${d}`); }
    prev = F.cutRuns([run], (flip + 30) * deg, look, prev).state;
    if (F.runCut(run, (flip + 30) * deg, look) !== start && F.runCut(run, (flip + 20) * deg, look) !== start && F.runCut(run, (flip + 40) * deg, look) !== start) assert.notEqual(prev.get(run.id), start, 'a turn well past it does change it');
  }
});

test('a building nobody is in is not cut: `opened` keeps its runs standing', () => {
  const fl = F.buildFloors(keep()).levels[0];
  const all = F.cutRuns(fl.runs, 0.5, null), none = F.cutRuns(fl.runs, 0.5, null, null, () => false);
  assert.ok(all.cut.size > 0); assert.equal(none.cut.size, 0);
});
