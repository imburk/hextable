// The spell card (#787): what it says, where it goes, and the markup callers use. The page parts (hover, press, keys) are the `spellcard` smoke pass.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'spellcard-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
await imp('shared/engine.js');
const { cardModel, clarificationsOf, CLARIFY_LABELS, placeClear, spellAttrs, decorateLine, rangeWords, durationWords, componentWords, HOVER_MS } = await imp('spellcard.js');
const { CONTENT } = await imp('shared/content/index.js');

test('a levelled spell: header, facts, text, the reading and higher levels', () => {
  const m = cardModel('fireball');
  assert.equal(m.name, 'Fireball'); assert.equal(m.meta, 'Level 3 Evocation');
  assert.deepEqual(m.facts, [['Casting time', '1 action'], ['Range', '150 feet'], ['Components', 'V, S, M'], ['Duration', 'Instantaneous']]);
  assert.equal(m.text, CONTENT.spells.fireball.text);
  assert.match(m.tierText, /^The game applies most; the DM applies /);
  assert.ok(m.lines.some((l) => /Dexterity saving throw/.test(l.text)));
  assert.ok(m.lines.every((l) => !/^"|^Components:|^Tier:/.test(l.text)));
  assert.ok(m.higher.length && /higher slot/.test(m.higher[0]));
  assert.deepEqual(m.notes, []);
});
test('concentration and cantrips', () => {
  const m = cardModel('moonbeam');
  assert.deepEqual(m.tags, ['Concentration']); assert.equal(m.facts[3][1], 'Concentration, up to 1 minute');
  assert.equal(cardModel('prestidigitation').meta, 'Transmutation cantrip');
});
test('the tier in words', () => {
  assert.equal(cardModel('prestidigitation').tierText, 'The DM applies it.');
  assert.deepEqual(cardModel('prestidigitation').lines, []);
  const auto = Object.keys(CONTENT.spells).find((id) => CONTENT.spells[id].tier === 'auto');
  assert.equal(cardModel(auto).tierText, 'The game applies all of it.');
});
test('what the DM does is on the card in full, for a spell the DM runs and for one the game runs in part (#1813)', () => {
  const s = cardModel('scrying');
  assert.equal(s.dm.length, 1); assert.match(s.dm[0], /Wisdom save modified by how well/); assert.match(s.dm[0], /The DM runs the save and the sensor\.$/, 'not cut short');
  for (const id of Object.keys(CONTENT.spells)) {
    const m = cardModel(id);
    for (const t of m.dm) { assert.doesNotMatch(t, /^Step |\u2026$/, id); assert.ok(!t.startsWith(`${m.name}:`), id); }
    if (m.tier === 'manual') assert.ok(m.dm.length, `${id}: a spell the DM runs says what to do`);
    assert.ok(m.lines.every((l) => !/^The engine does not do this/.test(l.text)), id);
  }
});
test('a ritual says so; every pack spell makes a card without throwing', () => {
  const rit = Object.keys(CONTENT.spells).find((id) => CONTENT.spells[id].ritual);
  assert.ok(cardModel(rit).tags.includes('Ritual'));
  for (const id of Object.keys(CONTENT.spells)) { const m = cardModel(id); assert.ok(m.known && m.name && m.tierText, id); }
});
test('a spell this page does not have gets a name and nothing else', () => {
  const m = cardModel('hb-x-nothing');
  assert.equal(m.known, false); assert.equal(m.text, ''); assert.deepEqual(m.facts, []);
});
test('words for range, components, duration', () => {
  assert.equal(rangeWords('self'), 'Self'); assert.equal(rangeWords('touch'), 'Touch'); assert.equal(rangeWords(5), '5 feet'); assert.equal(rangeWords(5280), '1 mile'); assert.equal(rangeWords(2640000), '500 miles');
  assert.equal(componentWords(['v', 's']), 'V, S'); assert.equal(durationWords('until dispelled', false), 'Until dispelled');
});
test('the card stays inside the screen and clear of the die', () => {
  const vw = 390, vh = 844, die = { left: 160, right: 230, top: 760, bottom: 830 };
  const row = { left: 10, right: 380, top: 640, bottom: 690 };
  const p = placeClear(row, 340, 500, vw, vh, die);
  assert.ok(p.left >= 12 && p.left + p.width <= vw - 12);
  assert.ok(p.top + Math.min(500, p.maxH) <= die.top, 'above the die');
  assert.ok(p.top >= 12);
  const q = placeClear({ left: 10, right: 380, top: 100, bottom: 150 }, 340, 200, vw, vh, die);
  assert.ok(q.top >= 150 && q.top + 200 <= die.top, 'below a row high on the screen, still clear');
  assert.deepEqual(placeClear(row, 340, 100, vw, vh, null), placeClear(row, 340, 100, vw, vh));
});
// #1924 (4): the card of a desk's hover stands beside the list, not over its foot; above the row when there is no room beside; a phone passes no list and is placed as before.
test('a desk hover card goes beside the list it explains, else above the row', () => {
  const vw = 1280, vh = 800, list = { left: 20, right: 420, top: 100, bottom: 780 }, row = { left: 30, right: 410, top: 300, bottom: 340 };
  const p = placeClear(row, 340, 400, vw, vh, null, 10, 12, null, list);
  assert.ok(p.left >= list.right, 'to the right of the list'); assert.equal(p.top, 300, 'level with the row'); assert.equal(p.width, 340);
  const low = placeClear({ ...row, top: 700, bottom: 740 }, 340, 400, vw, vh, null, 10, 12, null, list);
  assert.ok(low.top + 400 <= vh - 12, 'pulled up inside the screen');
  const right = { left: 900, right: 1270, top: 100, bottom: 780 };
  assert.ok(placeClear({ ...row, left: 910, right: 1260 }, 340, 400, vw, vh, null, 10, 12, null, right).left + 340 <= right.left, 'left of a list on the right edge');
  const wide = { left: 12, right: 1268, top: 100, bottom: 780 }, above = placeClear({ left: 30, right: 400, top: 500, bottom: 540 }, 340, 200, vw, vh, null, 10, 12, null, wide);
  assert.equal(above.top, 500 - 10 - 200, 'above the row when no side has room');
  assert.deepEqual(placeClear(row, 340, 400, vw, vh, null, 10, 12, null, null), placeClear(row, 340, 400, vw, vh));
});
test('markup for callers', () => {
  assert.equal(spellAttrs('fireball'), ' data-spellcard="fireball"');
  assert.equal(spellAttrs('a"b'), ' data-spellcard="a&quot;b"');
  assert.equal(decorateLine('Ana casts Fireball.', 'fireball'), 'Ana casts <span class="sc-name" data-spellcard="fireball" tabindex="0">Fireball</span>.');
  assert.equal(decorateLine('Ana hits.', 'fireball'), 'Ana hits.');
  assert.ok(HOVER_MS < 1000);
});
test('the log keeps the spell of a cast, so its name can open the card', async () => {
  const L = await imp('logview.js');
  const m = L.createLog();
  const e = L.add(m, { type: 'cast', actor: 'a', spell: 'fireball', name: 'Fireball', t: 1 }, ['Ana casts Fireball.', '']);
  assert.equal(e.spell, 'fireball');
  assert.equal(L.add(m, { type: 'move', t: 2 }, ['Ana moves.', '']).spell, null);
  const h = L.html(L.view(m, {}), { isOpen: () => true });
  assert.match(h, /<span class="sc-name" data-spellcard="fireball"/);
});
test('the action panel row of a spell carries its id', async () => {
  const src = (await import('node:fs')).readFileSync(join(tmp, 'actionpanel.js'), 'utf8');
  assert.match(src, /spellAttrs\(r\.spell\)/);
});

test('clarifications: official first, then common, then open, each with its label; none for a spell without', () => {
  assert.deepEqual(CLARIFY_LABELS, { official: 'Official ruling', common: 'Common reading, not a rule', open: 'Tables differ, the DM decides' });
  const g = cardModel('guardian-of-faith').clarifications;
  assert.deepEqual(g.map((c) => c.by), ['official', 'open']);
  assert.deepEqual(g.map((c) => c.label), ['Official ruling', 'Tables differ, the DM decides']);
  const f = cardModel('flame-blade').clarifications;
  assert.ok(f.length && f.every((c) => c.by === 'common' && c.label === 'Common reading, not a rule'));
  for (const id of ['confusion', 'arcane-eye', 'silence', 'command']) { const order = cardModel(id).clarifications.map((c) => ['official', 'common', 'open'].indexOf(c.by)); assert.deepEqual(order, [...order].sort(), id); }
  assert.deepEqual(cardModel('fireball').clarifications, []);
  assert.deepEqual(cardModel('hb-x-nothing').clarifications, []);
  assert.deepEqual(clarificationsOf('guardian-of-faith', { id: 'guardian-of-faith', name: 'a homebrew one' }), [], 'a def that is not the SRD pack\'s has none');
});
test('only an official line is called a ruling; a spell with no lines has none (the page puts no block for it)', () => {
  for (const id of Object.keys(CONTENT.spells)) {
    for (const c of cardModel(id).clarifications) assert.equal(/^Official/.test(c.label), c.by === 'official', id);
  }
  assert.equal(cardModel('guardian-of-faith').clarifications.length > 0, true);
  assert.equal(cardModel('fireball').clarifications.length, 0);
});

// #2380: what the card says a hero needs, only while the table rule `spell-materials` is on.
const { materialLine } = await imp('spellcard.js');
const hero = (more) => ({ id: 'h', name: 'Mira', kind: 'pc', side: 'party', cls: 'Cleric', classes: [{ id: 'cleric' }], sheet: { class: 'cleric' }, gear: [], feats: [], attacks: [], ...more });
const table = (value) => ({ settings: value ? { 'spell-materials': value } : {} });
test('nothing while the rule is ignore, for a creature with no gear sent, or for a spell with no Material component', () => {
  assert.equal(materialLine(table(), hero(), 'revivify'), null);
  assert.equal(materialLine(table('ignore'), hero(), 'revivify'), null);
  assert.equal(materialLine(table('track'), { id: 'x', name: 'Ogre', kind: 'monster' }, 'revivify'), null);
  assert.equal(materialLine(table('track'), undefined, 'revivify'), null);
  assert.equal(materialLine(table('track'), hero(), 'healing-word'), null);
});
test('a priced material: what it is, and whether the hero has it', () => {
  const needs = 'Needs a Diamond worth 300 GP or more, used up.';
  assert.equal(materialLine(table('track'), hero({ gear: ['Diamond (300 GP)'] }), 'revivify'), `${needs} Mira has one.`);
  assert.equal(materialLine(table('track'), hero(), 'revivify'), `${needs} Mira has none: ask the DM, or buy one.`);
  assert.equal(materialLine(table('track'), hero({ gear: ['Diamond'] }), 'revivify'), `${needs} Mira has none: ask the DM, or buy one. (The Diamond carried: its price is not written.)`);
  assert.equal(materialLine(table('focus-or-pouch'), hero(), 'revivify'), `${needs} The DM settles it.`);
  assert.equal(materialLine(table('track'), hero({ gear: ['Platinum Ring (50 GP)'] }), 'warding-bond'), 'Needs 2 Platinum Rings worth 50 GP or more each. Mira does not have enough: ask the DM, or buy more.');
});
test('a material with no price: what covers it, or what is wanted', () => {
  assert.equal(materialLine(table('track'), hero({ gear: ['Holy Symbol'] }), 'spirit-guardians'), 'Covered by a Holy Symbol.');
  assert.equal(materialLine(table('focus-or-pouch'), hero({ gear: ['Component Pouch'] }), 'spirit-guardians'), 'Covered by a Component Pouch.');
  assert.equal(materialLine(table('track'), hero(), 'spirit-guardians'), 'Mira needs a Component Pouch or a Holy Symbol to cast Spirit Guardians.');
});
