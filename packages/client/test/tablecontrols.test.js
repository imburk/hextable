// The words of the table rules on squares and the grid's words (S13c). The client imports the rules as ./shared, so the test lays
// the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'tablecontrols-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { SQUARE_RULES, gridWords, gridName, aimedWords, strikeFirstRule, STRIKE_FIRST_NAMES } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));
const { SETTINGS, SETTING_TEXT } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { HEX, SQUARE } = await import(pathToFileURL(join(tmp, 'shared/grid.js')));

test('the four square rules are the engine\'s four, with a name and words for every choice', () => {
  assert.deepEqual(SQUARE_RULES.map((r) => r.key), ['diagonals', 'squareRange', 'areaFill', 'squareCover']);
  for (const r of SQUARE_RULES) {
    assert.deepEqual(Object.keys(r.names), SETTINGS[r.key], `${r.key}: a name for each value, in the engine's order`);
    for (const v of SETTINGS[r.key]) assert.ok(SETTING_TEXT[r.key][v].length > 40, `${r.key}/${v} has its words`);
    assert.ok(r.ask.length > 8);
  }
});

test('hex words become square words on a square map and are left alone on a hex map', () => {
  assert.equal(gridWords('Tap a hex to place Pat; hexes lock', HEX), 'Tap a hex to place Pat; hexes lock');
  assert.equal(gridWords('Tap a hex to place Pat; hexes lock', SQUARE), 'Tap a square to place Pat; squares lock');
  assert.equal(gridWords('Hextable and hexagons', SQUARE), 'Hextable and hexagons', 'only whole words');
  assert.equal(gridName({ grid: 'square' }), 'squares');
  assert.equal(gridName({ grid: 'hex' }), 'hexes');
  assert.equal(gridName(undefined), 'hexes');
});

test('the locked-aim hint says it is aimed, how to move it, and Cast, in the grid\'s words', () => {
  assert.equal(aimedWords(HEX), 'Aimed: tap another hex to move it, or tap the die');
  assert.equal(aimedWords(SQUARE), 'Aimed: tap another square to move it, or tap the die');
});

test('the Strike first choice (#585): off unless the state says otherwise, a name and the engine\'s words for each value', () => {
  assert.deepEqual(SETTINGS.strikeFirst, ['off', 'casts', 'all']);
  assert.deepEqual(Object.keys(STRIKE_FIRST_NAMES), SETTINGS.strikeFirst);
  for (const st of [undefined, {}, { strikeFirst: 'off' }, { strikeFirst: true }]) assert.deepEqual(strikeFirstRule(st), { value: 'off', text: SETTING_TEXT.strikeFirst.off });
  for (const v of ['casts', 'all']) assert.deepEqual(strikeFirstRule({ strikeFirst: v }), { value: v, text: SETTING_TEXT.strikeFirst[v] });
  assert.match(SETTING_TEXT.strikeFirst.off, /Initiative/);
  for (const v of ['casts', 'all']) assert.match(SETTING_TEXT.strikeFirst[v], /not in the SRD/);
});

test('turning on Spells and attacks asks first (#649); turning it off or choosing the other values does not', async () => {
  const { strikeFirstNeedsAsk, STRIKE_FIRST_WARNING } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));
  for (const from of [undefined, 'off', 'casts']) assert.equal(strikeFirstNeedsAsk(from, 'all'), true, `from ${from}`);
  assert.equal(strikeFirstNeedsAsk('all', 'all'), false);
  for (const to of ['off', 'casts']) for (const from of [undefined, 'off', 'casts', 'all']) assert.equal(strikeFirstNeedsAsk(from, to), false, `${from} to ${to}`);
  assert.ok(STRIKE_FIRST_WARNING.split(/(?<=\.)\s/).length <= 2, 'one or two sentences');
});

// ---- #2012 (KT47 #6): a table rule chosen while the monsters' beats play is held, kept on the control, and sent once the table is still ----
const { createSettingSender, WAITS_WORDS, initTableControls } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));

test('#2012: a setting chosen while beats play is not sent then; it is sent once, when the timeline is still', () => {
  let busy = true, still = null; const sent = [], notes = [];
  const s = createSettingSender({ act: (a) => sent.push(a), busy: () => busy, onStill: (cb) => { still = cb; }, note: (k, on) => notes.push([k, on]) });
  s.send('weaponsInHand', 'on');
  assert.deepEqual(sent, [], 'nothing is sent while the beats play');
  assert.ok(s.has('weaponsInHand'));
  assert.deepEqual(notes, [['weaponsInHand', true]], 'the control says it waits');
  s.send('weaponsInHand', 'off'); s.send('weaponsInHand', 'on');
  busy = false; still();
  assert.deepEqual(sent, [{ type: 'setting', key: 'weaponsInHand', value: 'on' }], 'one send, the last value chosen');
  assert.deepEqual(notes.at(-1), ['weaponsInHand', false]);
  assert.ok(!s.has('weaponsInHand'));
  still?.(); assert.equal(sent.length, 1, 'and only once');
});

test('#2012: two settings held together are both sent; beats that start again put the send off again', () => {
  let busy = true, calls = 0, still = null; const sent = [];
  const s = createSettingSender({ act: (a) => sent.push(a), busy: () => busy, onStill: (cb) => { calls++; still = cb; } });
  s.send('weaponsInHand', 'on'); s.send('loadBesideShield', 'on');
  assert.equal(calls, 1, 'one wait for both');
  still(); assert.deepEqual(sent, [], 'the next run of beats had begun: still held');
  assert.equal(calls, 2, 'it waits again');
  busy = false; still();
  assert.deepEqual(sent.map((a) => `${a.key}=${a.value}`), ['weaponsInHand=on', 'loadBesideShield=on']);
});

test('#2012: with nothing playing a setting goes at once, and a held one for the same key is let go', () => {
  let busy = true, still = null; const sent = [];
  const s = createSettingSender({ act: (a) => sent.push(a), busy: () => busy, onStill: (cb) => { still = cb; } });
  s.send('loadBesideShield', 'on'); busy = false; s.send('loadBesideShield', 'off');
  assert.deepEqual(sent, [{ type: 'setting', key: 'loadBesideShield', value: 'off' }]);
  still(); assert.equal(sent.length, 1, 'the held value did not come back');
});

// A page of stand-ins that make themselves on the first ask, enough to build the controls and press them.
function fakePage() {
  const els = new Map();
  const make = (id) => {
    const e = { id, value: '', hidden: false, textContent: '', innerHTML: '', checked: false, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, children: [],
      addEventListener() {}, setAttribute() {}, focus() {}, insertAdjacentHTML() {}, after(p) { els.set(p.id, p); }, closest: () => make(`${id}:closest`), querySelector: () => null };
    return e;
  };
  globalThis.document = {
    getElementById: (id) => { if (!els.has(id)) { if (id.startsWith('dm-wait-')) return null; els.set(id, make(id)); } return els.get(id); },
    getElementsByName: () => [],
    createElement: (tag) => make(`new-${tag}`),
    body: { append() {} },
  };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  return (id) => document.getElementById(id);
}

test('#2012: a control keeps the chosen value while it is held, shows the note, and the value goes when the table is still', () => {
  const $ = fakePage();
  let busy = true, still = null; const sent = []; let state = { settings: {} };
  const tc = initTableControls({ act: (a) => sent.push(a), getState: () => state, isDM: () => true, toast() {}, busy: () => busy, onStill: (cb) => { still = cb; } });
  tc.sync(state);
  $('dm-hands').value = 'on'; $('dm-hands').onchange({ target: $('dm-hands') });
  assert.deepEqual(sent, []);
  assert.equal($('dm-wait-weaponsInHand').textContent, WAITS_WORDS);
  assert.equal($('dm-wait-weaponsInHand').hidden, false);
  tc.sync(state);       // an update arrives, still without the setting
  assert.equal($('dm-hands').value, 'on', 'the chosen value is kept');
  busy = false; still();
  assert.deepEqual(sent, [{ type: 'setting', key: 'weaponsInHand', value: 'on' }]);
  assert.equal($('dm-wait-weaponsInHand').hidden, true);
});

test('#2012: when the table refuses the setting, the control goes back to the value in state', () => {
  const $ = fakePage();
  const sent = []; const state = { settings: { weaponsInHand: 'off' } };
  const tc = initTableControls({ act: (a) => sent.push(a), getState: () => state, isDM: () => true, toast() {} });
  tc.sync(state);
  $('dm-hands').value = 'on'; $('dm-hands').onchange({ target: $('dm-hands') });
  assert.equal(sent.length, 1, 'sent at once while nothing plays');
  tc.refused();
  assert.equal($('dm-hands').value, 'off');
  assert.equal($('dm-hands-text').textContent, handsLine('off'));
  function handsLine(v) { return v === 'off' ? 'Characters attack with any weapon they carry. What each hand holds is still kept, and refuses nothing.' : ''; }
});

// ---- #2016: the desk's other setting controls (built in app.js) go through the same held sender ----
const { showHeld, APP_CONTROL, TICKED } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));

test('#2016: a setting chosen from an app.js control while beats play is sent once, when the table is still, with its note and its chosen value kept', () => {
  const $ = fakePage();
  let busy = true, still = null; const sent = []; const state = { settings: {} };
  const tc = initTableControls({ act: (a) => sent.push(a), getState: () => state, isDM: () => true, toast() {}, busy: () => busy, onStill: (cb) => { still = cb; } });
  assert.equal(tc.setting('sight', 'los'), true, 'held');
  assert.deepEqual(sent, [], 'not sent while the beats play');
  assert.equal($('dm-wait-sight').textContent, WAITS_WORDS);
  assert.equal($('dm-wait-sight').hidden, false);
  $('dm-sight').value = 'rooms';        // the page's own repaint of the desk writes the table's value over the control
  tc.showHeld();
  assert.equal($('dm-sight').value, 'los', 'the chosen value is put back');
  tc.setting('sight', 'light');
  busy = false; still();
  assert.deepEqual(sent, [{ type: 'setting', key: 'sight', value: 'light' }], 'one send, the last value chosen');
  assert.equal($('dm-wait-sight').hidden, true);
  assert.equal(tc.has('sight'), false);
  assert.equal(tc.setting('cover', 'off'), false, 'with the table still it goes at once');
  assert.deepEqual(sent.at(-1), { type: 'setting', key: 'cover', value: 'off' });
});

test('#2016: a tick box held shows as ticked or not from the value it will send; every desk control has an id', () => {
  const $ = fakePage();
  const box = $('dm-climb');
  showHeld(box, 'climbing', 'off'); assert.equal(box.checked, false);
  showHeld(box, 'climbing', 'on'); assert.equal(box.checked, true);
  showHeld(box, 'legendaryWindows', false); assert.equal(box.checked, false);
  showHeld(box, 'autoEngage', true); assert.equal(box.checked, true);
  const sel = $('dm-engage-range'); showHeld(sel, 'engageRange', 30); assert.equal(sel.value, '30');
  for (const k of Object.keys(TICKED)) assert.ok(APP_CONTROL[k], `${k} has a control`);
  for (const k of ['sight', 'cover', 'vertical', 'creatureCover', 'climbing', 'autoEngage', 'engageRange', 'passiveFind', 'unseenTurns', 'foeHealth', 'diceThrow', 'legendaryWindows', 'legendaryResistance', 'characters']) assert.match(APP_CONTROL[k], /^dm-/);
});

test('#2016: a refused setting from an app.js control lets go of what was held and says it put the controls back', () => {
  const $ = fakePage();
  let busy = true; const sent = []; const state = { settings: {} };
  const tc = initTableControls({ act: (a) => sent.push(a), getState: () => state, isDM: () => true, toast() {}, busy: () => busy, onStill: () => {} });
  assert.equal(tc.refused(), false, 'nothing was sent lately: nothing to put back');
  busy = false; tc.setting('diceThrow', 'manual');
  assert.equal(sent.length, 1);
  assert.equal(tc.refused(), true);
});

// ---- #2275: the stepping-away rules under Table rules ----
const { awayRule, breaksRule, BREAKS_NAMES, settingChangeWords } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));
const { WAY_WORDS, asideWays, breakHTML } = await import(pathToFileURL(join(tmp, 'tracker.js')));
const RULES = await import(pathToFileURL(join(tmp, 'shared/engine.js')));

test('#2275: away and breaks are chosen in the Turns list\u2019s words, sent as settings, and change what Set aside offers first and what a break says', () => {
  const $ = fakePage();
  const sent = []; let state = { settings: {} };
  const tc = initTableControls({ act: (a) => sent.push(a), getState: () => state, isDM: () => true, toast() {} });
  tc.sync(state);
  assert.equal($('dm-away').value, 'dodge'); assert.equal($('dm-breaks').value, 'on');
  assert.equal($('dm-away-text').textContent, RULES.SETTING_TEXT.away.dodge);
  assert.deepEqual(Object.keys(WAY_WORDS).sort(), [...RULES.SETTINGS.away].sort(), 'every way has a name');
  assert.deepEqual(Object.keys(BREAKS_NAMES).sort(), [...RULES.SETTINGS.breaks].sort());
  $('dm-away').onchange({ target: { value: 'hold' } });
  $('dm-breaks').onchange({ target: { value: 'ask' } });
  assert.deepEqual(sent, [{ type: 'setting', key: 'away', value: 'hold' }, { type: 'setting', key: 'breaks', value: 'ask' }]);
  state = { settings: { away: 'hold', breaks: 'ask' } }; tc.sync(state);
  assert.equal($('dm-away').value, 'hold');
  assert.equal($('dm-breaks-text').textContent, RULES.SETTING_TEXT.breaks.ask);
  assert.equal(asideWays(state)[0], 'hold');
  assert.equal(awayRule({ away: 'nonsense' }).value, 'dodge'); assert.equal(breaksRule().value, 'on');
  assert.equal(settingChangeWords({}, { away: 'hold' }), 'The DM set what a hero set aside does: turns held');
  assert.equal(settingChangeWords({ breaks: 'on' }, { breaks: 'ask' }), 'The DM set stepping away for players: they ask the DM first');
});

// ---- #2340: players may play more than one hero ----
const { moreHeroesRule, MORE_HEROES_NAMES } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));

test('#2340: moreHeroes is off by default, chosen under Table rules, sent as a setting, and told to the table', () => {
  const $ = fakePage();
  const sent = []; let state = { settings: {} };
  const tc = initTableControls({ act: (a) => sent.push(a), getState: () => state, isDM: () => true, toast() {} });
  tc.sync(state);
  assert.equal($('dm-more-heroes').value, 'off');
  assert.equal($('dm-more-heroes-text').textContent, RULES.SETTING_TEXT.moreHeroes.off);
  assert.deepEqual(Object.keys(MORE_HEROES_NAMES), RULES.SETTINGS.moreHeroes);
  $('dm-more-heroes').onchange({ target: { value: 'on' } });
  assert.deepEqual(sent, [{ type: 'setting', key: 'moreHeroes', value: 'on' }]);
  assert.equal(moreHeroesRule({ moreHeroes: 'nonsense' }).value, 'off');
  assert.equal(settingChangeWords({}, { moreHeroes: 'on' }), 'The DM set more than one hero to a player: allowed');
});
