// Naming who comes along with a teleport (issue #1088, DEBT T137 (1)): Dimension Door's one willing creature, Teleport's eight. The destination is chosen first (destaim.js); then the
// player taps up to `count` creatures within `within` feet of the caster, and the cast carries them as `targets`. Pure: plain data in, plain data out; it decides no rule.
// What is offered is what the engine would take (engine/world.js `carryPlan`, `willing` in engine/shared.js): a creature the casting player controls (the DM: any on the caster's side),
// up and able to act, within reach, no larger than `size`. `ask(id)` is the engine's own refusal for the cast naming that creature ('' if it would take it); a player's screen
// holds no dice and gets no answer, so the rules above are also read here.
import { apart } from './shared/space.js';
import { incapacitated } from './shared/modifiers.js';
import { FT, ownerOf } from './shared/engine.js';
import { SIZES } from './shared/content/sizes.js';

// What the spell carries: { count, within, size } or null. `bring` is `spellProfile(...).teleport.bring`.
export function bringOf(sp) {
  const b = sp?.teleport?.bring;
  return b && Number.isFinite(b.count) && b.count > 0 && Number.isFinite(b.within) && b.within > 0 ? { count: b.count, within: b.within, size: b.size ?? null } : null;
}
// Why `c` cannot come with `e` ('' if it can, by the rules read on this screen).
export function whyNot(S, e, c, b, { dm }) {
  if (c.id === e.id) return `${e.name} goes without being named.`;
  if (c.dead || c.melded) return `${c.name} cannot come.`;
  const willing = dm ? c.side === e.side : ownerOf(S, e) !== null && ownerOf(S, c) === ownerOf(S, e);
  if (!willing) return `${c.name} is not willing to go with ${e.name}${dm ? '' : ': only a creature you control may be brought'}.`;
  if (!(c.hp > 0) || incapacitated(c)) return `${c.name} cannot be willing: it is unconscious or incapacitated.`;
  const d = apart(S, e, c) * FT;
  if (d > b.within) return `${c.name} is ${d} ft away. Only creatures within ${b.within} ft of ${e.name} can come.`;
  const top = b.size === 'caster' ? e.size : b.size, order = Object.keys(SIZES);
  if (top && order.indexOf(c.size ?? 'medium') > order.indexOf(top)) return `${c.name} is too large to bring.`;
  return '';
}
// The creatures offered: [{ id, why }] for every creature on the map that could be tapped, `why` empty for those that can come.
export function offers(S, e, b, { dm, ask }) {
  return Object.values(S.entities).filter((c) => c.id !== e.id && !c.dead && c.pos).map((c) => ({ id: c.id, why: whyNot(S, e, c, b, { dm }) || (ask ? ask(c.id) : '') }));
}
// A tap on creature `id`: the new list of those brought (one place: another tap swaps it; more: a tap on one chosen takes it off), or `{ full }` when the number is reached.
export function toggled(list, id, count) {
  if (list.includes(id)) return list.filter((x) => x !== id);
  if (count === 1) return [id];
  return list.length >= count ? { full: true } : [...list, id];
}
// The words of the hint bar and the label of its button.
export function bringWords(name, b, names, { none = false } = {}) {
  const who = b.count === 1 ? 'one creature' : `up to ${b.count} creatures`;
  if (none) return `${name}: nobody within ${b.within} ft can come. Bring nobody, or tap another space`;
  return `${name}: ${names.length ? `bringing ${names.join(', ')}. ` : ''}Tap ${who} within ${b.within} ft to bring, then ${names.length ? 'Done' : 'Bring nobody'}`;
}
export const bringLabel = (n) => (n ? 'Done' : 'Bring nobody');
