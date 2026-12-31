// The spell builder's controls made from the shapes (homebrew.js, docs/specs/homebrew.md B10): one control for every field `shapesOf('spells')` lists, so a new step
// or field has a control the day the linter takes it. Nothing here computes a rule or judges a value: `lintEntry` does. Drawing never changes the entry; only a
// person's own change does. A field the draft has not got is under "More options". Everything is put on the page as text.
//
// A `holder` is where an object lives: { get() the object or undefined, make() it (created if need be), prune() it away again if it is empty and may be }.
// `ctx` is the builder's: { fields: Map(path -> { label, err, input }), changed() after a value, redraw() after the shape of the form, steps(list holder, key, path, label) }.
// Another kind of entry (homebrewitem.js) also gives `shapes` (its own, from `shapesOf`), `prefix` for its ids, and `plain` and `words` for its labels.
import { shapesOf } from './shared/content/shapes.js';
import { CHOICES, STEPS } from './shared/content/schema.js';
import { CONTENT } from './shared/content/index.js';
import { HOOK_WORDS } from './shared/content/reader.js';

export const SHAPES = shapesOf('spells');
const shapesIn = (ctx) => ctx.shapes ?? SHAPES;
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// What the builder sets itself: the address, the tier it works out, and `checked`.
export const OWN_FIELDS = Object.freeze(['id', 'source', 'checked', 'tier']);

// The effects there are, in words (the "Add an effect" menu and each card's title).
export const STEP_WORDS = Object.freeze({
  attack: 'Make an attack', save: 'Make a saving throw', damage: 'Deal damage', heal: 'Heal', tempHp: 'Give Temporary Hit Points', condition: 'Apply a condition',
  modifier: 'Change a roll or a number (a modifier)', move: 'Push or move', fall: 'Fall', set: 'Set Hit Points or another value', reveal: 'Reveal something', resource: 'Restore or spend a resource',
  counter: 'Counter a spell', teleport: 'Teleport', cure: 'Cure', kill: 'Kill', remains: 'Change the remains', endConcentration: 'Break Concentration', maxHp: 'Lower the Hit Point maximum',
  abilityDrop: 'Lower an ability score', summon: 'Summon creatures', imbue: 'Empower a weapon', weaponAttack: 'Attack with a weapon', nextHit: 'On the next hit', manual: 'Something the DM does by hand',
  noCast: 'Stop it casting spells', grant: 'Create an item', stabilize: 'Stabilise a dying creature', resize: 'Enlarge or reduce', polymorph: 'Change its shape', light: 'Make light', dispel: 'Dispel magic',
  revive: 'Return the dead to life', eachTurn: 'At each of its turns', afterEnd: 'When the spell ends', extraAction: 'Give an extra action', bonusAct: 'Give a Bonus Action', endSpell: 'End this spell',
  release: 'Release a hold', arm: 'Give an attack to use later', command: 'Command it', ward: 'Ward a creature', sense: 'Give a sense', cut: 'Cut or burn away', meld: 'Meld into stone',
  banish: 'Banish', water: 'Move water', overgrow: 'Overgrow the ground', objects: 'Act on objects', wall: 'Raise a wall', glyph: 'Inscribe a glyph', portal: 'Open a portal', lights: 'Hang lights', upfall: 'Fall upward',
  levitate: 'Levitate', confuse: 'Confuse',
});
export const stepKindOf = (step) => STEPS.find((k) => Object.hasOwn(step, k)) ?? null;

// The objects the linter reads inside its own functions, which the shapes therefore do not open: what this form offers for each. Any other is a list of names and values.
const f = (type, more) => ({ type, ...more });
const LOOSE = Object.freeze({
  'step.noCast.noCast': { save: f('s', { enum: CHOICES.ability }), every: f('i') },
  'step.objects.objects': { ignite: f('b'), damage: f('b'), disintegrate: f('b'), push: f('i'), outline: f('o', { loose: 'outline' }) },
  outline: { dim: f('i'), colour: f('s') },
  'step.maxHp.maxHp': { drain: f('i'), of: f('s') },
  'step.abilityDrop.abilityDrop': { ability: f('s', { enum: CHOICES.ability }), dice: f('d') },
  'weaponAttack.extra': { type: f('s', { enum: CHOICES.damageType }), dice: f('o', { loose: 'byLevel' }) },
  byLevel: { byLevel: f('o', { child: 'levelMap' }) },
});
// The lists the shapes give no list shape for, which are lists of effects.
const STEP_LISTS = ['afterEnd', 'onFails'];

const LABELS = { op: 'What it does (op)', onFail: 'On a failed save', onSuccess: 'On a successful save', onHit: 'On a hit', onMiss: 'On a miss', dc: 'Save DC', cr: 'Highest CR', tempHp: 'Temporary Hit Points', addMod: "Add the caster's spellcasting modifier", ifChoice: 'Only if the caster chose', abil: 'Ability', conc: 'Concentration' };
export const labelOf = (key) => LABELS[key] ?? String(key).replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase());

// Plain labels, and a line of explanation, for the fields a DM needs first (by shape and key). Every field of a zone has both.
export const PLAIN = Object.freeze({
  'spells.zone': ['Area that lasts (a zone)', 'The area stays for as long as the spell does, and works again on creatures in it.'],
  'spells.terrain': ['Ground it changes', 'Makes the area hard to cross or hard to see in, or lights it.'],
  'spells.choice': ['A choice made when casting', 'The caster picks one thing as they cast, such as a damage type.'],
  'spells.again': ['Something to do on later turns', 'What the caster can do again while the spell lasts.'],
  'spells.reaction': ['Cast as a Reaction', 'What the caster is answering when they cast it.'],
  'spells.costly': ['Costly components', 'The M component has a price, or is used up.'],
  'spells.material': ['What the costly component is', 'What the caster needs to have, if the component has a price or is used up.'],
  'material.item': ['What it is', 'In a word or two, such as Diamond.'],
  'material.gp': ['Worth at least (GP)', 'Leave empty if it has no price.'],
  'material.consumed': ['Used up', 'The spell takes it when it is cast.'],
  'material.note': ['Anything more', 'One short sentence, for what the fields cannot say.'],
  'spells.hit': ['Cast right after a hit', 'For a spell added to an attack that has just hit.'],
  'zone.once': ['At most', 'How often the area can catch the same creature.'],
  'zone.effects': ['Different effects later', 'Only if what happens later differs from the effects above. Without this, the effects above are used.'],
  'zone.spare': ['The caster may spare creatures', 'As they cast, the caster names creatures the area leaves alone.'],
  'zone.move': ['The caster can move it (feet)', 'As a Bonus Action the caster rolls the area this far. For a sphere.'],
  'zone.budget': ['Damage before it vanishes', 'The area ends once it has dealt this much damage in all.'],
  'zone.seen': ['Only creatures the caster sees', 'It never goes off on a creature the caster cannot see.'],
  'zone.foes': ['Only the caster\u2019s enemies', 'It never goes off on a creature on the caster\u2019s side.'],
  'zone.hold': ['It holds one creature at a time', 'While it has a creature Restrained it catches no other.'],
  'zone.with': ['It moves when the caster does', 'Instead of an action: fill in how far the caster can move it, too.'],
  'zone.beside': ['Bonus while the caster is near', 'What the caster gets while standing close to the area.'],
  'zone.ward': ['A barrier, not a trigger', 'Keeps chosen kinds of creature out. Nothing goes off.'],
  'zone.caster': ['What the caster gets', 'Effects on the caster that last as long as the area. For an area around the caster.'],
  'zone.still': ['Only creatures that move in', 'Walking the area onto a creature does not count as it entering.'],
  'zone.drift': ['It drifts away by itself', 'It moves at the start of each of the caster\u2019s turns.'],
  'zone.wane': ['It shrinks each turn', 'A moving wall loses height and dice each turn.'],
  'zone.phases': ['It changes from turn to turn', 'Different things on the caster\u2019s second turn, third turn and so on.'],
  'zone.anchor': ['The line goes with the caster', 'A line from the caster that follows them.'],
  'zone.touch': ['It sets things alight', 'A rolling area sets fire to flammable things it touches.'],
  'zone.light': ['It sheds light', 'Feet of bright light, and of dim light past that.'],
  'zone.side': ['Harmful side of a wall (feet)', 'Ending a turn this close to the chosen side counts too.'],
  'zone.wind': ['A wall of wind', 'Arrows cannot cross it and small fliers cannot enter. Nothing else goes off.'],
  'zone.lights': ['The caster chooses for each creature', 'The effects for allies, the effects for enemies, or neither.'],
  'zone.fissures': ['The caster opens cracks', 'Cracks open in the ground at the end of the turn it is cast.'],
  'area.width': ['Width in feet', 'How wide a line is.'],
  'area.height': ['Height in feet', 'How tall a wall or a cylinder is.'],
  'area.exceptCaster': ['Never the caster', 'The area leaves the caster alone.'],
  'area.types': ['Only these kinds of creature', 'Leave all unticked for every creature.'],
  'creature.within': ['Close together (feet)', 'Every target is within this far of the others.'],
  'creature.repeat': ['One creature may be picked more than once', 'For darts or beams.'],
  'creature.types': ['Only these kinds of creature', 'Leave all unticked for every creature.'],
  'creature.see': ['Only creatures the caster sees', 'The caster must be able to see each target.'],
  'modifier.on': ['What it changes', 'The roll or number this works on.'],
  'modifier.op': ['How it changes it', 'Add to it, give Advantage, resist, and so on.'],
  'modifier.value': ['By how much', 'A number or dice, where the change needs one.'],
});
// The words for the closed values of a field, where the value itself is an inside word.
const WORDS = Object.freeze({
  'zone.on': {
    enter: 'When a creature enters it', turnStart: 'When a creature starts its turn there', turnEnd: 'When a creature ends its turn there', step: 'Every 5 feet a creature walks in it',
    casterTurnStart: 'At the start of the caster\u2019s turns, on everyone in it', casterTurnEnd: 'At the end of the caster\u2019s turns, on everyone in it',
  },
  'zone.once': { turn: 'Once a turn for each creature', enter: 'Entering: once a turn (ending a turn there is apart)', round: 'Once a round (a moving wall)' },
  'modifier.on': HOOK_WORDS,
  'modifier.op': { add: 'Add to it', set: 'Set it', min: 'No lower than', max: 'No higher than', advantage: 'Advantage', disadvantage: 'Disadvantage', autoFail: 'Fails automatically', autoSucceed: 'Succeeds automatically', resist: 'Resistance', vulnerable: 'Vulnerability', immune: 'Immunity', crit: 'Critical hit' },
});
const wordOf = (name, v, more) => { const w = more?.[name] ?? WORDS[name]; return w && Object.hasOwn(w, v) ? w[v].replace(/^./, (c) => c.toUpperCase()) : labelOf(v); };
// What a newly added object starts with: a zone works as most of the SRD's do (as it appears, on entering and at the end of a turn there, once a turn).
const NEW_OBJECT = Object.freeze({ zone: { on: ['enter', 'turnEnd'], once: 'turn', atCast: true } });

// What the SRD's spells write in each text field: offered as suggestions, never as the only answers.
let seen = null;
function suggestions(shape, key) {
  if (!seen) {
    seen = new Map();
    const add = (k, v) => { if (typeof v === 'string' && v.length < 40) (seen.get(k) ?? seen.set(k, new Set()).get(k)).add(v); };
    const walk = (name, v) => {
      if (!plain(v)) return;
      const s = SHAPES[name]; if (!s) return;
      for (const [k, x] of Object.entries(v)) {
        const d = s.fields[k]; if (!d) continue;
        for (const y of Array.isArray(x) ? x : [x]) {
          add(`${name}.${k}`, y);
          if (d.child) walk(d.child, y);
          if (d.list === 'steps' && plain(y)) walk(`step.${stepKindOf(y)}`, y); else if (d.list?.endsWith('[]')) walk(d.list.slice(0, -2), y);
        }
      }
    };
    for (const s of Object.values(CONTENT.spells)) walk('spells', s);
  }
  return [...(seen.get(`${shape}.${key}`) ?? [])].sort();
}

// A typed value: true and false, a whole or decimal number, else the words.
export const valueOf = (s) => (s === 'true' ? true : s === 'false' ? false : /^-?\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : s);

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (text, at, onclick) => { const b = el('button', 'sb-small', text); b.type = 'button'; b.dataset.at = at; b.onclick = onclick; return b; };
const idOf = (ctx, at) => `${ctx.prefix ?? 'sb'}-${at.replace(/[^\w]+/g, '-')}`;

function boxed(ctx, at, label, input) {
  const box = el('div', 'sb-field'), l = el('label', '', label), err = el('p', 'sb-err');
  input.id = idOf(ctx, at); input.dataset.at = at; l.htmlFor = input.id; err.id = `${input.id}-err`; err.hidden = true; err.setAttribute('role', 'status'); input.setAttribute('aria-describedby', err.id);
  box.append(l, input, err); ctx.fields.set(at, { label, err, input });
  return box;
}
// A block with its own place for a sentence of the linter: an object, a list, a set of ticks.
function block(ctx, at, label, ...kids) {
  const g = el('fieldset', 'sb-group'), err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); g.dataset.at = at;
  g.append(el('legend', '', label), ...kids, err); ctx.fields.set(at, { label, err, input: null });
  return g;
}

// Writing: an empty answer takes the key away (and its object, where the holder may be pruned).
const put = (h, key, v) => { h.make()[key] = v; };
const drop = (h, key) => { const o = h.get(); if (o) { delete o[key]; h.prune?.(); } };
export const under = (h, key, keep = false) => ({
  get: () => h.get()?.[key],
  make: () => (h.make()[key] ??= {}),
  prune: () => { const o = h.get()?.[key]; if (!keep && plain(o) && !Object.keys(o).length) drop(h, key); },
});
export const holder = (obj) => ({ get: () => obj, make: () => obj });

function text(ctx, at, label, value, write, hints = []) {
  const i = el('input'); i.type = 'text'; i.value = value ?? ''; i.autocomplete = 'off'; i.oninput = () => { write(i.value); ctx.changed(); };
  const box = boxed(ctx, at, label, i);
  if (hints.length) {
    const d = el('datalist'); d.id = `${i.id}-list`; i.setAttribute('list', d.id);
    d.append(...hints.map((v) => { const o = el('option'); o.value = v; return o; })); box.append(d);
  }
  return box;
}
function tick(ctx, at, label, on, write) {
  const l = el('label', 'sb-check'), i = el('input'), err = el('p', 'sb-err'), box = el('div'); i.type = 'checkbox'; i.checked = !!on; i.dataset.at = at; i.id = idOf(ctx, at); err.hidden = true;
  i.onchange = () => { write(i.checked); ctx.changed(); };
  l.append(i, el('span', '', label)); box.append(l, err); ctx.fields.set(at, { label, err, input: null });
  return box;
}

// A list of words or numbers: ticks where the list is closed, else one box with commas.
export function several(ctx, at, label, h, key, d, name) {
  const value = h.get()?.[key];
  if (d.enum) {
    const all = [...d.enum.map(String), ...(Array.isArray(value) ? value.map(String).filter((x) => !d.enum.map(String).includes(x)) : [])], ticks = el('div', 'sb-checks');
    for (const x of all) {
      ticks.append(tick(ctx, `${at}.${x}`, wordOf(name, x, ctx.words), Array.isArray(value) && value.includes(x), (on) => {
        const now = h.get()?.[key] ?? [], next = all.filter((y) => (y === x ? on : now.includes(y)));
        // The linter asks a zone for `on` even when it is empty (Wind Wall acts at no turn of anyone's): unticking the last keeps the empty list.
        if (next.length || name === 'zone.on') put(h, key, next); else drop(h, key);
      }));
    }
    return block(ctx, at, label, ticks);
  }
  const numbers = d.type === 'i[]';
  return text(ctx, at, `${label} (commas between)`, Array.isArray(value) ? value.join(', ') : value, (v) => {
    const next = v.split(',').map((x) => x.trim()).filter(Boolean).map((x) => (numbers ? valueOf(x) : x));
    if (next.length) put(h, key, next); else drop(h, key);
  });
}

// Names and values, for a map (`5: 2d6`) and for an object the form knows no fields for.
function record(ctx, at, label, h, key, valueShape) {
  const value = h.get()?.[key], map = under(h, key);
  if (value === undefined) return block(ctx, at, label, button(`Add ${label.toLowerCase()}`, at, () => { put(h, key, {}); ctx.redraw(); }));
  const rows = [];
  for (const [k, v] of Object.entries(plain(value) ? value : {})) {
    const here = `${at}.${k}`, row = el('div', 'sb-pair');
    row.append(plain(v) || Array.isArray(v)
      ? record(ctx, here, k, map, k)
      : text(ctx, here, k, v, (x) => { map.make()[k] = valueShape === 's' ? x : valueOf(x); }),
    button('Remove', `${here}.remove`, () => { delete map.get()[k]; ctx.redraw(); }));
    rows.push(row);
  }
  const name = el('input'); name.type = 'text'; name.placeholder = 'Name of an entry'; name.setAttribute('aria-label', `${label}: name of a new entry`); name.dataset.at = `${at}.new`;
  const more = el('div', 'sb-pair');
  more.append(name, button('Add entry', `${at}.add`, () => { const k = name.value.trim(); if (!k || k === '__proto__' || Object.hasOwn(map.make(), k)) return; map.make()[k] = ''; ctx.redraw(); }));
  return block(ctx, at, label, ...rows, more, button(`Remove ${label.toLowerCase()}`, `${at}.drop`, () => { drop(h, key); ctx.redraw(); }));
}

// An object with fields: there with a button, and taken away with one.
function object(ctx, at, label, h, key, shape) {
  if (h.get()?.[key] === undefined) return block(ctx, at, label, button(`Add ${label.toLowerCase()}`, at, () => { put(h, key, structuredClone(NEW_OBJECT[shape] ?? {})); ctx.redraw(); }));
  const inner = under(h, key, true);
  return block(ctx, at, label, ...fieldsOf(ctx, inner, shape, at), button(`Remove ${label.toLowerCase()}`, `${at}.drop`, () => { drop(h, key); ctx.redraw(); }));
}

// A list of objects (a zone's phases): each with its own fields.
function objects(ctx, at, label, h, key, shape) {
  const xs = h.get()?.[key], rows = (Array.isArray(xs) ? xs : []).map((x, i) => {
    const here = `${at}[${i}]`;
    return block(ctx, here, `${label} ${i + 1}`, ...fieldsOf(ctx, holder(x), shape, here), button('Remove', `${here}.drop`, () => { xs.splice(i, 1); if (!xs.length) drop(h, key); ctx.redraw(); }));
  });
  return block(ctx, at, label, ...rows, button(`Add to ${label.toLowerCase()}`, `${at}.add`, () => { (h.make()[key] ??= []).push({}); ctx.redraw(); }));
}

// The control of one field, by its type and by what is in it now.
export function control(ctx, at, h, key, d, shape) {
  const plainly = ctx.plain?.[`${shape}.${key}`] ?? PLAIN[`${shape}.${key}`], box = bare(ctx, at, h, key, d, shape, plainly?.[0] ?? labelOf(key));
  if (plainly) {
    const help = el('p', 'note sb-help', plainly[1]), legend = box.tagName === 'FIELDSET' ? box.firstChild : null;
    if (legend) legend.after(help); else box.append(help);      // under a block's title, before what is in it
  }
  return box;
}
function bare(ctx, at, h, key, d, shape, label) {
  const value = h.get()?.[key], kinds = String(d.type ?? '').split('|').filter((t) => t && t !== '?');
  if (d.list === 'steps' || STEP_LISTS.includes(key)) return block(ctx, at, label, ctx.steps(h, key, at, label));
  if (d.list?.endsWith('[]') && !(d.child && plain(value))) return objects(ctx, at, label, h, key, d.list.slice(0, -2));
  const shapes = shapesIn(ctx);
  if (d.child && shapes[d.child]?.map && (value === undefined || plain(value))) return record(ctx, at, label, h, key, shapes[d.child].map.type);
  const loose = d.loose ?? `${shape}.${key}`;
  const opens = (d.child && shapes[d.child]) || LOOSE[loose] ? (LOOSE[loose] && !d.child ? loose : d.child) : null;
  if (plain(value)) return opens ? object(ctx, at, label, h, key, opens) : record(ctx, at, label, h, key);
  if (kinds.some((k) => k.endsWith('[]')) || Array.isArray(value) || kinds[0] === 'a') return several(ctx, at, label, h, key, d, `${shape}.${key}`);
  const only = kinds.length === 1 ? kinds[0] : null;
  if (only === 'o' || (!kinds.length && opens)) return opens ? object(ctx, at, label, h, key, opens) : record(ctx, at, label, h, key);
  if (only === 'b' || only === 't') return tick(ctx, at, label, value === true, (on) => { if (on) put(h, key, true); else if (d.required) put(h, key, false); else drop(h, key); });
  if (only === 'i' || only === 'n') {
    const i = el('input'); i.type = 'number'; i.inputMode = only === 'i' ? 'numeric' : 'decimal'; i.step = only === 'i' ? 1 : 'any'; i.value = value ?? '';
    if (d.range) { i.min = d.range[0]; i.max = d.range[1]; }
    i.oninput = () => { if (i.value === '') drop(h, key); else put(h, key, Number(i.value)); ctx.changed(); };
    return boxed(ctx, at, label, i);
  }
  const closed = shape === 'choice' && key === 'of' ? Object.keys(CHOICES) : shape === 'choice' && key === 'from' ? CHOICES[h.get()?.of] : d.enum;
  if (closed && (only === 's' || only === 'id')) {
    const s = el('select'), all = ['', ...closed.map(String)];
    if (value !== undefined && !all.includes(String(value))) all.push(String(value));
    for (const v of all) { const o = el('option', '', v ? wordOf(`${shape}.${key}`, v, ctx.words) : 'Not set'); o.value = v; s.append(o); }
    s.value = value === undefined ? '' : String(value);
    s.onchange = () => { if (s.value) put(h, key, s.value); else drop(h, key); ctx.redraw(); };
    return boxed(ctx, at, label, s);
  }
  // Words, dice, or a field that takes either: a number is kept as a number only where one may stand.
  const numeric = kinds.some((k) => k === 'i' || k === 'n') || !kinds.length;
  const typed = (v) => (kinds.includes('b') && /^(true|false)$/i.test(v.trim()) ? v.trim().toLowerCase() === 'true' : numeric ? valueOf(v) : only === 'd' ? v.replace(/\s+/g, '').toLowerCase() : v);     // `b|s`: true is true, not the word
  const box = text(ctx, at, label, value, (v) => { if (v === '') drop(h, key); else put(h, key, typed(v)); }, suggestions(shape, key));
  if (!opens || value !== undefined) return box;
  const both = el('div'); both.append(box, button(`Set ${label.toLowerCase()} in detail`, `${at}.open`, () => { put(h, key, {}); ctx.redraw(); }));
  return both;
}

// When a zone works (`zone.on`, and `zone.atCast`): ticks, always on show.
function zoneWhen(ctx, h, at) {
  const box = several(ctx, `${at}.on`, 'When the area works', h, 'on', SHAPES.zone.fields.on, 'zone.on');
  box.append(tick(ctx, `${at}.atCast`, 'As it appears, on everyone already in it', h.get()?.atCast === true, (on) => { if (on) put(h, 'atCast', true); else drop(h, 'atCast'); }),
    el('p', 'note sb-help', 'Tick each time the spell\u2019s effects happen to a creature.'));
  return box;
}

// The controls of an object of the given shape: what it has, then the rest under "More options". A field with a control already on the page is not given a second.
export function fieldsOf(ctx, h, shape, at, skip = []) {
  const shapes = shapesIn(ctx), fields = LOOSE[shape] ?? shapes[shape]?.fields ?? {}, here = [], rest = [];
  if (shapes[shape]?.map) return [];
  if (shape === 'zone') { here.push(zoneWhen(ctx, h, at)); skip = [...skip, 'on', 'atCast']; }
  for (const [key, d] of Object.entries(fields)) {
    const path = at ? `${at}.${key}` : key;
    if (skip.includes(key) || ctx.fields.has(path)) continue;
    const set = h.get()?.[key] !== undefined || d.required;
    (set ? here : rest).push(control(ctx, path, h, key, d, shape));
  }
  if (rest.length) {
    const more = el('details', 'sb-more'), name = `${at || shape}.more`; more.dataset.at = name; more.open = !!ctx.opened?.has(name);
    more.ontoggle = () => (more.open ? ctx.opened?.add(name) : ctx.opened?.delete(name));
    more.append(el('summary', '', 'More options'), ...rest);
    here.push(more);
  }
  return here;
}

// A new step of a kind the builder has no card of its own for: the kind's own key, holding the plainest value of its type.
export function newStep(kind) {
  const d = SHAPES[`step.${kind}`].fields[kind], t = String(d.type).split('|')[0];
  return { [kind]: t === 'b' || t === 't' ? true : t === 'o' ? {} : t === 'a' || t.endsWith('[]') ? [] : t === 'i' || t === 'n' ? d.range?.[0] ?? 1 : '' };
}

// ---------- shared by the builders of homebrewmonster.js, homebrewfeat.js and homebrewobject.js ----------
const act = (text, onclick, cls = '') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = onclick; return b; };
// A place for a sentence about a whole group of fields.
export function spot(ui, at, label) {
  const err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); ui.fields.set(at, { label, err, input: null });
  return err;
}
// One block with its own buttons, and a place for a sentence about it. `folded` holds the objects whose card the DM closed.
export function foldCard(folded, obj, at, title, ui, kids, acts) {
  const d = el('details', 'sb-card'), body = el('div', 'sb-card-body'), sum = el('summary', '', title), row = el('div', 'row sb-card-acts');
  d.open = !folded.has(obj); d.ontoggle = () => (d.open ? folded.delete(obj) : folded.add(obj)); d.dataset.step = at;
  row.append(...acts); body.append(...kids, spot(ui, at, title), row); d.append(sum, body);
  return d;
}
// "Start from one of the game's own": a box to find it by name, a list, and a button that asks twice before it throws work away.
// `st` is the builder's own { find, picked, armed }; `options` are [id, name, words]; `apply(entry, id)` fills the draft.
export function picker(e, ui, st, { prefix, title, what, options, hasWork, apply }) {
  const s = el('section'), row = el('div', 'sb-grid'); s.append(el('h3', '', title));
  const find = el('input'), sel = el('select'), fill = () => {
    const q = st.find.trim().toLowerCase(), hits = options.filter(([, n]) => n.toLowerCase().includes(q));
    const opts = [Object.assign(el('option', '', hits.length ? `Choose one (${hits.length})\u2026` : 'None by that name'), { value: '' }),
      ...hits.map(([id, , words]) => Object.assign(el('option', '', words), { value: id }))];
    if (sel.replaceChildren) sel.replaceChildren(...opts); else sel.append(...opts);      // the test's stand-in page only appends
    if (hits.some(([id]) => id === st.picked)) sel.value = st.picked; else { sel.value = ''; if (q && hits.length === 1) sel.value = st.picked = hits[0][0]; }
  };
  find.type = 'search'; find.value = st.find; find.autocomplete = 'off'; find.placeholder = 'Type part of its name'; find.dataset.at = 'copy.find'; find.id = `${prefix}-copy-find`;
  sel.dataset.at = 'copy.pick'; sel.id = `${prefix}-copy-pick`;
  find.oninput = () => { st.find = find.value; fill(); };
  sel.onchange = () => { st.picked = sel.value; st.armed = null; go.textContent = 'Copy it into the form'; };
  const field = (label, input) => { const box = el('div', 'sb-field'), l = el('label', '', label); l.htmlFor = input.id; box.append(l, input); return box; };
  fill(); row.append(field('Find', find), field(what, sel));
  const sure = () => st.armed?.entry === e && st.armed.id === st.picked;
  const go = act(sure() ? 'Tap again' : 'Copy it into the form', () => {
    if (!st.picked) return;
    if (hasWork(e) && !sure()) st.armed = { id: st.picked, entry: e };
    else { st.armed = null; apply(e, st.picked); ui.changed(); }
    ui.redraw();
  }, 'sb-small');
  go.dataset.at = 'copy.go';
  s.append(row, go, el('p', 'note', 'Fills in the form below; give it a name of its own. Nothing is saved until you press Save.'));
  return s;
}
