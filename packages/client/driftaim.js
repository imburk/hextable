// Making a cloud's drift (issue #1103, DEBT T143 (7), engine #1101): Incendiary Cloud moves "in a direction you choose" at the start of its caster's turn. The engine marks the zone `due`
// and the caster sends `{ type: 'moveZone', actor, effect, to, drift: true }`: no Bonus Action, `to` exactly `zone.drift.feet` from the cloud's centre and no nearer the caster. Pure: plain data in,
// plain data out; it decides no rule. It only lights the spaces the engine would accept (the same grid distances); the engine refuses a wrong one in its own words.
// A player is sent `due` and `drift` for a party caster's cloud (#1102) with the cloud's own id and its `source` (the alias `z1` is only for a zone of a caster the party does not know of), so the caster's player is offered
// the control as the DM is (#1125, DEBT T143 (8)). A cloud whose centre the party has not seen is sent with no place (`origin` has only a height): there is nothing to aim from, so it is not offered.
import { key as cellKey } from './shared/grid.js';

const FT = 5;

// The clouds of this creature with a drift to make: [{ id, name, feet }].
export function drifters(S, e) {
  const out = [];
  for (const fx of S?.effects ?? []) {
    const z = fx?.zone;
    if (fx.source === e?.id && z?.due && z.drift?.choose && Number.isInteger(z.origin?.q) && Number.isInteger(z.origin?.r)) out.push({ id: fx.id, name: fx.name, feet: z.drift.feet });
  }
  return out;
}
export const driftMode = (d) => ({ kind: 'drift', effect: d.id, name: d.name });
export const driftAct = (actor, mode, to) => ({ type: 'moveZone', actor, effect: mode.effect, to: { q: to.q, r: to.r }, drift: true });
export const driftWords = (name, feet) => `${name}: tap a lit space, ${feet} ft from where it is and away from you`;

// The spaces `feet` from the cloud's centre, none nearer the caster than the centre is, as "q,r" keys. `G` is the map's grid; `has(hex)` says the space has ground on the map.
export function driftCells(S, e, mode, G, has = () => true) {
  const fx = (S?.effects ?? []).find((x) => x.id === mode?.effect), z = fx?.zone;
  if (!Number.isInteger(z?.origin?.q) || !z.drift || !e?.pos) return [];
  const n = Math.round(z.drift.feet / FT), here = G.dist(z.origin, e.pos);
  return G.range(z.origin, n).filter((h) => G.dist(z.origin, h) === n && G.dist(h, e.pos) >= here && has(h)).map(cellKey);
}
