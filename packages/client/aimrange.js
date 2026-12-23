// Aiming an area (issue #600): how far the caster reaches, drawn as the edge of the reach on the map, and whether a spot is inside it.
// Pure: it reads a game state and the grid and returns plain data. It decides nothing; the engine's own check (`aimArea` in the rules) stays the one that refuses a cast.
// It counts as `aimArea` does: the spot's landing height, `gap` in feet, and on squares from the nearest of the caster's squares.
import { gridOf, key as cellKey } from './shared/grid.js';
import { FT } from './shared/engine.js';
import { gap, landing, footprint, hasColumn } from './shared/space.js';
import { crosses, objectSegment, objectBlocks, objectDef } from './shared/walls.js';
import { under } from './shared/space.js';

// How far a spot is from the caster, in feet, as the engine counts it for an area aimed at a spot.
export function aimFeet(S, e, hex) {
  const G = gridOf(S.map), at = hex.z !== undefined ? hex : landing(S.map, hex, e.pos.z) ?? hex;
  const d = G.kind === 'square' ? Math.min(...footprint(e, e.pos, G).map((f) => gap(S, at, f))) : gap(S, at, e.pos);
  return d * FT;
}
// Is the spot within `range` feet? A range of 0 is not aimed at a spot (a cone, a line, a Self cube): every spot is "in".
export const inReach = (S, e, hex, range) => !(range > 0) || aimFeet(S, e, hex) <= range;

let memo = null;
// The cells on the edge of the caster's reach: the cells within `range` that have a neighbour on the map outside it (the map's own edge is not the edge of a reach), as "q,r" keys.
// Kept for the same caster place, range, map and rule, so a pointer moving about does not work it out again.
export function reachEdge(S, e, range) {
  if (!(range > 0)) return [];
  const G = gridOf(S.map), id = `${e.id}|${e.pos.q},${e.pos.r},${e.pos.z ?? 0}|${range}|${S.settings?.vertical ?? ''}`;
  if (memo && memo.map === S.map && memo.id === id) return memo.edge;
  const n = Math.ceil(range / FT), inside = new Set();
  for (const h of G.range(e.pos, n)) if (hasColumn(S.map, h) && inReach(S, e, h, range)) inside.add(cellKey(h));
  const edge = [];
  for (const k of inside) {
    const [q, r] = k.split(',').map(Number);
    if (G.neighbors({ q, r }).some((m) => !inside.has(cellKey(m)) && hasColumn(S.map, m))) edge.push(k);
  }
  memo = { map: S.map, id, edge };
  return edge;
}

// The words for a spot out of reach.
export const farWords = (name, feet, range) => `${name}: that is ${feet} ft away, and it reaches ${range} ft`;

// #2084 (#2029 item 1, the 20 Dec rehearsal): a javelin went through a window and the player did not know there was one; skeletons stood behind doors and windows. The aim line said "three-quarters cover" and
// not why. What stands on the straight line from the attacker's space to the target's, on the attacker's floor, as this viewer's map has it (only walls and objects the view was sent): "a window",
// "a low wall", "a wall", or a map object that stops movement there by its name and state ("a closed wooden door"). Words only: the cover itself is the engine's (`coverOf`).
export function inTheWay(S, from, to) {
  const map = S?.map;
  if (!map || !from?.pos || !to?.pos) return [];
  const G = gridOf(map), lv = under(map, from.pos)?.level?.id ?? map.levels?.[0]?.id, p = G.center(from.pos), q = G.center(to.pos), out = [];
  const WALL = { window: 'a window', rail: 'a low wall', wall: 'a wall' };
  for (const w of map.walls ?? []) if (w.level === lv && WALL[w.kind] && crosses(p, q, w.a, w.b)) out.push(WALL[w.kind]);
  for (const o of map.objects ?? []) {
    if (o.level !== lv || !objectBlocks(o, 'move')) continue;
    const seg = objectSegment(o, G);
    if (!seg || !crosses(p, q, seg[0], seg[1])) continue;
    const nm = String(objectDef(o)?.name ?? 'door').toLowerCase();
    out.push(`a ${o.state && !nm.includes(String(o.state)) ? `${o.state} ` : ''}${nm}`);
  }
  return [...new Set(out)];
}
// The cover words with what makes it: "three-quarters cover (a window)". `cover` as the aim line has it; `what` from `inTheWay`.
export const coverWhy = (cover, what) => (cover && what?.length ? `${cover} (${what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what.at(-1)}` : what[0]})` : cover);

