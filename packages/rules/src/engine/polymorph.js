// Polymorph: which forms a creature may take, where it fits, and the step.
import { gridOf } from '../grid.js';
import { CONTENT, MONSTERS, MONSTER_ACTIONS, SPELLS } from '../content/index.js';
import { leaveForm, takeForm } from '../forms.js';
import { effectsOf, endEffect } from '../durations.js';
import { ground, overlapAt } from '../space.js';
import { unknown } from '../vision.js';
import { barriers } from '../walls.js';
import { SIZES } from '../content/sizes.js';
import { fail, living, RUN } from './shared.js';
import { fitsOn } from './world.js';
import { tempHp } from './rolls.js';

// The Challenge Rating a creature counts as for Polymorph: its stat block's, or its level (a character's total level) where it has none.
const crOf = (t) => { const m = Object.hasOwn(CONTENT.monsters, t.tpl ?? '') ? CONTENT.monsters[t.tpl] : null; return m && typeof m.cr === 'number' ? m.cr : (t.level ?? 0); };
const crWord = (n) => ({ 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' })[n] ?? String(n);
// Why the form `id` is not one a `polymorph` step may turn `t` into: `rule` is what the table may be told whatever the target is (not a stat block of the pack, a type the step does not allow, a size above its `size`, a Challenge Rating above a
// fixed `cr`), `cr` what the target's own Challenge Rating or level says (its level, for a creature with none), which a player must not be told of a creature that is not of the party. Both null: it may. `step` is the `polymorph` step (none: Polymorph's own, a Beast).
export function formWhy(t, id, step = {}) {
  const m = Object.hasOwn(CONTENT.monsters, id) ? CONTENT.monsters[id] : null;
  if (!m) return { rule: `${id} is not a creature the engine has a stat block for.`, cr: null };
  const types = Array.isArray(step.types) ? step.types : Array.isArray(step.not) ? null : ['beast'];
  if (types ? !types.includes(m.type) : step.not.includes(m.type)) return { rule: types ? (types.length === 1 && types[0] === 'beast' ? `${id} is not a Beast.` : `The ${m.name} is a ${m.type}: it must be a ${types.join(' or ')}.`) : `The ${m.name} is a ${m.type}, which this spell cannot turn a creature into.`, cr: null };
  const order = Object.keys(SIZES);
  if (typeof step.size === 'string' && order.indexOf(m.size) > order.indexOf(step.size)) return { rule: `The ${m.name} is ${m.size}: this spell allows ${step.size} or smaller.`, cr: null };
  if (typeof step.cr === 'number') return { rule: m.cr <= step.cr ? null : `The ${m.name} has Challenge Rating ${crWord(m.cr)}: this spell allows ${crWord(step.cr)} or lower.`, cr: null };
  const cap = crOf(t);
  return { rule: null, cr: m.cr <= cap ? null : `The ${m.name} has Challenge Rating ${crWord(m.cr)}, and ${t.name}'s is ${crWord(cap)}${Object.hasOwn(CONTENT.monsters, t.tpl ?? '') ? '' : ' (its level)'}: Polymorph turns a creature only into a Beast of its own Challenge Rating or lower.` };
}
// Polymorph's own check (engine/casting.js reads it at the cast): a Beast of the creature's Challenge Rating or lower. Reads the target's Challenge Rating or level, so a cast must not say it to a player about a creature that is not of the party.
// The step it is asked about is the cast's own (`RUN.action`, a cast of a spell with a `polymorph` step): Animal Shapes' fixed Challenge Rating 4 is not the target's.
export function beastWhy(t, id) {
  const a = RUN?.action, def = a?.type === 'cast' && typeof a.spell === 'string' && Object.hasOwn(SPELLS, a.spell) ? SPELLS[a.spell].def : null;
  const w = formWhy(t, id, def?.effects.find((st) => 'polymorph' in st) ?? {});
  return w.rule ?? w.cr;
}
// The largest size, no bigger than the Beast's own, that `t` fits in where it stands, judged on what the caster's side knows: a creature the DM keeps hidden or the party cannot know of is never counted (a refusal or a smaller size would tell the
// players it is there), and the DM is told of it instead (`told`). The same rule as Enlarge's (world.js `inTheWay`), over every size down from the Beast's.
function fitFor(s, t, size) {
  const G = gridOf(s.map), order = Object.keys(SIZES), B = barriers(s.map);
  for (let i = Math.max(0, order.indexOf(SIZES[size] ? size : 'medium')); i >= 0; i--) {
    const body = { ...t, size: order[i] }, told = [];
    let found = false;
    for (const o of living(s)) {
      if (o.id === t.id || !o.pos || !overlapAt(o, o.pos, body, t.pos, G)) continue;
      if (o.side !== 'party' && (o.hidden || unknown(s, o))) told.push(o); else found = true;
    }
    if (!found && (!ground(s.map, t.pos) || fitsOn(s.map, body, t.pos, B))) return { size: order[i], told };
  }
  return { size: order[0], told: [] };
}
// `polymorph: <Beast id>` (the spell's choice put in by the cast): the creature takes the Beast's whole stat block (forms.js, `takeForm` with `whole`) for as long as the lasting effect runs, and the Beast's Hit Points as Temporary Hit Points
// tied to that effect, which ends it on the creature when they are gone (`damage`, above). A Beast too strong for the creature does nothing and the DM alone is told. A Beast that does not fit is taken at the largest size that does.
export function polymorph(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound) return false;
  if (t.dead || t.object || !t.pos) return true;
  // `chosen`: put in by the cast for a `beast` choice (casting.js); a `form` choice (Shapechange) is read from the cast itself.
  const id = step.polymorph === 'chosen' && RUN?.action?.type === 'cast' ? RUN.action.choice : step.polymorph, tpl = Object.hasOwn(MONSTERS, id) ? MONSTERS[id] : undefined, m = Object.hasOwn(CONTENT.monsters, id) ? CONTENT.monsters[id] : undefined, name = f.src.name;
  if (!tpl || !m) return false;
  const dm = (text) => ev.push({ type: 'manual', actor: f.actor ?? t.id, name, partial: true, text });
  // What the table may know is a refusal (nothing is changed, the cast is not made). A Challenge Rating above the target's own is too, where the number is the caster's own (a spell on itself) or the step's; a player is not told it of a creature that is not
  // of the party (Polymorph): it does nothing and the DM alone is told.
  const w = formWhy(t, id, step);
  if (w.rule) fail(w.rule);
  if (w.cr) { if (f.actor === t.id) fail(w.cr); dm(`${w.cr} ${name} did nothing to ${t.name}.`); return true; }
  const { size, told } = fitFor(s, t, m.size);
  // Already in a form (Wild Shape, or another Polymorph): the new one takes its place.
  const holding = t.form ? effectsOf(s).find((x) => x.id === t.form.fx) : null;
  if (holding) endEffect(s, ev, holding, `${t.name} took another form`); else if (t.form) leaveForm(t);
  const was = t.size;
  fx.parts.push({ target: t.id, form: true });
  takeForm(t, id, m.name, tpl, MONSTER_ACTIONS[id] ?? [], fx.id, { whole: true, size, ...(step.early === false ? { lasting: true } : {}), ...(Array.isArray(step.keep) ? { keep: step.keep, ...(step.keep.includes('spellcasting') ? { spells: true } : {}) } : {}) });
  ev.push({ type: 'form', id: t.id, form: id, name: m.name });
  if (t.size !== was) ev.push({ type: 'size', id: t.id, size: t.size });
  if (size !== m.size) ev.push({ type: 'note', id: t.id, ...(f.actor ? { actor: f.actor } : {}), text: `${name}: there is no room for ${t.name} as a ${m.name} (${m.size}), so it takes the largest size that fits (${size})` });
  if (told.length) dm(`${t.name} became a ${m.name} in ${name}, and ${told.map((o) => o.name).join(', ')} (which the party does not know of) is in its new space. The engine did not count ${told.length === 1 ? 'it' : 'them'}, so as not to tell the players: the DM moves whoever should not be there.`);
  tempHp(s, t, tpl.hp, ev, f, null, { replace: true });
  return true;
}
