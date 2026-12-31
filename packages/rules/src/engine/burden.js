// Encumbrance after an action (docs/specs/rules-expansion.md, R12): the `burden` event when a hero moves from one band to another, and the feet
// left of the turn going on when the load alone changed its Speed. Called once after every action (features.js `watch`); the game as the action
// found it is `FOUND` (shared.js). With the rule off before and after, it does nothing.
import { burdenOf, freeSpeedOf } from '../modifiers.js';
import { ladenSpeed } from '../carrying.js';
import { tableRule } from '../tablerules.js';
import { current, FOUND } from './shared.js';

// Every creature of every place, parked ones too: a hero that travels is not told of again.
const everyone = (s) => [s.entities, ...Object.values(s.parked ?? {}).map((p) => p?.entities ?? {})].flatMap((m) => Object.values(m));

export function settleBurden(s, ev) {
  const was = FOUND;
  if (!was) return;
  const on = tableRule(s, 'encumbrance') !== 'off';
  if (!on && tableRule(was, 'encumbrance') === 'off') return;
  const before = new Map(everyone(was).map((e) => [e.id, e]));
  for (const e of everyone(s)) {
    if (e.kind !== 'pc') continue;
    const old = before.get(e.id), from = (old && burdenOf(was, old)?.band) ?? 'clear', load = burdenOf(s, e), to = load?.band ?? 'clear';
    if (from === to) continue;
    if (old) feet(s, was, e, from, to);
    if (on) ev.push({ type: 'burden', id: e.id, band: to, pounds: load.pounds, carry: load.carry });
  }
}

// The same turn still going on: its feet move by what the load changed, once for the turn's Speed and once for each Dash. What the load takes
// beyond the feet left is owed (`budget.owed`), so that putting the weight down again never gives more than was there.
function feet(s, was, e, from, to) {
  const enc = s.encounter, prev = was.encounter;
  if (!enc?.budget || !prev || enc.round !== prev.round || current(s) !== e.id || current(was) !== e.id) return;
  const free = freeSpeedOf(s, e), delta = ladenSpeed(to, free) - ladenSpeed(from, free);
  if (!delta) return;
  const move = enc.budget.move - (enc.budget.owed ?? 0) + delta * (1 + (enc.budget.dashes | 0));
  enc.budget.move = Math.max(0, move);
  if (move < 0) enc.budget.owed = -move; else delete enc.budget.owed;
}
