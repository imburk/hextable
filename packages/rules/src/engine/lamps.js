// Lights a spell hangs in the air (Dancing Lights; a `lights` step; docs/specs/rules-expansion.md, "Build notes: Dancing Lights (#2295)"). The cast names the places (`points`), the lasting effect keeps them
// (`fx.lamps`), a Bonus Action moves them (`again` with `points`), and one that is farther from the caster than the spell reaches vanishes (`settleLamps`, after every action). sight.js reads them as light.
import { apartAt, FT, landing } from '../space.js';
import { effectsOf, endEffect } from '../durations.js';
import { clear, fail, need } from './shared.js';
import { sentLanding } from './world.js';

export const lampStep = (def) => (def?.effects ?? []).find((st) => st && st.lights !== undefined)?.lights ?? null;

// A light is a point: nothing of its own size, no more than the surface it stands over.
const POINT = { size: 'tiny' };
const apartFt = (s, a, b) => apartAt(s, POINT, a, POINT, b) * FT;
const reach = (s, e, p) => apartAt(s, e, e.pos, POINT, p) * FT;

// One place a light is put, as the engine holds it: { q, r, z }. A player names only ground the party has been sent (`sentLanding`), so no refusal turns on a tile they are not sent.
function spot(s, e, name, p, range, player) {
  (p && Number.isInteger(p.q) && Number.isInteger(p.r)) || fail(`Pick where each light of ${name} goes.`);
  const near = Number.isFinite(p.z) ? p.z : e.pos.z;
  if (player && !sentLanding(s, p, near)) fail(`Pick a place the party has seen for ${name}.`);
  const ground = (player ? sentLanding(s, p, near) : landing(s.map, p, near)) || fail(`There's nothing there for a light of ${name} to hang over.`);
  const at = { q: p.q, r: p.r, z: ground.z };
  const d = reach(s, e, at);
  d <= range || fail(`That is ${d} ft away. ${name} reaches ${range} ft.`);
  clear(s, e.pos, at) || fail(`There is a wall between ${e.name} and that place.`);
  return at;
}

// "A light must be within 20 feet of another light created by this spell." A single light has no other.
function spaced(s, name, list, apart) {
  list.length < 2 || list.every((a, i) => list.some((b, j) => i !== j && apartFt(s, a, b) <= apart)) || fail(`Each light of ${name} must be within ${apart} ft of another one.`);
}

// The cast, checked before anything is spent. With no `points` there is one light, in the caster's space.
export function planLamps(s, e, sp, a, ctx, range) {
  const step = lampStep(sp.def);
  if (!step) { a.points === undefined || fail(`${sp.name} puts no lights: leave out "points".`); return null; }
  const form = a.choice === 'form';
  if (a.points === undefined) return { step, form, range, list: [{ q: e.pos.q, r: e.pos.r, z: e.pos.z ?? 0 }] };
  (Array.isArray(a.points) && a.points.length >= 1 && a.points.length <= step.count) || fail(`Pick 1 to ${step.count} places for ${sp.name}.`);
  !form || a.points.length === 1 || fail(`The glowing form of ${sp.name} stands in one place.`);
  const list = a.points.map((p) => spot(s, e, sp.name, p, range, ctx.role !== 'dm'));
  spaced(s, sp.name, list, step.apart);
  return { step, form, range, list };
}

export function hangLamps(s, fx, sp, plan) {
  const again = sp.def.again;
  fx.lamps = { map: s.map.id, list: plan.list, dim: plan.step.dim, apart: plan.step.apart, range: plan.range, ...(again?.lights ? { move: again.lights } : {}), ...(plan.form ? { form: true } : {}) };
}

// `{ type: 'again', actor, effect, points: [{ light, q, r }] }`: a Bonus Action. `light` is the light's number, from 1; one not named stays where it is. Each goes up to `move` feet, to a place within range.
export function againLamps(s, a, ctx, ev, e, fx, sp) {
  const L = fx.lamps;
  L || fail(`${fx.name} has no lights to move.`);
  (Array.isArray(a.points) && a.points.length >= 1 && a.points.length <= L.list.length) || fail(`Say which lights of ${fx.name} move, and where.`);
  const next = [...L.list], named = new Set();
  for (const p of a.points) {
    const n = L.list.length === 1 && p?.light === undefined ? 1 : p?.light;
    (Number.isInteger(n) && n >= 1 && n <= L.list.length && !named.has(n)) || fail(`${fx.name} has ${L.list.length} light${L.list.length === 1 ? '' : 's'}: name each by its number, once.`);
    named.add(n);
    const was = L.list[n - 1], to = spot(s, e, fx.name, { q: p.q, r: p.r, z: p.z ?? was.z }, L.range, ctx.role !== 'dm');
    const d = apartFt(s, was, to);
    d <= L.move || fail(`That is ${d} ft. A light of ${fx.name} moves up to ${L.move} ft.`);
    next[n - 1] = to;
  }
  [...named].some((n) => next[n - 1].q !== L.list[n - 1].q || next[n - 1].r !== L.list[n - 1].r || next[n - 1].z !== L.list[n - 1].z) || fail(`The lights of ${fx.name} are there already.`);
  spaced(s, fx.name, next, L.apart);
  if (s.encounter) { need(s, e, sp.def.again.time); s.encounter.budget[sp.def.again.time]--; }
  L.list = next;
  ev.push({ type: 'act', actor: e.id, action: `again:${sp.id}`, name: sp.name, hexes: null, targets: [] });
}

// "A light vanishes if it exceeds the spell's range": the caster walked (or was thrown) too far from it. With none left the spell ends.
export function settleLamps(s, ev) {
  for (const fx of [...effectsOf(s)]) {
    const L = fx.lamps, e = L && s.entities[fx.source];
    if (!L) continue;
    if (L.map !== s.map.id) { endEffect(s, ev, fx, 'the party moved on'); continue; }      // the lights stayed behind: their places are of another map
    if (!e?.pos || e.melded) continue;
    const kept = L.list.filter((p) => !(reach(s, e, p) > L.range));
    if (kept.length === L.list.length) continue;
    const gone = L.list.length - kept.length;
    L.list = kept;
    ev.push({ type: 'note', id: e.id, text: `${fx.name}: ${gone === 1 ? 'a light was' : `${gone} lights were`} more than ${L.range} ft from ${e.name} and vanished.` });
    if (!kept.length) endEffect(s, ev, fx, 'nothing is left of it');
  }
}
