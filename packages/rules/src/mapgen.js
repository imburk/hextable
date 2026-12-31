// A map made by rules from a seed (#2384; docs/specs/maps-and-objects.md, "Build notes: a generated map"): a cave or a few built rooms, on hexes or squares, as an ordinary map document for
// the DM to correct in the editor. Pure: its dice are its own, drawn by rng.js from the seed given, so no game state is read or changed and the same input gives the same document. The seed is
// in nothing of the document (not its id, not its name), which players are sent in part.
import { col, gridOf, parse } from './grid.js';
import { rand } from './rng.js';
import { newMap } from './map.js';
import { footprint } from './space.js';
import { barriers } from './walls.js';

export const MAP_KINDS = ['rooms', 'cave'];
export const MAP_SIZES = { small: 3, medium: 5, large: 8 };          // how many rooms
const PITCH = 50;                 // feet between the middles of neighbouring places: a lattice keeps them apart
const TRIES = 60;
const RUBBLE = 3;                 // feet a rubble mound stands up: a step onto it or off it is Difficult Terrain (space.js STEP_FREE, STEP_MAX)
const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]];

const dice = (seed) => {
  const own = { rng: seed | 0 };
  const next = () => rand(own);
  return { next, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)), pick: (list) => list[Math.floor(next() * list.length)], chance: (p) => next() < p };
};
const step = (G, h, i) => ({ q: h.q + G.DIRS[i][0], r: h.r + G.DIRS[i][1] });
const sides = (G, h) => Array.from({ length: G.EDGES }, (_, i) => step(G, h, i));      // across a side: no diagonals
const gapFeet = (G, a, b) => { const p = G.center(a), q = G.center(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };

// The cells of a straight run from `a` to `b`, each across a side from the last, keeping close to the line between them.
function line(G, a, b) {
  const [ax, ay] = G.center(a), [bx, by] = G.center(b), len = Math.hypot(bx - ax, by - ay) || 1;
  const off = (h) => { const [x, y] = G.center(h); return Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / len; };
  const out = [a];
  let at = a;
  while (col(at) !== col(b)) {
    const d = gapFeet(G, at, b);
    at = sides(G, at).filter((h) => gapFeet(G, h, b) < d - 0.01).sort((x, y) => off(x) - off(y) || gapFeet(G, x, b) - gapFeet(G, y, b))[0];
    out.push(at);
  }
  return out;
}

// Which places there are and which join which: a tree grown from the way in (the westmost), and for five rooms or more one more joining of two neighbours, which makes a loop.
function layout(d, n) {
  const places = [{ x: 0, y: 0, parent: -1 }], at = new Map([['0,0', 0]]);
  while (places.length < n) {
    const from = d.int(0, places.length - 1), [dx, dy] = d.pick(SIDES), x = places[from].x + dx, y = places[from].y + dy;
    if (x < 0 || x > 3 || Math.abs(y) > 1 || at.has(`${x},${y}`)) continue;
    at.set(`${x},${y}`, places.length);
    places.push({ x, y, parent: from });
  }
  const links = places.slice(1).map((p, i) => ({ a: p.parent, b: i + 1 }));
  if (n < 5) return { places, links };
  const more = [];
  places.forEach((p, i) => places.forEach((o, j) => {
    if (j > i && Math.abs(p.x - o.x) + Math.abs(p.y - o.y) === 1 && !links.some((l) => (l.a === i && l.b === j) || (l.a === j && l.b === i))) more.push({ a: i, b: j, loop: true });
  }));
  return more.length ? { places, links: [...links, d.pick(more)] } : null;
}

const rowFeet = (G) => (G.kind === 'hex' ? (5 * Math.sqrt(3)) / 2 : 5);

// A built room: a rectangle of 3 to 7 cells each way, the hall wider and longer; a `shape` of 'ell' has one quarter left out, 'cut' its corners. Both leave the middle, where the
// passages come in, as a plain room has it.
function builtRoom(d, G, p, hall, shape) {
  const row = rowFeet(G), cx = p.x * PITCH, cy = Math.round((p.y * PITCH) / row) * row;
  const side = () => (hall ? 4 : shape ? 3 : d.pick([1, 1, 2, 3, 3]));
  const x0 = cx - 5 * side(), x1 = cx + 5 * side(), y0 = cy - row * side(), y1 = cy + row * side();
  const sx = d.pick([-1, 1]), sy = d.pick([-1, 1]);
  const cells = G.cellsIn(x0 - 0.1, y0 - 0.1, x1 + 0.1, y1 + 0.1).filter((h) => {
    const [x, y] = G.center(h);
    if (shape === 'ell') return !((x - cx) * sx > 5.1 && (y - cy) * sy > row + 0.1);
    if (shape === 'cut') return Math.min(x - x0, x1 - x) + Math.min(y - y0, y1 - y) >= 8.5;
    return true;
  });
  return { cx, cy, x0, x1, y0, y1, hall, shape, cells };
}
// Straight, somewhere along the stretch of wall the two rooms face each other with (by the middle if either is not a plain rectangle). A `wide` one is two cells across (three in
// every other row where hexes run down the map), so that a Large creature walks it.
function builtPassage(d, G, A, B, across, wide) {
  const row = rowFeet(G), unit = across ? row : 5, mid = across ? A.cy : A.cx;
  let lo = across ? Math.max(A.y0, B.y0) : Math.max(A.x0, B.x0), hi = across ? Math.min(A.y1, B.y1) : Math.min(A.x1, B.x1);
  if (A.shape || B.shape) { lo = Math.max(lo, mid - unit); hi = Math.min(hi, mid + unit); }
  const slant = wide && !across && G.kind === 'hex';
  const low = slant ? lo + 5 : lo, high = slant ? hi - 5 : wide ? hi - unit : hi;
  const a = Math.ceil((low - 0.1) / unit), b = Math.floor((high + 0.1) / unit), at = d.int(a, Math.max(a, b)) * unit;
  if (!wide) return across ? line(G, G.cell(A.cx, at), G.cell(B.cx, at)) : line(G, G.cell(at, A.cy), G.cell(at, B.cy));
  const [from, to] = slant ? [at - 5, at + 5] : [at, at + unit];
  return across ? G.cellsIn(Math.min(A.cx, B.cx), from - 0.1, Math.max(A.cx, B.cx), to + 0.1) : G.cellsIn(from - 0.1, Math.min(A.cy, B.cy), to + 0.1, Math.max(A.cy, B.cy));
}

// A rough chamber: a round place whose edge swells and draws in.
function chamber(d, G, p) {
  const cx = p.x * PITCH + d.int(-3, 3), cy = p.y * PITCH + d.int(-3, 3), radius = d.int(13, 17);
  const k1 = d.int(2, 3), k2 = d.int(4, 6), a1 = d.next() * 7, a2 = d.next() * 7;
  const cells = G.cellsIn(cx - 25, cy - 25, cx + 25, cy + 25).filter((h) => {
    const [x, y] = G.center(h), t = Math.atan2(y - cy, x - cx);
    return Math.hypot(x - cx, y - cy) <= Math.min(21, radius * (1 + 0.2 * Math.sin(k1 * t + a1) + 0.14 * Math.sin(k2 * t + a2)));
  });
  return { cx, cy, radius, cells };
}
// A winding passage, two cells wide in most places.
function cavePassage(d, G, A, B, wide) {
  const dx = B.cx - A.cx, dy = B.cy - A.cy, len = Math.hypot(dx, dy), bend = d.pick([-1, 1]) * d.int(6, 11);
  const way = [[A.cx, A.cy], [A.cx + dx * 0.35 - (dy / len) * bend, A.cy + dy * 0.35 + (dx / len) * bend], [A.cx + dx * 0.68 + (dy / len) * bend * 0.5, A.cy + dy * 0.68 - (dx / len) * bend * 0.5], [B.cx, B.cy]].map(([x, y]) => G.cell(x, y));
  const spine = way.slice(1).flatMap((h, i) => line(G, way[i], h));
  const side = d.int(0, G.EDGES - 1), out = new Map(spine.map((h) => [col(h), h]));
  for (const h of spine) for (const i of [side, (side + 1) % G.EDGES]) if (i === side || d.chance(0.3)) { const w = step(G, h, i); out.set(col(w), w); }
  if (wide) for (const h of spine) for (const f of footprint({ size: 'large' }, h, G)) out.set(col(f), { q: f.q, r: f.r });
  return [...out.values()];
}

// Where a creature of `size` gets to from `from` (a cell, or a list of which the first it fits in is taken), every door open: the places (keys) it can stand with its first cell, stepping across sides only, with all of it on floor (never water, rock or a
// thing that fills its cell) and no wall through it or across its way.
export function walkFrom(map, from, size = 'medium') {
  const G = gridOf(map), level = map.levels[0], B = barriers({ ...map, objects: map.objects.map((o) => (o.edge === undefined ? o : { ...o, state: 'open' })) });
  const parts = (h) => footprint({ size }, h, G);
  const open = (k) => { const t = level.tiles[k]; return !!t && t.t === 'stone' && !B.solid(level.id, parse(k)); };
  const fits = (h) => { const all = parts(h); return all.every((f) => open(col(f))) && (all.length === 1 || all.every((f) => !sides(G, f).some((n) => all.some((o) => col(o) === col(n)) && B.blocked(level.id, f, n)))); };
  const seen = new Set(), todo = [];
  const start = [from].flat().find(fits);
  if (start) { seen.add(col(start)); todo.push(start); }
  while (todo.length) {
    const h = todo.pop(), here = parts(h);
    for (const n of sides(G, h)) {
      const k = col(n);
      if (!seen.has(k) && fits(n) && parts(n).every((f, i) => !B.blocked(level.id, here[i], f))) { seen.add(k); todo.push(n); }
    }
  }
  return seen;
}

function attempt(d, kind, size, grid, name) {
  const G = gridOf({ grid }), cave = kind === 'cave', plan = layout(d, MAP_SIZES[size]);
  if (!plan) return null;
  const { places, links } = plan;
  // The main way, two cells wide so that a Large creature walks it: from the way in to the biggest room, then on until it has passed half of the rooms.
  const depth = (i) => (i ? 1 + depth(places[i].parent) : 0), order = places.map((_, i) => i), half = Math.ceil(places.length / 2);
  const deepest = Math.min(Math.max(...order.map(depth)), half - 1), hall = d.pick(order.filter((i) => depth(i) === deepest));
  const main = new Set([0]);
  for (let i = hall; i; i = places[i].parent) main.add(i);
  while (main.size < half) main.add(d.pick(order.filter((i) => !main.has(i) && main.has(places[i].parent))));
  // One or two other rooms are not plain rectangles.
  const odd = new Map();
  for (let n = places.length > 3 ? 2 : 1; n; n--) odd.set(d.pick(order.filter((i) => i !== 0 && i !== hall && !odd.has(i))), n === 2 ? 'cut' : 'ell');
  const rooms = places.map((p, i) => (cave ? chamber(d, G, p) : builtRoom(d, G, p, i === hall, odd.get(i))));
  // Which part of the map each floor cell is: a room's number, or its passage's.
  const floor = new Map(), parts = [];
  const lay = (part, cells) => { const i = parts.push(part) - 1; for (const h of cells) if (!floor.has(col(h))) { floor.set(col(h), i); part.cells.push(h); } return i; };
  rooms.forEach((r, i) => lay({ id: `r${i + 1}`, name: `Room ${i + 1}`, cells: [] }, r.cells));
  const walked = new Set(), doors = [], mouths = [];
  for (const [n, l] of links.entries()) {
    const A = rooms[l.a], B = rooms[l.b];
    const wide = !l.loop && main.has(l.a) && main.has(l.b);
    const path = cave ? cavePassage(d, G, A, B, wide) : builtPassage(d, G, A, B, places[l.a].y === places[l.b].y, wide);
    const i = lay({ id: `p${n + 1}`, name: `${l.loop ? 'Side passage' : 'Passage'} to Room ${l.b + 1}`, cells: [] }, path);
    if (!parts[i].cells.length) return null;
    for (const h of path) walked.add(col(h));
    if (cave) continue;
    // One doorway to a passage, where it comes into the further room; the other end is an open archway. A wide one has two doors side by side on squares; on hexes, where its end is a
    // zigzag no door fits, it is an archway at both ends.
    if (wide && G.kind === 'hex') { mouths.push({ room: l.a, part: i }, { room: l.b, part: i }); continue; }
    if (wide) {
      const before = doors.length;
      for (const h of parts[i].cells) for (let e = 0; e < G.EDGES; e++) { const n = step(G, h, e); if (floor.get(col(n)) === l.b) doors.push({ at: n, edge: G.edgeOf(n, h) }); }
      if (doors.length - before !== 2) return null;
    } else {
      const far = path.findIndex((h) => floor.get(col(h)) === l.b), near = path.findIndex((h) => floor.get(col(h)) === i);
      if (far < 1 || near < 1 || floor.get(col(path[far - 1])) !== i || floor.get(col(path[near - 1])) !== l.a) return null;
      doors.push({ at: path[far], edge: G.edgeOf(path[far], path[far - 1]) });
    }
    mouths.push({ room: l.a, part: i });
  }
  const tiles = {};
  for (const k of floor.keys()) tiles[k] = { t: 'stone' };
  const passage = (h) => (floor.get(col(h)) ?? -1) >= rooms.length;
  const clearOfWays = (h) => !walked.has(col(h)) && !sides(G, h).some((n) => passage(n) || walked.has(col(n)));

  // The party comes in at the west of the first room.
  const first = rooms[0], mouth = G.cell(first.cx - 7, first.cy);
  const starts = [...parts[0].cells].sort((a, b) => gapFeet(G, a, mouth) - gapFeet(G, b, mouth) || a.q - b.q || a.r - b.r).slice(0, 5).map((h) => ({ q: h.q, r: h.r, z: 0 }));
  if (starts.length < 5) return null;
  const taken = new Set(starts.map(col));

  // Pillars in the hall: a cell of rock standing as high as a wall, its sides walled, clear of every way in and of the other pillars.
  if (!cave) {
    const R = rooms[hall], mine = new Set(parts[hall].cells.map(col));
    for (const [dx, dy] of [[-10, -2], [10, -2], [-10, 2], [10, 2]]) {
      const h = G.cell(R.cx + dx, R.cy + dy * rowFeet(G)), k = col(h);
      if (!mine.has(k) || taken.has(k) || walked.has(k) || !G.neighbors(h).every((n) => mine.has(col(n)) && !walked.has(col(n)))) continue;
      tiles[k] = { t: 'rock', h: 10 };
      floor.delete(k);
      taken.add(k);
    }
  }

  // Pools and rubble, in a cave's chambers, out of the way through.
  if (cave) {
    const chambers = rooms.map((_, i) => i).slice(1);
    const wet = d.pick(chambers), rough = d.pick(chambers.filter((i) => i !== wet));
    const pool = (i) => {
      const r = rooms[i], a = d.next() * 7, c = G.cell(r.cx + Math.cos(a) * r.radius * 0.65, r.cy + Math.sin(a) * r.radius * 0.65);
      for (const h of parts[i].cells) if (gapFeet(G, h, c) <= 8 && !walked.has(col(h))) { tiles[col(h)] = { t: 'water', depth: 5 }; taken.add(col(h)); }
    };
    const rubble = (i) => {
      for (const h of parts[i].cells) if (!taken.has(col(h)) && !walked.has(col(h)) && d.chance(0.45) && !sides(G, h).some((n) => tiles[col(n)]?.h)) { tiles[col(h)] = { t: 'stone', h: RUBBLE }; taken.add(col(h)); }
    };
    pool(wet);
    if (size === 'large') pool(d.pick(chambers));
    if (rough !== undefined) rubble(rough);
  }

  // A few things, against a wall and out of every way in: light, barrels, and one chest in the furthest room.
  const objects = [];
  const far = rooms.map((_, i) => i).sort((a, b) => depth(b) - depth(a) || b - a)[0];
  const put = (i, def, state, label) => {
    const spots = parts[i].cells.filter((h) => !taken.has(col(h)) && tiles[col(h)].t === 'stone' && clearOfWays(h) && sides(G, h).some((n) => !floor.has(col(n))) && !sides(G, h).some((n) => objects.some((o) => col(o.at) === col(n))));
    if (!spots.length) return false;
    const h = d.pick(spots);
    taken.add(col(h));
    objects.push({ def, level: 'ground', at: { q: h.q, r: h.r }, state, name: label });
    return true;
  };
  if (!put(far, 'chest', 'closed', 'Chest')) return null;
  put(0, 'brazier', 'lit', 'Brazier');
  for (let i = cave ? 3 : 2; i < rooms.length; i += cave ? 3 : 2) put(i, 'brazier', 'lit', 'Brazier');
  const stores = d.pick(rooms.map((_, i) => i).filter((i) => i !== 0 && i !== far));
  put(stores, 'crate', 'standing', 'Barrels');
  put(stores, 'crate', 'standing', 'Crates');
  if (!cave && size === 'large') put(d.int(1, rooms.length - 1), 'crate', 'standing', 'Crates');

  const walls = [];
  if (!cave) {
    const num = (v) => Math.round(v * 1e6) / 1e6 + 0;
    const shut = new Set(doors.map((o) => [col(o.at), col(step(G, o.at, o.edge))].sort().join('|')));
    const arch = new Set(mouths.map((m) => `${m.room}|${m.part}`));
    for (const [k, part] of floor) {
      const h = parse(k);
      for (let e = 0; e < G.EDGES; e++) {
        const n = step(G, h, e), other = floor.get(col(n));
        if (other === part || (other !== undefined && (k > col(n) || shut.has([k, col(n)].sort().join('|')) || arch.has(`${part}|${other}`) || arch.has(`${other}|${part}`)))) continue;
        const [a, b] = G.edgeSegment(h, e);
        walls.push({ id: `w${walls.length + 1}`, level: 'ground', a: a.map(num), b: b.map(num), kind: 'wall' });
      }
    }
  } else {
    // Rock round the cave, two cells deep, each shown with the part of the cave it lines.
    let edge = [...floor.keys()].map(parse);
    const owner = new Map(floor);
    for (let ring = 0; ring < 2; ring++) {
      const next = [];
      for (const h of edge) for (const n of sides(G, h)) {
        const k = col(n);
        if (owner.has(k)) continue;
        owner.set(k, owner.get(col(h)));
        tiles[k] = { t: 'rock' };
        parts[owner.get(k)].cells.push(n);
        next.push(n);
      }
      edge = next;
    }
    // Solid rock, not a chasm, where the two rings leave a hole inside the cave: what the outside can't reach is filled.
    const all = [...owner.keys()].map(parse), lo = (k) => Math.min(...all.map((h) => h[k])) - 1, hi = (k) => Math.max(...all.map((h) => h[k])) + 1;
    const q0 = lo('q'), q1 = hi('q'), r0 = lo('r'), r1 = hi('r'), out = new Set([col({ q: q0, r: r0 })]), todo = [{ q: q0, r: r0 }];
    while (todo.length) {
      for (const n of sides(G, todo.pop())) if (n.q >= q0 && n.q <= q1 && n.r >= r0 && n.r <= r1 && !owner.has(col(n)) && !out.has(col(n))) { out.add(col(n)); todo.push(n); }
    }
    const lined = [...owner.keys()].map(parse);
    for (let i = 0; i < lined.length; i++) for (const n of sides(G, lined[i])) {          // grows as holes are filled
      const k = col(n);
      if (owner.has(k) || out.has(k)) continue;
      owner.set(k, owner.get(col(lined[i])));
      tiles[k] = { t: 'rock' };
      parts[owner.get(k)].cells.push(n);
      lined.push(n);
    }
  }

  const map = newMap({
    id: cave ? 'made-cave' : 'made-rooms',
    name: name || (cave ? 'A cave' : 'A few rooms'),
    grid,
    levels: [{ id: 'ground', name: 'Ground', z: 0, light: cave ? 'dark' : 'dim', tiles }],
    walls,
    objects: [...doors.map((o) => ({ def: 'door-wooden', level: 'ground', at: { q: o.at.q, r: o.at.r }, edge: o.edge, state: 'closed' })), ...objects].map((o, i) => ({ id: `o${i + 1}`, ...o })),
    regions: parts.map((p, i) => ({ id: p.id, name: p.name, level: 'ground', ...(cave && i === 0 ? { light: 'bright' } : {}), hexes: p.cells.map(col) })),
    starts,
  });
  const reach = walkFrom(map, starts[0]);
  const solid = new Set(objects.filter((o) => o.def !== 'brazier').map((o) => col(o.at)));
  for (const [k] of floor) if (tiles[k].t === 'stone' && !solid.has(k) && !reach.has(k)) return null;
  if (starts.some((h) => !reach.has(col(h)))) return null;
  // And a Large creature, from the way in, to half of the rooms.
  const big = walkFrom(map, parts[0].cells, 'large');
  const got = rooms.filter((_, i) => { const mine = new Set(parts[i].cells.map(col)); return [...mine].some((k) => big.has(k) && footprint({ size: 'large' }, parse(k), G).every((f) => mine.has(col(f)))); });
  return got.length >= half ? map : null;
}

// `kind` 'cave' or 'rooms', `size` 'small', 'medium' or 'large', `grid` 'hex' or 'square', `seed` a whole number. A map document `lintMap` passes.
export function generateMap({ kind = 'rooms', size = 'medium', grid = 'hex', seed = 1, name } = {}) {
  if (!MAP_KINDS.includes(kind)) throw new Error(`A map can be ${MAP_KINDS.join(' or ')}.`);
  if (!Object.hasOwn(MAP_SIZES, size)) throw new Error(`A size is ${Object.keys(MAP_SIZES).join(', ')}.`);
  const d = dice(seed);
  for (let i = 0; i < TRIES; i++) {
    const map = attempt(d, kind, size, grid === 'square' ? 'square' : 'hex', name);
    if (map) return map;
  }
  throw new Error('No map could be made from that seed.');
}
