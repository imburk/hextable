// #2381: the declared table rules as the DM's controls, and what a hero carries on their sheet.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'carried-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { declaredRules, settingChangeWords } = await load('tablecontrols.js');
const { carryLines, carryHtml, speedFact } = await load('carried.js');
const { SETTINGS } = await load('shared/engine.js');
const { CONTENT } = await load('shared/content/index.js');

const hero = (gear, extra = {}) => ({ id: 'h', kind: 'pc', name: 'Orla', size: 'medium', speed: 30, abil: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, gear, conditions: [], ...extra });
const table = (e, settings) => ({ settings, entities: { [e.id]: e }, effects: [] });

test('every declared rule has a control with the engine\'s choices, the default first, and the chosen one\'s words', () => {
  const rules = declaredRules({});
  assert.deepEqual(rules.map((r) => r.key), Object.keys(CONTENT.tableRules));
  for (const r of rules) {
    assert.deepEqual(r.choices.map(([v]) => v), SETTINGS[r.key]);
    assert.equal(r.value, SETTINGS[r.key][0]);
    assert.ok(r.text && r.about);
  }
  const enc = declaredRules({ encumbrance: 'strict' }).find((r) => r.key === 'encumbrance');
  assert.equal(enc.value, 'strict');
  assert.match(enc.text, /house rule/);
});

test('a rule made up here needs no screen work: its name, choices and words come from its data alone', () => {
  const made = { id: 'made-up', name: 'Made up', default: 'b', text: 'About it.', choices: [{ id: 'a', name: 'A', text: 'does a' }, { id: 'b', name: 'B', text: 'does b' }] };
  assert.deepEqual(declaredRules({}, [made]), [{ key: 'made-up', id: 'dm-rule-made-up', ask: 'Made up', about: 'About it.', choices: [['b', 'B'], ['a', 'A']], value: 'b', text: 'does b' }]);
  assert.equal(declaredRules({ 'made-up': 'a' }, [made])[0].text, 'does a');
  assert.equal(declaredRules({ 'made-up': 'gone' }, [made])[0].value, 'b');
});

test('a change of the rule is told in the names the control shows', () => {
  assert.equal(settingChangeWords({}, { encumbrance: 'capacity' }), 'The DM set Encumbrance: Carrying Capacity');
  assert.equal(settingChangeWords({ encumbrance: 'capacity' }, { encumbrance: 'off' }), 'The DM set Encumbrance: Not counted');
});

test('with the rule off nothing is added, and the Speed reads as it always did', () => {
  const e = hero(['Chest', 'Chest', 'Chest', 'Chest', 'Chest', 'Chest', 'Chest']), S = table(e, {});
  assert.equal(carryLines(S, e), null);
  assert.equal(carryHtml(S, e), '');
  assert.equal(speedFact(S, e), '<span>Speed 30 ft</span>');
});

test('clear: what is carried of what can be, with no warning', () => {
  const e = hero(['Chest']), S = table(e, { encumbrance: 'capacity' }), c = carryLines(S, e);
  assert.equal(c.top, 'Carrying 25 of 150 lb');
  assert.equal(c.slowed, '');
  assert.deepEqual(c.items, ['Chest: 25 lb']);
  assert.equal(c.unknown, '');
  assert.equal(speedFact(S, e), '<span>Speed 30 ft</span>');
});

test('over: said in words, the Speed that is left, each thing with its count and weight, and coins', () => {
  const e = hero(Array(7).fill('Chest'), { coins: { gp: 100 } }), S = table(e, { encumbrance: 'capacity' }), c = carryLines(S, e);
  assert.equal(c.top, 'Carrying 177 of 150 lb');
  assert.equal(c.slowed, 'Over what they can carry: Speed 5 ft at most.');
  assert.deepEqual(c.items, ['Coins × 100: 2 lb', 'Chest × 7: 175 lb']);
  assert.match(speedFact(S, e), /Speed 5 ft \(slowed by what they carry\)/);
  assert.match(carryHtml(S, e), /aria-expanded="false"[\s\S]*id="sheet-carry-list" hidden/);
  assert.match(carryLines(table(hero(Array(4).fill('Chest')), { encumbrance: 'strict' }), hero(Array(4).fill('Chest'))).slowed, /Over half/);
  assert.match(carryLines(S, hero(Array(13).fill('Chest'))).slowed, /Speed 0/);
});

test('names with no known weight are listed, escaped; a monster and a hero in another form show nothing', () => {
  const e = hero(['<b>odd</b> idol']), S = table(e, { encumbrance: 'capacity' });
  assert.match(carryLines(S, e).unknown, /^No weight known: <b>odd<\/b> idol/);
  assert.match(carryHtml(S, e), /No weight known: &lt;b&gt;odd/);
  assert.equal(carryLines(S, { ...e, kind: 'npc' }), null);
  assert.equal(carryLines(S, { ...e, form: { id: 'wolf' } }), null);
});

test('on the sheet the carrying block stands next to Speed, above the ability scores, not at the end (#2388)', async () => {
  const { drawSheet } = await load('sheetpage.js'), { newGame } = await load('shared/scenario.js');
  const S = newGame(5), e = S.entities.fighter, root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  S.settings.encumbrance = 'capacity';
  e.coins = { gp: 9000 };
  drawSheet(root, e, { S, dm: false, mine: () => false, act() {}, dry: () => ({}), levelUp: '', banner: () => '', bindBanner() {}, isHomebrew: () => false, spells: { shown: () => null, mount() {} } });
  const at = (words) => { const i = root.innerHTML.indexOf(words); assert.ok(i >= 0, words); return i; };
  assert.ok(at('id="sheet-speed"') < at('id="sheet-carry"'));
  assert.ok(at('id="sheet-carry"') < at('class="stats"'));
  assert.equal(root.innerHTML.split('id="sheet-carry"').length, 2, 'once');
});

test('#2404: a Speed a spell has changed is the one printed, with what it is normally', () => {
  const e = hero([]), S = table(e, {});
  S.effects = [{ id: 'fx1', name: 'Ray of Frost', source: 'x', parts: [{ target: e.id, modifier: { on: 'speed', op: 'add', value: -10 } }] }];
  assert.equal(speedFact(S, e), '<span id="sheet-speed">Speed 20 ft (normally 30)</span>');
});
