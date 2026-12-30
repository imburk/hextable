// The one list of spells (spellpicks.js; docs/specs/spells-on-the-sheet.md, SS3): its rows, its boxes by the moment, its counts and words, and that no tap moves a row.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as buildsheet.test.js does. Not looked at in a browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'spellpicks-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { spellModel, tapSpell, settle, mayChange, takePicks, windowWords, spellDrafts, laySpells, copyAnswers } = await load('spellpicks.js');
const { validate, spellChanges, spellDiff } = await load('shared/derive.js');
const { CONTENT } = await load('shared/content/index.js');
const { SPELL_PICKS } = await load('builddefaults.js');

const A = { str: 10, dex: 14, con: 14, int: 16, wis: 16, cha: 16 };
const MI = (list, spells, at) => ({ id: 'magic-initiate', at: 'background', list, ability: 'wis', spells, ...(at ? { spellsAt: at } : {}) });
const wren = { name: 'Wren', class: 'wizard', level: 4, subclass: 'evoker', abilities: A, skills: ['arcana', 'history'],
  spells: ['fire-bolt', 'light', 'mage-hand', 'ray-of-frost', 'magic-missile', 'shield', 'mage-armor', 'sleep', 'detect-magic', 'web', 'misty-step'],
  spellsAt: { 'fire-bolt': 1, light: 1, 'mage-hand': 1, 'ray-of-frost': 4, 'magic-missile': 1 },
  book: ['magic-missile', 'shield', 'mage-armor', 'detect-magic', 'sleep', 'feather-fall', 'thunderwave', 'burning-hands', 'misty-step', 'web', 'scorching-ray', 'invisibility'].map((id, i) => ({ id, at: i < 6 ? 1 : i < 8 ? 2 : i < 10 ? 3 : 4 })) };
const brenna = { name: 'Brenna', class: 'cleric', level: 2, abilities: A, skills: ['insight', 'religion'], spells: ['guidance', 'sacred-flame', 'thaumaturgy', 'bless', 'healing-word', 'guiding-bolt', 'command', 'sanctuary'] };
const up = (s, patch = {}) => ({ ...structuredClone(s), level: s.level + 1, ...patch });
const G = (M, id) => M.groups.find((g) => g.id === id), R = (M, g, id) => G(M, g)?.rows.find((r) => r.id === id);
const places = (M) => M.groups.map((g) => `${g.id}:${g.title}:${g.hint}:${g.rows.map((r) => `${r.id}${r.name}${r.tag}`).join()}`).join('\n');
const tap = (ctx, s, g, id, star) => { const r = tapSpell(ctx, s, g, id, star); assert.ok(r.sheet, `${id}: ${r.say}`); return r.sheet; };

test('the list: one Cantrips group, every spell once, by level and then name; a level tag on each', () => {
  const ctx = { before: wren, moment: 'level' }, M = spellModel(ctx, up(wren));
  assert.deepEqual(M.groups.map((g) => g.title), ['Cantrips', 'Spellbook', 'Always prepared'].slice(0, M.groups.length));
  for (const g of M.groups) {
    assert.equal(new Set(g.rows.map((r) => r.id)).size, g.rows.length);
    assert.deepEqual(g.rows.map((r) => r.id), [...g.rows].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)).map((r) => r.id));
  }
  assert.ok(G(M, 'cantrips').rows.every((r) => r.level === 0 && r.tag === '(cantrip)'));
  assert.equal(R(M, 'class:wizard', 'fireball').tag, '(lvl 3)');
  assert.equal(G(M, 'class:wizard').rows.length, Object.values(CONTENT.spells).filter((s) => s.classes.includes('wizard') && s.level >= 1 && s.level <= 3).length);
});

test('a box: the level it was chosen at, a dash where none was kept, the new level on a new choice, empty otherwise; an earlier one says when it can change', () => {
  const ctx = { before: wren, moment: 'level' }; let s = up(wren), M = spellModel(ctx, s);
  assert.deepEqual([R(M, 'cantrips', 'ray-of-frost').box, R(M, 'cantrips', 'ray-of-frost').at], ['old', '4']);
  assert.equal(R(M, 'cantrips', 'ray-of-frost').why, 'One Wizard cantrip can change after a Long Rest.');
  assert.match(R(M, 'class:wizard', 'sleep').why, /^The spellbook only grows\./);
  assert.equal(R(M, 'class:wizard', 'fireball').box, 'empty');
  s = tap(ctx, s, 'class:wizard', 'fireball'); M = spellModel(ctx, s);
  assert.deepEqual([R(M, 'class:wizard', 'fireball').box, R(M, 'class:wizard', 'fireball').at], ['new', '5']);
  assert.equal(R(M, 'class:wizard', 'fireball').label, 'Fireball, level 3 spell, chosen now at level 5');
  const C = spellModel({ before: brenna, moment: 'level' }, up(brenna, { subclass: 'life' }));
  assert.equal(R(C, 'cantrips', 'guidance').at, '–');
  assert.match(R(C, 'cantrips', 'guidance').label, /chosen before levels were kept/);
});

test('the star: only from the book, up to the number; at a level-up an earlier one stays', () => {
  const ctx = { before: wren, moment: 'level' }; let s = up(wren);
  assert.equal(tapSpell(ctx, s, 'class:wizard', 'fireball', true).say, 'Prepare spells from your spellbook only.');
  assert.equal(tapSpell(ctx, s, 'class:wizard', 'sleep', true).say, 'Prepared spells change after a Long Rest, from your spellbook; one after a Short Rest.');
  assert.match(spellModel(ctx, s).top, /^Choose \d+ more$/);
  s = tap(ctx, s, 'class:wizard', 'fireball'); s = tap(ctx, s, 'class:wizard', 'fireball', true);
  assert.ok(R(spellModel(ctx, s), 'class:wizard', 'fireball').star.on);
  s = tap(ctx, s, 'class:wizard', 'fireball');         // taken out of the book again: it is not prepared either
  assert.ok(!s.spells.includes('fireball') && !s.book.some((x) => x.id === 'fireball'));
  assert.deepEqual(s, up(wren), 'taking back leaves the sheet as it was');
});

test('a level-up of a Cleric: one cantrip may be given up, not two; it is kept again by a tap; a domain spell gives its place back and is a row without a box', () => {
  const ctx = { before: brenna, moment: 'level' }; let s = up(brenna, { subclass: 'life' }), M = spellModel(ctx, s);
  assert.ok(!R(M, 'class:cleric', 'bless') && R(M, 'always', 'bless').box === 'always');
  assert.match(R(M, 'always', 'bless').sub, /Life Domain · from level 3/);
  s = tap(ctx, s, 'cantrips', 'guidance'); M = spellModel(ctx, s);
  assert.equal(R(M, 'cantrips', 'guidance').box, 'gone');
  assert.match(M.parts, /1 cantrip/);
  assert.match(tapSpell(ctx, s, 'cantrips', 'sacred-flame').say, /^That swap is used/);
  s = tap(ctx, s, 'cantrips', 'light');
  assert.match(tapSpell(ctx, s, 'cantrips', 'guidance').say, /full/);
  s = tap(ctx, s, 'cantrips', 'light'); s = tap(ctx, s, 'cantrips', 'guidance');
  assert.equal(R(spellModel(ctx, s), 'cantrips', 'guidance').box, 'old');
  assert.equal(tapSpell(ctx, s, 'class:cleric', 'command').say, 'Prepared spells change after a Long Rest.');
});

test('no tap changes any row\'s place: every row of every group tapped, box and star, at each moment', () => {
  const sheets = [[{ before: null, moment: 'new' }, { ...up(wren), spells: [], spellsAt: undefined, book: undefined }], [{ before: wren, moment: 'level' }, up(wren)], [{ before: brenna, moment: 'level' }, up(brenna, { subclass: 'life' })],
    [{ before: wren, moment: 'long' }, structuredClone(wren)], [{ before: { ...wren, level: 5 }, moment: 'short' }, { ...structuredClone(wren), level: 5 }], [{ before: brenna, moment: 'long' }, structuredClone(brenna)], [{ before: wren, moment: 'other' }, structuredClone(wren)], [{ before: wren, moment: 'correct' }, structuredClone(wren)]];
  for (const [ctx, s0] of sheets) {
    for (const k of Object.keys(s0)) if (s0[k] === undefined) delete s0[k];
    let s = s0, taken = 0; const was = places(spellModel(ctx, s));
    const rows = spellModel(ctx, s).groups.flatMap((g) => g.rows.filter((_, i) => i % 7 === 0 || i < 3).map((r) => [g.id, r.id, !!r.star]));
    for (const [g, id, star] of rows) for (const st of star ? [false, true] : [false]) {
      const r = tapSpell(ctx, s, g, id, st); if (r.sheet) { s = r.sheet; taken++; }
      assert.equal(places(spellModel(ctx, s)), was, `${ctx.moment}: a tap on ${id} moved a row`);
      if (ctx.before && ctx.moment !== 'other') assert.deepEqual(spellChanges(ctx.before, settle(ctx, s), ctx.moment), [], `${ctx.moment}: ${id}`);
    }
    assert.equal(taken > 0, ctx.moment !== 'other', ctx.moment);
  }
});

test('whatever is tapped at a level-up, the engine takes the sheet: every casting class, 1 to 20', () => {
  for (const c of Object.values(CONTENT.classes).filter((x) => x.casting)) {
    let s = { name: 'T', class: c.id, level: 1, abilities: A, skills: [] }, seed = 7;
    const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    s = settle({ before: null, moment: 'new' }, takePicks({ before: null, moment: 'new' }, s, () => SPELL_PICKS[c.id]));
    for (let l = 2; l <= 20; l++) {
      const ctx = { before: s, moment: 'level' }; let d = up(s, l >= 3 ? { subclass: c.subclass.id } : {});
      const spell = (list) => list.filter((p) => /prepares|knows|spell list|spellbook|casts spells|spellsAt/.test(p));
      for (let i = 0; i < 14; i++) { const M = spellModel(ctx, d), g = M.groups[rnd(M.groups.length)]; if (!g?.rows.length) continue; const r = g.rows[rnd(g.rows.length)], t = tapSpell(ctx, d, g.id, r.id, !!r.star && rnd(2) === 1); if (t.sheet) d = t.sheet; }
      const kept = settle(ctx, d);
      assert.deepEqual(spellChanges(s, kept, 'level'), [], `${c.id} ${l}`);
      assert.deepEqual(spell(validate(kept)), [], `${c.id} ${l}`);
      s = kept;
    }
  }
});

test('a new character: every pick is at the level built, the book too; the count bar says what is open and then All chosen', () => {
  const ctx = { before: null, moment: 'new' }; let s = { name: 'N', class: 'wizard', level: 5, abilities: A, skills: ['arcana', 'history'], subclass: 'evoker' };
  let M = spellModel(ctx, s);
  assert.equal(M.top, `Choose ${M.need} more`);
  assert.match(M.parts, /^4 cantrips · 17 book · 9 to prepare$/);
  s = tap(ctx, s, 'cantrips', 'fire-bolt'); s = tap(ctx, s, 'class:wizard', 'fireball'); s = tap(ctx, s, 'class:wizard', 'fireball', true);
  const kept = settle(ctx, s);
  assert.deepEqual(kept.spellsAt, { 'fire-bolt': 5, fireball: 5 }); assert.deepEqual(kept.book, [{ id: 'fireball', at: 5 }]);
  for (const g of ['cantrips', 'class:wizard']) for (const r of G(spellModel(ctx, s), g).rows) { if (r.box === 'empty') s = tapSpell(ctx, s, g, r.id).sheet ?? s; if (r.star && !r.star.on) s = tapSpell(ctx, s, g, r.id, true).sheet ?? s; }
  M = spellModel(ctx, s);
  assert.deepEqual([M.top, M.need, M.parts], ['All chosen', 0, '']);
  assert.deepEqual(validate(settle(ctx, s)).filter((p) => /spell|cantrip/i.test(p)), []);
  assert.match(tapSpell(ctx, s, 'cantrips', G(M, 'cantrips').rows.find((r) => r.box === 'empty').id).say, /^Full: 4 of 4\./);
});

test('Magic Initiate shares the Cantrips group, has a group for its level 1 spell, and swaps one of its spells at any level', () => {
  const s0 = { ...structuredClone(wren), feats: [MI('cleric', ['guidance', 'sacred-flame', 'bless'], { guidance: 1, 'sacred-flame': 1, bless: 1 })] };
  const ctx = { before: s0, moment: 'level' }; let s = up(s0), M = spellModel(ctx, s);
  const mi = M.groups.find((g) => g.id.startsWith('feat:'));
  assert.equal(G(M, 'cantrips').cap, 6); assert.match(R(M, 'cantrips', 'guidance').sub, /Magic Initiate · Cleric · WIS/);
  assert.equal(mi.title, 'Level 1 spell · Magic Initiate (Cleric)'); assert.equal(R(M, mi.id, 'bless').at, '1');
  assert.equal(R(M, 'cantrips', 'resistance').sub, 'Cleric list · Magic Initiate');
  s = tap(ctx, s, 'cantrips', 'guidance');
  assert.match(tapSpell(ctx, s, mi.id, 'bless').say, /^That swap is used/);
  s = tap(ctx, s, 'cantrips', 'resistance');
  assert.deepEqual(s.feats[0].spells.sort(), ['bless', 'resistance', 'sacred-flame']);
  assert.deepEqual(spellChanges(s0, settle(ctx, s), 'level'), []);
});

test('the High Elf\'s cantrip is a pick of the same group, and stays at a level-up', () => {
  const base = { name: 'E', class: 'fighter', level: 1, abilities: A, skills: ['athletics', 'perception'], species: { id: 'elf', lineage: 'high-elf', ability: 'int' } }, ctx = { before: null, moment: 'new' };
  let M = spellModel(ctx, base);
  assert.equal(M.parts, '1 cantrip');
  const s = tap(ctx, base, 'cantrips', 'light');
  assert.equal(s.species.spells.prestidigitation, 'light');
  const kept = settle(ctx, s); assert.deepEqual(kept.species.spellsAt, { light: 1 });
  M = spellModel({ before: kept, moment: 'level' }, up(kept));
  assert.equal(M.need, 0); assert.equal(R(M, 'cantrips', 'light').why, 'This cantrip can change after a Long Rest.');
});

test('each moment lists only what it can use: after a Long Rest the book and the Wizard cantrips; at any other time what the character has', () => {
  const long = spellModel({ before: wren, moment: 'long' }, wren), other = spellModel({ before: wren, moment: 'other' }, wren);
  assert.equal(G(long, 'class:wizard').rows.length, 12);
  assert.ok(G(long, 'cantrips').rows.length > 10);
  assert.equal(G(other, 'class:wizard').title, 'Prepared spells'); assert.equal(G(other, 'class:wizard').rows.length, 7); assert.equal(G(other, 'cantrips').rows.length, 4);
  assert.match(tapSpell({ before: wren, moment: 'other' }, wren, 'cantrips', 'light').say, /^Nothing can change now\./);
  assert.equal(mayChange('paladin', 5, 'prepared', 'long'), 1); assert.equal(mayChange('cleric', 5, 'prepared', 'long'), Infinity); assert.equal(mayChange('wizard', 4, 'prepared', 'short'), 0); assert.equal(mayChange('bard', 5, 'prepared', 'level'), 1);
});

test('a correction that leaves the book alone sends none back changed; levels and book stay', () => {
  const ctx = { before: wren, moment: 'correct' };
  const kept = settle(ctx, structuredClone(wren));
  assert.deepEqual([kept.spellsAt, kept.book], [wren.spellsAt, wren.book]);
  const s = settle(ctx, tap(ctx, tap(ctx, structuredClone(wren), 'cantrips', 'light'), 'cantrips', 'dancing-lights'));
  assert.equal(s.spellsAt['dancing-lights'], 4); assert.ok(!('light' in s.spellsAt));
});

// ---------- the sheet in play (SS4) ----------
test('after a rest only what that rest lets change is offered and counted: a Wizard\'s book is never "to choose", a Paladin\'s cantrips are not listed', () => {
  const short = { ...structuredClone(wren), book: wren.spells.slice(4).map((id) => ({ id })) }, M = spellModel({ before: short, moment: 'long' }, short);
  assert.equal(M.need, 0); assert.equal(M.top, 'All chosen');
  assert.ok(R(M, 'cantrips', 'acid-splash'), 'the one cantrip a Wizard may replace needs the list');
  const elf = { ...structuredClone(brenna), species: { id: 'elf', lineage: 'high-elf', ability: 'int' } }, src = spellModel({ before: elf, moment: 'long' }, elf);
  assert.ok(G(src, 'cantrips').rows.some((r) => r.box === 'empty'), 'the High Elf\'s cantrip has others to choose');
  assert.match(windowWords({ name: 'x', sheet: elf, respell: { after: 'long' } }, true), /change your prepared spells and replace the cantrip of /);
  const cleric = spellModel({ before: brenna, moment: 'long' }, brenna);
  assert.deepEqual(G(cleric, 'cantrips').rows.map((r) => r.box), ['old', 'old', 'old']);
  const given = tap({ before: brenna, moment: 'long' }, brenna, 'class:cleric', 'command');
  assert.equal(spellModel({ before: brenna, moment: 'long' }, given).need, cleric.need + 1);
});
test('the window\'s line says what may change, to the player and to the DM; no window, no line', () => {
  const e = (sheet, after = 'long') => ({ name: sheet.name, sheet, respell: { after, used: {} } });
  assert.equal(windowWords(e(brenna), true), 'After your Long Rest you may change your prepared spells.');
  assert.equal(windowWords(e(brenna)), 'After a Long Rest Brenna may change the prepared spells.');
  assert.equal(windowWords(e(wren), true), 'After your Long Rest you may change your prepared spells and replace one cantrip.');
  assert.equal(windowWords(e({ ...wren, level: 5 }, 'short'), true), 'After your Short Rest you may replace one prepared spell.');
  assert.equal(windowWords(e({ ...brenna, class: 'paladin' }), true), 'After your Long Rest you may replace one prepared spell.');
  assert.equal(windowWords({ name: 'x', sheet: brenna }, true), '');
});

const elf = (id, level = 3) => ({ name: 'Fen', class: 'fighter', level, abilities: A, skills: [], species: { id: 'elf', lineage: 'high-elf', ability: 'int', ...(id ? { spells: { prestidigitation: id } } : {}) } });
test('a High Elf swaps its cantrip after a Long Rest, the one it has by itself or one picked before, and takes back the one given up; the engine takes each', () => {
  for (const [had, into] of [[null, 'acid-splash'], ['fire-bolt', 'prestidigitation'], ['fire-bolt', 'light']]) {
    const was = elf(had), ctx = { before: was, moment: 'long' }, id = had ?? 'prestidigitation';
    const given = tap(ctx, was, 'cantrips', id), M = spellModel(ctx, given);
    assert.equal(R(M, 'cantrips', id).box, 'gone'); assert.equal(G(M, 'cantrips').count, 0); assert.equal(M.need, 1);
    assert.equal(G(M, 'cantrips').rows.filter((r) => ['old', 'new'].includes(r.box)).length, 0, 'nothing comes back by itself');
    const next = settle(ctx, tap(ctx, given, 'cantrips', into));
    assert.equal(R(spellModel(ctx, next), 'cantrips', into).box, 'new'); assert.deepEqual(spellChanges(was, next, 'long'), []);
    assert.equal(spellDiff(was, next)[0].in[0], into);
    assert.deepEqual(spellDiff(was, settle(ctx, tap(ctx, given, 'cantrips', id))), [], 'taken back');
  }
  for (const moment of ['level', 'short']) { const was = elf(null), s = moment === 'level' ? elf(null, 4) : was; assert.match(tapSpell({ before: was, moment }, s, 'cantrips', 'prestidigitation').say, /after a Long Rest/); }
});
test('what was tapped in a window outlives a change of gear, is sent with the sheet as it is now, and goes, with a word, only when the spells themselves changed', () => {
  const D = spellDrafts(), e = { id: 'b', name: 'Brenna', respell: { after: 'long', used: {} }, sheet: { ...structuredClone(brenna), shield: 'shield' } }, ctx = { before: e.sheet, moment: 'long' };
  D.put(e, tap(ctx, tap(ctx, D.of(e), 'class:cleric', 'command'), 'class:cleric', 'bane'));
  const now = { ...e, sheet: { ...structuredClone(brenna), weapons: ['mace'], items: [{ id: 'rope' }] } }, s = D.of(now);
  assert.ok(s.spells.includes('bane') && !s.spells.includes('command')); assert.equal(s.shield, undefined); assert.deepEqual(s.weapons, ['mace']); assert.deepEqual(s.items, [{ id: 'rope' }]); assert.equal(D.lost(now), false);
  const other = { ...now, sheet: { ...now.sheet, spells: now.sheet.spells.with(0, 'light') } };
  assert.deepEqual(D.of(other), other.sheet); assert.equal(D.lost(other), true); assert.equal(D.lost(other), false);
  D.put(e, s); D.sync({ entities: { b: { ...e, respell: undefined } } }); assert.deepEqual(D.of(e), e.sheet, 'a window that closed leaves nothing for the next');
});
test('the one-spell swaps after a Long Rest: Paladin 5 and 11, Ranger 5: one is given up and replaced, a second is refused in words', () => {
  for (const [cls, level] of [['paladin', 5], ['paladin', 11], ['ranger', 5]]) {
    const c = CONTENT.classes[cls], bare = { name: 'P', class: cls, level, subclass: c.subclass.id, abilities: A, skills: [], spells: [] }, all = (src) => ({ cantrips: [], spells: Object.values(CONTENT.spells).filter((s) => s.level > 0 && src.offers(s)).map((s) => s.id) });
    const was = settle({ before: null, moment: 'new' }, takePicks({ before: null, moment: 'new' }, bare, all)), ctx = { before: was, moment: 'long' }, g = `class:${cls}`, M = spellModel(ctx, was);
    assert.equal(M.need, 0);
    const [one, two] = was.spells, into = G(M, g).rows.find((r) => r.box === 'empty').id, given = tap(ctx, was, g, one);
    assert.match(tapSpell(ctx, given, g, two).say, /That swap is used/);
    const next = settle(ctx, tap(ctx, given, g, into)); assert.deepEqual(spellChanges(was, next, 'long'), []); assert.equal(next.spellsAt[into], level);
  }
});
test('every info button of the list is 44 px, wherever the list stands', () => {
  const css = readFileSync(join(here, '../spellpicks.css'), 'utf8'), rule = css.match(/^\.sp-list \.ibtn \{([^}]*)\}/m)[1];
  assert.match(rule, /[; ]width: 44px/); assert.match(rule, /[; ]height: 44px/);
});
test('a level-up opened before the player pressed Done: the sheet in hand takes the character\'s new spells and keeps the rest, and the engine takes it', () => {
  const ctx = { before: brenna, moment: 'long' }, now = settle(ctx, tap(ctx, tap(ctx, brenna, 'class:cleric', 'command'), 'class:cleric', 'bane'));
  const hand = up(brenna, { subclass: 'life', feats: [MI('wizard', ['light', 'mage-hand', 'shield'])] });
  assert.ok(spellChanges(now, hand, 'level').some((m) => /Cleric changes prepared spells after a Long Rest/.test(m)), 'as it was: refused');
  const next = laySpells(hand, now);
  assert.deepEqual(spellChanges(now, next, 'level'), []); assert.deepEqual([next.level, next.subclass, next.feats], [3, 'life', hand.feats]);
  const two = laySpells({ name: 'B', abilities: A, skills: [], classes: [{ class: 'cleric', level: 2, spells: brenna.spells }, { class: 'wizard', level: 1, spells: ['light'] }] }, now);
  assert.ok(two.classes[0].spells.includes('bane')); assert.deepEqual(two.classes[1].spells, ['light']);
});

// ---------- copying a found spell into the book (#2284) ----------
// Just enough of a page for `el`, so what the block shows and what its buttons send can be read.
class Node {
  constructor(tag) { Object.assign(this, { tag, kids: [], id: '', className: '', text: '', type: '', value: '', checked: false, disabled: false, onclick: null, onchange: null, attrs: {} }); }
  get textContent() { return this.text + this.kids.map((k) => k.textContent ?? k).join(''); }
  set textContent(t) { this.text = t; this.kids = []; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...k) { this.kids.push(...k); }
  replaceChildren(...k) { this.kids = k; }
  insertBefore(n, at) { this.kids.splice(at ? this.kids.indexOf(at) : this.kids.length, 0, n); }
  all() { return [this, ...this.kids.flatMap((k) => (k.all ? k.all() : []))]; }
  querySelector(sel) { return this.all().find((n) => (sel[0] === '#' ? n.id === sel.slice(1) : n.className.split(' ').includes(sel.slice(1)))) ?? null; }
  focus() {}
}
const withPage = (fn) => { globalThis.document = { createElement: (t) => new Node(t) }; try { return fn(); } finally { delete globalThis.document; } };
const click = (n) => n.onclick({ stopPropagation() {} });
const { copyBlock, copyCardButtons } = await load('spellpicks.js');
const mage = (more = {}) => ({ id: 'w', name: 'Wren', coins: { gp: 80 }, sheet: structuredClone(wren), ...more });

test('copy a spell: a Wizard only, and only one who may change her spells', () => withPage(() => {
  assert.equal(copyBlock(mage({ sheet: brenna }), { can: true }, {}, () => {}), null);
  assert.equal(copyBlock(mage(), { can: false }, {}, () => {}), null);
  assert.ok(copyBlock(mage(), { can: true }, {}, () => {}).querySelector('#cs-copy-open'));
}));

test('copy a spell: the rows are the Wizard spells she can prepare and lacks, each with its hours and gold; too little gold is said before asking', () => withPage(() => {
  const sent = [], ui = { open: true }, draw = (o) => copyBlock(mage(), { can: true, ...o }, ui, (a) => sent.push(a));
  let node = draw();
  const options = node.querySelector('#cs-copy-spell').kids.slice(1);
  assert.ok(options.some((o) => o.value === 'grease' && o.textContent === 'Grease (lvl 1): 2 hours, 50 GP'));
  assert.ok(!options.some((o) => ['sleep', 'cure-wounds', 'fire-bolt', 'stoneskin'].includes(o.value)), 'in the book, another class, a cantrip, too high');
  assert.equal(node.querySelector('#cs-copy-go').disabled, true, 'nothing picked');
  ui.spell = 'flaming-sphere';        // level 2: 100 GP, she has 80
  node = draw();
  assert.equal(node.querySelector('#cs-copy-why').textContent, 'Not enough gold: Wren has 80 GP; this costs 100 GP.');
  assert.equal(node.querySelector('#cs-copy-go').disabled, true);
  ui.spell = 'grease';
  node = draw();
  click(node.querySelector('#cs-copy-go'));
  assert.deepEqual(sent, [{ type: 'respell', actor: 'w', copy: 'grease' }]);
  assert.equal(draw({ fight: true }).querySelector('#cs-copy-why').textContent, 'Not in the middle of a fight.');
  // the DM: may copy it unasked, waiving the gold
  ui.spell = 'flaming-sphere'; ui.free = true;
  node = draw({ dm: true });
  click(node.querySelector('#cs-copy-go'));
  assert.deepEqual(sent.at(-1), { type: 'respell', actor: 'w', copy: 'flaming-sphere', allow: true, unasked: true, free: true });
  assert.equal(node.querySelector('#cs-copy-go').disabled, true, 'a second tap sends nothing: the pick is cleared');
  assert.equal(ui.spell, undefined);
}));

test('copy a spell: the request waits on the sheet; the DM answers it there or on the to-do card', () => withPage(() => {
  const e = mage(); e.sheet.copying = { spell: 'grease' };
  const sent = [], act = (a) => sent.push(a);
  const mine = copyBlock(e, { can: true }, {}, act);
  assert.match(mine.querySelector('#cs-copy-waits').textContent, /Waiting for the DM: copy Grease \(2 hours, 50 GP\)/);
  assert.equal(mine.querySelector('#cs-copy-allow'), null);
  click(mine.querySelector('#cs-copy-back'));
  click(copyBlock(e, { can: true, dm: true }, {}, act).querySelector('#cs-copy-refuse'));
  const card = new Node('article'), mount = { querySelector: (s) => (s.includes('data-n="7"') ? card : null) };
  const S = { todo: { cards: [{ n: 7, kind: 'manual', name: 'Copy a spell', actor: 'w' }, { n: 8, kind: 'manual', name: 'Web', actor: 'w' }] }, entities: { w: e } };
  copyCardButtons(mount, S, act); copyCardButtons(mount, S, act);
  assert.equal(card.all().filter((n) => n.id === 'todo-copy-7-allow').length, 1, 'added once however often the tray is drawn');
  const notime = card.querySelector('#todo-copy-7-notime'); notime.onchange({ target: { checked: true } });
  click(card.querySelector('#todo-copy-7-allow'));
  assert.deepEqual(sent, [{ type: 'respell', actor: 'w', copy: null }, { type: 'respell', actor: 'w', copy: 'grease', allow: false }, { type: 'respell', actor: 'w', copy: 'grease', allow: true, noTime: true }]);
}));

// #2336: beside Allow, the DM reads what the scroll costs and risks, and the two boxes are worded as the DM's choice.
test('copy a spell: the DM\'s buttons say the scroll Allow uses, and what a failed check does', () => withPage(() => {
  const e = mage(), answer = (sheet) => { const card = new Node('article'); copyCardButtons({ querySelector: () => card }, { todo: { cards: [{ n: 1, kind: 'manual', name: 'Copy a spell', actor: 'w' }] }, entities: { w: { ...e, sheet } } }, () => {}); return card; };
  const scroll = { id: 'i1', item: 'spell-scroll', spell: 'grease' };
  const ticked = answer({ ...e.sheet, copying: { spell: 'grease', scroll: true }, items: [scroll] });
  assert.equal(ticked.querySelector('#todo-copy-1-scroll').textContent, `Allow uses ${e.name}'s Spell Scroll of Grease: an Arcana check against DC 11. The scroll is destroyed either way, and a failed check copies nothing.`);
  assert.match(ticked.textContent, /Do not charge the gold.*Take no time/);
  assert.match(answer({ ...e.sheet, copying: { spell: 'grease', scroll: true }, items: [] }).querySelector('#todo-copy-1-scroll').textContent, /^Allow uses a Spell Scroll of Grease.*sheet carries none: destroy it yourself\.$/);
  assert.match(answer({ ...e.sheet, copying: { spell: 'grease' }, items: [scroll] }).querySelector('#todo-copy-1-scroll').textContent, /not ticked: no check is rolled and the scroll stays/);
  assert.equal(answer({ ...e.sheet, copying: { spell: 'grease' }, items: [] }).querySelector('#todo-copy-1-scroll'), null);
}));

test('a spell copied into the book is not one of the picks a level brings', () => {
  const was = { ...wren, book: [...wren.book, { id: 'grease', at: 4, copied: true }] };
  assert.equal(spellModel({ before: was, moment: 'level' }, up(was)).open.book, spellModel({ before: wren, moment: 'level' }, up(wren)).open.book);
});

const { initTodo } = await load('todo.js');
test('the to-do tray draws Allow and Refuse on the card of a request to copy a spell', () => withPage(() => {
  const e = mage(); e.sheet.copying = { spell: 'grease' };
  const card = new Node('article'), sent = [];
  const mount = { hidden: true, innerHTML: '', addEventListener() {}, querySelector: (s) => (s === '.todo-card[data-n="7"]' ? card : null) };
  const s = { todo: { cards: [{ n: 7, kind: 'manual', name: 'Copy a spell', actor: 'w', text: 'Wren asks to copy Grease.', ids: [] }] }, entities: { w: e } };
  initTodo({ mount, state: () => s, isDM: () => true, act: (a) => sent.push(a), toast() {}, place() {} }).sync();
  click(card.querySelector('#todo-copy-7-allow'));
  assert.deepEqual(sent, [{ type: 'respell', actor: 'w', copy: 'grease', allow: true }]);
}));

// #2299: the asking player is told the DM's answer in the engine's words. The events are the engine's own, so a rewording there fails here.
test('a copy the player asked for is told when it is allowed, refused or fails, and not when taken back or never asked', async () => {
  const { apply } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js');
  const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
  const s = newGame(1), act = (a, who) => { const r = apply(s, a, who); assert.ok(r.ok, r.error); return r.events; };
  const id = act({ type: 'setSheet', sheet: { ...structuredClone(wren), level: 3, spells: ['light', 'mending', 'message', 'sleep'], spellsAt: {}, book: ['alarm', 'sleep', 'jump', 'grease', 'shield', 'magic-missile'].map((x) => ({ id: x, at: 1 })) } }, DM).find((e) => e.type === 'spawned').id;
  s.entities[id].owner = 'pat';
  act({ type: 'give', actor: id, coins: { gp: 5000 } }, DM);
  const asked = new Map(), mine = (e) => e.owner === 'pat';
  const ask = (spell, more) => copyAnswers(asked, s, act({ type: 'respell', actor: id, copy: spell, ...more }, PAT), mine);
  const dm = (spell, more, who = asked) => copyAnswers(who, s, act({ type: 'respell', actor: id, copy: spell, ...more }, DM), who === asked ? mine : () => false);
  assert.deepEqual(ask('misty-step'), [], 'the asking');
  assert.deepEqual(ask('web'), [], 'asked for another in its place');
  assert.deepEqual(ask(null), [], 'taken back');
  ask('web');
  assert.deepEqual(dm('invisibility', { allow: true, unasked: true }), [], 'the DM\'s own copy, the request still waits');
  assert.match(dm('web', { allow: false })[0], /^The DM refused: /);
  ask('misty-step');
  assert.match(dm('misty-step', { allow: true })[0], / copies Misty Step into the spellbook: /);
  assert.deepEqual(dm('scorching-ray', { allow: true, unasked: true }), [], 'nobody asked');
  const theirs = new Map();
  ask('web', {});
  assert.deepEqual(dm('web', { allow: false }, theirs), [], 'not for anybody else');
  // The scroll check, tried until it fails once.
  let failed = null;
  for (const spell of ['acid-arrow', 'blur', 'darkness', 'darkvision', 'enlarge-reduce', 'flaming-sphere', 'gust-of-wind', 'hold-person', 'knock', 'levitate', 'mirror-image', 'shatter']) {
    if (s.entities[id].sheet.book.some((x) => x.id === spell)) continue;
    ask(spell, { scroll: true });
    const [text] = dm(spell, { allow: true });
    assert.ok(text, spell);
    if (/ fails to copy /.test(text)) { failed = text; break; }
  }
  assert.ok(failed, 'a failed check was seen and told');
});

test('copy a spell: a spell she holds a Spell Scroll of is marked, listed first, and picking it ticks the scroll (#2302)', () => withPage(() => {
  const e = mage(); e.sheet.items = [{ id: 's1', item: 'spell-scroll', spell: 'grease' }];
  const ui = { open: true }, draw = () => copyBlock(e, { can: true }, ui, () => {});
  let node = draw();
  const [first, second] = node.querySelector('#cs-copy-spell').kids.slice(1);
  assert.equal(first.value, 'grease'); assert.match(first.textContent, /Spell Scroll held$/);
  assert.doesNotMatch(second.textContent, /Spell Scroll/);
  ui.spell = 'grease'; node = draw();
  assert.equal(node.querySelector('#cs-copy-scroll').checked, true);
  ui.spell = second.value; node = draw();
  assert.ok(!node.querySelector('#cs-copy-scroll').checked);
}));
