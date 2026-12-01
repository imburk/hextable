// Aiming cubes the caster joins (issue #1111, engine #1109): Fire Storm's ten 10-foot cubes (`area.count`). Pure: it decides no rule; the screen asks the engine (`aimArea`) on a copy and shows its words.
// A tap on a space puts a cube there (its aim, the near face the engine lays a ranged cube from); a tap on a placed cube's aim takes it off; the cast carries `cubes`, in the order they were put down.
// A cube that touches no other is warned about, not blocked: the engine refuses it in its own words.
import { key as cellKey } from './shared/grid.js';

export const isCubes = (sp) => !!sp?.area && sp.area.shape === 'cube' && sp.area.count > 1 && sp.range > 0;
export const cubeMost = (sp) => sp?.area?.count ?? 1;
const at = (a, b) => cellKey(a) === cellKey(b);
// The cubes after a tap on `hex`: a placed aim comes off; any other space is added, up to `most`; `why` says why a tap changed nothing.
export function cubeTap(cubes, hex, most) {
  if (cubes.some((c) => at(c, hex))) return { cubes: cubes.filter((c) => !at(c, hex)), why: '' };
  if (cubes.length >= most) return { cubes, why: `${most} cubes is the most. Tap a cube's space to take it off, or cast it.` };
  return { cubes: [...cubes, { q: hex.q, r: hex.r }], why: '' };
}
// The indexes of the cubes that touch no other, from each cube's cells (`lays`, a list of cell lists) and the grid's distance; one cube alone is fine.
export function looseCubes(lays, G) {
  if (lays.length < 2) return [];
  return lays.map((l, i) => (lays.some((m, j) => j !== i && l.some((h) => m.some((k) => G.dist(h, k) <= 1))) ? -1 : i)).filter((i) => i >= 0);
}
// What the cast carries, or null when no cube is placed.
export const cubeArgs = (mode) => ((mode.cubes ?? []).length ? { cubes: mode.cubes.map((c) => ({ q: c.q, r: c.r })) } : null);
export function cubeWords(name, n, most, caught, { why = '', loose = 0 } = {}) {
  if (why) return `${name}: ${why}`;
  if (!n) return `${name}: tap a space for each cube (up to ${most}, each touching another)`;
  const hit = `${name}: ${n} of ${most} cubes${caught.length ? `, catching ${caught.join(', ')}` : ', catching nobody'}`;
  return `${hit}.${loose ? ` ${loose === 1 ? 'One cube touches' : `${loose} cubes touch`} no other: the cast will be refused.` : ''} Tap another space for a cube, a cube's space to take it off, or the die to cast`;
}
