// The monster builder (docs/specs/homebrew.md, Decision 7, stage B13, monsters): what the builder screen of homebrew.js is told about a monster. The screen, the
// pack, the drafts, the step cards and Save are homebrew.js's own; here are the monster's blank, the copy of an SRD monster to start from, its sections, its tier
// and where each sentence of the linter is written. The draft IS the entry, as for a spell: a control changes one field, drawing changes nothing, and what has no
// control of its own has one from the shapes (homebrewcards.js). The form computes no rules: `lintEntry` judges and `readEntry` reads. Everything is put on the
// page as text. A player is never sent a homebrew monster's numbers (the server's rule; nothing here sends anything but the pack, by the DM).
import { ABILITIES, ACTION_TIMES, AREA_SHAPES, CONDITIONS, DAMAGE_TYPES, HOMEBREW_RANGES, MOVE_MODES, SIZES, SKILLS, lintEntry } from './shared/content/schema.js';
import { shapesOf } from './shared/content/shapes.js';
import { loadPack } from './shared/content/registry.js';
import { readEntry } from './shared/content/reader.js';
import { CONTENT } from './shared/content/index.js';
import { blankStep, finish, packWith, placeProblems, problemsOf, slugOf } from './homebrew.js';
import { control, fieldsOf, holder, under } from './homebrewcards.js';

// Read when first needed: probing the linter for a monster's shapes takes a fifth of a second, which no page should pay as it loads.
let shapes = null;
export const monsterShapes = () => (shapes ??= shapesOf('monsters'));
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cap = (s) => String(s).replace(/^./, (c) => c.toUpperCase());
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (text, onclick, cls = '') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = onclick; return b; };
const arr = (v) => (Array.isArray(v) ? v : []);
const rangeOf = (key) => HOMEBREW_RANGES[`monsters.${key}`];

// ---------- the entry ----------
export const blankMonster = () => ({
  id: '', name: '', source: '', size: 'medium', type: 'monstrosity', cr: 1, xp: 200, pb: 2, ac: 12, hp: 20, speed: { walk: 30 },
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, resist: [], vulnerable: [], immune: [], traits: [], actions: [], tier: 'auto', checked: false, text: '',
});

// The SRD's own monsters (the pack's data; a table's homebrew, which may be lent to CONTENT for a moment, is not one).
const srd = () => Object.values(CONTENT.monsters).filter((m) => !m.id.startsWith('hb-'));
export const srdList = () => srd().map((m) => [m.id, m.name, m.cr]).sort((a, b) => a[1].localeCompare(b[1]));
// An SRD monster without its address. `mount` is for the eight animals the SRD sells as mounts and no other entry may claim it.
export function copyOf(id) {
  const { id: _id, name: _name, source: _source, checked: _checked, mount: _mount, ...rest } = structuredClone(CONTENT.monsters[id]);
  return { ...rest, traits: rest.traits ?? [] };
}
let srdTexts = null;
// The draft filled with a copy: the name stays (an SRD name may not be taken), and so does a description the DM wrote.
export function applyCopy(entry, id) {
  srdTexts ??= new Set(srd().map((m) => m.text));
  const { name, text } = entry, fields = copyOf(id);
  for (const k of Object.keys(entry)) delete entry[k];
  Object.assign(entry, blankMonster(), fields, { name, text: text.trim() && !srdTexts.has(text) ? text : fields.text });
  if (fields.tier === 'assist') ticked.add(entry); else ticked.delete(entry);
}
// Whether a copy would throw work away: something beside the name and description differs from a blank one and from every SRD monster.
export function hasWork(entry) {
  const bare = ({ name: _n, text: _t, tier: _r, id: _i, source: _s, checked: _c, ...rest }) => JSON.stringify(Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))));
  const mine = bare(entry);
  return mine !== bare(blankMonster()) && !srd().some((m) => bare({ ...blankMonster(), ...copyOf(m.id) }) === mine);
}

// The XP and Proficiency Bonus the SRD's monsters of a challenge rating most often have; null for a rating none has.
export function atRating(cr) {
  const seen = new Map();
  for (const m of srd()) if (m.cr === cr) { const k = `${m.xp} ${m.pb}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
  const best = [...seen].sort((a, b) => b[1] - a[1])[0];
  if (!best) return null;
  const [xp, pb] = best[0].split(' ').map(Number);
  return { xp, pb };
}

// ---------- ids ----------
// An action or a trait made here is named in the data by an id made of its name. One that came with a copy or a pack keeps its id (the engine knows some).
const madeHere = new WeakSet();
export const freeId = (list, name, stem, self = null) => {
  const base = slugOf(name, 40) || stem, taken = (id) => arr(list).some((x) => x !== self && x?.id === id);
  let id = base;
  for (let n = 2; taken(id); n++) id = `${base}-${n}`;
  return id;
};
// Every place that names an action by its id: Multiattack entries and legendary options. `to` null takes the name out.
export function relabel(e, from, to) {
  const swap = (ids) => arr(ids).flatMap((x) => (x === from ? (to === null ? [] : [to]) : [x]));
  for (const a of arr(e.actions)) {
    for (const list of listsOf(a?.multiattack)) {
      for (let i = list.length - 1; i >= 0; i--) {
        const x = list[i];
        if (Array.isArray(x.action)) { const next = swap(x.action); x.action = next.length === 1 ? next[0] : next; if (!next.length) list.splice(i, 1); }
        else if (x.action === from) { if (to === null) list.splice(i, 1); else x.action = to; }
      }
    }
  }
  for (const o of arr(e.legendary?.actions?.options)) if (arr(o?.use).includes(from)) o.use = swap(o.use);
}
const listsOf = (ma) => (Array.isArray(ma) ? [ma] : arr(ma?.or));
export function rename(e, list, item, name, stem) {
  item.name = name;
  if (!madeHere.has(item)) return;
  const id = freeId(list, name, stem, item);
  if (list === e.actions && id !== item.id) relabel(e, item.id, id);
  item.id = id;
}

// ---------- new actions ----------
export const ADD_ACTIONS = [['melee', 'A melee attack'], ['ranged', 'A ranged attack'], ['area', 'An area everyone in it saves against (a breath)'], ['multi', 'Multiattack'], ['manual', 'Something the DM does by hand'], ['other', 'Something else']];
const eligible = (a) => a.multiattack === undefined && a.time !== 'bonus' && a.recharge === undefined && a.uses === undefined;
export function newAction(kind, actions) {
  const make = {
    melee: () => ({ target: { creature: { count: 1, reach: 5 } }, effects: [{ attack: 'melee', kind: 'weapon', bonus: 4, onHit: [{ damage: '', type: 'slashing' }] }] }),
    ranged: () => ({ target: { creature: { count: 1, range: [80, 320] } }, effects: [{ attack: 'ranged', kind: 'weapon', bonus: 4, onHit: [{ damage: '', type: 'piercing' }] }] }),
    area: () => ({ target: { area: { shape: 'cone', size: 15 } }, recharge: [5, 6], effects: [{ save: 'dex', dc: 12, half: true, onFail: [{ damage: '', type: 'fire' }] }] }),
    multi: () => ({ multiattack: [{ action: arr(actions).find(eligible)?.id ?? '', times: 2 }] }),
    manual: () => ({ target: { self: true }, effects: [{ manual: '' }] }),
    other: () => ({ target: { creature: { count: 1, reach: 5 } }, effects: [] }),
  }[kind]();
  const name = kind === 'multi' ? 'Multiattack' : '';
  const a = { id: freeId(actions, name, 'action'), name, text: '', ...make };
  madeHere.add(a);
  return a;
}
export function newTrait(traits) {
  const t = { id: freeId(traits, '', 'trait'), name: '', text: '', modifiers: [] };
  madeHere.add(t);
  return t;
}
// A step added in a monster's action: an attack is a weapon attack, a save has its DC, and nothing adds a spellcaster's modifier.
export const monsterStep = (kind) => ({
  attack: () => ({ attack: 'melee', kind: 'weapon', bonus: 4, onHit: [{ damage: '', type: 'slashing' }] }),
  save: () => ({ save: 'dex', dc: 12, half: true, onFail: [{ damage: '', type: 'fire' }] }),
  heal: () => ({ heal: '' }),
}[kind]?.() ?? blankStep(kind));

// ---------- the tier ----------
const byHand = (steps) => arr(steps).some((s) => plain(s) && ('manual' in s || Object.values(s).some((v) => Array.isArray(v) && byHand(v))));
const options = (e) => arr(e.legendary?.actions?.options);
function readSafely(entry) {
  try { return readEntry('monster', entry); } catch { return { title: String(entry.name || 'A monster'), lines: ['It cannot be read until what is listed below is filled in.'], doesNot: [], refused: false, problems: [] }; }
}
// Worked out, never asked: `manual` where every action is only steps by hand; `assist` where anything is left to the DM (a step by hand, or what the reader lists: a
// trait that is only words among them); else `auto`.
export function monsterTier(entry) {
  const acts = arr(entry.actions).filter((a) => a?.multiattack === undefined);
  if (acts.length && acts.every((a) => arr(a.effects).length && a.effects.every((s) => plain(s) && 'manual' in s))) return 'manual';
  if (acts.some((a) => byHand(a.effects)) || options(entry).some((o) => o?.manual !== undefined || byHand(o?.effects))) return 'assist';
  return readSafely({ ...entry, tier: 'auto' }).doesNot.length ? 'assist' : 'auto';
}
// The draft with the lists the engine reads and the form may have emptied away: a trait's modifiers, the monster's traits, a legendary option's id.
function tidy(draft) {
  const e = structuredClone(draft);
  e.traits ??= [];
  for (const t of arr(e.traits)) if (plain(t)) t.modifiers ??= [];
  const opts = options(e);
  for (const o of opts) if (plain(o) && !o.id) o.id = freeId(opts, o.name, 'option', o);
  return e;
}
// One thing the fields cannot show: the DM's tick that the description says more than the boxes (which a copy of an `assist` SRD monster has ticked already). An
// entry opened as `assist` because of what was in it (a trait in words) claims nothing: taking that out takes the `assist` with it.
const ticked = new WeakSet();
const claims = (draft, base) => draft.tier === 'assist' && (ticked.has(draft) || !(base?.tier === 'assist' && monsterTier(base) === 'assist'));
// The entry as it would be saved.
export function finishMonster(draft, pack, id = null, base = null) {
  if (base && same(draft, base)) return structuredClone(base);
  const e = finish(tidy(draft), pack, id, base, { tier: monsterTier, noun: 'monster' });
  const earned = monsterTier(e);
  e.tier = earned === 'auto' && claims(draft, base) ? 'assist' : earned;
  return e;
}

// ---------- the linter's sentences ----------
const bare = (line) => String(line).replace(/^\w+\/[^:]*: /, '');
// Paths to the empty values under `v` that a test picks, as the linter writes paths.
function empties(v, at, ok, out = []) {
  if (ok(at, v)) out.push(at);
  if (Array.isArray(v)) v.forEach((x, i) => empties(x, `${at}[${i}]`, ok, out));
  else if (plain(v)) for (const [k, x] of Object.entries(v)) empties(x, at ? `${at}.${k}` : k, ok, out);
  return out;
}
export function placeMonster(entry, problems) {
  const blanks = empties(entry, '', (at, v) => /\.(damage|heal)$/.test(at) && v === ''), hands = empties(entry, '', (at, v) => at.endsWith('.manual') && !String(v).trim());
  const named = (list, at, say) => {
    const out = [['name', 'is empty: give it a name'], ['text', 'needs text saying what it does, in your own words']].filter(([k]) => !String(list?.[k] ?? '').trim()).map(([k, s]) => ({ at: `${at}.${k}`, say: s }));
    return out.length ? out : [{ at, say }];
  };
  return problems.flatMap((line) => {
    const say = bare(line);
    let m;
    if (/^the name at name /.test(say) && !String(entry.name).trim()) return [{ at: 'name', say: 'is empty: give the monster a name' }];
    const nameOf = /^the name at (actions|traits)\[(\d+)\]\.name /.exec(say);
    // The linter stops at the names, so an empty description beside an empty name is said with it.
    if (nameOf && !String(entry[nameOf[1]]?.[nameOf[2]]?.name ?? '').trim()) return named(entry[nameOf[1]][nameOf[2]], `${nameOf[1]}[${nameOf[2]}]`, say);
    if (/^needs text describing/.test(say)) return [{ at: 'text', say: 'needs text saying what the monster is, in your own words' }];
    if (/^needs a kebab-case id, a name|^needs a name, a source and text/.test(say)) {
      const out = [['name', 'is empty: give the monster a name'], ['text', 'needs text saying what the monster is, in your own words']].filter(([k]) => !String(entry[k] ?? '').trim()).map(([at, s]) => ({ at, say: s }));
      return out.length ? out : [{ at: '', say }];
    }
    if (/^needs one or more actions/.test(say)) return [{ at: 'actions', say: 'needs at least one: add one here' }];
    if (/^dice ""/.test(say)) return [{ at: blanks.shift() ?? '', say: 'needs dice, like 1d8+3' }];
    if (/a manual step needs text/.test(say)) return [{ at: hands.shift() ?? '', say: 'needs text saying what the DM does' }];
    if ((m = /^one use .* can roll ([\d,]+) dice.*the most is ([\d,]+)$/.exec(say))) return [{ at: '', say: `One action can roll ${m[1]} dice. The most is ${m[2]}. Use fewer dice, attacks or targets.` }];
    if (/^one use .* can run [\d,]+ steps/.test(say)) return [{ at: '', say: 'One action does too much at once. Use fewer effects, attacks or targets.' }];
    if ((m = /^(action|trait) ([^:]+): (.*)$/.exec(say))) {
      const list = m[1] === 'action' ? 'actions' : 'traits', rest = m[3], i = Math.max(0, arr(entry[list]).findIndex((x) => x?.id === m[2])), at = `${list}[${i}]`, it = entry[list]?.[i];
      if (/^needs a name and text/.test(rest)) return named(it, at, rest);
      if (/`reach`/.test(rest)) return [{ at: `${at}.target.creature.reach`, say: 'is empty: give a reach, or a range for one that is shot or thrown' }];
      if (/^multiattack|`times`|^each multiattack/.test(rest)) return [{ at: `${at}.multiattack`, say: `cannot be used: ${rest}` }];
      if (/^recharge|^uses|recharge or uses/.test(rest)) return [{ at: `${at}.often`, say: `cannot be used: ${rest}` }];
      if (/^effects must be a non-empty list/.test(rest)) return [{ at: `${at}.effects`, say: 'needs at least one effect: add one here' }];
      return [{ at, say: `cannot be used: ${rest}` }];
    }
    if (/^legendary/.test(say)) return [{ at: 'legendary', say: `cannot be used: ${say}` }];
    // An empty box of dice is asked for, not called wrong.
    return placeProblems(entry, [line]).map((p) => (blanks.includes(p.at) ? { at: p.at, say: 'needs dice, like 1d8+3' } : p));
  });
}
// The actions whose range has one number only, by the box that is empty.
const rangeHoles = (entry) => arr(entry.actions).flatMap((a, i) => {
  const r = a?.target?.creature?.range;
  return Array.isArray(r) ? [0, 1].filter((n) => r[n] === null || r[n] === undefined).map((n) => ({ at: `actions[${i}].target.creature.range.${n}`, say: 'is empty: give both the range and the long range, or neither' })) : [];
});
// What the table checks of a casting trait beside the entry's own linter (the spells are the SRD's or the pack's, and one that asks a save or an attack roll needs
// the DC or the bonus): the pack as it would be saved is loaded and its sentences about this monster's casting kept, each written under the group's spells, which
// is a box with words in it, so it shows at once.
function castProblems(entry, pack, doc) {
  if (!arr(entry.traits).some((t) => plain(t?.cast))) return [];
  const head = { id: pack, name: 'Unnamed', version: 1, license: 'Private, for this table', attribution: 'x' };
  const probe = packWith(doc ?? null, { ...entry, id: entry.id || `hb-${pack}-monster` }, head, 'monsters');
  const loaded = loadPack(probe);
  if (loaded.ok) return [];
  return loaded.problems.flatMap((line) => {
    const m = /^monsters\/([^:]+): trait ([^:]+): (("([^"]*)" (?:is not a spell|asks for a saving throw|makes a spell attack roll)|a group's level).*)$/.exec(line);
    if (!m || m[1] !== entry.id) return [];
    const i = Math.max(0, arr(entry.traits).findIndex((t) => t?.id === m[2])), groups = arr(entry.traits[i]?.cast?.groups);
    const id = m[5] ?? /"([^"]*)"/.exec(m[3])?.[1], j = Math.max(0, groups.findIndex((g) => arr(g?.spells).includes(id)));
    const say = m[3].replace('(cast.dc)', 'in Spell save DC').replace('(cast.attack)', 'in Spell attack bonus');
    return [{ at: `traits[${i}].cast.groups[${j}].spells`, say: `cannot be used: ${say}` }];
  });
}
export function monsterProblems(entry, pack, doc = null) {
  // The linter would stop at a hole in a range and say nothing else: it is given the range filled, and the hole is said here.
  const holes = rangeHoles(entry), copy = holes.length ? structuredClone(entry) : entry;
  if (holes.length) for (const a of arr(copy.actions)) { const r = a?.target?.creature?.range; if (Array.isArray(r)) a.target.creature.range = [r[0] ?? r[1] ?? 5, r[1] ?? r[0] ?? 5]; }
  return [...problemsOf(copy, pack, { kind: 'monsters', place: placeMonster }), ...holes, ...castProblems(copy, pack, doc)];
}
export const monsterLint = (entry, pack) => lintEntry('monsters', entry, { pack });

// ---------- the reading of a draft ----------
// An effect whose own dice or words are not filled in yet is left out of the copy the reader is given, and counted.
function filled(steps, gone) {
  return arr(steps).filter((s) => {
    const no = plain(s) && ['damage', 'heal', 'manual'].some((k) => s[k] === '');
    if (no) gone.n++;
    return !no;
  }).map((s) => (plain(s) ? Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Array.isArray(v) && v.some(plain) ? filled(v, gone) : v])) : s));
}
export function readDraft(entry) {
  const copy = tidy(entry), gone = { n: 0 };
  for (const a of arr(copy.actions)) if (Array.isArray(a?.effects)) a.effects = filled(a.effects, gone);
  for (const o of options(copy)) if (Array.isArray(o?.effects)) o.effects = filled(o.effects, gone);
  const read = readSafely(copy);
  if (!gone.n) return read;
  const lines = [...read.lines], i = lines.findIndex((l) => l.startsWith('Tier:'));
  lines.splice(i < 0 ? lines.length : i, 0, gone.n === 1 ? 'One effect is not filled in yet.' : `${gone.n} effects are not filled in yet.`);
  return { ...read, lines };
}

// ---------- after Save ----------
export const savedWords = (name, pack) => `Saved \u201c${name}\u201d in \u201c${pack}\u201d. To place it: open DM tools, Add monsters, type its name, tap it, then tap the map. Players see the creature and its health, never its numbers.`;

// ---------- the words ----------
const ABILITY = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const MODES = { walk: 'Walk', climb: 'Climb', swim: 'Swim', fly: 'Fly', burrow: 'Burrow' };
const SENSE_NAMES = { darkvision: 'Darkvision', blindsight: 'Blindsight', tremorsense: 'Tremorsense', truesight: 'Truesight' };
const SHAPE = { cone: 'Cone', sphere: 'Sphere', line: 'Line', cube: 'Cube', cylinder: 'Cylinder', emanation: 'Emanation (around the monster)' };
const RATINGS = [0, 0.125, 0.25, 0.5, ...Array.from({ length: 30 }, (_, i) => i + 1)];
const ratingWords = (cr) => ({ 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' }[cr] ?? String(cr));
const ENDS_WORDS = { targetStart: 'At the start of its next turn', targetEnd: 'At the end of its next turn', casterStart: "At the start of the monster's next turn", casterEnd: "At the end of the monster's next turn", save: 'When it saves, at the end of each of its turns', damaged: 'When it takes damage' };
const PLAIN = Object.freeze({
  'monsters.legendary': ['Legendary actions and resistance', 'For a boss. The reading says what the DM runs.'],
  'legendary.lair': ['Bigger numbers in its lair', 'Used when the DM says it is at home.'],
  'legendaryActions.uses': ['Uses a round', 'What it has to spend between other creatures\u2019 turns.'],
  'legendaryOption.manual': ['What the DM does', 'The part of this one you run yourself.'],
  'legendaryOption.again': ['Again only after', 'Write nextTurn for one it cannot take again until its next turn.'],
  'monsters.hover': ['It hovers', 'For a creature that flies.'],
  'monsters.languages': ['Languages', 'Shown with the stat block; the engine does not use them.'],
  'trait.modifiers': ['Changes the engine applies', 'With none, no Reaction and no spells, the trait is words the DM runs.'],
  'trait.cast': ['Spellcasting', 'Spells from the stat block, at will or so many a day.'],
  'trait.reaction': ['Reaction when hit', 'It adds to its Armor Class against that attack.'],
  'trait.dragFree': ['Drags what it holds freely', 'Moving a creature it is grappling costs it nothing extra.'],
  'trait.flyby': ['Flyby', 'No Opportunity Attack when it flies out of reach.'],
  'monsterCast.inAc': ['Spells its Armor Class already counts', 'Spell ids.'],
  'monsterCast.dc': ['Spell save DC', '8 + Proficiency Bonus + its spellcasting modifier.'],
  'monsterCast.attack': ['Spell attack bonus', 'Proficiency Bonus + its spellcasting modifier.'],
  'monsterCastGroup.spells': ['Spell ids', 'The spells\u2019 names in small letters with hyphens, like fire-bolt.'],
  'area.exceptCaster': ['Never the monster itself', 'The area leaves it alone.'],
  'creature.within': ['Close together (feet)', 'Every target is within this far of the others.'],
});

// ---------- the sections ----------
const folded = new WeakSet();      // the cards the DM closed
let armedCopy = null;              // the copy tapped once over work that would be lost
let picked = '', filter = '';      // the SRD monster chosen to copy

function copying(e, ui) {
  const s = el('section'), row = el('div', 'sb-grid'), all = srdList(); s.append(el('h3', '', 'Start from an SRD monster'));
  const find = el('input'), sel = el('select'), fill = () => {
    const q = filter.trim().toLowerCase(), hits = all.filter(([, n]) => n.toLowerCase().includes(q));
    const opts = [Object.assign(el('option', '', hits.length ? `Choose one (${hits.length})\u2026` : 'None by that name'), { value: '' }),
      ...hits.map(([id, n, cr]) => Object.assign(el('option', '', `${n} (CR ${ratingWords(cr)})`), { value: id }))];
    if (sel.replaceChildren) sel.replaceChildren(...opts); else sel.append(...opts);      // the test's stand-in page only appends
    if (hits.some(([id]) => id === picked)) sel.value = picked; else { sel.value = ''; if (q && hits.length === 1) sel.value = picked = hits[0][0]; }
  };
  find.type = 'search'; find.value = filter; find.autocomplete = 'off'; find.placeholder = 'Type part of its name'; find.dataset.at = 'copy.find'; find.id = 'mb-copy-find';
  sel.dataset.at = 'copy.pick'; sel.id = 'mb-copy-pick';
  find.oninput = () => { filter = find.value; fill(); };
  sel.onchange = () => { picked = sel.value; armedCopy = null; go.textContent = 'Copy it into the form'; };
  const field = (label, input) => { const box = el('div', 'sb-field'), l = el('label', '', label); l.htmlFor = input.id; box.append(l, input); return box; };
  fill(); row.append(field('Find', find), field('Monster to copy', sel));
  const sure = armedCopy?.entry === e && armedCopy.id === picked;
  const go = button(sure ? 'Tap again' : 'Copy it into the form', () => {
    if (!picked) return;
    if (hasWork(e) && !(armedCopy?.entry === e && armedCopy.id === picked)) armedCopy = { id: picked, entry: e };
    else { armedCopy = null; applyCopy(e, picked); ui.changed(); }
    ui.redraw();
  }, 'sb-small');
  go.dataset.at = 'copy.go';
  s.append(row, go, el('p', 'note', 'Fills in the form below; give it a name of its own. Nothing is saved until you press Save.'));
  return s;
}

// A place for a sentence about a whole group of fields.
function spot(ui, at, label) {
  const err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); ui.fields.set(at, { label, err, input: null });
  return err;
}
function card(obj, at, title, ui, kids, acts) {
  const d = el('details', 'sb-card'), body = el('div', 'sb-card-body'), sum = el('summary', '', title), row = el('div', 'row sb-card-acts');
  d.open = !folded.has(obj); d.ontoggle = () => (d.open ? folded.delete(obj) : folded.add(obj)); d.dataset.step = at;
  row.append(...acts); body.append(...kids, spot(ui, at, title), row); d.append(sum, body);
  return d;
}
// Ticks over a closed list, kept in `obj[key]`. A list the entry must have stays, empty.
function ticks(ui, obj, key, label, values, keep, words = {}) {
  const now = arr(obj[key]), all = [...new Set([...values, ...now])], box = el('div', 'sb-checks');
  for (const x of all) {
    box.append(ui.check(words[x] ?? cap(x), now.includes(x), (on) => {
      const next = all.filter((y) => (y === x ? on : arr(obj[key]).includes(y)));
      if (next.length || keep) obj[key] = next; else delete obj[key];
    }));
  }
  const g = ui.group(label, box); g.dataset.at = key;
  g.append(spot(ui, key, label));
  return g;
}
// One number box for each name, kept in the object at `e[key]`; an empty box takes its name out, and `keep` keeps the emptied object.
function numbers(ui, e, key, label, names, { keep = false, range } = {}) {
  const row = el('div', 'ib-scores');
  for (const [k, w] of Object.entries(names)) {
    row.append(ui.number(`${key}.${k}`, w, e[key]?.[k], (v) => {
      if (v === null) { if (e[key]) { delete e[key][k]; if (!keep && !Object.keys(e[key]).length) delete e[key]; } } else (e[key] ??= {})[k] = v;
    }, range));
  }
  const g = ui.group(label, row); g.append(spot(ui, key, label));
  return g;
}

function basics(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Basics'));
  const row = el('div', 'sb-grid'), types = [...new Set([...srd().map((m) => m.type), e.type])].sort();
  const num = (key, label, optional = false) => ui.number(key, label, e[key], (v) => { if (v === null && optional) delete e[key]; else e[key] = v; }, rangeOf(key));
  row.append(ui.text('name', 'Name', e.name, (v) => { e.name = v; }, 'Marsh Lurker'),
    ui.select('size', 'Size', e.size, SIZES.map((x) => [x, cap(x)]), (v) => { e.size = v; }),
    ui.select('type', 'Creature type', e.type, types.map((x) => [x, cap(x)]), (v) => { e.type = v; }),
    ui.select('cr', 'Challenge rating', e.cr, RATINGS.map((r) => [String(r), ratingWords(r)]), (v) => { e.cr = Number(v); const at = atRating(e.cr); if (at) Object.assign(e, at); }, true),
    num('xp', 'Experience Points'), num('pb', 'Proficiency Bonus'), num('ac', 'Armor Class'), num('hp', 'Hit Points'), num('initiative', 'Initiative (empty: from Dexterity)', true));
  s.append(row, el('p', 'note', 'Choosing a challenge rating fills in the XP and Proficiency Bonus the SRD\u2019s monsters of that rating have. Both can be changed.'),
    ui.text('text', 'Description', e.text, (v) => { e.text = v; }, 'What it is, in your own words', 'textarea'),
    ui.check('The description says more than the form does: I do that part by hand', claims(e, ui.base), (on) => { e.tier = on ? 'assist' : 'auto'; if (on) ticked.add(e); else ticked.delete(e); }));
  return s;
}
function body(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Speed, scores and senses'),
    numbers(ui, e, 'speed', 'Speed in feet', Object.fromEntries(MOVE_MODES.map((m) => [m, MODES[m] ?? cap(m)])), { keep: true }),
    numbers(ui, e, 'abilities', 'Ability scores', ABILITY, { keep: true, range: HOMEBREW_RANGES['abilities.*'] }),
    ui.folding('saves.fold', 'Saving throws that differ from the plain score', [numbers(ui, e, 'saves', 'Saving throw bonuses', ABILITY)]),
    ui.folding('skills.fold', 'Skill bonuses', [numbers(ui, e, 'skills', 'Skill bonuses', Object.fromEntries(Object.keys(SKILLS).map((k) => [k, cap(k.replace(/-/g, ' '))])))]),
    ui.folding('senses.fold', 'Senses', [numbers(ui, e, 'senses', 'Senses in feet', SENSE_NAMES)]));
  return s;
}
function defences(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Damage and conditions'),
    ...[['resist', 'Resistance to damage', DAMAGE_TYPES, true], ['immune', 'Immunity to damage', DAMAGE_TYPES, true], ['vulnerable', 'Vulnerability to damage', DAMAGE_TYPES, true], ['conditionImmune', 'Immunity to conditions', CONDITIONS, false]]
      .map(([key, label, values, keep]) => ui.folding(`${key}.fold`, arr(e[key]).length ? `${label}: ${e[key].join(', ')}` : label, [ticks(ui, e, key, label, values, keep)])));
  return s;
}

function traitCard(e, t, i, ui) {
  const at = `traits[${i}]`, kids = [ui.text(`${at}.name`, 'Name of the trait', t.name, (v) => rename(e, e.traits, t, v, 'trait'), 'Pack Tactics'),
    ui.text(`${at}.text`, 'What it does', t.text, (v) => { t.text = v; }, 'In your own words', 'textarea')];
  kids.push(...fieldsOf(ui.ctx, holder(t), 'trait', at, ['id', 'name', 'text']));
  return card(t, at, `Trait: ${t.name || 'not named yet'}`, ui, kids, [button('Remove', () => { e.traits.splice(i, 1); ui.changed(); ui.redraw(); }, 'sb-remove')]);
}
function traits(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Traits'), ...arr(e.traits).map((t, i) => traitCard(e, t, i, ui)));
  const add = button('+ Add a trait', () => { (e.traits ??= []).push(newTrait(e.traits)); ui.changed(); ui.redraw(); }, 'sb-small');
  add.dataset.add = 'traits';
  s.append(spot(ui, 'traits', 'Traits'), add);
  return s;
}

// How often: any time, a recharge roll, or so many a day.
function often(a, at, ui) {
  const how = a.recharge !== undefined ? 'recharge' : a.uses !== undefined ? 'day' : 'any', row = el('div', 'sb-grid');
  row.append(ui.select(`${at}.often`, 'How often', how, [['any', 'Any time'], ['recharge', 'Recharge (d6)'], ['day', 'Times a day']], (v) => {
    delete a.recharge; delete a.uses;
    if (v === 'recharge') a.recharge = [5, 6]; else if (v === 'day') a.uses = { per: 'day', n: 1 };
  }, true));
  if (how === 'recharge') row.append(ui.select(`${at}.recharge`, 'Recharges on', a.recharge?.[0], [2, 3, 4, 5, 6].map((n) => [String(n), n === 6 ? '6' : `${n} to 6`]), (v) => { a.recharge = [Number(v), 6]; }));
  if (how === 'day') row.append(ui.number(`${at}.uses.n`, 'Times a day', a.uses?.n, (v) => { a.uses.n = v; }, HOMEBREW_RANGES['uses.n']));
  return row;
}
function aim(a, at, ui) {
  const t = plain(a.target) ? a.target : {}, kind = ['self', 'creature', 'area'].find((k) => k in t) ?? 'kept', row = el('div', 'sb-grid'), out = [row];
  const opts = [['creature', 'Creatures'], ['area', 'An area'], ['self', 'Itself']]; if (kind === 'kept') opts.push(['kept', 'As it is in the pack']);
  row.append(ui.select(`${at}.target`, 'It affects', kind, opts, (v) => {
    if (v === 'kept') return;
    a.target = v === 'self' ? { self: true } : v === 'creature' ? { creature: { count: 1, reach: 5 } } : { area: { shape: 'cone', size: 15 } };
  }, true));
  const top = holder(t);
  if (kind === 'creature') {
    const c = t.creature, put = (k) => (v) => { if (v === null) delete c[k]; else c[k] = v; };
    // A range is two numbers. Each box writes its own and no other (the other is not redrawn, so nothing may be put there unseen); one left empty is a hole the
    // linter's sentences name (`rangeHoles`), and both emptied takes the range away.
    const band = (i) => (v) => {
      const now = [c.range?.[0] ?? null, c.range?.[1] ?? null]; now[i] = v;
      if (now[0] === null && now[1] === null) delete c.range; else c.range = now;
    };
    row.append(ui.number(`${at}.target.creature.count`, 'How many', c.count ?? 1, put('count'), HOMEBREW_RANGES['creature.count']),
      ui.number(`${at}.target.creature.reach`, 'Reach in feet (melee)', c.reach, put('reach'), HOMEBREW_RANGES['creature.reach'], 5),
      ui.number(`${at}.target.creature.range.0`, 'Range in feet (shot or thrown)', c.range?.[0], band(0), HOMEBREW_RANGES['creature.range'], 5),
      ui.number(`${at}.target.creature.range.1`, 'Long range in feet', c.range?.[1], band(1), HOMEBREW_RANGES['creature.range'], 5));
    // Kinds of creature, the dead and "that you can see" are a spell's: no creature's action is held to them. One a pack wrote still has its control, to be taken out.
    out.push(...fieldsOf(ui.ctx, under(top, 'creature', true), 'creature', `${at}.target.creature`, ['count', 'reach', 'range', ...['types', 'dead', 'see'].filter((k) => c[k] === undefined)]));
  }
  if (kind === 'area') {
    const r = t.area;
    row.append(ui.select(`${at}.target.area.shape`, 'Shape', r.shape, AREA_SHAPES.map((x) => [x, SHAPE[x] ?? cap(x)]), (v) => { r.shape = v; if (v !== 'line') delete r.width; if (v !== 'sphere' && v !== 'cylinder') delete r.range; }, true),
      ui.number(`${at}.target.area.size`, r.shape === 'cone' || r.shape === 'line' ? 'Length in feet' : r.shape === 'cube' ? 'Side in feet' : 'Radius in feet', r.size, (v) => { r.size = v; }, HOMEBREW_RANGES['area.size'], 5));
    out.push(...fieldsOf(ui.ctx, under(top, 'area', true), 'area', `${at}.target.area`, ['shape', 'size']));
  }
  return out;
}

// The attacks of a Multiattack: how many of what; more than one tick is "any of these". `or` holds whole other choices.
function multi(e, a, at, ui) {
  const lists = listsOf(a.multiattack), out = [];
  const acts = arr(e.actions).filter((x) => x !== a && x.multiattack === undefined);
  lists.forEach((list, li) => {
    if (lists.length > 1) out.push(el('h4', '', li ? 'Or instead' : 'Either'));
    list.forEach((x, j) => {
      const ids = Array.isArray(x.action) ? x.action : [x.action].filter(Boolean), here = `${at}.multiattack.${li}.${j}`, box = el('div', 'sb-checks'), row = el('div', 'sb-branch');
      const offer = acts.filter((o) => eligible(o) || ids.includes(o.id));
      for (const o of offer) {
        box.append(ui.check(o.name || 'An action not named yet', ids.includes(o.id), (on) => {
          const had = Array.isArray(x.action) ? x.action : [x.action].filter(Boolean), next = offer.map((y) => y.id).filter((id) => (id === o.id ? on : had.includes(id)));
          x.action = next.length === 1 ? next[0] : next.length ? next : '';
        }, true));
      }
      row.append(ui.number(`${here}.times`, 'How many attacks', x.times, (v) => { x.times = v; }, HOMEBREW_RANGES['multiattack.times']),
        offer.length ? ui.group(ids.length > 1 ? 'With any of these' : 'With', box) : el('p', 'note', 'Add an attack first. A Bonus Action, or one that recharges or has uses, cannot be part of a Multiattack.'),
        button('Remove these attacks', () => {
          list.splice(j, 1);
          if (!list.length && lists.length > 1) { lists.splice(li, 1); a.multiattack = lists.length > 1 ? { or: lists } : lists[0]; }
          ui.changed(); ui.redraw();
        }, 'sb-small'));
      out.push(row);
    });
    // A choice emptied by taking its actions away would have no row to remove it by.
    if (!list.length && lists.length > 1) out.push(button('Remove this choice', () => { lists.splice(li, 1); a.multiattack = lists.length > 1 ? { or: lists } : lists[0]; ui.changed(); ui.redraw(); }, 'sb-small'));
    out.push(button('Add more attacks', () => { list.push({ action: acts.find(eligible)?.id ?? '', times: 1 }); ui.changed(); ui.redraw(); }, 'sb-small'));
  });
  out.push(button('Add another choice (this or that)', () => { a.multiattack = { or: [...listsOf(a.multiattack), [{ action: acts.find(eligible)?.id ?? '', times: 1 }]] }; ui.changed(); ui.redraw(); }, 'sb-small'),
    spot(ui, `${at}.multiattack`, 'The attacks'));
  return out;
}

function actionCard(e, a, i, ui) {
  const at = `actions[${i}]`, multiple = a.multiattack !== undefined;
  const kids = [ui.text(`${at}.name`, 'Name of the action', a.name, (v) => rename(e, e.actions, a, v, 'action'), multiple ? 'Multiattack' : 'Bite'),
    ui.text(`${at}.text`, 'What it does', a.text, (v) => { a.text = v; }, 'In your own words', 'textarea')];
  if (multiple) kids.push(...multi(e, a, at, ui));
  else {
    const time = el('div', 'sb-grid');
    time.append(ui.select(`${at}.time`, 'It takes', a.time ?? 'action', ACTION_TIMES.filter((t) => t === 'action' || t === 'bonus').map((t) => [t, t === 'bonus' ? 'A Bonus Action' : 'An action']), (v) => { if (v === 'bonus') a.time = v; else delete a.time; }));
    kids.push(time, often(a, at, ui), ...aim(a, at, ui), el('h4', '', 'What happens'),
      ui.steps({ duration: 'instant' }, a.effects, `${at}.effects`, a.name || `Action ${i + 1}`, ['attack', 'save', 'damage', 'condition', 'heal', 'manual'], { to: () => (a.effects ??= []) }));
  }
  const acts = [];
  if (i > 0) acts.push(button('Move up', () => { e.actions.splice(i - 1, 2, a, e.actions[i - 1]); ui.changed(); ui.redraw(); }, 'sb-up'));
  acts.push(button('Remove', () => { e.actions.splice(i, 1); relabel(e, a.id, null); ui.changed(); ui.redraw(); }, 'sb-remove'));
  return card(a, at, `${multiple ? 'Multiattack' : 'Action'}: ${a.name || 'not named yet'}`, ui, kids, acts);
}
function actions(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Actions'), ...arr(e.actions).map((a, i) => actionCard(e, a, i, ui)));
  const add = el('select', 'sb-add'); add.setAttribute('aria-label', 'Add an action'); add.dataset.add = 'actions';
  add.append(Object.assign(el('option', '', '+ Add an action\u2026'), { value: '' }), ...ADD_ACTIONS.map(([v, w]) => Object.assign(el('option', '', w), { value: v })));
  add.onchange = () => { if (!add.value) return; (e.actions ??= []).push(newAction(add.value, e.actions)); ui.changed(); ui.redraw(); };
  s.append(spot(ui, 'actions', 'Actions'), add);
  return s;
}

// Legendary actions and the fields a DM seldom needs, from the shapes. An option's id is made from its name when it is saved, so it has no box.
function rest(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Boss and more'));
  options(e).forEach((o, i) => ui.fields.set(`legendary.actions.options[${i}].id`, { label: 'Id', err: el('p'), input: null }));
  s.append(control(ui.ctx, 'legendary', holder(e), 'legendary', monsterShapes().monsters.fields.legendary, 'monsters'));
  const drawn = ['id', 'name', 'source', 'tier', 'checked', 'text', 'size', 'type', 'cr', 'xp', 'pb', 'ac', 'hp', 'initiative', 'speed', 'abilities', 'saves', 'skills', 'senses',
    'resist', 'vulnerable', 'immune', 'conditionImmune', 'traits', 'actions', 'legendary', 'mount'];
  s.append(...fieldsOf(ui.ctx, holder(e), 'monsters', '', drawn));
  return s;
}

export function monsterSections(e, ui) {
  return [...(ui.fresh ? [copying(e, ui)] : []), basics(e, ui), body(e, ui), defences(e, ui), traits(e, ui), actions(e, ui), rest(e, ui)];
}

// What homebrew.js is told (`initHomebrew({ monster })`).
export const monsterForm = Object.freeze({
  kind: 'monsters', id: 'mb', openerId: 'mb-open', noun: 'monster', a: 'a monster', Noun: 'Monster', title: 'Monster builder',
  blank: blankMonster, finish: finishMonster, problems: monsterProblems, read: readDraft, sections: monsterSections,
  get shapes() { return monsterShapes(); }, plain: PLAIN, words: Object.freeze({}), saved: savedWords,
  creature: true, blankStep: monsterStep, endsWords: ENDS_WORDS,
});
