// The one list of spells on a sheet (docs/specs/spells-on-the-sheet.md, SS3): which rows it has, what stands in each box, what a tap does, and the words. Pure but for `spellList`,
// which draws it with the page pieces it is given, and `sheetSpells`, the character's sheet in play (SS4). It decides no rule: whether a spell may be given up or taken is asked of the engine's `spellChanges` on the sheet as it would be
// after the tap, a book's room is `bookRoom`, and the level in a box is the one `keepSpellLevels` will record.
//   ctx     { before, moment, used? }: the sheet the sitting began with (null for a new character) and the moment: 'new', 'level', 'long', 'short', 'correct' or 'other' (nothing changes)
//   sheet   the sheet as it stands in the sitting. A spell given up is one that `before` has and `sheet` has not: nothing else is kept, so a tap is a new sheet and no more.
import { CONTENT } from './shared/content/index.js';
import { el } from './pickui.js';
import { initSpellCards, markSpell, openSpellCard } from './spellcard.js';
import { bookRoom, classesOf, copyCost, copyProblem, featuresOf, keepSpellLevels, levelOf, speciesFeatures, spellChanges, spellDiff, spellWindow, subclassOf } from './shared/derive.js';
import { formatCoins, purseCp } from './shared/market.js';

const nice = (id) => String(id).split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const spellOf = (id) => (Object.hasOwn(CONTENT.spells, id) ? CONTENT.spells[id] : null);
const cname = (id) => CONTENT.classes[id]?.name ?? nice(id);
const list = (v) => (v === undefined || v === null ? [] : [v].flat());
const byName = (a, b) => a.level - b.level || a.name.localeCompare(b.name);
export const LEGEND = 'The number in a box is the level you chose the spell at. Tap ⓘ to read a spell.';

// ---------- where a sheet's chosen spells come from ----------
// Each class that casts, as the build sheet and `validate` count it: { i, c, cast, level, lists, top, cantrips, prepared }.
export function castersOf(sheet) {
  const feats = featuresOf(sheet);
  return classesOf(sheet).filter((k) => k.c?.casting).map((k) => {
    const cast = k.c.casting, own = feats.filter((x) => x.cls.i === k.i).map((x) => x.f.grants).filter(Boolean);
    return { i: k.i, k, c: k.c, cast, level: k.level, lists: new Set([k.c.id, ...own.flatMap((g) => g.spellLists ?? [])]), top: cast.kind === 'pact' ? cast.slotLevel[k.level - 1] : cast.slots[k.level - 1].length,
      cantrips: cast.cantrips[k.level - 1] + own.reduce((n, g) => n + (g.cantrips ?? 0), 0), prepared: cast.prepared[k.level - 1] };
  });
}
// Every source: { key, kind, name, tag, cap(level of the spell) , offers(spell), ... }. `key` is the one `spellDiff` gives the list.
function sourcesOf(sheet) {
  const out = castersOf(sheet).map((q) => ({ ...q, key: `class:${q.c.id}`, kind: 'class', name: q.c.name, tag: q.c.name, room: bookRoom(q.k),
    offers: (s) => s.level <= q.top && s.classes.some((c) => q.lists.has(c)), cap: (lv) => (lv === 0 ? q.cantrips : q.prepared) }));
  for (const x of Array.isArray(sheet.feats) ? sheet.feats : []) {
    const def = CONTENT.feats[x?.id], p = def?.spellPick;
    if (!p) continue;
    const from = x.list ? ` (${cname(x.list)})` : '';
    out.push({ key: `feat:${x.at}:${x.id}`, kind: 'feat', at: x.at, name: `${def.name}${from}`, short: def.name, tag: [def.name, x.list && cname(x.list), x.ability?.toUpperCase()].filter(Boolean).join(' · '), list: x.list,
      offers: (s) => !!x.list && s.level <= 1 && s.classes.includes(x.list), cap: (lv) => (lv === 0 ? p.cantrips : p.level1) });
  }
  for (const y of speciesFeatures(sheet)) {
    const p = y.f.grants?.innate?.pick;
    if (!p || y.f.options) continue;
    out.push({ key: `species:${y.key}`, kind: 'species', pick: y.key, level: p.level, name: y.f.name, tag: [y.f.name, sheet.species.ability?.toUpperCase()].filter(Boolean).join(' · '), list: p.list, fallback: y.f.grants.innate.spells ?? [],
      offers: (s) => s.level === p.level && s.classes.includes(p.list), cap: (lv) => (lv === p.level ? p.n : 0) });
  }
  return out;
}
// The part of a sheet that holds a source's spells.
const holder = (sheet, src) => (src.kind === 'class' ? (Array.isArray(sheet.classes) ? sheet.classes.find((k) => `class:${k.class}` === src.key) : `class:${sheet.class}` === src.key ? sheet : null)
  : src.kind === 'feat' ? (sheet.feats ?? []).find((x) => `feat:${x.at}:${x.id}` === src.key) : sheet.species);
// `loose`: a species pick not made yet is not read as the one it has until it is. An empty list is a pick given up in this sitting.
const idsOf = (sheet, src, loose = false) => { const h = sheet && holder(sheet, src); return !h ? [] : src.kind !== 'species' ? list(h.spells) : h.spells?.[src.pick] !== undefined ? list(h.spells[src.pick]) : loose ? [] : src.fallback; };
const isCantrip = (id) => spellOf(id)?.level === 0;
const partIds = (ids, cantrip) => ids.filter((id) => isCantrip(id) === cantrip);
// A Wizard's book; one from before books were kept is read as holding the prepared spells (as the engine reads it).
const bookOf = (sheet, src) => { const h = sheet && holder(sheet, src); return !h ? [] : Array.isArray(h.book) ? h.book : partIds(list(h.spells), false).map((id) => ({ id })); };

// A copy of the sheet with a source's spells (and book) set. The spells it began with keep their order, so putting one back leaves the sheet as it was.
function withIds(ctx, sheet, src, ids, book) {
  const out = structuredClone(sheet), h = holder(out, src), old = idsOf(ctx.before, src), sorted = [...old.filter((id) => ids.includes(id)), ...ids.filter((id) => !old.includes(id))];
  if (src.kind === 'species') { const spells = { ...h.spells }; if (sorted.length) spells[src.pick] = src.cap(src.level) === 1 ? sorted[0] : sorted; else delete spells[src.pick]; if (!sorted.length && !['new', 'correct'].includes(ctx.moment)) spells[src.pick] = [];       // with nothing written the one it has by itself would be read again, and its place would stay full
    if (Object.keys(spells).length) h.spells = spells; else delete h.spells; }
  else if (sorted.length) h.spells = sorted; else delete h.spells;
  if (h.spellsAt) { const own = src.kind === 'species' ? null : new Set(sorted); if (own) h.spellsAt = Object.fromEntries(Object.entries(h.spellsAt).filter(([id]) => own.has(id))); if (!Object.keys(h.spellsAt).length) delete h.spellsAt; }
  if (book) { const was = bookOf(ctx.before, src).map((x) => x.id); h.book = [...was.map((id) => book.find((x) => x.id === id)).filter(Boolean), ...book.filter((x) => !was.includes(x.id))]; }
  return out;
}
// The spells a class always has prepared, by the engine's own reading: what it would free from a list that held every spell.
function alwaysOf(sheet, src) {
  const none = structuredClone(sheet), all = structuredClone(sheet);
  delete holder(none, src).spells; holder(all, src).spells = Object.keys(CONTENT.spells);
  return new Set(spellDiff(all, none).find((d) => d.key === src.key)?.freed ?? []);
}

// ---------- the sheet as it will be kept ----------
const bare = (sheet) => { const x = structuredClone(sheet); for (const h of [x, ...(x.classes ?? []), ...(x.feats ?? [])]) { delete h.spells; delete h.spellsAt; delete h.book; } delete x.species; return x; };
// What Save sends: the levels each spell was chosen at and the book, as the engine writes them, and no place spent on a spell the class always has prepared.
export function settle(ctx, sheet) {
  if (ctx.moment === 'new') {
    let s = sheet;
    for (const src of sourcesOf(sheet)) if (src.kind === 'class') { const a = alwaysOf(sheet, src), ids = idsOf(s, src); if (ids.some((id) => a.has(id))) s = withIds(ctx, s, src, ids.filter((id) => !a.has(id))); }
    return keepSpellLevels(bare(s), s, 'level');
  }
  if (ctx.moment !== 'correct' && ctx.moment !== 'other') return keepSpellLevels(ctx.before, sheet, ctx.moment);
  // A correction that did not touch the book sends none: the engine then keeps the one there was, and cuts it to a lowered level.
  const out = structuredClone(sheet);
  for (const src of sourcesOf(sheet)) if (src.room) { const h = holder(out, src), was = holder(ctx.before, src); if (was && JSON.stringify(h.book) === JSON.stringify(was.book)) delete h.book; }
  return keepSpellLevels(ctx.before, out, 'correct');
}

// ---------- what may change now, asked of the engine ----------
const wrongs = (ctx, sheet) => (ctx.moment === 'other' ? 1 : !ctx.before ? 0 : spellChanges(ctx.before, sheet, ctx.moment, ctx.used).length);
const refused = (ctx, now, next) => { if (ctx.moment === 'other') return true; const n = wrongs(ctx, next); return n > 0 && n >= wrongs(ctx, now); };
// How many of a class's cantrips or prepared spells it may replace at a moment (0, 1 or Infinity), tried on a sheet of that class alone.
const tried = new Map();
export function mayChange(cls, level, part, moment) {
  const key = `${cls}:${level >= 5}:${part}:${moment}`;
  if (tried.has(key)) return tried.get(key);
  const to = Math.max(2, level), ids = Object.values(CONTENT.spells).filter((s) => (s.level === 0) === (part === 'cantrip')).slice(0, 3).map((s) => s.id);
  const was = { class: cls, level: moment === 'level' ? to - 1 : to, spells: ids }, ok = (n) => spellChanges(was, { class: cls, level: to, spells: ids.slice(n) }, moment).length === 0;
  const n = ok(2) ? Infinity : ok(1) ? 1 : 0;
  tried.set(key, n); return n;
}
// When a source's spells may change, in the spec's words (Decision 2's table).
export function whenWords(src, cantrip) {
  if (src.kind === 'feat') return `One of ${src.short}'s spells can change when you gain a level.`;
  if (src.kind === 'species') return speciesSwaps(src.whole) ? 'This cantrip can change after a Long Rest.' : `The spell picked for ${src.name} stays.`;
  const part = cantrip ? 'cantrip' : 'prepared', may = (m) => mayChange(src.c.id, src.level, part, m), one = cantrip ? `One ${src.name} cantrip` : 'One spell';
  if (may('level')) return `${one} can change when you gain a ${src.name} level.`;
  if (may('long') === Infinity) return `Prepared spells change after a Long Rest${src.room ? ', from your spellbook' : ''}${may('short') ? '; one after a Short Rest' : ''}.`;
  return `${one} can change after a Long Rest.`;
}
// Whether a species' picked cantrip may be replaced after a Long Rest, asked of the engine.
const speciesSwaps = (species) => !!spellWindow({ class: 'fighter', level: 1, species: species ?? {} }, 'long');
// Whether a source's cantrips (or its other spells) may be chosen at all at this moment: only then are the others of its list offered, and only then is a free place one to fill.
function opens(ctx, src, cantrip) {
  if (ctx.moment === 'other') return false;
  if (!['long', 'short'].includes(ctx.moment)) return ctx.moment !== 'level' || src.kind !== 'species';
  if (src.kind === 'class') return mayChange(src.c.id, src.level, cantrip ? 'cantrip' : 'prepared', ctx.moment) > 0;
  return src.kind === 'species' && ctx.moment === 'long' && speciesSwaps(src.whole);
}
// A species' pick outside its moment: the engine reads one given up as the one the species has by itself, so it has nothing to refuse, and it is said here.
const stays = (ctx, src) => src.kind === 'species' && !opens(ctx, src, true);
const bookFits = (src, book, id) => {
  const own = book.filter((x) => !x.copied).map((x) => x.id).concat(id), other = own.filter((x) => spellOf(x)?.school !== src.room.school);
  return own.length <= src.room.own + src.room.free && other.length <= src.room.own;
};

// ---------- the list ----------
// { level, moment, groups, open, need, parts }. A group: { id, title, count, cap, star?, hint, levels, rows }; a row: { id, name, tag, level, box, at, why, sub, star?, dim, label }.
//   box  'empty' | 'old' (chosen before this sitting) | 'new' (in it) | 'gone' (given up in it) | 'always' (no box: a feature gives it);  at  what stands in the box ('–': before levels were kept)
//   why  '' when a tap may change the row, else why it may not;  star  a book row's second mark: { on, can }
// Rows are every spell the sources offer and every one the sitting began with, by spell level, then name: nothing in the order reads what is chosen, so no tap moves a row.
export function spellModel(ctx, sheet) {
  const kept = settle(ctx, sheet), level = levelOf(sheet), srcs = sourcesOf(kept), choosing = ['new', 'level', 'correct'].includes(ctx.moment);
  const loose = ctx.moment === 'new' || ctx.moment === 'correct';
  for (const src of srcs) {
    Object.assign(src, { whole: kept.species, ids: idsOf(kept, src, loose), was: ctx.moment === 'new' ? [] : idsOf(ctx.before, src, loose), at: holder(kept, src)?.spellsAt ?? {}, always: src.kind === 'class' ? alwaysOf(kept, src) : new Set() });
    if (src.room) { src.book = bookOf(kept, src); src.bookWas = ctx.moment === 'new' ? [] : bookOf(ctx.before, src).map((x) => x.id); }
  }
  // Whether an earlier choice may be given up now: the same for every one of a source's part, so it is asked once.
  const asked = new Map(), locked = (src, id, star) => {
    const part = star ? 'star' : src.room && !isCantrip(id) ? 'book' : src.kind === 'class' ? isCantrip(id) : 'all', key = `${src.key}:${part}`;
    if (!asked.has(key)) asked.set(key, stays(ctx, src) || refused(ctx, sheet, drop(ctx, sheet, src, id, star)) ? lockWords(ctx, sheet, src, id, star) : '');
    return asked.get(key);
  };
  const groups = [], all = Object.values(CONTENT.spells);
  const group = (g, members, fits) => {
    const cantrip = g.id === 'cantrips', holdIds = (src) => (g.book ? src.book.map((x) => x.id) : src.ids), wasIds = (src) => (g.book ? src.bookWas : src.was);
    const ids = new Set();
    for (const src of members) {
      if (opens(ctx, src, cantrip) && (choosing || cantrip || !src.room)) for (const s of all) if (fits(s) && src.offers(s) && !src.always.has(s.id)) ids.add(s.id);
      const prepared = g.book && ctx.moment === 'other';
      for (const id of prepared ? src.ids : [...holdIds(src), ...wasIds(src)]) { const s = spellOf(id); if (s ? fits(s) && !(src.always.has(id) && !src.ids.includes(id)) : src.kind === 'class' && !cantrip) ids.add(id); }
    }
    g.rows = [...ids].map((id) => spellOf(id) ?? { id, name: `${id}: not loaded at this table`, level: 99, classes: [] }).sort(byName).map((s) => {
      const by = members.filter((src) => src.offers(s) || holdIds(src).includes(s.id) || wasIds(src).includes(s.id)), src = by.find((x) => holdIds(x).includes(s.id)), left = src ? null : by.find((x) => wasIds(x).includes(s.id));
      const old = !!src && wasIds(src).includes(s.id), at = !src ? '' : g.book ? src.book.find((x) => x.id === s.id)?.at : src.at[s.id], other = src || left ? null : srcs.find((x) => !members.includes(x) && (x.ids.includes(s.id) || x.book?.some((y) => y.id === s.id)));
      const box = src ? (old ? 'old' : 'new') : left ? 'gone' : 'empty', tags = by.filter((x) => holdIds(x).includes(s.id)).map((x) => x.tag).join(', ');
      const feat = by.length === 1 && by[0].kind !== 'class' ? by[0] : null;
      const row = { id: s.id, group: g.id, name: s.name, level: s.level, tag: s.level === 99 ? '' : s.level ? `(lvl ${s.level})` : '(cantrip)', box, at: src ? String(at ?? '–') : '', dim: !!other,
        why: ctx.moment === 'other' ? 'Nothing can change now.' : old ? locked(src, s.id, false) : other ? `Already chosen under ${other.name}.` : '',
        sub: left ? 'giving this up · tap to keep' : other ? `already chosen under ${other.name}` : cantrip ? (src ? tags : feat ? `${cname(feat.list)} list · ${feat.short ?? feat.name}` : '') : src?.book?.find((x) => x.id === s.id)?.copied ? 'copied into the book' : '' };
      if (g.book) { const on = members[0].ids.includes(s.id); row.star = { on, isNew: on && !members[0].was.includes(s.id), can: !!src, gone: !on && !!src && members[0].was.includes(s.id) }; }
      row.label = `${s.name}, ${s.level ? `level ${s.level} spell` : 'cantrip'}${src && cantrip ? `, ${tags}` : ''}, ${!src ? (left ? 'being given up' : 'not chosen') : at === undefined ? 'chosen before levels were kept' : old ? `chosen at level ${at}` : `chosen now at level ${at}`}`;
      return row;
    });
    if (g.rows.length || (choosing && g.cap)) groups.push(g);
  };
  const casting = srcs.filter((s) => s.cap(0) > 0 || partIds(s.ids, true).length), sum = (l, f) => l.reduce((n, x) => n + f(x), 0), many = srcs.filter((s) => s.kind === 'class').length > 1;
  if (casting.length) group({ id: 'cantrips', title: 'Cantrips', members: casting, count: sum(casting, (s) => partIds(s.ids, true).length), cap: sum(casting, (s) => s.cap(0)), hint: hintOf(ctx, casting, true), levels: false }, casting, (s) => s.level === 0);
  for (const src of srcs.filter((s) => s.kind !== 'class' && (s.kind === 'feat' ? s.cap(1) > 0 : s.level > 0))) {
    const lv = src.kind === 'feat' ? 1 : src.level;
    group({ id: src.key, title: `Level ${lv} spell · ${src.name}`, members: [src], count: partIds(src.ids, false).length, cap: src.cap(lv), hint: hintOf(ctx, [src], false), levels: false }, [src], (s) => s.level === lv);
  }
  for (const src of srcs.filter((s) => s.kind === 'class')) {
    const have = partIds(src.ids, false).length, book = !!src.room, only = book && ctx.moment === 'other';
    if (!src.prepared && !have) continue;
    group({ id: src.key, title: `${book && !only ? 'Spellbook' : 'Prepared spells'}${many ? ` · ${src.name}` : ''}`, members: [src], book, count: book ? src.book.length : have, cap: book ? Math.max(src.room.own + src.room.free + src.book.filter((x) => x.copied).length, 0) : src.prepared,
      star: book ? { count: have, cap: src.prepared } : null, hint: hintOf(ctx, [src], false), levels: true }, [src], (s) => s.level > 0);
  }
  const gifts = giftsOf(kept, srcs);
  if (gifts.length) groups.push({ id: 'always', title: 'Always prepared', members: [], count: gifts.length, cap: 0, hint: '', levels: false, fixed: true, rows: gifts });
  const left = (g) => Math.max(0, g.cap - g.count), open = { cantrip: 0, feat: 0, book: 0, prepare: 0 };
  // Each source has its own count: a cantrip place of the feat is not one of the class's.
  for (const g of groups) if (!g.fixed) {
    if (g.id === 'cantrips') open.cantrip += sum(g.members, (s) => !opens(ctx, s, true) ? 0 : Math.max(0, s.cap(0) - partIds(s.ids, true).length));
    else if (!opens(ctx, g.members[0], false)) continue;
    else if (g.members[0].kind !== 'class') open.feat += left(g);
    else if (g.book) { if (choosing) open.book += left(g); open.prepare += Math.max(0, (choosing ? g.star.cap : Math.min(g.star.cap, g.count)) - g.star.count); } else open.prepare += left(g);       // a rest adds nothing to a book
  }
  const need = ctx.moment === 'other' ? 0 : open.cantrip + open.feat + open.book + open.prepare;
  const parts = [open.cantrip && `${open.cantrip} cantrip${open.cantrip === 1 ? '' : 's'}`, open.feat && `${open.feat} ${srcs.some((s) => s.kind === 'feat') ? 'Initiate' : 'species'}`, open.book && `${open.book} book`, open.prepare && `${open.prepare} to prepare`].filter(Boolean).join(' · ');
  return { moment: ctx.moment, level, groups, open, need, sources: srcs, top: ctx.moment === 'other' ? 'Nothing to choose now' : need ? `Choose ${need} more` : 'All chosen', parts: ctx.moment === 'other' ? '' : parts };
}
// The rows of what features give: a domain's spells, a species' own. No box: there is nothing to choose.
function giftsOf(sheet, srcs) {
  const out = new Map(), add = (id, from) => { const s = spellOf(id); if (s && !out.has(id)) out.set(id, { id, group: 'always', name: s.name, level: s.level, tag: s.level ? `(lvl ${s.level})` : '(cantrip)', box: 'always', at: '', why: '', sub: from, dim: false, label: `${s.name}, always prepared, ${from}` }); };
  for (const src of srcs) if (src.kind === 'class') {
    const sub = subclassOf(src.k), levels = Object.entries(sub?.spells ?? {}).filter(([l]) => +l <= src.level), feats = featuresOf(sheet).filter((x) => x.cls.i === src.i);
    for (const id of src.always) { const at = levels.find(([, ids]) => ids.includes(id)), f = feats.find((x) => x.f.grants?.spells?.includes(id)); add(id, at ? `${sub.name} · from level ${at[0]}` : f ? `${f.f.name} · from level ${f.f.level}` : src.name); }
  }
  for (const y of speciesFeatures(sheet)) if (y.f.grants?.innate && !y.f.grants.innate.pick) for (const id of y.f.grants.innate.spells ?? []) add(id, `${y.f.name}${sheet.species.ability ? ` · ${sheet.species.ability.toUpperCase()}` : ''}`);
  return [...out.values()].sort(byName);
}
function hintOf(ctx, members, cantrip) {
  const words = members.map((s) => whenWords(s, cantrip)).join(' ');
  if (cantrip) {
    const who = members.map((s) => `${s.name} ${s.cap(0)}`), from = members.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}; the source is under each name. ` : '';
    return ctx.moment === 'new' ? from.trim() : `${from}${words}`;
  }
  const s = members[0];
  if (s.kind === 'feat') return `${s.list ? 'Always prepared, with one free casting per Long Rest.' : 'Choose its spell list under Feats first.'}${ctx.moment === 'new' ? '' : ` ${words}`}`;
  if (s.room && (ctx.moment === 'new' || ctx.moment === 'correct')) return 'The box puts a spell in your book; tap ★ to prepare a spell from it.';
  if (s.room && ctx.moment === 'level') return `New spells join the book at each ${s.name} level; tap ★ to prepare one from it. ${words}`;
  return ctx.moment === 'new' ? '' : words;
}

// ---------- a tap ----------
function drop(ctx, sheet, src, id, star) {
  const ids = idsOf(sheet, src), rest = ids.filter((x) => x !== id);
  return withIds(ctx, sheet, src, rest, src.room && !isCantrip(id) && !star ? bookOf(sheet, src).filter((x) => x.id !== id) : undefined);
}
// Why an earlier choice stays: its swap is used already, or this is not the moment.
function lockWords(ctx, sheet, src, id, star) {
  if (src.room && !star && !isCantrip(id)) return `The spellbook only grows. ${whenWords(src, false)}`;
  if (ctx.moment !== 'other' && !stays(ctx, src)) {
    const whole = withIds(ctx, sheet, src, idsOf(ctx.before, src));
    if (!refused(ctx, whole, drop(ctx, whole, src, id, star))) return 'That swap is used. Put the other one back to swap this one.';
  }
  return whenWords(src, isCantrip(id));
}
// A tap on a row's box (or its star): { sheet } as it is after it, with `say` for the status line; or only `say`, and nothing changed.
export function tapSpell(ctx, sheet, group, id, star = false) {
  const M = spellModel(ctx, sheet), g = M.groups.find((x) => x.id === group), r = g?.rows.find((x) => x.id === id);
  if (!r || g.fixed) return { say: 'A feature gives this spell: it is always prepared and does not count.' };
  const cantrip = isCantrip(id);
  if (ctx.moment === 'other') return { say: `Nothing can change now. ${g.members.map((s) => whenWords(s, cantrip)).join(' ')}` };
  if (star) {
    const src = g.members[0], on = r.star.on;
    if (!r.star.can) return { say: 'Prepare spells from your spellbook only.' };
    if (on) { const next = drop(ctx, sheet, src, id, true); return !r.star.isNew && refused(ctx, sheet, next) ? { say: lockWords(ctx, sheet, src, id, true) } : { sheet: next, say: '' }; }
    if (g.star.count >= g.star.cap) return { say: `Prepared: ${g.star.cap} of ${g.star.cap}. ${ctx.moment === 'level' ? whenWords(src, false) : 'Unprepare another first.'}` };
    return take(ctx, sheet, src, [...src.ids, id], src.book);
  }
  const holds = (s) => (g.book ? s.book.some((x) => x.id === id) : s.ids.includes(id)), had = (s) => (g.book ? s.bookWas : s.was).includes(id);
  const cur = g.members.find((s) => holds(s) && !had(s)) ?? g.members.find(holds);
  if (cur) {
    const next = drop(ctx, sheet, cur, id, false);
    if (!had(cur)) return { sheet: next, say: '' };
    return stays(ctx, cur) || refused(ctx, sheet, next) ? { say: lockWords(ctx, sheet, cur, id, false) } : { sheet: next, say: ctx.moment === 'correct' ? '' : 'Given up. Choose another of the same kind to replace it, or tap it again to keep it.' };
  }
  if (r.dim) return { say: r.why };
  const room = (s) => (g.book ? bookFits(s, s.book, id) : partIds(s.ids, cantrip).length < s.cap(spellOf(id)?.level ?? 1)), giver = g.members.find(had), offer = g.members.filter((s) => s === giver || s.offers(spellOf(id) ?? { level: 99, classes: [] }));
  const src = giver ? (room(giver) ? giver : null) : offer.find(room);
  if (!src) {
    if (giver) return { say: `${giver.name} is full. Take the new one back first.` };
    const s = offer[0] ?? g.members[0], n = g.book ? g.cap : s.cap(cantrip ? 0 : spellOf(id)?.level ?? 1);
    if (g.book && s.book.filter((x) => !x.copied).length < s.room.own + s.room.free) return { say: `The places left in the book are for ${nice(s.room.school)} spells.` };
    const swap = s.was.some((x) => isCantrip(x) === cantrip && s.ids.includes(x)) && !g.book && !refused(ctx, sheet, drop(ctx, sheet, s, s.was.find((x) => isCantrip(x) === cantrip && s.ids.includes(x)), false));
    return { say: `Full: ${n} of ${n}. ${ctx.moment === 'new' || ctx.moment === 'correct' ? 'Take one back to choose another.' : swap ? 'Tap one you chose earlier to give it up.' : whenWords(s, cantrip)}` };
  }
  return g.book ? take(ctx, sheet, src, idsOf(sheet, src), [...bookOf(sheet, src), (bookOf(ctx.before, src).find((x) => x.id === id) ?? { id })]) : take(ctx, sheet, src, [...src.ids, id]);
}
const take = (ctx, sheet, src, ids, book) => { const next = withIds(ctx, sheet, src, ids, book); return refused(ctx, sheet, next) ? { say: whenWords(src, false) } : { sheet: next, say: '' }; };

// The next of the suggested spells that fits an open place: [group, id, star], or null. `picks(src)` is { cantrips, spells } in the order to try. A class with a book writes them in it and prepares from it.
function nextPick(M, picks) {
  for (const src of M.sources.filter((x) => x.kind === 'class')) {
    const p = picks(src), can = M.groups.find((g) => g.id === 'cantrips'), g = M.groups.find((x) => x.id === src.key), free = (r) => r && !r.dim && (r.box === 'empty' || r.box === 'gone');
    if (can && partIds(src.ids, true).length < src.cap(0)) for (const id of p.cantrips) if (free(can.rows.find((r) => r.id === id))) return ['cantrips', id, false];
    if (g) for (const id of p.spells) {
      const r = g.rows.find((x) => x.id === id); if (!r) continue;
      if (g.book && r.star.can && !r.star.on && g.star.count < g.star.cap) return [g.id, id, true];
      if (free(r) && (g.book ? bookFits(src, src.book, id) : g.count < g.cap)) return [g.id, id, false];
    }
  }
  return null;
}
export const canTakePicks = (ctx, sheet, picks) => ctx.moment !== 'other' && !!nextPick(spellModel(ctx, sheet), picks);
// The suggested spells taken into every place that is open; nothing chosen is taken away.
export function takePicks(ctx, sheet, picks) {
  for (let n = 0; n < 80 && ctx.moment !== 'other'; n++) {
    const next = nextPick(spellModel(ctx, sheet), picks), r = next && tapSpell(ctx, sheet, ...next);
    if (!r?.sheet) break;
    sheet = r.sheet;
  }
  return sheet;
}

// ---------- drawing ----------
// Draws the list once; a tap then changes the box, the star, the counts and the words of the bar, and nothing else (Decision 7).
//   kit   { el, chip(spell) -> Node | null, info(row, id), mark(node, id) }: the page's pieces;  idOf(group, id): the row's element id;  head: nodes above the list;  pre: what its own ids begin with
//   still   a list only read (the sheet in play with no window open): no bar, and rows that are no buttons
//   model() -> the model now;  tap(group, id, star) -> { say } after it was done
export function spellList({ kit, model, tap, idOf, head = [], say = '', pre = 'qb', still = false }) {
  const M = model(), rows = [], heads = new Map(), refs = {};
  const bar = el('div', { class: 'sp-bar' }, refs.need = el('div', { class: 'need', id: `${pre}-spell-need`, role: 'status' }), refs.parts = el('div', { class: 'parts', id: `${pre}-spell-parts` }), refs.msg = el('div', { class: 'msg', id: `${pre}-spell-msg`, 'aria-live': 'polite', text: say || LEGEND }));
  const node = el('section', { class: `${pre}-spells sp-list${still ? ' still' : ''}`, id: `${pre}-spells` }, still ? null : bar, ...head);
  let timer = null;
  const tell = (t) => { clearTimeout(timer); refs.msg.textContent = t || LEGEND; if (t) timer = setTimeout(() => { refs.msg.textContent = LEGEND; }, 6000); };
  const press = (r, star) => { const out = tap(r.group, r.id, star); refresh(); tell(out?.say); };
  for (const g of M.groups) {
    const cnt = el('span', { class: 'cnt' }), stars = g.star ? el('span', { class: 'cnt' }) : null;
    heads.set(g.id, { cnt, stars });
    const sec = el('section', { class: 'sp-grp', id: `${pre === 'qb' ? 'sp' : pre}-g-${g.id.replace(/[^a-z0-9]+/gi, '-')}`, 'data-group': g.id }, el('h3', {}, el('span', { class: 'ttl', text: g.title }), cnt, stars));
    if (g.hint) sec.append(el('p', { class: 'rule', text: g.hint }));
    let box = sec, last = null;
    for (const r of g.rows) {
      if (g.levels && r.level !== last) { box = el('div', { class: 'sp-lv' }, el('p', { class: 'sp-lvl', text: r.level === 99 ? 'Not loaded' : `Level ${r.level}` })); sec.append(box); last = r.level; }
      const x = { r, num: el('span', { class: 'n' }), sub: el('span', { class: 'sub' }) }, spell = spellOf(r.id);
      const name = el('span', { class: 'nm' }, el('span', { class: 'nn', text: r.name }), el('span', { class: 'lt', text: r.tag ? ` ${r.tag}` : '' }), spell ? kit.chip(spell) : null);
      if (g.fixed) x.pick = el('div', { class: 'pick' }, el('span', { class: 'gift', 'aria-hidden': 'true' }), el('span', { class: 'txt' }, name, x.sub));
      else if (still) x.pick = el('div', { class: 'pick', role: 'group' }, x.box = el('span', { class: 'box', 'aria-hidden': 'true' }, x.num), el('span', { class: 'txt' }, name, x.sub));
      else x.pick = el('button', { type: 'button', role: 'checkbox', class: 'pick', id: idOf(g.id, r.id), onclick: () => press(r, false) }, x.box = el('span', { class: 'box' }, x.num), el('span', { class: 'txt' }, name, x.sub));
      if (r.star) x.star = still ? el('span', { class: 'star', role: 'img', 'aria-label': r.star.on ? 'Prepared' : 'Not prepared' }) : el('button', { type: 'button', class: 'star', id: `${idOf(g.id, r.id)}-star`, 'aria-label': `Prepare ${r.name}`, onclick: () => press(r, true) });
      const row = el('div', { class: 'sp-row', 'data-sprow': `${g.id}/${r.id}` }, x.pick, x.star);
      if (spell) { kit.mark(x.pick, r.id); row.append(kit.info(row, spell)); }
      box.append(row); rows.push(x);
    }
    node.append(sec);
  }
  const text = (n, t) => { if (n.textContent !== t) n.textContent = t; }, attr = (n, k, v) => { if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
  function refresh() {
    const now = model(), by = new Map(now.groups.flatMap((g) => g.rows.map((r) => [`${g.id}/${r.id}`, r])));
    for (const x of rows) {
      const r = by.get(`${x.r.group}/${x.r.id}`) ?? { ...x.r, box: 'empty', at: '', sub: '' };
      if (x.box) { x.box.className = `box ${r.box}`; text(x.num, r.at); if (!still) attr(x.pick, 'aria-checked', String(r.box === 'old' || r.box === 'new')); attr(x.pick, 'aria-label', r.label); }
      text(x.sub, r.sub); x.pick.classList.toggle('dim', r.dim);
      if (x.star && r.star) { text(x.star, r.star.on ? '★' : '☆'); if (!still) { attr(x.star, 'aria-pressed', String(r.star.on)); attr(x.star, 'aria-disabled', String(!r.star.can)); } }
    }
    for (const g of now.groups) {
      const h = heads.get(g.id); if (!h) continue;
      const put = (n, have, cap, pre = '') => { text(n, `${pre}${have} of ${cap}`); n.classList.toggle('full', have === cap); n.classList.toggle('over', have > cap); };
      if (g.fixed) text(h.cnt, 'do not count'); else if (g.book && now.moment === 'other') text(h.cnt, ''); else put(h.cnt, g.count, g.cap);
      if (h.stars) put(h.stars, g.star.count, g.star.cap, '★ ');
    }
    text(refs.need, now.top); refs.need.classList.toggle('done', !now.need); text(refs.parts, now.parts);
  }
  refresh();
  return { node, refresh, tell };
}

// ---------- copying a found spell into the spellbook (SS5; engine/characters.js, `respell` with `copy`) ----------
const COPY_CARD = 'Copy a spell';      // the engine's name for the to-do card a request makes
const hoursGold = (id) => { const c = copyCost(id); return `${c.minutes / 60} hours, ${c.gp} GP`; };
const tick = (id, text, checked, onchange) => el('label', { class: 'sp-tick' }, el('input', { type: 'checkbox', id, checked, onchange: (ev) => onchange(ev.target.checked) }), el('span', { text }));
const button = (id, text, onclick, cls = '') => el('button', { type: 'button', id, class: cls, text, onclick });
// #2336: what Allow uses and risks, said beside the buttons (the card's own words are folded under More). Read from the sheet the DM holds; '' with no scroll in question.
function scrollWords(e, spell) {
  const name = spellOf(spell)?.name ?? spell, held = (e.sheet.items ?? []).some((x) => x.item === 'spell-scroll' && x.spell === spell);
  if (!e.sheet.copying?.scroll) return held ? `${e.name} holds a Spell Scroll of ${name}, not ticked: no check is rolled and the scroll stays.` : '';
  return `Allow uses ${held ? `${e.name}'s` : 'a'} Spell Scroll of ${name}: an Arcana check against DC ${10 + copyCost(spell).level}. The scroll is destroyed either way, and a failed check copies nothing.${held ? '' : ` ${e.name}'s sheet carries none: destroy it yourself.`}`;
}
// The DM's two answers and the two waivers, for the sheet and for the to-do card.
function answers(e, spell, act, pre) {
  const waive = {}, send = (allow) => act({ type: 'respell', actor: e.id, copy: spell, allow, ...(allow ? waive : {}) });
  const risk = scrollWords(e, spell);
  return [...(risk ? [el('p', { class: 'sp-risk', id: `${pre}-scroll`, text: risk })] : []), el('div', { class: 'sp-answer' }, button(`${pre}-allow`, 'Allow', (ev) => { ev.stopPropagation(); send(true); }, 'primary'), button(`${pre}-refuse`, 'Refuse', (ev) => { ev.stopPropagation(); send(false); })),
    el('div', { class: 'sp-answer' }, tick(`${pre}-free`, 'Do not charge the gold', false, (v) => { waive.free = v; }), tick(`${pre}-notime`, 'Take no time', false, (v) => { waive.noTime = v; }))];
}
// The tray's card for a request gets Allow and Refuse (todo.js calls this each time it draws its cards).
export function copyCardButtons(mount, S, act) {
  for (const c of S?.todo?.cards ?? []) {
    const e = c.kind === 'manual' && c.name === COPY_CARD ? S.entities[c.actor] : null, spell = e?.sheet?.copying?.spell;
    const card = spell ? mount.querySelector(`.todo-card[data-n="${c.n}"]`) : null;
    if (!card || card.querySelector('.sp-copy')) continue;
    card.insertBefore(el('div', { class: 'sp-copy' }, ...answers(e, spell, act, `todo-copy-${c.n}`)), card.querySelector('.todo-foot'));
  }
}
// The engine's words for a copy a player asked for, once it is answered (#2299): allowed, refused or failed at the scroll check. Not a request taken back ("no longer asks"),
// not the asking, and not a copy nobody asked for. `asked` (entity id -> the spell that waited at the last update) is read and then brought up to date from `state`.
const COPY_ANSWERED = /^The DM refused: | copies .+ into the spellbook: | fails to copy /;
export function copyAnswers(asked, state, events, mine) {
  const waits = (id) => state?.entities?.[id]?.sheet?.copying?.spell;
  const out = (events ?? []).filter((ev) => ev.type === 'respell' && ev.after === 'copy' && asked.has(ev.id) && waits(ev.id) !== asked.get(ev.id) && COPY_ANSWERED.test(ev.text ?? '')).map((ev) => ev.text);
  asked.clear();
  for (const e of Object.values(state?.entities ?? {})) if (e.sheet?.copying && mine(e)) asked.set(e.id, e.sheet.copying.spell);
  return out;
}
// Under the list, for a Wizard: the request that waits, and "Copy a spell into the book". `ui` is kept while the page is drawn again.
//   o   { can, dm, fight }
export function copyBlock(e, o, ui, act) {
  if (!o.can || e.dead || !e.sheet || !classesOf(e.sheet).some((k) => k.c?.id === 'wizard')) return null;
  const node = el('div', { class: 'sp-copy', id: 'cs-copy' });
  const draw = () => {
    const w = e.sheet.copying, waits = w && spellOf(w.spell) ? w : null, out = [];
    if (waits) {
      const what = `${spellOf(waits.spell).name} (${hoursGold(waits.spell)}${waits.scroll ? ', from a Spell Scroll' : ''})`;
      out.push(el('p', { id: 'cs-copy-waits', role: 'status', text: o.dm ? `${e.name} asks to copy ${what}.` : `Waiting for the DM: copy ${what}.` }));
      out.push(...(o.dm ? answers(e, waits.spell, act, 'cs-copy') : [button('cs-copy-back', 'Take it back', () => act({ type: 'respell', actor: e.id, copy: null }))]));
    }
    out.push(el('button', { type: 'button', id: 'cs-copy-open', 'aria-expanded': String(!!ui.open), text: 'Copy a spell into the book', onclick: () => { ui.open = !ui.open; draw(); node.querySelector('#cs-copy-open').focus({ preventScroll: true }); } }));
    if (ui.open) {
      // #2302: the spells the Wizard holds a Spell Scroll of are marked and come first.
      const held = new Set((e.sheet.items ?? []).filter((x) => x.item === 'spell-scroll').map((x) => x.spell));
      const found = Object.values(CONTENT.spells).filter((s) => copyProblem(e.sheet, s.id) === null).sort((a, b) => held.has(b.id) - held.has(a.id) || byName(a, b));
      const id = found.some((s) => s.id === ui.spell) ? ui.spell : '';
      const scroll = ui.scroll ?? held.has(id);
      const short = !!id && !(o.dm && ui.free) && purseCp(e.coins) < copyCost(id).gp * 100;
      const why = o.fight ? 'Not in the middle of a fight.' : short ? `Not enough gold: ${e.name} has ${formatCoins(e.coins ?? {})}; this costs ${copyCost(id).gp} GP.` : '';
      const select = el('select', { id: 'cs-copy-spell', 'aria-label': 'The spell to copy', onchange: () => { ui.spell = select.value; delete ui.scroll; draw(); node.querySelector('#cs-copy-spell').focus({ preventScroll: true }); } },
        el('option', { value: '', text: 'Choose a spell you have found' }), ...found.map((s) => el('option', { value: s.id, text: `${s.name} (lvl ${s.level}): ${hoursGold(s.id)}${held.has(s.id) ? ' · Spell Scroll held' : ''}` })));
      select.value = id;
      out.push(el('p', { class: 'rule', text: `2 hours and 50 GP for each level of the spell. ${e.name} has ${formatCoins(e.coins ?? {})}.` }), select,
        tick('cs-copy-scroll', 'From a Spell Scroll: an Arcana check, and the scroll is destroyed', scroll, (v) => { ui.scroll = v; }));
      if (o.dm) out.push(el('div', { class: 'sp-answer' }, tick('cs-copy-free', 'Do not charge the gold', !!ui.free, (v) => { ui.free = v; draw(); }), tick('cs-copy-notime', 'Take no time', !!ui.noTime, (v) => { ui.noTime = v; })),
        el('p', { class: 'rule', text: 'The table has one clock: the hours pass for the whole party.' }));
      if (why) out.push(el('p', { class: 'why', id: 'cs-copy-why', text: why }));
      const go = button('cs-copy-go', o.dm ? 'Copy into the book' : 'Ask the DM', () => {
        const msg = { type: 'respell', actor: e.id, copy: id, ...(node.querySelector('#cs-copy-scroll').checked ? { scroll: true } : {}),
          ...(o.dm ? { allow: true, unasked: true, ...(ui.free ? { free: true } : {}), ...(ui.noTime ? { noTime: true } : {}) } : {}) };
        if (!o.dm) return void act(msg);
        const picked = { spell: ui.spell, scroll: ui.scroll };
        delete ui.spell; delete ui.scroll;      // the DM's own copy needs a fresh pick: a second tap after a failed check would copy with none
        if (act(msg) === false) Object.assign(ui, picked);
        draw();
      }, 'primary');
      go.disabled = !id || !!why;
      out.push(go);
    }
    node.replaceChildren(...out);
  };
  draw();
  return node;
}

// ---------- the character's sheet in play (SS4) ----------
// What the window a rest opened lets this character do, in one sentence ('' with no window). `yours`: the reader plays the character.
export function windowWords(e, yours = false) {
  const w = e?.respell, may = new Set();
  if (!w || !e.sheet) return '';
  for (const src of sourcesOf(e.sheet)) {
    if (src.kind === 'class') for (const part of ['prepared', 'cantrip']) {
      const n = mayChange(src.c.id, src.level, part, w.after);
      if (n) may.add(n === Infinity ? `change ${yours ? 'your' : 'the'} prepared spells` : `replace one ${part === 'cantrip' ? 'cantrip' : 'prepared spell'}`);
    } else if (src.kind === 'species' && w.after === 'long' && speciesSwaps(e.sheet.species)) may.add(`replace the cantrip of ${src.name}`);
  }
  const l = [...may], rest = `${w.after === 'long' ? 'Long' : 'Short'} Rest`;
  return l.length ? `After ${yours ? 'your' : 'a'} ${rest} ${yours ? 'you' : e.name} may ${l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]}.` : '';
}
// `onto` with the spells, their levels and the book of `from`, list by list (a class by its id, a feat by where it was taken, the species), and nothing else of it. A list `from` has not got stays.
export function laySpells(onto, from) {
  const out = structuredClone(onto), put = (to, was) => { if (to && was) for (const f of ['spells', 'spellsAt', 'book']) if (was[f] !== undefined) to[f] = structuredClone(was[f]); else delete to[f]; };
  for (const k of classesOf(out)) if (k.c) { const src = { kind: 'class', key: `class:${k.c.id}` }; put(holder(out, src), holder(from, src)); }
  for (const x of out.feats ?? []) put(x, (from.feats ?? []).find((y) => y.at === x.at && y.id === x.id));
  if (out.species && out.species.id === from.species?.id) put(out.species, from.species);
  return out;
}
// What was tapped in a window and not yet sent, by character. It is held against the window and what decides the spells (classes, levels, feats, species and the lists), and laid on the sheet as it is now, so a Shield put
// away or an item bought meanwhile loses nothing. When one of those did change, `lost(e)` is true once: the taps are gone and the reader is told.
export function spellDrafts() {
  const kept = new Map(), gone = new Set();
  const basis = ({ respell, sheet: { class: c, level, subclass, classes, spells, spellsAt, book, feats, species } }) => JSON.stringify([respell ?? null, c, level, subclass, classes, spells, spellsAt, book, feats, species]);
  return {
    of(e) { const d = kept.get(e.id); if (!d) return e.sheet; if (d.basis === basis(e)) return laySpells(e.sheet, d.sheet); kept.delete(e.id); gone.add(e.id); return e.sheet; },
    put: (e, sheet) => { kept.set(e.id, { basis: basis(e), sheet }); },
    lost: (e) => gone.delete(e.id),
    sync(S) { for (const id of kept.keys()) if (!S?.entities?.[id]?.respell) kept.delete(id); },       // the window closed: a later one starts from the sheet
  };
}
// The Spells section of the sheet: `mount(slot, e, o)` puts the list in it. The page draws its sheet again after every action, so the list is kept and moved into the new page while nothing of its own has changed, and
// what was tapped in a window is kept beside it until Done, or until the game's sheet is another one.
//   o   { can: this person may change the character's spells, dm, fight: one is on, line: what it casts with, tag(id): a short mark after a name ('' for none) };  act(action) sends an action
export function sheetSpells({ act }) {
  let cur = null, focus = null, copy = null;
  const copyUi = new Map();      // by character: the picker open, what is picked, the DM's waivers
  const drafts = spellDrafts(), draftOf = drafts.of;
  const slotRow = (e) => {
    const max = Object.entries(e.slotsMax ?? {}).filter(([, n]) => n > 0), kinds = new Set(castersOf(e.sheet).map((q) => (q.cast.kind === 'pact' ? 'Short' : 'Long')));
    return max.length ? el('div', { class: 'slots' }, el('b', { text: 'Spell slots' }), ...max.map(([l, n]) => { const have = Math.max(0, Math.min(n, e.slots?.[l] ?? 0)); return el('span', {}, ` Level ${l} `, el('span', { class: 'pips', role: 'img', 'aria-label': `${have} of ${n} left`, text: '●'.repeat(have) + '○'.repeat(n - have) })); }),
      kinds.size === 1 ? ` All back after a ${[...kinds][0]} Rest` : null) : null;
  };
  function draw(e, o, live) {
    initSpellCards();
    const ctx = { before: e.sheet, moment: live ? e.respell.after : 'other', used: e.respell?.used }, model = () => spellModel(ctx, live ? draftOf(e) : e.sheet), need0 = live ? spellModel(ctx, e.sheet).need : 0;
    const done = live ? el('button', { type: 'button', class: 'primary', id: 'cs-spell-done' }) : null;
    const foot = () => { if (!done) return; const n = model().need - need0; done.disabled = n > 0; done.textContent = n > 0 ? `Choose ${n} more first` : 'Done'; };
    const list = spellList({ pre: 'cs', still: !live, model, say: live && drafts.lost(e) ? 'The sheet\'s spells changed meanwhile: choose again from here.' : '', idOf: (g, id) => `cs-spell-${g.replace(/[^a-z0-9]+/gi, '-')}-${id}`,
      kit: { chip: (s) => { const t = o.tag?.(s.id); return t ? el('small', { class: 'hb-tag', text: ` ${t}` }) : null; }, mark: markSpell,
        info: (row, s) => el('button', { type: 'button', class: 'ibtn', 'aria-label': `About ${s.name}`, title: `Read ${s.name}`, onclick: () => openSpellCard(row.querySelector('.pick'), s.id, 'key') }, el('i', { text: 'i' })) },
      head: [el('div', { class: 'caster' }, o.line ? el('div', { text: o.line }) : null, slotRow(e))].filter(Boolean),
      tap: (g, id, star) => { const out = tapSpell(ctx, draftOf(e), g, id, star); if (out.sheet) { drafts.put(e, out.sheet); foot(); } return out; } });
    if (done) {
      done.onclick = () => { const s = draftOf(e); act({ type: 'respell', actor: e.id, ...(spellDiff(e.sheet, s).length ? { sheet: settle(ctx, s) } : {}), done: true }); };
      foot(); list.node.append(el('div', { class: 'sp-foot' }, done));
    }
    return list.node;
  }
  return {
    sync: drafts.sync,
    // The ids of the spells the list shows, or null for a creature with no build sheet or nothing to list. Read before the page is drawn again, so what has the keyboard is noted here.
    shown(e) {
      const at = document.activeElement; focus = at && (cur?.node.contains(at) || copy?.node?.contains(at)) ? at : null;       // (its id finds it again in a list drawn anew)
      if (e.kind !== 'pc' || !e.sheet) return null;
      try { const ids = spellModel({ before: e.sheet, moment: 'other' }, e.sheet).groups.flatMap((g) => g.rows.map((r) => r.id)); return ids.length || e.respell ? new Set(ids) : null; } catch { return null; }
    },
    mount(slot, e, o) {
      if (!slot) return;
      const live = !!(o.can && e.respell && !e.dead), key = JSON.stringify([e.id, live, e.respell ?? null, e.sheet, e.slots, e.slotsMax, o.line, Object.keys(CONTENT.spells).length]);
      if (cur?.key !== key) cur = { key, node: draw(e, o, live) };
      slot.append(cur.node);
      const sig = JSON.stringify([e.id, o.can, o.dm, o.fight, e.dead, e.sheet, e.coins, e.name]);
      if (copy?.sig !== sig) { if (!copyUi.has(e.id)) copyUi.set(e.id, {}); copy = { sig, node: copyBlock(e, o, copyUi.get(e.id), act) }; }
      if (copy.node) slot.append(copy.node);
      const at = focus && (focus.isConnected ? focus : focus.id && document.getElementById(focus.id)); if (at) at.focus({ preventScroll: true });
      focus = null;
    },
  };
}
