// The import report's part for a homebrew subclass (B5, DEBT T84): the importer's own `report.imported.homebrewSubclasses` is shown, in the summary, the
// "Mapped" line and the saved text. The client matches nothing: these tests run the real importer with an invented pack (the Oath of the Ember) and check
// that what it said reaches the words. Fixture: packages/rules/test/fixtures/fgxml-paladin-ember.xml (invented). Not looked at in a browser here: the smoke pass does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'importfg-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { homebrewSubclassLines, subclassShown, reportText, builtAs } = await imp('importfg.js');
const { importFgxml } = await imp('shared/import-fgxml.js');
const { loadPack, overlayOf, using } = await imp('shared/content/registry.js');

const xml = readFileSync(join(here, '../../rules/test/fixtures/fgxml-paladin-ember.xml'), 'utf8');
const OATH = 'hb-ember-folk-oath-of-the-ember';
const pack = (subclasses) => { const r = loadPack({ format: 'hextable-pack', v: 1, pack: { id: 'ember-folk', name: 'Ember Folk', version: 1, license: 'Invented for the tests', attribution: 'Invented for the tests' }, subclasses }); assert.ok(r.ok, JSON.stringify(r.problems)); return r.pack; };
const oath = { id: OATH, name: 'Oath of the Ember', class: 'paladin', source: 'homebrew:ember-folk', checked: false, text: 'Paladins sworn to keep a hearth-fire burning.',
  features: [{ id: 'hb-ember-folk-vow', name: 'Hearth Vow', level: 3, tier: 'manual', checked: false, text: 'A vow.' }] };

test('with the pack loaded the report names the matched homebrew subclass in plain words, and the summary shows its name, not its id', () => {
  const { character, report } = using(overlayOf([pack([oath])]), () => importFgxml(xml));
  assert.equal(character.subclass, OATH);
  const lines = homebrewSubclassLines(report);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Paladin: the sheet's "Ember" matched the table's homebrew subclass Oath of the Ember \(pack ember-folk\)\.$/);
  assert.equal(subclassShown(report, character.subclass), 'Oath of the Ember');
  const text = reportText(report, character);
  assert.match(text, /Built as: level \d+ paladin \(Oath of the Ember\)\./);
  assert.match(text, /Homebrew subclass: Paladin: the sheet's "Ember" matched/);
  assert.equal(text.includes(OATH), false, 'the id is not in the saved words');
});

test('without the pack there is nothing to say, and the SRD subclass is shown as words as before', () => {
  const { character, report } = importFgxml(xml);
  assert.deepEqual(homebrewSubclassLines(report), []);
  assert.equal(subclassShown(report, character.subclass), 'Devotion');
  assert.doesNotMatch(reportText(report, character), /Homebrew subclass/);
});

test('anything that is not the importer\'s shape is left out, never shown half-made', () => {
  assert.deepEqual(homebrewSubclassLines(undefined), []);
  assert.deepEqual(homebrewSubclassLines({ imported: { homebrewSubclasses: 'x' } }), []);
  assert.deepEqual(homebrewSubclassLines({ imported: { homebrewSubclasses: [null, 7, { name: 3, text: 'x' }, { name: 'N', text: 'matched N' }] } }), ['it matched N.']);
  assert.equal(subclassShown({ imported: { homebrewSubclasses: [{ id: 'a', name: 5 }] } }, 'a'), 'A', 'a name that is not text is not used');
  assert.equal(subclassShown({}, undefined), '');
});

test('a sheet built from several classes reads as each class and level, never "level undefined"', () => {
  const multi = { name: 'Invented', classes: [{ class: 'cleric', level: 3 }, { class: 'wizard', level: 2 }] };
  assert.equal(builtAs(multi), 'level 3 Cleric / level 2 Wizard');
  assert.equal(builtAs({ name: 'X', class: 'fighter', level: 5 }), 'level 5 Fighter');
  const text = reportText({ name: 'Invented' }, multi);
  assert.match(text, /Built as: level 3 cleric \/ level 2 wizard\./);
  assert.equal(/undefined/i.test(text), false);
});

// Issue 1220: a druid in Scale Mail has no Medium armour training and cannot cast; the summary says so up front (nothing is granted).
test('untrainedCasterLine warns of armour worn without training for a caster, and says nothing for a trained or a bare one', async () => {
  const { untrainedCasterLine } = await imp('importfg.js');
  const { SHEETS } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/sheets.js')));
  const druid = { ...SHEETS.wizard, class: 'druid', spells: ['produce-flame', 'cure-wounds'], armour: 'scale-mail' };
  assert.match(untrainedCasterLine(druid), /^Wears Scale Mail without training: can't cast spells while it is worn \(SRD Armor Training\)\.$/);
  assert.equal(untrainedCasterLine({ ...druid, armour: 'leather-armor' }), '');
  assert.equal(untrainedCasterLine({ ...druid, armour: undefined }), '');
  assert.equal(untrainedCasterLine({}), '', 'a malformed sheet says nothing');
});

// #1229: the four ready-made heroes are offered for removal only while they are untouched starters.
const { untouchedStarters } = await imp('importfg.js');
const { newGame } = await imp('shared/scenario.js');
const { apply } = await imp('shared/engine.js');
test('the untouched starter heroes are found, and a hero that was played, owned or is fighting is not', () => {
  const s = newGame(7);
  assert.deepEqual(untouchedStarters(s).sort(), ['cleric', 'fighter', 'rogue', 'wizard']);
  s.entities.rogue.hp -= 1;
  s.entities.cleric.owner = 'u1';
  assert.deepEqual(untouchedStarters(s).sort(), ['fighter', 'wizard']);
  s.entities.wizard.sheet.level += 1;
  assert.deepEqual(untouchedStarters(s), ['fighter']);
  s.encounter = { order: [{ id: 'fighter' }] };
  assert.deepEqual(untouchedStarters(s), []);
  assert.deepEqual(untouchedStarters(null), []);
});
test('the remove action takes each untouched starter out, and an imported character stays', () => {
  const s = newGame(7);
  const { character } = importFgxml(xml);
  apply(s, { type: 'setSheet', sheet: character }, { role: 'dm' });
  for (const id of untouchedStarters(s)) apply(s, { type: 'remove', actor: id }, { role: 'dm' });
  assert.deepEqual(untouchedStarters(s), []);
  assert.equal(Object.values(s.entities).filter((e) => e.kind === 'pc').length, 1);
});

// #1260: the DM's three choices for an untrained caster, and the sheet each loads.
test('applyArmourChoice: off moves the suit to the pack, train grants its category, keep changes nothing; none of them touches the sheet given', async () => {
  const { applyArmourChoice, untrainedSuit, ARMOUR_CHOICES, ARMOUR_RULE } = await imp('importfg.js');
  const { SHEETS } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/sheets.js')));
  const druid = { ...SHEETS.wizard, armour: 'scale-mail' }, was = JSON.stringify(druid);
  assert.deepEqual(untrainedSuit(druid), { name: 'Scale Mail', category: 'medium' });
  assert.equal(untrainedSuit({ ...SHEETS.fighter, armour: 'chain-mail' }), null);
  assert.deepEqual(ARMOUR_CHOICES.map((c) => c[0]), ['off', 'train', 'keep']);
  assert.match(ARMOUR_RULE, /Disadvantage on any D20 Test that uses Strength or Dexterity/);
  const off = applyArmourChoice(druid, 'off'), train = applyArmourChoice(druid, 'train'), keep = applyArmourChoice(druid, 'keep');
  assert.equal(off.armour, undefined); assert.equal(off.armourCarried, 'scale-mail'); assert.deepEqual(off.gear, druid.gear);      // T163: carried in its own field, no name in gear
  assert.equal(train.armour, 'scale-mail'); assert.deepEqual(train.trainedArmour, ['medium']);
  assert.deepEqual(keep, druid);
  assert.equal(JSON.stringify(druid), was);
  const { derive, validate } = await imp('shared/derive.js');
  for (const sh of [off, train, keep]) assert.deepEqual(validate(sh), []);
  assert.equal(derive(off).record.untrained, undefined);
  assert.equal(derive(train).record.untrained, undefined);
  assert.deepEqual(derive(keep).record.untrained, ['Scale Mail']);
  assert.equal(untrainedSuit(train), null); assert.equal(untrainedSuit(off), null);
});

test('applyArmourChoice off: a magic suit is only unequipped (no gear entry); a full gear list no longer blocks a plain suit (it is carried in armourCarried)', async () => {
  const { applyArmourChoice, untrainedSuit } = await imp('importfg.js');
  const { SHEETS } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/sheets.js')));
  const wiz = { ...SHEETS.wizard, armour: 'scale-mail' };
  const full = { ...wiz, gear: Array.from({ length: 60 }, (_, i) => `thing ${i}`) };
  assert.equal(untrainedSuit(full).noOff, undefined);
  const o = applyArmourChoice(full, 'off'); assert.equal(o.armourCarried, 'scale-mail'); assert.equal(o.armour, undefined); assert.equal(o.gear.length, 60);
  const item = { id: 'i1', item: 'armor-plus-1', base: 'scale-mail', equipped: true };
  const magic = { ...SHEETS.wizard, items: [item] };
  const s = untrainedSuit(magic);
  assert.equal(s.item, 'i1'); const off = applyArmourChoice(magic, 'off'); assert.equal(off.items[0].equipped, false); assert.deepEqual(off.gear, magic.gear);
});

test('fitChronicle: a long report is cut so the whole action fits the server cap (4,096 bytes), even in multi-byte text; a short one is untouched', async () => {
  const { fitChronicle, ACTION_MAX_BYTES } = await imp('importfg.js');
  const make = (t) => ({ type: 'chronicle', title: 'Mira Testwell', text: t, tags: ['import'] });
  const size = (a) => Buffer.byteLength(JSON.stringify(a));
  const short = 'Short report.'; assert.equal(fitChronicle(make, short).text, short);
  for (const unit of ['abcdefgh\n', 'éé ', '\u{1F409}x', '"\\q']) {
    const a = fitChronicle(make, unit.repeat(8000 / unit.length + 1));
    assert.ok(size(a) <= ACTION_MAX_BYTES, `${unit}: ${size(a)}`);
    assert.match(a.text, /the rest is in the saved text file\]$/);
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(a.text), 'no split surrogate');
  }
});

// #1722: the setSheet action itself must fit the server's 4 KB cap; a hero with many long gear names used to be refused ("That action is too large.").
test('fitSheetAction: a sheet that fits is sent as it is; one with too many gear names loses the last names, not the character', async () => {
  const { fitSheetAction, withDroppedGear, ACTION_MAX_BYTES } = await imp('importfg.js');
  const make = (sheet) => ({ type: 'setSheet', sheet });
  const size = (a) => Buffer.byteLength(JSON.stringify(a));
  const small = { name: 'Small', class: 'cleric', level: 1, gear: ['Rope', 'Torch'] };
  const same = fitSheetAction(make, small);
  assert.deepEqual(same.action, make(small)); assert.deepEqual(same.dropped, []);
  const gear = Array.from({ length: 60 }, (_, i) => `Curious trinket ${String(i).padStart(2, '0')} from the Cliff Keep hoard of Old Varn the`.slice(0, 58));
  const big = { name: 'Big', class: 'cleric', level: 5, bio: 'b'.repeat(700), gear };
  assert.ok(size(make(big)) > ACTION_MAX_BYTES, 'the fixture is over the cap');
  const fit = fitSheetAction(make, big);
  assert.ok(fit.action && size(fit.action) <= ACTION_MAX_BYTES, `${fit.action && size(fit.action)}`);
  assert.ok(fit.dropped.length > 0 && fit.action.sheet.gear.length + fit.dropped.length === 60, 'every name is kept or named as dropped');
  assert.deepEqual([...fit.action.sheet.gear, ...fit.dropped], gear, 'the first names stay, in order');
  assert.equal(big.gear.length, 60, 'the sheet given is not changed');
  assert.ok(size(make({ ...big, gear: gear.slice(0, fit.action.sheet.gear.length + 1) })) > ACTION_MAX_BYTES - 128, 'as many names stay as fit');
  const rep = withDroppedGear({ name: 'Big', gear: [{ name: 'Axe', why: 'x' }] }, fit.dropped);
  assert.equal(rep.gear.length, 2); assert.deepEqual(rep.gear[1].items, fit.dropped); assert.equal(withDroppedGear({ name: 'a' }, []).gear, undefined);
  const noGear = { name: 'Huge', class: 'cleric', level: 5, notes: 'x'.repeat(5000) };
  assert.equal(fitSheetAction(make, noGear).action, null, 'a sheet too large without its gear is not sent');
});
