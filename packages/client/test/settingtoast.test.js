// #2012 (KT47 #4, #7): a change of a table rule is told to every screen in the words the desk shows for the new value.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'settingtoast-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { settingChangeWords, SETTING_WORDS } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));
const { SETTINGS } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { SETTING_FIELDS } = await import(pathToFileURL(join(tmp, 'shared/view-fields.js')));

test('Weapons in hand: the words of the value the desk shows', () => {
  assert.equal(settingChangeWords({ weaponsInHand: 'off' }, { weaponsInHand: 'on' }), 'The DM set Weapons in hand: draw it first (the SRD)');
  assert.equal(settingChangeWords({ weaponsInHand: 'on' }, { weaponsInHand: 'off' }), 'The DM set Weapons in hand: any weapon carried');
  assert.equal(settingChangeWords({}, { weaponsInHand: 'on' }), 'The DM set Weapons in hand: draw it first (the SRD)', 'absent means off');
});

test('what players are sent: the sight rule', () => {
  assert.equal(settingChangeWords({ sight: 'rooms' }, { sight: 'light' }), 'The DM set what players see: light and senses');
  assert.equal(settingChangeWords({ sight: 'light' }, { sight: 'los' }), 'The DM set what players see: only what the party can see');
});

test('the house rule and Strike first have words too; a value written as its default is no change', () => {
  assert.match(settingChangeWords({}, { loadBesideShield: 'on' }), /^The DM set a Sling or Hand Crossbow beside a Shield: one shot, then Reload takes the Action \(house rule\)$/);
  assert.equal(settingChangeWords({ strikeFirst: 'off' }, { strikeFirst: 'all' }), 'The DM set Strike first: spells and attacks');
  assert.equal(settingChangeWords({}, { weaponsInHand: 'off' }), '');
  assert.equal(settingChangeWords({ weaponsInHand: 'on' }, { weaponsInHand: 'on' }), '');
});

test('nothing is said with no earlier settings, for a setting without words, or for many at once', () => {
  assert.equal(settingChangeWords(undefined, { weaponsInHand: 'on' }), '');
  assert.equal(settingChangeWords({ foeHealth: 'rough' }, { foeHealth: 'hidden' }), '');
  assert.equal(settingChangeWords({}, { weaponsInHand: 'on', sight: 'los', strikeFirst: 'all' }), 'The DM changed 3 table rules');
  assert.equal(settingChangeWords({}, { weaponsInHand: 'on', sight: 'los' }).split('. ').length, 2);
});

test('only settings that players are sent are told, and every value has words', () => {
  for (const [k, w] of Object.entries(SETTING_WORDS)) {
    assert.equal(SETTING_FIELDS[k], 'sent', `${k} is sent to players`);
    for (const v of SETTINGS[k]) assert.ok(w.value(v) && w.value(v) !== v, `${k}/${v} has words`);
  }
});
