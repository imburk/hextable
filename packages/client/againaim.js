// A spell's later action (`again`, docs/specs/rules-expansion.md "A spell's later action"; client: docs/specs/table-ui.md "Doing a spell again").
// Call Lightning, Sunbeam and Heat Metal give their caster an action for as long as the spell lasts. The control is a row, "<Spell> again", in the Action or the Bonus tab, offered from
// what the state holds: a running effect whose `source` is the creature, and the spell's `again` in the content. The engine has the last word (`{ type: 'again', actor, effect, ...aim }`).
// This file is pure: the page's aim (the cast's own area highlight and target pick) is app.js's, and takes `mode.again`.
import { SPELLS } from './shared/content/index.js';
import { blocked } from './shared/engine.js';

// How the later action is aimed: 'same' (the creatures the cast first caught: one tap sends it), 'self' (nothing to aim: one tap sends it) or 'new' (the cast's own aim: an area or creatures).
export function againAim(sp) {
  const again = sp?.def?.again;
  if (!again) return null;
  if (again.aim === 'same') return 'same';
  return sp.aim === 'self' || sp.aim === 'none' ? 'self' : 'new';
}
// The later actions `e` may take, one per running effect of its own whose spell has `again`: [{ effect, spell, name, time, aim }].
export function againOffers(S, e) {
  const out = [];
  if (!e) return out;
  for (const fx of S?.effects ?? []) {
    if (fx.source !== e.id) continue;
    const sp = SPELLS[fx.spell], aim = againAim(sp);
    if (aim) out.push({ effect: fx.id, spell: sp.id, name: sp.name, time: sp.def.again.time === 'bonus' ? 'bonus' : 'action', aim });
  }
  return out;
}
const WORDS = { same: 'no aim: one tap', self: 'no aim: one tap', new: 'tap the map' };
// The rows for the Action and Bonus tabs (`time` filters to one). `mode`: the page's mode, so the row that is being aimed shows armed.
export function againRows(S, e, { mode = null, time = null } = {}) {
  return againOffers(S, e).filter((o) => !time || o.time === time).map((o) => ({
    id: `again:${o.effect}`, kind: 'again', label: `${o.name} again`, sub: `Later action of ${o.name} · ${WORDS[o.aim]}`, chip: o.time === 'bonus' ? 'Bonus' : 'Action', time: o.time,
    why: blocked(S, e, o.time) || '', armed: !!mode && mode.kind === 'spell' && mode.again === o.effect, again: o,
  }));
}
// The action sent: the effect, and the cast's own aim fields (`hex`, `toward`, `target`, `targets`) when it is aimed at a new place or creatures.
export const againAct = (actor, effect, aim = {}) => {
  const out = { type: 'again', actor, effect };
  for (const k of ['hex', 'toward', 'target', 'targets']) if (aim[k] !== undefined) out[k] = aim[k];
  return out;
};
// The mode that aims it (the cast's own, so its area highlight and target pick are reused): app.js's `castAct` reads `again` from it.
export const againMode = (o, sp) => ({ kind: 'spell', id: o.spell, again: o.effect, aim: null, keep: !!sp.area, picked: [] });
// The words of the log line for an `act` event of a later action ('again:<spell id>'), or null.
export const againLine = (ev, name) => (typeof ev?.action === 'string' && ev.action.startsWith('again:') ? `${name} uses ${ev.name} again.` : null);
