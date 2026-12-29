// Aiming the lights a spell hangs (Dancing Lights, #2295; engine: engine/lamps.js). Pure: it decides no rule; the engine refuses what it refuses, in its own words. A tap puts a light down or takes it off; on a later
// turn a tap on a light picks it up and a tap on a space sets it there (with none picked up, the nearest light goes).
import { gridOf } from './shared/grid.js';

export const lampStep = (sp) => (sp?.def?.effects ?? []).find((st) => st && st.lights !== undefined)?.lights ?? null;
const same = (a, b) => a.q === b.q && a.r === b.r;
// The lights a running effect holds now, as the state tells them (a player's view numbers them; the DM's state does not).
export const lampsNow = (S, effect) => ((S?.effects ?? []).find((x) => x.id === effect)?.lamps?.list ?? []).map((p, i) => ({ n: p.n ?? i + 1, q: p.q, r: p.r }));
export const lampsForm = (S, effect) => !!(S?.effects ?? []).find((x) => x.id === effect)?.lamps?.form;

// A tap while the cast is aimed: the new points and why a tap changed nothing.
export function hangTap(points, hex, most) {
  const to = { q: hex.q, r: hex.r };
  if (points.some((p) => same(p, to))) return { points: points.filter((p) => !same(p, to)), why: '' };
  if (most === 1) return { points: [to], why: '' };
  if (points.length >= most) return { points, why: `${most} lights is the most. Tap one to take it off, or cast.` };
  return { points: [...points, to], why: '' };
}
// A tap while they are moved: `list` is [{ n, q, r }], `held` the number picked up or null.
export function moveTap(map, list, held, hex) {
  const to = { q: hex.q, r: hex.r }, on = list.find((p) => same(p, to));
  if (held === null || held === undefined) {
    if (on) return { list, held: on.n };
    const G = gridOf(map), near = list.reduce((a, p) => (!a || G.dist(p, to) < G.dist(a, to) ? p : a), null);
    return { list: list.map((p) => (p === near ? { n: p.n, ...to } : p)), held: null };
  }
  return { list: list.map((p) => (p.n === held ? { n: p.n, ...to } : p)), held: null };
}
// #2300: an orb hangs over its space, so on a tilted view it is drawn partly over the space behind. While none is picked up, a finger on a drawn orb (and on no light's own space) is that light's. `screen` gives
// where a light of the state is drawn, { x, y } or null; `at` is the tap in the same pixels. Returns the space the tap means.
export const ORB_PX = 34;
export function orbTap(S, effect, list, held, hex, at, screen) {
  if ((held !== null && held !== undefined) || !at || list.some((p) => same(p, hex))) return hex;
  let best = null, near = ORB_PX;
  ((S?.effects ?? []).find((x) => x.id === effect)?.lamps?.list ?? []).forEach((p, i) => {
    const s = screen(p), d = s ? Math.hypot(s.x - at[0], s.y - at[1]) : Infinity;
    if (d < near) { best = p.n ?? i + 1; near = d; }
  });
  return list.find((p) => p.n === best) ?? hex;
}
// The lights that moved, as the `again` action carries them.
export const movedPoints = (was, list) => list.filter((p) => !was.some((w) => w.n === p.n && same(w, p))).map((p) => ({ light: p.n, q: p.q, r: p.r }));
export const lampAct = (actor, effect, points) => ({ type: 'again', actor, effect, points });
// How many lights have no other within `apart` feet (one light alone has none to be near).
export function looseLamps(map, list, apart, ft) {
  const G = gridOf(map);
  return list.length < 2 ? 0 : list.filter((a) => !list.some((b) => b !== a && G.dist(a, b) * ft <= apart)).length;
}
const warn = (n, apart) => (n ? ` ${n === 1 ? 'One light has' : `${n} lights have`} no other within ${apart} ft: it will be refused.` : '');
export const hangWords = (name, step, n, { form = false, loose = 0, range }) => (form
  ? `${name}: ${n ? 'the glowing form stands there. Tap the die to cast' : `tap a space for the glowing form, within ${range} ft`}`
  : !n ? `${name}: tap up to ${step.count} spaces within ${range} ft, each within ${step.apart} ft of another, then the die`
    : `${name}: ${n} of ${step.count} lights.${warn(loose, step.apart)} Tap another space, a light to take it off, or the die to cast`);
export const shiftWords = (name, move, apart, { held = null, moved = 0, loose = 0 }) => (held !== null
  ? `${name}: light ${held} picked up. Tap where it goes (up to ${move} ft)`
  : `${name}: ${moved ? `${moved} moved.${warn(loose, apart)} Tap the die to send` : `tap a light, then where it goes (up to ${move} ft). The die sends it`}`);
