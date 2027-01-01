// The map as players are sent it: the hexes, walls and objects of revealed regions, and what the party remembers under the los and
// light rules. Part of view.js; it imports only view-seen.js among the view modules.
import { gridOf, col, parse } from './grid.js';
import { memoryOf, nameSent, partyView, rememberedAs, levelOfSide, sightRule, tileSent } from './vision.js';
import { lightAt, lightSources } from './sight.js';
import { barriers, clipWall, crosses, objectDef, objectHexes, objectSegment, plainName, reachOf, SQUARE_CLIP, WALL_KINDS } from './walls.js';
import { isPile, openContents, pileOpen } from './engine.js';
import { pick } from './view-seen.js';
import { landing } from './space.js';

export { shownMap, shellOf };
// ---------- the map ----------
// Players are sent the hexes of revealed regions and of no region, the stretches of wall beside
// those hexes, the objects that touch them, and the regions already revealed. Nothing else: an
// unrevealed room is simply absent. Built once and kept until the map or what is revealed changes.
const stateDef = (o, st) => objectDef(o)?.states[st];
// The feet a pit that stands open drops (#2105), or undefined: a trigger that fires from the state it is in and leaves it there. A covered or spotted pit's opens it, so its depth is not told.
const openFall = (o) => (objectDef(o)?.triggers ?? []).filter((t) => t.on === 'enter' && t.from.includes(o.state) && (!t.to || t.to === o.state)).flatMap((t) => t.effects ?? []).find((x) => typeof x.fall === 'number')?.fall;

const mapCache = new WeakMap();

// ---------- the shell of a building (#2034) ----------
// A building is a run of hex columns that have a roof over a floor: a surface more than ROOF_CLEAR above another of the same column (client floors.js `buildings` reads the
// same thing off the map a viewer is sent). A player is sent no tile of a region that is not revealed, so a keep whose rooms are unexplored would reach them as walls beside
// what they were sent, and the seat could not draw it closed. The shell is what anyone standing outside sees of it: a footprint, one ground height, one top height and the line of its outer wall with its doors. Nothing
// strictly inside or below it can change a byte:
//   tiles  one record for each column of the footprint: { k, base, top, b }, `base` the ground the building stands on and `top` its height (the same for every column of one building), `b` the building.
//   walls  the outer walls: pieces of a wall (or of a door that is not sent as an object, never another kind of object) with the footprint on one side only and none of it on the other,
//          { a, b: ends in feet, z0, z1: from the ground to `top`, kind: wall | window | curtain, bld }; over a door that is sent as an object the wall stands from the height of a door to `top`.
// How it is held to that, by what is dropped and not by what is bent:
//   - A column the party has a tile of (any level) is no part of the footprint, gives no roof and no height, and a building of which every column is such has no shell (floors not sent over ground all seen are a balcony). A column of the footprint is one nothing was sent of
//     (in the open, #2092: or one sent only under the land).
//   - The ground of a column is the lowest ground of the nearest sent columns (one pass outward from the sent ones, `near`; a sent column's ground is the lowest surface sent of it at or above z 0, else its highest: an explored cellar is no ground, nor is an explored upper room), so it depends on what was sent and on the grid alone. Every surface of the map lower than it is dropped, not
//     moved up to it: a cellar, a vault or a pit is not a floor of the building, and a column with one is the column without it. A column is roofed when what is left spans more than ROOF_CLEAR.
//   - The top of a building is that of its outer columns (a column with a neighbour that is not of it): what is seen from outside. A level over an inner column, between the floors or under the ground, is not told.
//   - Walls come only from the ground floor: the lowest level (by its own height) that has a surface of the building at or above the ground. A wall of an attic or an upper storey is never one of the shell; every wall is drawn from the ground to the top.
//   - It is sent for a building once a tile beside it is sent.
// The building's name, its rooms, its tiles' type, its region and its name, every wall inside the footprint, every object but a door, every creature and every level's name are never in it, and a door in an outer wall is a piece
// of wall (its state is not told) until it is sent as an object, as a door is once a tile beside it is sent. A wall that does not run along the footprint's edge (through the middle of a hex) is not an outer wall by this test and is left out.
// view-fields.js `SHELL_FIELDS` says it field by field.
// The outer shell (#2072, KT52 finding 1): a map with a `backdrop` stands in the open (its author says so, and players are sent the backdrop), so what stands on it is seen from afar, as the DM's desk draws it:
//   - every building of the map is sent, not only one beside a tile that is sent;
//   - each column has its own top, the highest surface of the map in it at or above its ground (a tower over a roof, a wall-walk over the gate): what is seen from above, never a floor under it;
//   - a column whose top stands more than ROOF_CLEAR over its ground is roofed even with no floor under it (a roof or a wall-walk over air);
//   - no column's ground is under the backdrop's land (`land.z`, else the datum): a cellar the party knows beside it does not take the ground down to the cellar, so a cellar under the building is never above the ground;
//   - the wall of each stretch of the outline is that of the lowest level at or above the land with a wall (or a door) across the line between the centres of the column inside and the cell outside, whatever floor
//     the column has or lacks (a pit or a sunken floor just inside the wall is not told by a wall missing), and stands from the building's ground to that column's top.
// What is inside is told no more than before: the rooms' walls, the doors (a door not sent is a piece of wall), a secret door, objects, creatures and the levels between the ground and the top are not in it.
// A map without a backdrop has the shell as above.
export const ROOF_CLEAR = 5;
// Pieces of one level and kind that lie along one line and meet or overlap, as one piece from the lowest end to the highest (review of #2067). An undiscovered door
// is a piece of wall here, so a straight wall with a secret door in it is sent as the one piece it would be without the door, not as pieces that end at the door's
// edges. A piece that meets none of its line is returned as it was. Lines are told apart to a thousandth of a radian and a hundredth of a foot.
const JOIN = 0.01;
function joinLines(list) {
  const groups = new Map(), out = [];
  for (const w of list) {
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], len = Math.hypot(dx, dy);
    if (!len) { out.push(w); continue; }
    let angle = Math.atan2(dy, dx);
    if (angle < 0) angle += Math.PI;                                 // a line, not a direction: 0 to π, and π is 0
    const k = Math.round(angle * 1000) % 3142;
    const key = `${w.level}|${w.kind}|${k}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(w);
  }
  for (const g of groups.values()) {
    if (g.length === 1) { out.push(g[0]); continue; }
    const len = Math.hypot(g[0].b[0] - g[0].a[0], g[0].b[1] - g[0].a[1]), ux = (g[0].b[0] - g[0].a[0]) / len, uy = (g[0].b[1] - g[0].a[1]) / len;
    const along = (p) => ux * p[0] + uy * p[1];
    const items = g.map((w) => { const lo = along(w.a) <= along(w.b); return { w, off: -uy * w.a[0] + ux * w.a[1], p0: lo ? w.a : w.b, p1: lo ? w.b : w.a, t0: Math.min(along(w.a), along(w.b)), t1: Math.max(along(w.a), along(w.b)) }; })
      .sort((p, q) => p.off - q.off);
    for (let i = 0, j; i < items.length; i = j) {
      for (j = i + 1; j < items.length && items[j].off - items[j - 1].off <= JOIN; j++);
      const line = items.slice(i, j).sort((p, q) => p.t0 - q.t0);
      let run = null;
      const close = () => { if (run) out.push(run.n === 1 ? run.w : { ...run.w, a: run.p0, b: run.p1 }); };
      for (const it of line) {
        if (run && it.t0 <= run.t1 + JOIN) { if (it.t1 > run.t1) { run.t1 = it.t1; run.p1 = it.p1; } run.n++; continue; }
        close();
        run = { w: it.w, p0: it.p0, p1: it.p1, t1: it.t1, n: 1 };
      }
      close();
    }
  }
  return out;
}

const WALL_FEET = 10, STEP = 2.5, SIDE = 1.5, EPS = 0.01, MAX_RINGS = 40;
const r2 = (v) => Math.round(v * 100) / 100;
function shellOf(map, G, sentLevels, objectIds) {
  const wide = !!map.backdrop;       // #2072: the outer shell
  // The ground the party knows of a sent column is the lowest surface it was sent a tile of there at or above the map's datum (z 0: the map format has no other, and a new map's first level stands at 0), and only when it has none at or above
  // the datum its highest: a lawn over an explored cellar is 0 (never -10), the floor under an explored upper room is the ground (never the room), a column sent only as a cellar is -10. Not the level with most tiles
  // (a cellar the party has seen that is larger than the lawn over it would be ground) and not the highest (two upper rooms over a hidden floor would raise it). It reads what was sent of that column alone, and what is hidden never.
  // #2072 (review): in the open no ground is under the backdrop's land (the map's datum when it names none): a column sent only as a cellar is no ground to the columns round it.
  const land = wide ? (map.backdrop.land?.z ?? 0) : -Infinity;
  const sent = new Map();
  for (const l of sentLevels) for (const k in l.tiles) {
    const z = l.z + (l.tiles[k].h ?? 0), at = sent.get(k);
    if (!at) sent.set(k, { z, hi: z });
    else { if (at.z >= -EPS ? z >= -EPS && z < at.z : z >= -EPS || z > at.z) at.z = z; if (z > at.hi) at.hi = z; }
  }
  if (!sent.size) return null;
  // #2092 (DEBT T420 b): in the open, a column the party was sent tiles of only under the land (an explored cellar) is seen from outside as one nothing was sent of: what stands on the land over
  // it is a column of the footprint like any other (its surfaces under its ground are dropped, so the cellar is never a floor of it), and the keep's wall over it is the keep's, to its top, not a
  // court's 10 ft curtain. Its own tiles give no ground (review): its ground and its neighbours' are read from the columns sent on or over the land, as if it were unexplored.
  const under = (k) => wide && sent.get(k).hi < land - EPS;
  // The surfaces of the columns nothing was sent of, as the map has them.
  const all = new Map();
  for (const l of map.levels) for (const k in l.tiles) { if (sent.has(k) && !under(k)) continue; let a = all.get(k); if (!a) all.set(k, a = []); a.push({ z: l.z + (l.tiles[k].h ?? 0), lz: l.z }); }
  // Only a column that might be roofed needs its ground: one pass outward from the sent columns (all the rings at once) gives each such column the lowest ground of the nearest columns that have one, to MAX_RINGS away.
  const need = new Set();
  let globalLo = Infinity;
  // #2092 (review): a column sent only under the land (`under`) gives no ground, as one nothing was sent of: not the lowest ground sent (unless every column sent is such) nor a seed of the search outward.
  const grounds = [...sent].filter(([k]) => !under(k)), seeds = grounds.length ? grounds : [...sent];
  for (const [, v] of seeds) if (v.z < globalLo) globalLo = v.z;
  // #2072: in the open a column may be a roof over air, so any column that reaches more than ROOF_CLEAR over the lowest ground sent may be roofed.
  for (const [k, a] of all) { let lo = Infinity, hi = -Infinity; for (const x of a) { if (x.z < lo) lo = x.z; if (x.z > hi) hi = x.z; } if (hi - lo > ROOF_CLEAR || (wide && hi - globalLo > ROOF_CLEAR)) need.add(k); }
  const near = new Map();
  if (need.size) {
    const seen = new Set(grounds.map(([k]) => k));
    let ring = new Map(grounds.map(([k, v]) => [k, v.z])), left = need.size;
    for (let i = 0; i < MAX_RINGS && ring.size && left; i++) {
      const next = new Map();
      for (const [c, z] of ring) for (const n of G.neighbors(parse(c))) { const nk = col(n); if (seen.has(nk)) continue; const at = next.get(nk); if (at === undefined || z < at) next.set(nk, z); }
      for (const [nk, z] of next) { seen.add(nk); if (need.has(nk)) { near.set(nk, z); left--; } }
      ring = next;
    }
  }
  const groundNear = (k) => Math.max(near.get(k) ?? globalLo, land);
  // A column is roofed when its surfaces at or above its ground span more than ROOF_CLEAR.
  const cols = new Map();
  for (const [k, a] of all) {
    if (!need.has(k)) continue;
    const g = groundNear(k), kept = a.filter((x) => x.z >= g - EPS);
    if (!kept.length) continue;
    const lo = wide ? g : Math.min(...kept.map((x) => x.z)), hi = Math.max(...kept.map((x) => x.z));
    if (hi - lo > ROOF_CLEAR) cols.set(k, { g, hi, lz: Math.min(...kept.map((x) => x.lz)) });
  }
  if (!cols.size) return null;
  // The buildings: runs of roofed columns joined across hex sides. One is told of when a tile beside it is sent.
  const of = new Map(), info = [], tiles = [];
  for (const k of [...cols.keys()].sort()) {
    if (of.has(k)) continue;
    const members = [k], todo = [k];
    of.set(k, null);
    while (todo.length) for (const n of G.neighbors(parse(todo.pop()))) { const nk = col(n); if (cols.has(nk) && !of.has(nk)) { of.set(nk, null); members.push(nk); todo.push(nk); } }
    if (!wide && !members.some((m) => G.neighbors(parse(m)).some((n) => sent.has(col(n))))) continue;
    const outer = members.filter((m) => G.neighbors(parse(m)).some((n) => !cols.has(col(n))));      // never empty: a run of columns has an edge
    const id = info.length, base = Math.min(...members.map((m) => cols.get(m).g)), top = Math.max(...outer.map((m) => cols.get(m).hi));
    info.push({ base, top, floor: Math.min(...members.map((m) => cols.get(m).lz)) });
    for (const m of members) { of.set(m, id); tiles.push({ k: m, base, top: wide ? cols.get(m).hi : top, b: id }); }
  }
  if (!info.length) return null;
  tiles.sort((p, q) => (p.k < q.k ? -1 : p.k > q.k ? 1 : 0));
  const inB = (x, y) => of.get(col(G.cell(x, y))) ?? null;
  const pieces = [];
  // A door not sent as an object is a piece of wall, as the doorway of a keep seen from outside (its state is not told), and is joined to the wall along its line (`joinLines`); one that is sent leaves its doorway, with the wall over it. Nothing else is: a lever or a chest on an edge is no part of the outside.
  const doors = map.objects.filter((o) => objectDef(o)?.kind === 'door' && objectSegment(o, G)).map((o) => { const seg = objectSegment(o, G); return { level: o.level, kind: 'wall', a: seg[0], b: seg[1], sent: objectIds.has(o.id) }; });
  const joined = joinLines([...map.walls.filter((x) => WALL_KINDS[x.kind] && x.kind !== 'rail'), ...doors.filter((d) => !d.sent)]);
  // #2072 (review): in the open, the wall of a stretch is that of the lowest level at or above the land (a level's own height: raised ground, a tile's `h`, does not count against it) that has a wall (or a door) across the line from that column's centre to the one outside it,
  // whatever the column has or lacks of a floor (a pit or a sunken floor just inside the wall tells nothing), and a tower over air has the walls of its own lowest level. Memoised by the pair of columns.
  const zOf = new Map(map.levels.map((l) => [l.id, l.z])), lowest = new Map(), across = [...joined, ...doors.filter((d) => d.sent)];
  const lowestWall = (inK, outK) => {
    const key = `${inK}|${outK}`;
    if (lowest.has(key)) return lowest.get(key);
    const p = G.center(parse(inK)), q = G.center(parse(outK));
    let z = Infinity;
    for (const w of across) { const wz = zOf.get(w.level); if (wz !== undefined && wz >= land - EPS && wz < z && crosses(p, q, w.a, w.b)) z = wz; }
    lowest.set(key, z);
    return z;
  };
  // #2082 (DEBT T419 c): in the open, a court (a yard open to the sky, a pen, a garden) has a curtain wall that no building stands beside, seen from afar as a building's outer wall is.
  // Which side of a wall is out is read from what players may know, never from a hidden tile or level: from beyond everything the map has, a flood across the line between neighbouring centres, stopped by a wall or
  // a door (any door, shut or open, sent or not) of a level the party was sent a tile of that stands on the land (from the land to ROOF_CLEAR over it: `fence`), by the columns of a building and by the columns the party
  // was sent a tile of on such a level (`onLand`: a gate passage they were shown is no way in for the flood; an explored cellar stops nothing). A piece of wall of such a level with a column the flood reached on one side and on the other a column it did not reach that is
  // of no building and was sent no tile on the land (the court) is a curtain: it is sent from its level to WALL_FEET over it, as `bld: null`, when its level is the lowest of the fence across that stretch. A wall beside
  // a column the party was sent a tile of on the land is sent as itself, not again as the shell. A level nobody was sent a tile of is no part of the curtain, so its walls can neither close a court nor open one.
  // A wall with both sides shut in (the inside of a yard, a wall between pens in it, a room's) is never reached, so it is not told, nor is anything on the far side of the curtain: the yard's floor, a pit or a
  // cellar under it, a door or a creature in it. A curtain with a gap in it (a gateway, no door) lets the flood in, and the yard is the outside: no wall of it is sent, rather than one too many.
  const out = new Set(), onLand = new Set(), fenceIds = new Set(), fence = [], lowFence = new Map();
  if (wide) {
    const band = (lv) => lv !== undefined && lv >= land - EPS && lv <= land + ROOF_CLEAR + EPS;
    for (const l of sentLevels) if (band(l.z)) { fenceIds.add(l.id); for (const k in l.tiles) onLand.add(k); }
    fence.push(...across.filter((w) => fenceIds.has(w.level)));
    const shut = new Set();
    for (const w of fence) {
      const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], n = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
      const near = new Map();
      for (let i = 0; i <= n; i++) { const c = G.cell(w.a[0] + (dx * i) / n, w.a[1] + (dy * i) / n); for (const h of [c, ...G.neighbors(c)]) near.set(col(h), h); }
      for (const [k, h] of near) for (const nb of G.neighbors(h)) { const nk = col(nb); if (near.has(nk) && crosses(G.center(h), G.center(nb), w.a, w.b)) { shut.add(`${k}|${nk}`); shut.add(`${nk}|${k}`); } }
    }
    // The box: every column of the map, every wall's ends and the shell's footprint, two rings wider. A wider box changes nothing within it (no wall or building lies past it).
    let q0 = Infinity, q1 = -Infinity, r0 = Infinity, r1 = -Infinity;
    const grow = (h) => { if (h.q < q0) q0 = h.q; if (h.q > q1) q1 = h.q; if (h.r < r0) r0 = h.r; if (h.r > r1) r1 = h.r; };
    for (const l of map.levels) for (const k in l.tiles) grow(parse(k));
    for (const w of across) { grow(G.cell(...w.a)); grow(G.cell(...w.b)); }
    for (const k of of.keys()) grow(parse(k));
    q0 -= 2; q1 += 2; r0 -= 2; r1 += 2;
    const todo = [];
    for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) if (q === q0 || q === q1 || r === r0 || r === r1) { const k = col({ q, r }); if (!of.has(k) && !onLand.has(k) && !out.has(k)) { out.add(k); todo.push({ q, r }); } }
    while (todo.length) {
      const h = todo.pop(), k = col(h);
      for (const nb of G.neighbors(h)) { const nk = col(nb); if (nb.q < q0 || nb.q > q1 || nb.r < r0 || nb.r > r1 || out.has(nk) || of.has(nk) || onLand.has(nk) || shut.has(`${k}|${nk}`)) continue; out.add(nk); todo.push(nb); }
    }
  }
  const lowestFence = (inK, outK) => {
    const key = `${inK}|${outK}`;
    if (lowFence.has(key)) return lowFence.get(key);
    const p = G.center(parse(inK)), q = G.center(parse(outK));
    let z = Infinity;
    for (const w of fence) { const wz = zOf.get(w.level); if (wz < z && crosses(p, q, w.a, w.b)) z = wz; }
    lowFence.set(key, z);
    return z;
  };
  // `lift`: the wall stands from that far over the ground (over a door that is sent as an object).
  const consider = (level, a, b, kind, lift = 0) => {
    const lv = map.levels.find((l) => l.id === level), dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (!lv || !len) return;
    const n = Math.max(1, Math.ceil(len / STEP)), nx = -dy / len, ny = dx / len;
    let run = null;
    const close = () => { if (run) pieces.push(run); run = null; };
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, mx = a[0] + dx * t, my = a[1] + dy * t, b1 = inB(mx + nx * SIDE, my + ny * SIDE), b2 = inB(mx - nx * SIDE, my - ny * SIDE);
      let hit = null;
      if (b1 !== b2 && (b1 !== null || b2 !== null)) {
        const bld = b1 ?? b2, s = b1 !== null ? 1 : -1, at = G.cell(mx + s * nx * SIDE, my + s * ny * SIDE), f = info[bld];
        // Only the ground floor's wall is the building's (a level under the ground is dropped, an upper floor's or an attic's is inside), from the ground to the top.
        // #2072: in the open, the lowest wall of that stretch at or above the land (`lowestWall`) and the top of the wall's own column.
        if (wide) {
          const c = cols.get(col(at)), out = G.cell(mx - s * nx * SIDE, my - s * ny * SIDE);
          if (Math.abs(lv.z - lowestWall(col(at), col(out))) < EPS && f.base + lift < c.hi) hit = { bld, z0: f.base + lift, z1: c.hi };
        } else if (lv.tiles[col(at)] && Math.abs(lv.z - f.floor) < EPS && f.base + lift < f.top) hit = { bld, z0: f.base + lift, z1: f.top };
      } else if (wide && b1 === null && b2 === null) {
        // #2082: a curtain wall, with the outside on one side and a court on the other.
        const k1 = col(G.cell(mx + nx * SIDE, my + ny * SIDE)), k2 = col(G.cell(mx - nx * SIDE, my - ny * SIDE));
        if (out.has(k1) !== out.has(k2) && fenceIds.has(level) && lift < WALL_FEET) {
          const [inK, outK] = out.has(k1) ? [k2, k1] : [k1, k2];
          if (!onLand.has(inK) && Math.abs(lv.z - lowestFence(inK, outK)) < EPS) hit = { bld: null, z0: lv.z + lift, z1: lv.z + WALL_FEET };
        }
      }
      if (hit && run && run.bld === hit.bld && run.z0 === hit.z0 && run.z1 === hit.z1 && run.kind === kind) run.b = [r2(a[0] + dx * ((i + 1) / n)), r2(a[1] + dy * ((i + 1) / n))];
      else { close(); if (hit) run = { a: [r2(a[0] + dx * (i / n)), r2(a[1] + dy * (i / n))], b: [r2(a[0] + dx * ((i + 1) / n)), r2(a[1] + dy * ((i + 1) / n))], z0: hit.z0, z1: hit.z1, kind, bld: hit.bld }; }
    }
    close();
  };
  for (const w of joined) consider(w.level, w.a, w.b, w.kind);
  for (const d of doors) if (d.sent) consider(d.level, d.a, d.b, 'wall', WALL_FEET);
  // A piece that stands inside another of the same stretch is the same wall.
  const same = (p, q) => p.bld === q.bld && p.kind === q.kind && p.a[0] === q.a[0] && p.a[1] === q.a[1] && p.b[0] === q.b[0] && p.b[1] === q.b[1];
  const ordered = pieces.map((w) => (w.a[0] > w.b[0] || (w.a[0] === w.b[0] && w.a[1] > w.b[1]) ? { ...w, a: w.b, b: w.a } : w));
  const walls = ordered.filter((p, i) => !ordered.some((q, j) => j !== i && same(p, q) && q.z0 <= p.z0 && q.z1 >= p.z1 && (q.z0 < p.z0 || q.z1 > p.z1 || j < i)))
    .sort((p, q) => p.a[0] - q.a[0] || p.a[1] - q.a[1] || p.b[0] - q.b[0] || p.b[1] - q.b[1] || p.z0 - q.z0 || (p.kind < q.kind ? -1 : p.kind > q.kind ? 1 : 0));
  return { tiles, walls };
}

// Under the los and light rules (vision.js) a thing is sent as it is while the party sees it, and
// as it was when last seen otherwise; one never seen is not sent (a door: once a tile beside it is).
// Tiles under the light rule are only those the party has made out (map.seen). `live` is the things
// in view now, for events; `sight` is what the party sees now, for the renderer.
// The colour of an outline as a player is sent it (#1285): the caster's own only when every effect that holds the outline was cast by one of the party (the colour is the caster's `look.color`, which would tell
// a hidden caster apart); any other caster's is the default blue. The DM keeps the real colour on the record.
// A ladder, rope or stair to a floor the player is not sent (#2214, #2217): which way it goes, so that it can be climbed (`move` with `climb`), and nothing else of that floor (not its height, the column it comes
// out in, what it holds or its name). One that comes out at the same height is told nothing.
const leadsOf = (map, o, at) => {
  if (!o.to || !objectDef(o).connects) return undefined;
  const own = map.levels.find((l) => l.id === o.level), far = landing(map, o.to, o.to.z ?? 0), z = own.z + (own.tiles[col(at)]?.h ?? 0);
  return !far || far.z === z ? undefined : far.z > z ? 'up' : 'down';
};
const outlineColour = (state, o) => (o.outlined.fx ?? []).every((id) => { const fx = (state.effects ?? []).find((x) => x.id === id); return fx && state.entities[fx.source]?.side === 'party'; }) ? o.outlined.colour : 'blue';

function shownMap(state) {
  const map = state.map, rule = sightRule(state), pv = partyView(state), mem = rule === 'rooms' ? null : memoryOf(map);
  const sig = `${rule}|${pv.n}|${barriers(map).sig}|${map.regions.map((r) => `${r.id}:${r.revealed ? 1 : 0}:${r.hexes.length}`).join()}|${map.levels.map((l) => `${Object.keys(l.tiles).length}:${l.name}:${l.z}:${l.image ? JSON.stringify(l.image) : ''}`).join()}` +
    (mem ? `|${[...mem.tiles.values()].reduce((a, x) => a + x.size, 0)}|${JSON.stringify(mem.objects)}|${JSON.stringify(mem.at)}` : '') +
    `|${map.objects.filter(isPile).map((o) => `${o.id}:${JSON.stringify(o.contents ?? null)}`).join()}` +      // what lies on a pile (E17)
    `|${map.objects.filter((o) => o.outlined).map((o) => `${o.id}:${outlineColour(state, o)}`).join()}` +      // an outline (Faerie Fire) comes and goes without the party's sight changing
    `|${map.objects.filter((o) => o.fall).map((o) => `${o.id}:${o.fall}`).join()}` +      // a pit's own depth (#2105)
    `|${map.objects.filter((o) => o.turn).map((o) => `${o.id}:${o.turn}`).join()}` +      // which way a thing faces (#2415)
    (map.backdrop ? `|${JSON.stringify(map.backdrop)}` : '');
  const had = mapCache.get(map);
  if (had?.sig === sig) return had;
  const stateOf = (o) => (rule === 'rooms' || pv.objects.has(o.id) ? o.state : mem.objects[o.id]);       // undefined: not known
  const shownAs = (o) => (rule === 'rooms' || pv.objects.has(o.id) ? o : rememberedAs(map, o));                // where it is sent: as it is in view, else where it was last seen (#1291)
  const G = gridOf(map), cols = new Set(), levels = [], centres = new Map();
  for (const l of map.levels) {
    const tiles = {}, cs = [];
    for (const k in l.tiles) { const h = parse(k); if (tileSent(state, l.id, h, rule)) { { const { dry, ...shown } = l.tiles[k]; tiles[k] = shown; } cols.add(k); cs.push(G.center(h)); } }
    // A level with nothing shown is not mentioned (but for the nameless stub below), and neither is its background picture.
    if (cs.length) { levels.push({ id: l.id, name: l.name, z: l.z, tiles, ...(l.image && { image: { asset: l.image.asset, feet: [...l.image.feet], origin: [...l.image.origin] } }) }); centres.set(l.id, cs); }
  }
  const has = (levelId, h) => !!levels.find((l) => l.id === levelId)?.tiles[col(h)];
  const hiddenNow = (o) => { const st = stateOf(o) ?? o.state; return !!stateDef(o, st)?.hidden && ['move', 'sight'].every((w) => stateDef(o, st).blocks.includes(w)); };
  const sentObject = (o) => { const st = stateOf(o); return st !== undefined && !stateDef(o, st)?.hidden && objectHexes(shownAs(o), G).some((h) => { const id = levelOfSide(map, shownAs(o), h); return !!id && has(id, h); }) && pileOpen(o); };
  // An object sent whose own level has nothing else sent (#2102, 1: a ground-floor door seen from the head of a stair up from the cellar, the room behind it not shown) brings its level's height (no name), with no
  // tiles, so the player's map can put the door at its height (engine/world.js `nearObject`). Nothing of the level is told but that it is there, which the door says already.
  const placedOn = new Set(map.objects.filter(sentObject).map((o) => o.level));
  const docLevels = map.levels.filter((l) => placedOn.has(l.id) || levels.some((x) => x.id === l.id)).map((l) => levels.find((x) => x.id === l.id) ?? { id: l.id, name: '', z: l.z, tiles: {} });       // V136 (#2102 re-review): the stub carries no name: a DM's level name is not told by a door
  const doc = {
    format: map.format, id: map.id, name: map.name, grid: map.grid, cellFeet: map.cellFeet, levels: docLevels,
    // What is drawn round the map (#2067): presentation only, sent whole as the name is (`lintMap` closes its keys).
    ...(map.backdrop && { backdrop: structuredClone(map.backdrop) }),
    // An undiscovered door is sent as the wall it passes for. Walls are sorted and renumbered so
    // that nothing about a wall's name or place in the list says which one is not a wall.
    // Joined along their lines first, so the pieces a hidden door would cut the wall into are not told (review of #2067).
    walls: joinLines([...map.walls, ...map.objects.filter((o) => objectSegment(o, G) && hiddenNow(o))
      .map((o) => ({ id: o.id, level: o.level, kind: 'wall', a: objectSegment(o, G)[0], b: objectSegment(o, G)[1] }))])
      .flatMap((w) => (centres.has(w.level) ? clipWall(w, centres.get(w.level), reachOf(G), G.kind === 'square' ? SQUARE_CLIP : 0) : []))
      // Every piece runs from its lower end to its higher one (x, then y), so its direction says
      // nothing of how it was drawn: a secret door's piece is the grid's, a wall's its drawer's
      // (review of #262, M2).
      .map((w) => (w.a[0] > w.b[0] || (w.a[0] === w.b[0] && w.a[1] > w.b[1]) ? { ...w, a: w.b, b: w.a } : w))
      .sort((p, q) => p.a[0] - q.a[0] || p.a[1] - q.a[1] || p.b[0] - q.b[0] || p.b[1] - q.b[1] || (p.kind < q.kind ? -1 : p.kind > q.kind ? 1 : 0))
      .map((w, i) => ({ ...w, id: `w${i}` })),
    // Objects in a hidden state are not sent at all. Of the rest, only the fields named here (an
    // allow list, so a field added later is not sent until someone decides it may be): never a DC,
    // never what an object is wired to, and where a ladder or stairs lead only once that place is.
    // A pile with nothing on it but what was dropped by a creature the party does not know of is not sent (E17,
    // review of #291): it would show where that creature is and what it carried.
    objects: map.objects.filter(sentObject)
      .map((o) => {
        const out = { id: o.id, def: o.def, level: o.level, at: structuredClone(shownAs(o).at), state: stateOf(o) };
        if (shownAs(o).turn) out.turn = shownAs(o).turn;       // as it faces in view, else as it faced when last seen (#2415)
        // The name it was given only once every cell it touches is shown (#1749, vision.js `nameSent`): a door between the room they stand in and one not revealed is sent, and told by its kind's name.
        for (const k of ['edge', 'seg', 'name', 'key']) if (o[k] !== undefined && (k !== 'name' || nameSent(map, o))) out[k] = structuredClone(o[k]);
        if (out.name !== undefined) out.name = plainName(o, out.name);      // a bracketed note to the DM in the name is not sent (#2102, 5)
        if (o.to && levels.some((l) => l.tiles[col(o.to)] && (o.to.z === undefined || l.z === o.to.z))) out.to = structuredClone(o.to);
        // Only while in view, so that an edit made unseen is not told.
        const leads = !out.to && (rule === 'rooms' || pv.objects.has(o.id)) ? leadsOf(map, o, out.at) : undefined;
        if (leads) out.leads = leads;
        // An outline (Faerie Fire) is light everyone can see, so its colour is sent, only while the party is sent this object in view now (a remembered one may have lost it unseen), never `dim` or the spell (#1285).
        if (o.outlined && (rule === 'rooms' || pv.objects.has(o.id))) out.outlined = { colour: outlineColour(state, o) };
        // An open pit's depth (#2105): its own, or its definition's; only while it is in view, as the outline is, so an edit made unseen is not told.
        const drop = rule === 'rooms' || pv.objects.has(o.id) ? openFall(o) : undefined;
        if (drop !== undefined) out.fall = o.fall ?? drop;
        // What lies on a pile (E17), only while it is in view: what each thing is, never its charges, and never
        // what was dropped unseen. A pile remembered (under los and light) is sent without it, since what is
        // there may have changed unseen.
        if (isPile(o) && (rule === 'rooms' || pv.objects.has(o.id))) out.contents = openContents(o).map((x) => pick(x, ['id', 'name', 'item', 'base', 'type', 'spell']));
        return out;
      }),
    regions: map.regions.filter((r) => r.revealed).map((r) => ({ id: r.id, name: r.name, level: r.level, hexes: rule === 'light' ? r.hexes.filter((k) => has(r.level, parse(k))) : [...r.hexes], revealed: true })),
    starts: [],
  };
  // The outside of a building the party can be outside of (#2034): its roof and its outer walls, none of what is in it.
  const shell = shellOf(map, G, levels, new Set(doc.objects.map((o) => o.id)));
  if (shell) doc.shell = shell;
  // What the party sees now: under los the tiles in someone's line of sight, under light those made
  // out, with the light of each that is not bright. Only tiles that are sent.
  let sight;
  if (rule !== 'rooms') {
    const now = {}, light = {}, sources = rule === 'light' ? lightSources(state, { party: true }) : null;
    for (const t of pv.seen.values()) {
      if (!has(t.level, t)) continue;
      (now[t.level] ??= []).push(col(t));
      if (sources) { const l = lightAt(state, t, sources); if (l !== 'bright') (light[t.level] ??= {})[col(t)] = l; }
    }
    for (const l of Object.values(now)) l.sort();
    sight = { rule, now, ...(sources ? { light } : {}) };
  }
  const nowCols = new Set(rule === 'rooms' ? [] : [...pv.seen.values()].filter((t) => has(t.level, t)).map((t) => col(t)));
  // The same cells keyed by level (#1302): `has` of a cell on its own level, which a column alone cannot say where levels stack.
  const nowAt = new Map();
  if (rule !== 'rooms') for (const t of pv.seen.values()) if (has(t.level, t)) { if (!nowAt.has(t.level)) nowAt.set(t.level, new Set()); nowAt.get(t.level).add(col(t)); }
  const out = { sig, doc, cols, live: rule === 'rooms' ? null : pv.objects, sight, nowCols, nowAt };
  mapCache.set(map, out);
  return out;
}
